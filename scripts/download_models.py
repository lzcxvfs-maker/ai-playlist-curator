"""Download pinned upstream checkpoints into ./models (never a global cache)."""
import argparse
import concurrent.futures
import hashlib
import json
import os
import random
import re
import shutil
import threading
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_HF_ENDPOINT = 'https://hf-mirror.com'
FALLBACK_HF_ENDPOINT = 'https://huggingface.co'
USER_AGENT = 'tuneseek-model-downloader/1.0'
CHUNK_SIZE = 8 * 1024 * 1024
STREAM_BLOCK_SIZE = 4 * 1024 * 1024
DEFAULT_FILE_WORKERS = 2
DEFAULT_RANGE_WORKERS = 4
PROBE_TIMEOUT = 30
PROBE_RETRIES = 4
MAX_RANGE_RETRIES = 8
MAX_STREAM_RETRIES = 6
CONTENT_RANGE_RE = re.compile(r'^bytes\s+(\d+)-(\d+)/(\d+)$')

SPECS = {
    'MuQ-MuLan-large': ('OpenMuQ/MuQ-MuLan-large', '2e01c796b71dca71b45251384c04cd7b237c9020', ['config.json', 'pytorch_model.bin']),
    'MuQ-large-msd-iter': ('OpenMuQ/MuQ-large-msd-iter', '0562a57814f6f8bbd9fdea0a25921a2fce1a841a', ['config.json', 'model.safetensors']),
    'xlm-roberta-base': ('FacebookAI/xlm-roberta-base', 'e73636d4f797dec63c3081bb6ed5c7b0bb3f2089', ['config.json', 'model.safetensors', 'sentencepiece.bpe.model', 'tokenizer.json', 'tokenizer_config.json']),
    'clap-htsat-unfused': ('laion/clap-htsat-unfused', '8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a', ['config.json', 'pytorch_model.bin', 'preprocessor_config.json', 'merges.txt', 'vocab.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json']),
}

# Frozen upstream LFS metadata: verification never needs network access.
WEIGHT_HASHES = {
    ('MuQ-MuLan-large', 'pytorch_model.bin'): ('d42ae3f7cb9b66759ee0089ddc70e2f28b130c2d8ba621457358272d32dd0444', 2653954401),
    ('MuQ-large-msd-iter', 'model.safetensors'): ('273febab2be02872c37d2c37e48a9d6c52c1c9392f3eeeabd498efa281ccb7a6', 1333825096),
    ('xlm-roberta-base', 'model.safetensors'): ('6fd4797bc397c3b8b55d6bb5740366b57e6a3ce91c04c77f22aafc0c128e6feb', 1115567652),
    ('clap-htsat-unfused', 'pytorch_model.bin'): ('1cd3c601bc4afe0fa87be3de4c13dd2cfadd249fac1e29acf74a9b296c3219bb', 614525833),
}
DIRECT_SPECS = {
    'hdemucs_high_musdb_plus': {
        'filename': 'hdemucs_high_trained.pt',
        'url': 'https://download.pytorch.org/torchaudio/models/hdemucs_high_trained.pt',
        'sha256': 'a004b2790d73ffeaa535db458a1a79b539dfdbafbccc31f275d07e632ebd7816',
        'bytes': 334697255,
    },
    'beat_this': {
        'filename': 'final0.ckpt',
        'url': 'https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt',
        'sha256': '8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331',
        'bytes': 81058141,
    },
}


class RangeUnsupportedError(RuntimeError):
    """Raised when an upstream server ignores or mis-handles HTTP byte ranges."""


