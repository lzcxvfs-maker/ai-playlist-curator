"""Small OpenAI-compatible HTTP client; no SDK/framework or plaintext key store."""
import ipaddress
import json
import re
from urllib.parse import urlsplit
import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator
from .config import DATA
from .secrets import read_secret, write_secret, secret_lock

DEFAULT_URL = 'https://api.deepseek.com/v1'
DEFAULT_MODEL = 'deepseek-flash'
VISION_UNSUPPORTED = '当前配置的对话模型暂不支持识图，可以在设置里切换到支持识图的模型（如 deepseek-flash）后再试。'

def local_url(url):
    host = urlsplit(url).hostname or ''
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host == 'localhost'

class ModelConfig(BaseModel):
    model_config = ConfigDict(extra='forbid')
    base_url: str = Field(min_length=8, max_length=500)
    model: str = Field(min_length=1, max_length=150)
    api_key: SecretStr = Field(default=SecretStr(''), max_length=4096)

    @field_validator('base_url')
    @classmethod
    def url_valid(cls, value):
        if re.search(r'[\x00-\x1f\x7f]', value):
            raise ValueError('Base URL 不能包含控制字符。')
        value = value.strip().rstrip('/')
        u = urlsplit(value)
        if not u.hostname or u.username or u.password or u.query or u.fragment or re.search(r'[\s<>\\]', value):
            raise ValueError('Base URL 须为不含账号、查询参数或空格的接口地址。')
        if u.scheme != 'https' and not (u.scheme == 'http' and local_url(value)):
            raise ValueError('远程接口须使用 HTTPS；本机 Ollama 可使用 HTTP。')
        if u.hostname in ('169.254.169.254', 'metadata.google.internal'):
            raise ValueError('不允许使用元数据服务地址。')
        return value

    @field_validator('model')
    @classmethod
    def model_valid(cls, value):
        if not value.strip() or re.search(r'[\x00-\x1f]', value):
            raise ValueError('请填写有效的模型名称。')
        return value.strip()

    @field_validator('api_key')
    @classmethod
    def key_valid(cls, value):
        if re.search(r'[\x00-\x20\x7f]', value.get_secret_value()):
            raise ValueError('API Key 不能包含空格或换行。')
        return value

def private_config():
    try:
        return read_secret(DATA / 'agent-config.dpapi')
    except (OSError, ValueError):
        raise HTTPException(409, '模型配置无法解密，请用原 Windows 用户打开或清除后重新配置。') from None

def config_status():
    c = private_config()
    return {'configured': bool(c), 'has_key': bool(c.get('api_key')), 'base_url': c.get('base_url', DEFAULT_URL),
            'model': c.get('model', DEFAULT_MODEL), 'mode': 'model' if c and (c.get('api_key') or local_url(c['base_url'])) else 'local'}

def save_config(request):
    with secret_lock:
        old = private_config()
        key = request.api_key.get_secret_value()
        if not key and old.get('api_key'):
            if request.base_url != old.get('base_url'):
                raise HTTPException(422, '更换 Base URL 时请重新填写对应 API Key，或先清除旧配置。')
            key = old['api_key']
        write_secret(DATA / 'agent-config.dpapi', {'base_url': request.base_url, 'model': request.model, 'api_key': key})
    return config_status()

def clear_config():
    with secret_lock:
        (DATA / 'agent-config.dpapi').unlink(missing_ok=True)
    return config_status()

def completion(config, messages, tools=None):
    has_images = any(isinstance(message.get('content'), list) and any(
        isinstance(block, dict) and block.get('type') == 'image_url'
        for block in message['content']) for message in messages)
    if any(message.get('role') != 'user' and isinstance(message.get('content'), list) and any(
            isinstance(block, dict) and block.get('type') == 'image_url'
            for block in message['content']) for message in messages):
        raise HTTPException(422, '图片只能随你发送的消息一起查看。')
    url = config['base_url'].rstrip('/')
    if not url.endswith('/chat/completions'):
        url += '/chat/completions'
    headers = {'Authorization': 'Bearer ' + config['api_key']} if config.get('api_key') else {}
    body = {'model': config['model'], 'messages': messages, 'stream': False}
    if tools:
        body.update(tools=tools, tool_choice='auto')
    try:
        with httpx.Client(timeout=httpx.Timeout(90 if has_images else 55, connect=10, write=60 if has_images else 55), trust_env=False, follow_redirects=False) as client:
            # Never forward a stored key across a redirect or echo upstream errors.
            with client.stream('POST', url, json=body, headers=headers) as response:
                status = response.status_code
                data = bytearray()
                for chunk in response.iter_bytes():
                    data.extend(chunk)
                    if len(data) > 1024 * 1024:
                        raise HTTPException(502, '模型响应过大，请缩短请求。')
        if status in (400, 404, 422) and tools:
            # JSON-only providers don't receive the native function schema.
            if messages and messages[0].get('role') == 'system' and messages[0]['content'].startswith('# TuneSeek'):
                guide = '\n本轮可用操作及参数如下，只允许其中的工具。\n' + json.dumps(tools, ensure_ascii=False)
                messages = [{**messages[0], 'content': messages[0]['content'] + guide}, *messages[1:]]
            return completion(config, messages, None)
        if status in (400, 422) and has_images:
            raise HTTPException(422, VISION_UNSUPPORTED)
        if status >= 300:
            reason = '请检查 Key 和模型访问权限' if status in (401,403) else '请检查 Base URL、模型名称、余额或服务状态'
            raise HTTPException(502, f'模型接口返回 HTTP {status}，{reason}。')
        parsed = json.loads(data)
        message = parsed['choices'][0]['message']
        if not isinstance(message, dict):
            raise ValueError()
        return message
    except httpx.TimeoutException:
        raise HTTPException(504, '模型连接超时，可重试或清除配置后使用本地指令模式。') from None
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
        raise HTTPException(502, '模型接口无法连接或响应不符合 Chat Completions 格式。') from None

def test_connection():
    c = private_config()
    if not c or not (c.get('api_key') or local_url(c['base_url'])):
        return {'ok': False, 'message': '当前使用本地指令模式；保存有效 API Key 后可测试外部模型。'}
    completion(c, [{'role': 'user', 'content': 'Reply with OK.'}])
    return {'ok': True, 'message': '模型连接成功，Chat Completions 已返回有效响应。工具能力将在对话时检查，必要时使用 JSON 动作。'}
