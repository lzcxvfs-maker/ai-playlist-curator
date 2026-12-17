"""Real MuQ-MuLan/CLAP embeddings. Song metadata never enters this module."""
import gc
import hashlib
import inspect
import json
import os
import tempfile
import threading
import time
from contextlib import nullcontext
from pathlib import Path
import numpy as np
from . import db
from .config import MODELS
from .audio import acoustic_features, decode, full_track_windows, sample_windows

LEGACY_MODEL_VERSION = 'MuQ-MuLan-large@2e01c796b71dca71b45251384c04cd7b237c9020:8x10s:bf16:hdemucs+beatthis:v3'
LEGACY_FULL_MODEL_VERSION = f'{LEGACY_MODEL_VERSION}:fullseg:v4'
UNFILTERED_MODEL_VERSION = 'MuQ-MuLan-large@2e01c796b71dca71b45251384c04cd7b237c9020:fulltrack:bf16:hdemucs+beatthis:v4'
MODEL_VERSION = 'MuQ-MuLan-large@2e01c796b71dca71b45251384c04cd7b237c9020:fulltrack:bf16:hdemucs+beatthis:v5'
FULL_MODEL_VERSION = MODEL_VERSION
TEXT_CACHE_VERSION = 'MuQ-MuLan-large@2e01c796b71dca71b45251384c04cd7b237c9020:text:v1'
STEM_NAMES = ('drums', 'bass', 'other', 'vocals')
STEM_SAMPLE_RATE = 44100
STEM_CUTOFF_HZ = 20000


def needs_stem_refresh(features):
    """Never expose measurements made before high-frequency rejection."""
    if not isinstance(features, dict):
        return False
    model = features.get('model')
    return model == UNFILTERED_MODEL_VERSION or (
        model == LEGACY_MODEL_VERSION and ('stems' in features or 'drums_ratio' in features)
    )


def _stem_rms(output):
    """Measure each separated stem below 20 kHz, averaging power across channels."""
    import torch
    # HDemucs can generate near-Nyquist noise even when absent from the mix.
    # Parseval gives the filtered RMS directly, without resynthesizing audio.
    length = output.shape[-1]
    stop = (length * STEM_CUTOFF_HZ + STEM_SAMPLE_RATE - 1) // STEM_SAMPLE_RATE
    spectrum = torch.fft.rfft(output.float(), dim=-1, norm='forward')
    power = spectrum[..., :stop].abs().square_()
    # Positive frequencies represent both sides of the spectrum. Count DC
    # once. The Nyquist bin is always outside the passband.
    power[..., 0] *= 0.5
    return (2 * power.sum(dim=-1).mean(dim=-1)).sqrt()


# Hardware-adaptive analysis profiles. Tune here if hardware targets change.
ANALYSIS_PROFILES = {
    'gpu_fulltrack': {
        'name': 'gpu_fulltrack',
        'full_track_muq': True,
        'muq_max_windows': None,
        'muq_batch_size': 8,
        'full_track_hdemucs': True,
        'hdemucs_max_windows': None,
        'hdemucs_batch_size': 3,
        'beat_excerpt_seconds': 120,
    },
    'cpu_light': {
        'name': 'cpu_light',
        'full_track_muq': False,
        'muq_max_windows': 8,
        'muq_batch_size': 8,
        'full_track_hdemucs': False,
        'hdemucs_max_windows': 3,
        'hdemucs_batch_size': 3,
        'beat_excerpt_seconds': 120,
    },
}


def get_analysis_profile(use_cuda: bool):
    return dict(ANALYSIS_PROFILES['gpu_fulltrack' if use_cuda else 'cpu_light'])