def sha256_file(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def check_weight(path, expected):
    digest, size = expected
    if path.stat().st_size != size or sha256_file(path) != digest:
        raise RuntimeError(f'Checkpoint integrity mismatch: {path}')


def verify_partial(path, expected):
    # A completed but corrupt .part must not keep all its range markers valid.
    try:
        check_weight(path, expected)
    except RuntimeError:
        path.unlink(missing_ok=True)
        raise


def get_model_proxy():
    proxy = os.environ.get('MODEL_PROXY', '').strip()
    if proxy.lower() in ('direct', 'none', ''):
        return ''
    return proxy


def get_hf_endpoints():
    primary = os.environ.get('HF_ENDPOINT', DEFAULT_HF_ENDPOINT).strip().rstrip('/')
    if not primary:
        primary = DEFAULT_HF_ENDPOINT
    if primary == FALLBACK_HF_ENDPOINT:
        return [primary]
    return [primary, FALLBACK_HF_ENDPOINT]


def build_candidate_urls(repo, revision, filename, *, direct_url=None):
    if direct_url:
        if isinstance(direct_url, (list, tuple)):
            return list(direct_url)
        return [direct_url]
    return [f'{endpoint}/{repo}/resolve/{revision}/{filename}?download=true' for endpoint in get_hf_endpoints()]


def build_http_opener(proxy=None):
    if proxy is None:
        proxy = get_model_proxy()
    proxies = {'http': proxy, 'https': proxy} if proxy else {}
    return build_opener(ProxyHandler(proxies))


def parse_content_range(header):
    if not header:
        return None
    match = CONTENT_RANGE_RE.match(header.strip())
    if not match:
        return None
    return tuple(int(part) for part in match.groups())


def _is_retryable_http_status(code):
    return code in (408, 429, 500, 502, 503, 504)


def _is_expired_redirect_status(code):
    return code in (401, 403, 410)


def _retry_delay(exc, attempt):
    if isinstance(exc, HTTPError):
        retry_after = exc.headers.get('Retry-After') if exc.headers else None
        if retry_after:
            try:
                parsed = float(retry_after.strip())
                if parsed > 0:
                    return max(2.0, min(90.0, parsed))
            except ValueError:
                pass
        if exc.code == 429:
            return min(60.0, 5.0 * (2 ** min(attempt, 3))) + random.uniform(0.5, 2.0)
        if exc.code in (408, 500, 502, 503, 504):
            return min(30.0, 2.0 * (attempt + 1))
    return min(20.0, 2.0 * (attempt + 1))


def probe_range_target(opener, url, chunk_size=CHUNK_SIZE, *, timeout=PROBE_TIMEOUT):
    """Return (total_size_or_None, resolved_url) via a 2-byte Range probe.

    Using bytes=0-1 works across both HF/CDN mirrors and Nextcloud WebDAV (which ignores 0-0).
    Capturing response.geturl() lets ranged chunks hit the signed CDN URL directly instead of
    re-hitting hf-mirror.com's /resolve/ redirect endpoint hundreds of times (avoiding HTTP 429).
    """
    for attempt in range(PROBE_RETRIES):
        req = Request(url, headers={'Range': 'bytes=0-1', 'User-Agent': USER_AGENT})
        try:
            with opener.open(req, timeout=timeout) as response:
                resolved = response.geturl() if hasattr(response, 'geturl') else url
                resolved = resolved or url
                parsed = parse_content_range(response.headers.get('Content-Range'))
                status = getattr(response, 'status', response.getcode())
                if status == 206 and parsed is not None:
                    start, end, total = parsed
                    if start == 0 and end == 1 and total > chunk_size:
                        response.read(2)
                        return total, resolved
                # Do NOT call response.read() when a server ignores Range (e.g. returns 200 or full range).
                return None, resolved
        except HTTPError as exc:
            if exc.code in (405, 416, 501):
                return None, url
            if _is_retryable_http_status(exc.code) and attempt + 1 < PROBE_RETRIES:
                delay = _retry_delay(exc, attempt)
                print(f'probe retry ({exc.code}) for {url}: waiting {delay:.1f}s', flush=True)
                time.sleep(delay)
                continue
            raise
    return None, url


def _download_ranged(opener, url, size, part, dest, folder, filename, expected, chunk_size=CHUNK_SIZE, resolved_url=None):
    marks = dest.parent / (filename + '.ranges')
    marks.mkdir(exist_ok=True)
    resume_ranges = part.exists() and part.stat().st_size == size
    if not resume_ranges:
        for stale in marks.iterdir():
            stale.unlink(missing_ok=True)
        with part.open('wb') as f:
            f.truncate(size)

    state_lock = threading.Lock()
    write_lock = threading.Lock()
    active_url = [resolved_url or url]
    url_version = [0]
    cooldown_until = [0.0]

    def wait_cooldown():
        while True:
            with state_lock:
                remaining = cooldown_until[0] - time.monotonic()
            if remaining <= 0:
                return
            time.sleep(remaining)

    def trigger_cooldown(delay):
        with state_lock:
            cooldown_until[0] = max(cooldown_until[0], time.monotonic() + delay)

    def refresh_signed_url(seen_version):
        with state_lock:
            if url_version[0] != seen_version:
                return active_url[0]
            _, refreshed = probe_range_target(opener, url, chunk_size)
            active_url[0] = refreshed or url
            url_version[0] += 1
            return active_url[0]

    def fetch_chunk(start):
        end = min(size - 1, start + chunk_size - 1)
        marker = marks / str(start)
        if resume_ranges and marker.exists():
            return
        for retry in range(MAX_RANGE_RETRIES):
            wait_cooldown()
            with state_lock:
                target_url = active_url[0]
                ver = url_version[0]
            try:
                req = Request(target_url, headers={'Range': f'bytes={start}-{end}', 'User-Agent': USER_AGENT})
                with opener.open(req, timeout=90) as r:
                    status = getattr(r, 'status', r.getcode())
                    content_range = r.headers.get('Content-Range')
                    if status != 206 or content_range != f'bytes {start}-{end}/{size}':
                        raise RangeUnsupportedError(
                            f'Unexpected byte range response (status={status}, Content-Range={content_range})'
                        )
                    body = r.read()
                    if len(body) != end - start + 1:
                        raise RuntimeError(f'Short range chunk: got {len(body)}, expected {end - start + 1}')
                with write_lock:
                    with part.open('r+b') as f:
                        f.seek(start)
                        f.write(body)
                marker.write_text('ok', encoding='utf-8')
                return
            except RangeUnsupportedError:
                raise
            except HTTPError as exc:
                if _is_expired_redirect_status(exc.code) and target_url != url and retry + 1 < MAX_RANGE_RETRIES:
                    print(f'refreshing signed URL ({exc.code}) for {folder} {filename}', flush=True)
                    refresh_signed_url(ver)
                    continue
                if exc.code == 429:
                    if retry + 1 == MAX_RANGE_RETRIES:
                        raise
                    delay = _retry_delay(exc, retry)
                    trigger_cooldown(delay)
                    print(f'rate-limited (429) {folder} {filename}, backing off {delay:.1f}s (retry {retry + 1}/{MAX_RANGE_RETRIES})', flush=True)
                    continue
                if not _is_retryable_http_status(exc.code) or retry + 1 == MAX_RANGE_RETRIES:
                    raise
                time.sleep(_retry_delay(exc, retry))
            except Exception:
                if retry + 1 == MAX_RANGE_RETRIES:
                    raise
                time.sleep(_retry_delay(None, retry))

    starts = list(range(0, size, chunk_size))
    already_done = sum(1 for s in starts if resume_ranges and (marks / str(s)).exists())
    if already_done:
        print(f'ranged download {folder} {filename} {size} (resuming {already_done}/{len(starts)} ranges)', flush=True)
    else:
        print('ranged download', folder, filename, size, flush=True)

    workers = max(1, int(os.environ.get('MODEL_DOWNLOAD_WORKERS', str(DEFAULT_RANGE_WORKERS))))
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(fetch_chunk, s) for s in starts]
        for i, future in enumerate(concurrent.futures.as_completed(futures), 1):
            future.result()
            if i % 16 == 0 or i == len(futures):
                print(folder, f'{i}/{len(futures)} ranges', flush=True)
    if expected:
        verify_partial(part, expected)
    part.replace(dest)
    shutil.rmtree(marks, ignore_errors=True)
    print('downloaded', folder, filename, size, flush=True)


