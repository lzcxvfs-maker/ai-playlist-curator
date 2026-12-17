"""Verify local checkpoint sizes and frozen SHA-256 pins, entirely offline."""
import argparse
import json
from download_models import DIRECT_SPECS, ROOT, SPECS, WEIGHT_HASHES, sha256_file


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--include-clap', action='store_true')
    parser.add_argument('--no-write-report', action='store_true')
    args = parser.parse_args()

    records = []
    for (folder, filename), (expected, size) in WEIGHT_HASHES.items():
        if folder.startswith('clap') and not args.include_clap:
            if not (ROOT / 'models' / folder / filename).is_file():
                continue
        records.append(verify(folder, filename, expected, size, revision=SPECS[folder][1]))
    for folder, spec in DIRECT_SPECS.items():
        records.append(verify(folder, spec['filename'], spec['sha256'], spec['bytes'], url=spec['url']))
    if not args.no_write_report:
        (ROOT / 'docs').mkdir(exist_ok=True)
        (ROOT / 'docs/model-verification.json').write_text(
            json.dumps(records, indent=2), encoding='utf-8')
    if not records or not all(record['verified'] for record in records):
        raise SystemExit(1)
    print(f'{len(records)}/{len(records)} checkpoint hashes verified offline', flush=True)


def verify(folder, filename, expected, expected_size, **source):
    path = ROOT / 'models' / folder / filename
    size = path.stat().st_size if path.is_file() else None
    digest = sha256_file(path) if path.is_file() else None
    ok = digest == expected and size == expected_size
    print(folder, filename, ok, flush=True)
    return {'model': folder, 'file': filename, **source,
            'sha256': digest, 'upstream_sha256': expected,
            'bytes': size, 'expected_bytes': expected_size, 'verified': ok}


if __name__ == '__main__':
    main()
