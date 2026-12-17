import hashlib
import json
import subprocess
from pathlib import Path
import numpy as np
from mutagen import File as MutagenFile
from .config import DATA

FORMATS = {'.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac'}
MAX_BYTES = 300 * 1024 * 1024
MAX_DURATION = 1800

def probe(path: Path):
    proc = subprocess.run(['ffprobe', '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(path)], capture_output=True, timeout=30, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if proc.returncode:
        raise ValueError('音频无法解码，请检查文件是否损坏或受 DRM 保护。')
    info = json.loads(proc.stdout)
    if not any(s.get('codec_type') == 'audio' for s in info.get('streams', [])):
        raise ValueError('该文件不包含可读取的音轨。')
    duration = float(info.get('format', {}).get('duration', 0))
    if not 1 <= duration <= MAX_DURATION:
        raise ValueError('音频时长须为 1 秒至 30 分钟。')
    tags = {k.lower(): v for k, v in info.get('format', {}).get('tags', {}).items()}
    return duration, tags

def decode(path: Path, sr=24000):
    proc = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', str(path), '-t', str(MAX_DURATION), '-vn', '-ac', '1', '-ar', str(sr), '-f', 'f32le', 'pipe:1'], capture_output=True, timeout=120, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if proc.returncode:
        raise ValueError('FFmpeg 解码失败：文件可能损坏或没有播放权限。')
    y = np.frombuffer(proc.stdout, dtype='<f4').copy()
    if len(y) < sr or not np.isfinite(y).all():
        raise ValueError('音频数据为空或包含无效采样。')
    return y

def content_hash(path: Path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        while data := f.read(1024 * 1024):
            h.update(data)
    return h.hexdigest()

def embedded_cover(path, track_id):
    try:
        tags = MutagenFile(path)
        blob = None
        if tags is not None and hasattr(tags, 'pictures') and tags.pictures:
            blob = tags.pictures[0].data
        elif tags and tags.tags:
            if hasattr(tags.tags, 'getall') and tags.tags.getall('APIC'):
                blob = tags.tags.getall('APIC')[0].data
            elif tags.tags.get('covr'):
                blob = bytes(tags.tags['covr'][0])
        if blob and len(blob) < 8 * 1024 * 1024:
            # Rasterize embedded art to a bounded JPEG. Untrusted SVG/HTML is never served.
            from PIL import Image
            import io
            image = Image.open(io.BytesIO(blob)).convert('RGB')
            image.thumbnail((512, 512))
            target = DATA / 'covers' / f'{track_id}.jpg'
            image.save(target, 'JPEG', quality=88)
            return f'/api/covers/{track_id}'
    except Exception:
        pass
    return None

def sample_windows(y, sr=24000, max_windows=8):
    """Sample the main body evenly; all offsets refer to the original audio."""
    if sr <= 0 or max_windows < 1:
        raise ValueError('采样率和窗口数量必须为正数。')
    window = 10 * sr
    if len(y) <= window:
        return [np.pad(y, (0, window - len(y)))], [0.0]
    margin = min(int(0.10 * len(y)), 20 * sr) if len(y) >= 30 * sr else 0
    if len(y) - 2 * margin < window:
        margin = 0
    usable_len = len(y) - 2 * margin
    count = min(max_windows, max(3, int(np.ceil(usable_len / window))))
    starts = sorted(set(int(x) for x in np.linspace(margin, len(y) - margin - window, count)))
    # Keep sample precision: rounding milliseconds can collapse distinct near-10s offsets.
    return [y[s:s + window] for s in starts], [s / sr for s in starts]


def full_track_windows(y, sr=24000, window_seconds=10, step_seconds=10):
    """Slice the entire audio seamlessly with fixed-duration sliding windows."""
    if sr <= 0 or window_seconds <= 0 or step_seconds <= 0:
        raise ValueError('采样率、窗口与步长必须为正数。')
    window = int(round(window_seconds * sr))
    step = int(round(step_seconds * sr))
    if window <= 0 or step <= 0:
        raise ValueError('窗口与步长样本数必须为正数。')
    if len(y) <= window:
        return [np.pad(y, (0, window - len(y)))], [0.0]
    starts = list(range(0, len(y) - window + 1, step))
    if len(y) - (starts[-1] + window) >= int(0.5 * sr):
        starts.append(len(y) - window)
    return [y[s:s + window] for s in starts], [s / sr for s in starts]

def full_track_loudness_stats(y, sr=24000, window_seconds=10, step_seconds=10):
    """Compute 10s-window full-track loudness distribution directly from decoded audio."""
    if sr <= 0 or window_seconds <= 0 or step_seconds <= 0:
        raise ValueError('采样率、窗口与步长必须为正数。')
    window = int(round(window_seconds * sr))
    if len(y) <= window:
        segments = [y]
    else:
        segments, _ = full_track_windows(y, sr=sr, window_seconds=window_seconds, step_seconds=step_seconds)
    dbs = np.asarray(
        [20.0 * np.log10(max(float(np.sqrt(np.mean(seg.astype(np.float64, copy=False) ** 2))), 1e-8)) for seg in segments],
        dtype=np.float64,
    )
    p10 = float(np.percentile(dbs, 10))
    p90 = float(np.percentile(dbs, 90))
    return {
        'mean_rms_db': round(float(np.mean(dbs)), 2),
        'p10_rms_db': round(p10, 2),
        'p90_rms_db': round(p90, 2),
        'rms_spread_db': round(max(0.0, p90 - p10), 2),
        'max_rms_db': round(float(np.max(dbs)), 2),
    }


def acoustic_features(y, windows, sr=24000):
    import librosa
    # Do not include the model's padding silence in short-recording measurements.
    if len(y) <= 10 * sr:
        clip = y
        rms_source = y
    elif len(windows) <= 8:
        clip = np.concatenate(windows)
        rms_source = clip
    else:
        # Keep librosa rhythm/spectral analysis bounded while loudness covers 100% of the track.
        indices = np.unique(np.rint(np.linspace(0, len(windows) - 1, 8)).astype(int))
        clip = np.concatenate([windows[i] for i in indices])
        rms_source = y
    rms = librosa.feature.rms(y=clip)[0]
    tempo, beats = librosa.beat.beat_track(y=clip, sr=sr)
    centroid = float(librosa.feature.spectral_centroid(y=clip, sr=sr).mean())
    zcr = float(librosa.feature.zero_crossing_rate(clip).mean())
    db = 20 * np.log10(np.maximum(rms, 1e-8))
    loudness = full_track_loudness_stats(y, sr=sr)
    # Peaks from the complete audio, not an illustrative/generated waveform.
    waveform = [round(float(np.max(np.abs(part))), 5) for part in np.array_split(y, min(160, len(y)))]
    return {
        'tempo_bpm': round(float(np.asarray(tempo).reshape(-1)[0]), 1),
        'rms_db': round(float(20 * np.log10(max(float(np.sqrt(np.mean(rms_source.astype(np.float64, copy=False) ** 2))), 1e-8))), 2),
        **loudness,
        'spectral_centroid_hz': round(centroid, 1),
        'dynamic_range_db': round(float(np.percentile(db, 95) - np.percentile(db, 5)), 2),
        'zero_crossing_rate': round(zcr, 5),
        'beat_count': len(beats),
        'waveform': waveform,
    }