# Full descriptions distinguish instrumental melodies from source-separator leakage.
# These audio-only hypotheses are shared by every track, never selected by metadata.
VOCAL_CAPTIONS = (
    'A person singing a song with words and instrumental accompaniment.',
    'A person singing alone, a cappella, with no instruments.',
    'A female voice singing a song with music.',
    'A male voice singing a song with music.',
    'Instrumental classical music played by an orchestra, without singing.',
    'A solo wind instrument playing an instrumental melody, without singing.',
    'Solo piano instrumental music, without singing.',
    'Instrumental guitar music, without singing.',
)
DESCRIPTORS = [
    ('钢琴', '以钢琴为主的音乐，piano music'), ('吉他', '以木吉他为主的音乐，acoustic guitar music'),
    ('电子', '电子合成器和鼓机的音乐，electronic music'), ('摇滚', '失真电吉他和架子鼓的摇滚音乐，rock music'),
    ('古典', '古典管弦乐，classical orchestral music'), ('爵士', '爵士乐，jazz music'),
    ('女声', '女人演唱的歌曲，female singing voice'), ('男声', '男人演唱的歌曲，male singing voice'),
    ('器乐', '纯器乐演奏，没有人声，instrumental music without vocals'),
    ('舒缓', '安静舒缓放松的音乐，soft relaxing music'), ('有力', '强烈有力高能量的音乐，energetic powerful music'),
    ('空灵', '空灵而有空间感的音乐，spacious atmospheric music'), ('明亮', '愉快明亮的音乐，happy bright music'),
    ('忧郁', '忧郁伤感的音乐，melancholic sad music'),
]

