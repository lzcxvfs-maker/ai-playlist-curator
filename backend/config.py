import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get('CURATOR_DATA_DIR', ROOT / 'data')).resolve()
MODELS = ROOT / 'models'
CHAT_IMAGE_MAX_BYTES = 10 * 1024 * 1024
CHAT_IMAGE_MAX_EDGE = 1280
CHAT_IMAGE_MAX_PIXELS = 40_000_000
for folder in [DATA, DATA / 'audio', DATA / 'covers', DATA / 'features', DATA / 'themes', ROOT / 'logs', ROOT / '.cache']:
    folder.mkdir(parents=True, exist_ok=True)
os.environ.setdefault('HF_HOME', str(ROOT / '.cache' / 'huggingface'))
os.environ.setdefault('TORCH_HOME', str(ROOT / '.cache' / 'torch'))
os.environ.setdefault('NUMBA_CACHE_DIR', str(ROOT / '.cache' / 'numba'))
os.environ.setdefault('HF_HUB_DISABLE_TELEMETRY', '1')
os.environ.setdefault('HF_HUB_OFFLINE', '1')
os.environ.setdefault('TRANSFORMERS_OFFLINE', '1')
os.environ.setdefault('TOKENIZERS_PARALLELISM', 'false')
_bridge_port = (
    os.environ.get('CURATOR_BRIDGE_PORT')
    or os.environ.get('TUNESEEK_BRIDGE_PORT')
    or os.environ.get('BRIDGE_PORT')
    or ''
).strip()
_default_bridge = f'http://127.0.0.1:{_bridge_port}' if _bridge_port else 'http://127.0.0.1:8766'
BRIDGE = (os.environ.get('CURATOR_BRIDGE_URL') or _default_bridge).rstrip('/')
