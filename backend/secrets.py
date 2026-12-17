"""Current Windows user's DPAPI; tokens never returned through browser APIs."""
import ctypes
import json
import os
import subprocess
import threading
from ctypes import wintypes
from .config import DATA

secret_lock = threading.RLock()

def protect_directory(path):
    """Credentials inherit only the current user's ACL, not the workspace ACL."""
    path.mkdir(parents=True, exist_ok=True)
    if os.name == 'nt':
        flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
        sid = subprocess.run(['whoami', '/user', '/fo', 'csv', '/nh'], capture_output=True, check=True, creationflags=flags).stdout.decode(errors='replace').strip().split(',')[-1].strip('"')
        subprocess.run(['icacls', str(path), '/inheritance:r', '/grant:r', f'*{sid}:(OI)(CI)F'], capture_output=True, check=True, creationflags=flags)
    else:
        path.chmod(0o700)

def write_secret(path, value):
    with secret_lock:
        payload = _crypt(json.dumps(value, ensure_ascii=False).encode('utf-8'))
        temp = path.with_suffix('.tmp')
        try:
            temp.write_bytes(payload)
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)

def read_secret(path):
    with secret_lock:
        if not path.exists():
            return {}
        return json.loads(_crypt(path.read_bytes(), True).decode('utf-8'))

class Blob(ctypes.Structure):
    _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_ubyte))]

def _crypt(value: bytes, decrypt=False):
    buffer = ctypes.create_string_buffer(value)
    source = Blob(len(value), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
    out = Blob()
    if decrypt:
        ok = ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(source), None, None, None, None, 0x1, ctypes.byref(out))
    else:
        ok = ctypes.windll.crypt32.CryptProtectData(ctypes.byref(source), 'Tingxu account', None, None, None, 0x1, ctypes.byref(out))
    if not ok:
        raise OSError('Windows 用户凭据加密失败')
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        ctypes.windll.kernel32.LocalFree(out.data)

def save_cookie(value):
    with secret_lock:
        path = DATA / 'netease.dpapi'
        payload = _crypt(value.encode('utf-8'))
        temp = path.with_suffix('.tmp')
        try:
            temp.write_bytes(payload)
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)

def read_cookie():
    with secret_lock:
        path = DATA / 'netease.dpapi'
        if not path.exists():
            return ''
        return _crypt(path.read_bytes(), True).decode('utf-8')

def clear_cookie():
    with secret_lock:
        path = DATA / 'netease.dpapi'
        if path.exists():
            path.unlink()