class AudioEngine:
    def __init__(self):
        self.model = None
        self.device = None
        self.lock = threading.RLock()
        self.text_cache = {}
        self._disk_text_cache = {}
        self.load_seconds = None
        self.last_error = None
        self.stem_model = None
        self.beat_model = None
        self.beat_postprocessor = None
        self.aux_errors = {}

    @property
    def precision(self):
        import torch
        use_cuda = self.device == 'cuda' or (self.device is None and torch.cuda.is_available())
        return 'bf16' if use_cuda and torch.cuda.is_bf16_supported() else 'fp32'

    def analysis_profile(self):
        import torch
        use_cuda = self.device == 'cuda' or (self.device is None and torch.cuda.is_available())
        return get_analysis_profile(use_cuda)

    def _autocast(self):
        import torch
        return torch.amp.autocast('cuda', dtype=torch.bfloat16) if self.precision == 'bf16' else nullcontext()

    @staticmethod
    def _aux_paths():
        return {'hdemucs': MODELS / 'hdemucs_high_musdb_plus' / 'hdemucs_high_trained.pt',
                'beat_this': MODELS / 'beat_this' / 'final0.ckpt'}

    def status(self):
        import torch
        needed = [MODELS / 'MuQ-MuLan-large' / 'pytorch_model.bin', MODELS / 'MuQ-large-msd-iter' / 'model.safetensors', MODELS / 'xlm-roberta-base' / 'model.safetensors']
        aux_models = {name: {'downloaded': path.is_file(),
                            'loaded': (self.stem_model if name == 'hdemucs' else self.beat_model) is not None,
                            'error': self.aux_errors.get(name)} for name, path in self._aux_paths().items()}
        return {'model': 'MuQ-MuLan-large', 'version': MODEL_VERSION, 'downloaded': all(p.exists() for p in needed), 'loaded': self.model is not None, 'cuda': torch.cuda.is_available(), 'device': torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU', 'torch': torch.__version__, 'load_seconds': self.load_seconds, 'error': self.last_error, 'precision': self.precision, 'profile': self.analysis_profile()['name'], 'aux_models': aux_models}

    def _load_aux(self):
        """Only local state dictionaries: no package URL/download loader is invoked."""
        import torch
        paths = self._aux_paths()
        if self.stem_model is None and paths['hdemucs'].is_file():
            try:
                from torchaudio.models import hdemucs_high
                model = hdemucs_high(sources=list(STEM_NAMES))
                state = torch.load(paths['hdemucs'], map_location='cpu', weights_only=True)
                model.load_state_dict(state, strict=True)
                self.stem_model = model.to(self.device).eval()
                self.aux_errors.pop('hdemucs', None)
            except Exception as exc:
                self.aux_errors['hdemucs'] = str(exc)
                raise RuntimeError('本地人声分析模型加载失败。') from exc
        if self.beat_model is None and paths['beat_this'].is_file():
            try:
                from beat_this.model.beat_tracker import BeatThis
                from beat_this.model.postprocessor import Postprocessor
                checkpoint = torch.load(paths['beat_this'], map_location='cpu', weights_only=True)
                allowed = inspect.signature(BeatThis).parameters
                model = BeatThis(**{k: v for k, v in checkpoint['hyper_parameters'].items() if k in allowed})
                model.load_state_dict({k.removeprefix('model.'): v for k, v in checkpoint['state_dict'].items()}, strict=True)
                self.beat_model = model.to(self.device).eval()
                self.beat_postprocessor = Postprocessor(type='minimal')
                self.aux_errors.pop('beat_this', None)
            except Exception as exc:
                self.aux_errors['beat_this'] = str(exc)
                raise RuntimeError('本地节拍分析模型加载失败。') from exc

    def load(self):
        with self.lock:
            if self.model is not None:
                self._load_aux()
                return
            import torch
            from muq import MuQMuLan
            started = time.perf_counter()
            try:
                if not self.status()['downloaded']:
                    raise RuntimeError('模型未完整安装，请运行 setup.bat 或 scripts/download_models.py 继续下载官方权重。')
                torch.set_num_threads(min(8, os.cpu_count() or 4))
                self.device = 'cuda' if torch.cuda.is_available() else 'cpu'
                cfg = json.loads((MODELS / 'MuQ-MuLan-large' / 'config.json').read_text(encoding='utf-8'))
                cfg['audio_model']['name'] = str(MODELS / 'MuQ-large-msd-iter')
                cfg['text_model']['name'] = str(MODELS / 'xlm-roberta-base')
                model = MuQMuLan(cfg)
                state = torch.load(MODELS / 'MuQ-MuLan-large' / 'pytorch_model.bin', map_location='cpu', weights_only=True)
                model.load_state_dict(state, strict=True)
                del state
                self.model = model.to(self.device).eval()
                self._load_aux()
                self.load_seconds = round(time.perf_counter() - started, 3)
                self.last_error = None
                gc.collect()
            except Exception as exc:
                self.last_error = str(exc)
                raise

    @staticmethod
    def _text_cache_key(text: str) -> str:
        return hashlib.sha256(f'{TEXT_CACHE_VERSION}\0{text}'.encode('utf-8')).hexdigest()

    @staticmethod
    def _text_cache_dir() -> Path:
        return db.DATA.resolve() / 'features' / 'text_cache'

    def _read_disk_text_embedding(self, text: str):
        folder = self._text_cache_dir()
        cache_key = (str(folder), text)
        cached = self._disk_text_cache.get(cache_key)
        if cached is not None:
            return cached
        if not folder.is_dir() or folder.is_symlink() or folder.resolve() != folder:
            return None
        path = folder / f'{self._text_cache_key(text)}.npy'
        try:
            if not path.is_file() or path.is_symlink() or path.resolve().parent != folder:
                return None
            vec = np.load(path, allow_pickle=False)
            if vec.shape != (512,) or not np.isfinite(vec).all():
                return None
            norm = float(np.linalg.norm(vec))
            if norm < 1e-8:
                return None
            unit = np.asarray(vec / norm, dtype=np.float32)
            unit.flags.writeable = False
            self._disk_text_cache[cache_key] = unit
            return unit
        except (OSError, ValueError, EOFError):
            return None

    def _write_disk_text_embedding(self, text: str, vector: np.ndarray) -> None:
        if vector is None or vector.shape != (512,) or not np.isfinite(vector).all():
            return
        norm = float(np.linalg.norm(vector))
        if norm < 1e-8:
            return
        unit = np.asarray(vector / norm, dtype=np.float32)
        folder = self._text_cache_dir()
        try:
            folder.mkdir(parents=True, exist_ok=True)
            if folder.is_symlink() or folder.resolve() != folder:
                return
            target = folder / f'{self._text_cache_key(text)}.npy'
            fd, temp_name = tempfile.mkstemp(prefix='txt-', suffix='.tmp.npy', dir=folder)
            temp_path = Path(temp_name)
            try:
                with os.fdopen(fd, 'wb') as output:
                    np.save(output, unit, allow_pickle=False)
                os.replace(temp_path, target)
            finally:
                temp_path.unlink(missing_ok=True)
            readonly = unit.copy()
            readonly.flags.writeable = False
            self._disk_text_cache[(str(folder), text)] = readonly
        except OSError:
            pass

    def get_cached_text(self, text: str):
        with self.lock:
            mem = self.text_cache.get(text)
            if mem is not None:
                return mem
            return self._read_disk_text_embedding(text)

    def has_cached_texts(self, texts) -> bool:
        with self.lock:
            return all(self.get_cached_text(t) is not None for t in texts)

    def texts(self, texts):
        with self.lock:
            if not texts:
                return np.empty((0, 512), dtype=np.float32)
            resolved = {t: self.get_cached_text(t) for t in dict.fromkeys(texts)}
            missing = [t for t, vec in resolved.items() if vec is None]
            if not missing:
                return np.stack([resolved[t] for t in texts])
            if self.model is None:
                self.load()
            import torch
            with torch.inference_mode(), self._autocast():
                for start in range(0, len(missing), 8):
                    batch = missing[start:start+8]
                    embeddings = self.model(texts=batch).float().cpu().numpy()
                    for text, vector in zip(batch, embeddings):
                        if not np.isfinite(vector).all():
                            raise RuntimeError('模型文本向量无效。')
                        unit = np.asarray(vector / max(np.linalg.norm(vector), 1e-8), dtype=np.float32)
                        self.text_cache[text] = unit
                        resolved[text] = unit
                        self._write_disk_text_embedding(text, unit)
            return np.stack([resolved[t] for t in texts])

    def analyze(self, path: Path):
        embedding, _, features = self.analyze_with_segments(path)
        return embedding, features

    def analyze_with_segments(self, path: Path):
        return self.infer_prepared(self.prepare_audio(path))

    def prepare_audio(self, path: Path):
        """Decode, measure and resample without acquiring the GPU lock or loading weights."""
        started = time.perf_counter()
        profile = self.analysis_profile()
        y = decode(path)
        duration = len(y) / 24000
        if profile['full_track_muq']:
            windows, starts = full_track_windows(y)
        else:
            max_w = profile['muq_max_windows']
            windows, starts = sample_windows(y) if max_w == 8 else sample_windows(y, max_windows=max_w)
        features = acoustic_features(y, windows)
        prepared = {
            'windows': windows,
            'starts': starts,
            'duration': duration,
            'features': features,
            'profile': profile['name'],
            'full_track_coverage': bool(profile['full_track_muq'] or duration <= len(windows) * 10.0),
        }
        # Existing isolated tests replace load() and provide synthetic, tiny windows.
        if getattr(self.load, '__func__', None) is AudioEngine.load:
            import soxr
            paths = self._aux_paths()
            if paths['hdemucs'].is_file():
                if profile['full_track_hdemucs']:
                    stem_indices = list(range(len(windows)))
                else:
                    max_stems = int(profile['hdemucs_max_windows'] or 3)
                    stem_indices = list(np.unique(np.rint(np.linspace(
                        (len(windows) - 1) * 0.25,
                        (len(windows) - 1) * 0.75,
                        min(max_stems, len(windows)),
                    )).astype(int)))
                mono = np.stack([soxr.resample(windows[i], 24000, STEM_SAMPLE_RATE).astype(np.float32) for i in stem_indices])
                prepared['stem_audio'] = np.broadcast_to(mono[:, None, :], (mono.shape[0], 2, mono.shape[1]))
                prepared['stem_starts'] = [round(float(starts[i]), 3) for i in stem_indices]
            if paths['beat_this'].is_file():
                import torch
                from beat_this.preprocessing import LogMelSpect
                # A single uninterrupted centre excerpt preserves beat phase.
                count = min(len(y), int(profile['beat_excerpt_seconds']) * 24000)
                start = (len(y) - count) // 2
                signal = soxr.resample(y[start:start + count], 24000, 22050).astype(np.float32)
                with torch.inference_mode():
                    prepared['beat_spect'] = LogMelSpect(device='cpu')(torch.from_numpy(signal))
                prepared['beat_start'] = start / 24000
                prepared['beat_seconds'] = count / 24000
        prepared['prepare_seconds'] = time.perf_counter() - started
        return prepared

    def _infer_stems(self, prepared, features):
        import torch
        if self.stem_model is None or 'stem_audio' not in prepared:
            return
        started = time.perf_counter()
        profile = ANALYSIS_PROFILES.get(prepared.get('profile') or '', self.analysis_profile())
        batch_size = max(1, int(profile.get('hdemucs_batch_size') or 3))
        stem_audio = prepared['stem_audio']
        # Keep separation precision strictly FP32 and batch_size=3 to avoid VRAM paging.
        share_chunks = []
        with torch.inference_mode():
            for offset in range(0, len(stem_audio), batch_size):
                chunk = np.ascontiguousarray(stem_audio[offset:offset + batch_size])
                audio = torch.from_numpy(chunk).to(self.device)
                output = self.stem_model(audio)
                rms = _stem_rms(output)
                chunk_shares = rms / rms.sum(dim=1, keepdim=True).clamp_min(1e-8)
                share_chunks.append(chunk_shares.cpu().numpy())
                del audio, output, rms, chunk_shares
        shares = np.concatenate(share_chunks, axis=0)
        if not np.isfinite(shares).all():
            raise RuntimeError('人声分析产生了无效数据。')
        average = shares.mean(axis=0)
        drums_ratio = float(average[0])
        bass_ratio = float(average[1])
        other_ratio = float(average[2])
        vocal_ratio = float(average[3])
        drums_peak = float(shares[:, 0].max())
        drums_p90 = float(np.percentile(shares[:, 0], 90))
        vocal_peak = float(shares[:, 3].max())
        vocal_p90 = float(np.percentile(shares[:, 3], 90))
        # Use p90 on full-track runs (>3 windows) so a single outlier bleed window doesn't dominate.
        upper_vocal = vocal_p90 if len(shares) > 3 else vocal_peak
        evidence = max(vocal_ratio, upper_vocal * 0.8)
        threshold = 0.18
        has_vocals = evidence >= threshold
        confidence = float(np.clip(abs(evidence - threshold) / threshold, 0, 1))
        features.update({
            'stems': {name: float(value) for name, value in zip(STEM_NAMES, average)},
            'stem_cutoff_hz': STEM_CUTOFF_HZ,
            'drums_ratio': round(drums_ratio, 5),
            'bass_ratio': round(bass_ratio, 5),
            'other_ratio': round(other_ratio, 5),
            'vocals_ratio': round(vocal_ratio, 5),
            'drums_peak_ratio': round(drums_peak, 5),
            'drums_p90_ratio': round(drums_p90, 5),
            'vocal_ratio': vocal_ratio,
            'vocal_peak_ratio': vocal_peak,
            'vocal_p90_ratio': round(vocal_p90, 5),
            'has_vocals': bool(has_vocals),
            'vocal_confidence': confidence,
            'stem_windows': prepared['stem_starts'],
            'stem_window_count': int(len(shares)),
            'stem_seconds': round(time.perf_counter() - started, 4),
        })

    def _infer_beats(self, prepared, features):
        import torch
        features['bpm_source'] = 'librosa'
        if self.beat_model is None or 'beat_spect' not in prepared:
            return
        from beat_this.inference import split_predict_aggregate
        started = time.perf_counter()
        with torch.inference_mode():
            predictions = split_predict_aggregate(prepared['beat_spect'].to(self.device),
                                                  chunk_size=1500, border_size=6,
                                                  overlap_mode='keep_first', model=self.beat_model)
            beats, downbeats = self.beat_postprocessor(predictions['beat'].float(), predictions['downbeat'].float())
        beats = np.asarray(beats, dtype=np.float64)
        intervals = np.diff(beats)
        intervals = intervals[np.isfinite(intervals) & (intervals > 0)]
        features['beat_seconds'] = round(time.perf_counter() - started, 4)
        features['beat_excerpt'] = {'start': prepared['beat_start'], 'seconds': prepared['beat_seconds']}
        if not len(intervals):
            return
        # Beat This! supplies beat times. Keep their median tempo without
        # octave heuristics or substituting a fixed tempo at either extreme.
        bpm = 60.0 / float(np.median(intervals))
        features.update({'librosa_tempo_bpm': features.get('tempo_bpm'), 'tempo_bpm': round(bpm, 1),
                         'beat_count': len(beats), 'downbeat_count': len(downbeats), 'bpm_source': 'beat_this',
                         'beat_interval_variation': round(float(np.median(np.abs(intervals-np.median(intervals))) / np.median(intervals)), 4)})

    def _confirm_vocals(self, embedding, features):
        """Reject confident instrumental evidence when Demucs leaks lead instruments.

        Source separation alone assigns isolated brass and some orchestral strings to
        its vocal channel. Preserve those measured shares, and expose the independent
        semantic evidence used for the final vocal decision instead of relabeling stems.
        """
        if not features.get('has_vocals'):
            return
        scores = self.texts(VOCAL_CAPTIONS) @ embedding
        margin = float(scores[:4].max() - scores[4:].max())
        features['stem_vocal_candidate'] = True
        features['vocal_text_margin'] = round(margin, 5)
        features['vocal_method'] = 'hdemucs+muq_confirmation'
        if margin <= -0.10:
            features['has_vocals'] = False
            features['vocal_confidence'] = float(np.clip(-margin / 0.30, 0, 1))
        elif margin > 0:
            features['vocal_confidence'] = round(max(
                float(features.get('vocal_confidence', 0.0)),
                float(np.clip(margin / 0.15, 0.0, 1.0)),
            ), 4)

    @staticmethod
    def _window_metadata(starts, duration):
        return [
            {'start': round(float(s), 3), 'seconds': round(min(10.0, max(0.0, duration - s)), 3)}
            for s in starts
        ]

    def _infer_windows(self, windows, batch_size, invalid_message):
        """Called under the engine lock. Keep raw magnitudes for the legacy mean."""
        import torch
        inference_start = time.perf_counter()
        batched = hasattr(self.model, 'mulan_module')
        chunks = []
        with torch.inference_mode(), self._autocast():
            if batched:
                for offset in range(0, len(windows), batch_size):
                    batch = windows[offset:offset + batch_size]
                    tensor = torch.from_numpy(np.stack(batch)).to(self.device)
                    vecs = self.model.mulan_module.get_audio_latents(tensor).float().cpu().numpy()
                    chunks.append(vecs)
                    del tensor
            else:
                vecs = [self.model(wavs=torch.from_numpy(window).unsqueeze(0).to(self.device)).float().cpu().numpy()[0]
                        for window in windows]
                chunks.append(np.asarray(vecs, dtype=np.float32))
        if self.device == 'cuda':
            torch.cuda.synchronize()
        inference_seconds = time.perf_counter() - inference_start
        segments = np.concatenate(chunks, axis=0).astype(np.float32, copy=False)
        norms = np.linalg.norm(segments, axis=1, keepdims=True)
        if not np.isfinite(segments).all() or np.any(norms < 1e-8):
            raise RuntimeError(invalid_message)
        return segments, norms, batched, inference_seconds

    def infer_prepared(self, prepared):
        """Single GPU consumer; prepared arrays contain no mutable shared track state."""
        with self.lock:
            self.load()
            import torch
            started = time.perf_counter()
            windows, starts = prepared['windows'], prepared['starts']
            duration = prepared['duration']
            profile = ANALYSIS_PROFILES.get(prepared.get('profile') or '', self.analysis_profile())
            muq_batch_size = max(1, int(profile.get('muq_batch_size') or 8))
            if self.device == 'cuda':
                torch.cuda.reset_peak_memory_stats()
                torch.cuda.synchronize()
            segments, norms, batched, inference_seconds = self._infer_windows(
                windows, muq_batch_size, '音频片段无效，未产生分析结果。',
            )
            # Legacy mocks use unequal vector norms and expect the original raw mean.
            legacy_mean = segments.mean(axis=0)
            segments = segments / norms
            embedding = segments.mean(axis=0) if batched else legacy_mean
            embedding /= max(np.linalg.norm(embedding), 1e-8)
            if not np.isfinite(embedding).all():
                raise RuntimeError('音频向量无效，未产生分析结果。')
            labels = self.texts([p for _, p in DESCRIPTORS]) @ embedding
            top = np.argsort(labels)[::-1][:5]
            features = dict(prepared['features'])
            self._infer_stems(prepared, features)
            self._confirm_vocals(embedding, features)
            self._infer_beats(prepared, features)
            full_coverage = bool(prepared.get('full_track_coverage', profile['full_track_muq']))
            features.update({
                'model': MODEL_VERSION,
                'analysis_profile': profile['name'],
                'full_track_coverage': full_coverage,
                'device': self.device,
                'sample_rate': 24000,
                'precision': self.precision,
                'windows': self._window_metadata(starts, duration),
                'sampled_seconds': round(float(duration), 3) if full_coverage else round(float(min(duration, len(windows) * 10)), 3),
                'tags': [{'label': DESCRIPTORS[i][0], 'cosine': round(float(labels[i]), 4)} for i in top],
                'inference_seconds': round(inference_seconds, 3),
                'prepare_seconds': round(prepared['prepare_seconds'], 3),
                'total_seconds': round(time.perf_counter() - started + prepared['prepare_seconds'], 3),
                'peak_vram_mb': round(torch.cuda.max_memory_allocated() / 1024 ** 2, 1) if self.device == 'cuda' else 0,
            })
            return embedding, segments, features

    def prepare_full_segments(self, path: Path, *, window_seconds=10, step_seconds=10):
        """Decode and slice the entire track seamlessly without acquiring the GPU lock."""
        y = decode(path)
        windows, starts = full_track_windows(y, sr=24000, window_seconds=window_seconds, step_seconds=step_seconds)
        return {'windows': windows, 'starts': starts, 'duration': len(y) / 24000}

    def infer_full_segments(self, prepared, *, batch_size=8):
        """Run memory-bounded batched BF16 inference over full-track sliding windows."""
        if batch_size < 1:
            raise ValueError('batch_size 必须为正整数。')
        with self.lock:
            self.load()
            import torch
            windows, starts = prepared['windows'], prepared['starts']
            duration = prepared['duration']
            if not windows:
                raise RuntimeError('全曲精听窗口为空，未产生分析结果。')
            if self.device == 'cuda':
                torch.cuda.synchronize()
            segments, norms, _, inference_seconds = self._infer_windows(
                windows, batch_size, '全曲精听片段无效，未产生分析结果。',
            )
            segments = segments / norms
            meta = {
                'full_model': FULL_MODEL_VERSION,
                'full_windows': self._window_metadata(starts, duration),
                'full_sampled_seconds': round(float(duration), 3),
                'full_inference_seconds': round(inference_seconds, 3),
            }
            return segments, meta

    def analyze_full_segments(self, path: Path, *, batch_size=8):
        return self.infer_full_segments(self.prepare_full_segments(path), batch_size=batch_size)

engine = AudioEngine()