def _download_streamed(opener, url, part, dest, folder, filename, expected):
    marks = dest.parent / (filename + '.ranges')
    # Never treat a pre-allocated sparse ranged .part as a sequential stream offset.
    stream_part = dest.with_suffix(dest.suffix + '.stream.part') if marks.exists() else part
    for attempt in range(MAX_STREAM_RETRIES):
        try:
            offset = stream_part.stat().st_size if stream_part.exists() else 0
            headers = {'User-Agent': USER_AGENT}
            if offset:
                headers['Range'] = f'bytes={offset}-'
            req = Request(url, headers=headers)
            with opener.open(req, timeout=120) as response:
                status = getattr(response, 'status', response.getcode())
                parsed = parse_content_range(response.headers.get('Content-Range'))
                append = offset > 0 and status == 206 and (parsed is None or parsed[0] == offset)
                content_length = int(response.headers.get('Content-Length') or 0)
                total_expected = (parsed[2] if parsed else (offset + content_length if append and content_length else content_length))
                written = 0
                next_report = 16 * 1024 * 1024
                with stream_part.open('ab' if append else 'wb') as f:
                    while block := response.read(STREAM_BLOCK_SIZE):
                        f.write(block)
                        written += len(block)
                        current = (offset if append else 0) + written
                        if current >= next_report:
                            if total_expected:
                                pct = min(100, int(current * 100 / total_expected))
                                print('stream download', folder, filename, f'{current}/{total_expected} ({pct}%)', flush=True)
                            else:
                                print('stream download', folder, filename, f'{current} bytes', flush=True)
                            next_report = current + 16 * 1024 * 1024
                if content_length and written != content_length:
                    raise RuntimeError(f'Incomplete download {written}/{content_length}')
            if expected:
                verify_partial(stream_part, expected)
            stream_part.replace(dest)
            if stream_part != part:
                part.unlink(missing_ok=True)
                shutil.rmtree(marks, ignore_errors=True)
            print('downloaded', folder, filename, dest.stat().st_size, flush=True)
            return
        except HTTPError as exc:
            if exc.code == 416 and stream_part.exists():
                stream_part.unlink(missing_ok=True)
                continue
            print('retry', folder, filename, str(exc), flush=True)
            if not _is_retryable_http_status(exc.code) or attempt + 1 == MAX_STREAM_RETRIES:
                raise
            time.sleep(_retry_delay(exc, attempt))
        except Exception as exc:
            print('retry', folder, filename, str(exc), flush=True)
            if attempt + 1 == MAX_STREAM_RETRIES:
                raise
            time.sleep(_retry_delay(exc, attempt))


