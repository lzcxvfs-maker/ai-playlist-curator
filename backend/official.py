"""The installed ncm-cli 0.1.7's own config commands, in a locked-down home."""
import json
import os
import re
import shutil
import subprocess
import threading
from urllib.parse import urlsplit
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator
from .config import ROOT, DATA
from .secrets import protect_directory, read_secret, write_secret

lock = threading.RLock()

class OfficialConfig(BaseModel):
    model_config = ConfigDict(extra='forbid')
    app_id: str = Field(pattern=r'^[A-Za-z0-9_-]{1,128}$')
    private_key: SecretStr = Field(min_length=100, max_length=16000)

    @field_validator('private_key')
    @classmethod
    def pem(cls, value):
        text = value.get_secret_value().strip().replace('\r\n', '\n')
        if not re.fullmatch(r'-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----\n[A-Za-z0-9+/=\n]+\n-----END \1-----', text):
            raise ValueError('请粘贴完整未加密 RSA PEM 私钥，包含 BEGIN/END 行及真实换行。')
        return SecretStr(text + '\n')

def home():
    return DATA / 'official-cli-home'

def environment():
    profile = home()
    env = dict(os.environ)
    env.update(USERPROFILE=str(profile), HOME=str(profile), APPDATA=str(profile/'AppData'/'Roaming'), LOCALAPPDATA=str(profile/'AppData'/'Local'), XDG_CONFIG_HOME=str(profile/'.config'), NO_COLOR='1')
    return env

def run_cli(args, value=None, timeout=25):
    node = shutil.which('node')
    if not node or not (ROOT/'node_modules/@music163/ncm-cli/dist/index.js').exists():
        raise HTTPException(503, '官方 CLI 或 Node.js 未安装，请运行 setup.bat。')
    try:
        proc = subprocess.run([node, str(ROOT/'bridge/official-runner.cjs'), *args],
            input=json.dumps({'value': value}).encode('utf-8'), capture_output=True, timeout=timeout,
            env=environment(), cwd=ROOT, creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        return proc.returncode, (proc.stdout + proc.stderr).decode('utf-8', errors='replace')
    except subprocess.TimeoutExpired:
        raise HTTPException(504, '官方 CLI 响应超时，请检查网络后重试。配置状态不代表平台权限已验证。') from None

def config_status():
    with lock:
        try:
            c = read_secret(home()/'web-config.dpapi')
        except (OSError, ValueError):
            raise HTTPException(409, '官方凭据无法解密，请用原 Windows 用户打开或清除后重填。') from None
        app_id = c.get('app_id', '')
        return {'configured': bool(c), 'app_id_masked': ('•' * max(4, len(app_id)-4) + app_id[-4:]) if len(app_id)>4 else '••••' if app_id else '',
                'has_private_key': bool(c.get('private_key')), 'installed': (ROOT/'node_modules/@music163/ncm-cli/dist/index.js').exists(), 'version': '0.1.7'}

def save_config(request):
    with lock:
        code, _ = run_cli(['validate'], request.private_key.get_secret_value())
        if code:
            raise HTTPException(422, '私钥无法解析：需要至少 2048 位、未加密的 RSA PEM 私钥。')
        protect_directory(home())
        # Keep an in-memory transaction of encrypted state; a failed second CLI
        # command must not pair a new AppID with the previous user's private key.
        paths=[home()/p for p in ['web-config.dpapi','.config/ncm-cli/credentials.enc.json',
            '.config/ncm-cli/tokens.enc.json','.netease_mcp_device.json','.config/ncm-cli/config.json']]
        previous={p:p.read_bytes() if p.exists() else None for p in paths}
        try:
            # CLI stdout may echo the supplied value. Discard it unconditionally.
            for key, value in [('appId', request.app_id), ('privateKey', request.private_key.get_secret_value())]:
                code, _ = run_cli(['config','set',key], value)
                if code:
                    raise HTTPException(502, '官方 CLI 未能保存凭据，请检查文件权限后重试。')
            write_secret(home()/'web-config.dpapi', {'app_id': request.app_id, 'private_key': request.private_key.get_secret_value()})
        except Exception:
            for path, content in previous.items():
                if content is None:
                    path.unlink(missing_ok=True)
                else:
                    temporary=path.with_suffix('.rollback')
                    try:
                        temporary.write_bytes(content)
                        os.replace(temporary,path)
                    finally:
                        temporary.unlink(missing_ok=True)
            raise
    return config_status()

def clear_config():
    with lock:
        # Fixed files only; keep upstream logs/cache and never touch a global home.
        for relative in ['web-config.dpapi', 'web-config.tmp', '.config/ncm-cli/credentials.enc.json',
                         '.config/ncm-cli/credentials.enc.json.tmp', '.config/ncm-cli/tokens.enc.json',
                         '.config/ncm-cli/tokens.enc.json.tmp', '.netease_mcp_device.json', '.netease_mcp_device.json.tmp']:
            (home()/relative).unlink(missing_ok=True)
        legacy = home()/'.config/ncm-cli/config.json'
        if legacy.exists():
            c = json.loads(legacy.read_text(encoding='utf-8'))
            for key in ['appId','privateKey']:
                c.pop(key, None)
            legacy.write_text(json.dumps(c), encoding='utf-8')
    return config_status()

def json_output(output):
    # CLI may emit diagnostics before the JSON; never return its raw output.
    decoder = json.JSONDecoder()
    for m in re.finditer(r'\{', output):
        try:
            obj, _ = decoder.raw_decode(output[m.start():])
            if isinstance(obj, dict) and 'success' in obj:
                return obj
        except ValueError:
            pass
    return {}

def diagnostic(login=False):
    with lock:
        status = config_status()
        if not status['configured']:
            return {**status, 'connected': False, 'message': '尚未配置 AppID / PrivateKey（API key 未设置）。请在卡片内粘贴并保存官方 API 凭据。'}
        code, output = run_cli(['login', '--background' if login else '--check', '--output', 'json'])
        result = json_output(output)
        # User/account data and upstream diagnostics can contain tokens. Expose
        # only an allowlisted state and auth URLs, never the raw object/message.
        links = {}
        for key in ['qrCodeUrl', 'clickableUrl']:
            url = result.get(key, '')
            u = urlsplit(url) if isinstance(url, str) else urlsplit('')
            if u.scheme == 'https' and u.hostname and (u.hostname == 'music.163.com' or u.hostname.endswith('.music.163.com') or u.hostname.endswith('.music.126.net')):
                links[key] = url
        connected = result.get('success') is True and not links and not login and code == 0
        if links:
            message = '请打开官方登录链接，或用网易云 App 扫描二维码并确认。完成后点击检查并测试官方 CLI。'
        elif connected:
            message = '官方 CLI 登录有效。账号能力仍取决于开放平台授权；应用曲库与同步目前使用独立的 Enhanced 连接。'
        elif re.search(r'非法appId|appId.*无效|签名|private.?key|decrypt', output, re.I):
            message = '官方平台未接受 AppID 或私钥签名，请核对配对凭据和开放平台权限。'
        elif '未登录' in output:
            message = '凭据已保存，官方账号尚未登录。点击「获取官方登录入口」完成手机授权。'
        else:
            message = '官方 CLI 未能确认登录，请核对凭据、网络和授权；可重试获取登录入口。'
        return {**status, 'connected': connected, 'message': message, **links}