def _download_from_url(opener, url, part, dest, folder, filename, expected):
    if filename.endswith(('.bin', '.safetensors', '.pt', '.ckpt')):
        # Probe with bytes=0-1 to verify true Range support AND capture the signed CDN URL once.
        # If the host itself is unreachable (timeout / URLError / exhausted 429), propagate immediately
        # rather than wasting minutes retrying streaming against the same unreachable host.
        ranged_size, resolved_url = probe_range_target(opener, url, CHUNK_SIZE)
        if ranged_size is not None:
            try:
                _download_ranged(
                    opener,
                    url,
                    ranged_size,
                    part,
                    dest,
                    folder,
                    filename,
                    expected,
                    CHUNK_SIZE,
                    resolved_url=resolved_url,
                )
                return
            except RangeUnsupportedError as exc:
                print('range download unsupported, falling back to stream:', folder, filename, str(exc), flush=True)
                if part.exists():
                    part.unlink(missing_ok=True)
                shutil.rmtree(dest.parent / (filename + '.ranges'), ignore_errors=True)
                _download_streamed(opener, resolved_url or url, part, dest, folder, filename, expected)
                return
        _download_streamed(opener, resolved_url or url, part, dest, folder, filename, expected)
        return
    _download_streamed(opener, url, part, dest, folder, filename, expected)


def download(folder, repo, revision, filename, *, direct_url=None, expected=None, opener=None):
    dest = ROOT / 'models' / folder / filename
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        try:
            if expected:
                check_weight(dest, expected)
        except RuntimeError:
            # Keep the old file until the replacement has passed verification.
            print('checksum mismatch, downloading again', folder, filename, flush=True)
        else:
            print('cached', folder, filename, flush=True)
            return
    if opener is None:
        opener = build_http_opener()
    urls = build_candidate_urls(repo, revision, filename, direct_url=direct_url)
    part = dest.with_suffix(dest.suffix + '.part')
    last_error = None
    for idx, url in enumerate(urls):
        try:
            _download_from_url(opener, url, part, dest, folder, filename, expected)
            return
        except Exception as exc:
            last_error = exc
            if idx + 1 < len(urls):
                print(f'source failed ({url}): {exc}; falling back to {urls[idx + 1]}', flush=True)
    raise last_error


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--include-clap', action='store_true')
    args = parser.parse_args()
    selected = {k: v for k, v in SPECS.items() if args.include_clap or not k.startswith('clap')}
    file_workers = max(1, int(os.environ.get('MODEL_FILE_WORKERS', str(DEFAULT_FILE_WORKERS))))
    with concurrent.futures.ThreadPoolExecutor(max_workers=file_workers) as pool:
        jobs = [pool.submit(download, folder, repo, revision, filename,
                            expected=WEIGHT_HASHES.get((folder, filename)))
                for folder, (repo, revision, files) in selected.items() for filename in files]
        jobs.extend(pool.submit(download, folder, None, None, spec['filename'],
                                direct_url=spec['url'], expected=(spec['sha256'], spec['bytes']))
                    for folder, spec in DIRECT_SPECS.items())
        for job in concurrent.futures.as_completed(jobs):
            job.result()
    manifest = {'huggingface': selected, 'direct': DIRECT_SPECS}
    (ROOT / 'models' / 'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
