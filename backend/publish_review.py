"""Short-lived, single-use checks for the local NetEase publish dialog."""
import hashlib
import json
import secrets
import threading
import time

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from . import db, platform, sessions
from .schemas import PublishRequest


class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    # A new selection can be reviewed without creating a local playlist.
    playlist_id: str | None = Field(default=None, min_length=1, max_length=64)
    name: str = Field(default='', max_length=100)
    track_ids: list[str] = Field(default_factory=list, max_length=2000)
    reference_ids: list[str] = Field(default_factory=list, max_length=2000)
    private: StrictBool = True


class ConfirmedPublish(PublishRequest):
    model_config = ConfigDict(extra='forbid')
    confirm: StrictBool = False
    private: StrictBool = True
    review_token: str = Field(default='', max_length=128)


_tickets: dict[str, tuple[float, str, str | None]] = {}
_lock = threading.Lock()
TTL_SECONDS = 300
CHANGED = '账号、歌单或曲目已变更，请重新核对后再确认。'


def valid_id(value):
    text = str(value)
    return 1 <= len(text) <= 20 and text.isascii() and text.isdecimal() and int(text) > 0


def publishing_account():
    epoch = platform.current_auth_epoch()
    cookie = platform.read_cookie()
    user = platform.account()
    if not user.get('connected') or not valid_id(user.get('uid')):
        raise HTTPException(401, '请先在设置中连接网易云账号，再核对发布内容。')
    check_account(epoch, cookie)
    return user, epoch, cookie


def check_account(epoch, cookie):
    if platform.current_auth_epoch() != epoch or platform.read_cookie() != cookie:
        raise HTTPException(409, CHANGED)


def selected_tracks(ids, reference_ids):
    # Read one consistent set of local mappings, including historical playlists.
    by_id = {}
    with db.connection() as conn:
        conn.execute('BEGIN')
        for start in range(0, len(ids), 500):
            batch = ids[start:start + 500]
            placeholders = ','.join('?' for _ in batch)
            rows = conn.execute(
                f'SELECT id,title,artist,platform_id,error FROM tracks WHERE id IN ({placeholders})', batch)
            by_id.update((r['id'], dict(r)) for r in rows)
    if any(tid not in by_id for tid in ids):
        raise HTTPException(409, '部分歌曲已移除，请重新选择并核对。')
    refs = set(reference_ids)
    tracks = [
        {'id': tid, 'platform_id': str(by_id[tid]['platform_id'] or ''),
         'title': by_id[tid]['title'], 'artist': by_id[tid]['artist'] or '', 'reference': tid in refs}
        for tid in ids if not sessions.restriction(by_id[tid], set())
    ]
    if not tracks:
        raise HTTPException(422, '这份歌单暂时没有可同步的歌曲，请重新挑选后再创建。')
    if any(not valid_id(t['platform_id']) for t in tracks):
        raise HTTPException(422, '部分歌曲尚未关联网易云版本，请先匹配后再核对。')
    return tracks


def remote_playlist(target, uid, cookie):
    detail = platform.call('playlist_detail', {'id': target}, authenticated=True,
                           cookie_override=cookie).get('playlist') or {}
    if not isinstance(detail, dict) or not isinstance(detail.get('creator'), dict):
        raise HTTPException(409, '暂时无法核实网易云歌单的创建者，请稍后重试。')
    if str(detail['creator'].get('userId')) != str(uid):
        raise HTTPException(403, '当前账号不是此歌单的创建者，不能写入。')
    members = detail.get('trackIds')
    if (not valid_id(target) or str(detail.get('id')) != str(target)
            or not isinstance(detail.get('name'), str) or not detail['name'].strip()
            or str(detail.get('privacy')) not in ('0', '10') or not isinstance(members, list)
            or any(not isinstance(t, dict) or not valid_id(t.get('id')) for t in members)):
        raise HTTPException(409, '暂时无法核实网易云歌单、可见范围或已有曲目，请稍后重试。')
    return detail['name'], str(detail['privacy']) == '10', {str(t['id']) for t in members}


def snapshot(user, epoch, cookie, name, tracks, private, target):
    remote_name, present = None, set()
    if target:
        remote_name, private, present = remote_playlist(target, user['uid'], cookie)
    check_account(epoch, cookie)
    return {
        'uid': str(user['uid']), 'nickname': user.get('nickname') or '', 'epoch': epoch,
        'name': name, 'private': private, 'target': target, 'remote_name': remote_name,
        'tracks': [{**t, 'present': t['platform_id'] in present} for t in tracks],
    }


def _digest(review, cookie):
    # Bind the session even if another process changed it without bumping our epoch.
    data = json.dumps([review, cookie], sort_keys=True, ensure_ascii=False).encode()
    return hashlib.sha256(data).hexdigest()


def issue(review, playlist_id, cookie):
    # Store only a digest. Closing the dialog or restarting never grants a write.
    now = time.monotonic()
    token = secrets.token_urlsafe(32)
    with _lock:
        for key in [key for key, value in _tickets.items() if value[0] <= now]:
            del _tickets[key]
        if len(_tickets) >= 128:
            del _tickets[next(iter(_tickets))]
        _tickets[token] = (now + TTL_SECONDS, _digest(review, cookie), playlist_id)
    return {**review, 'review_token': token, 'expires_in': TTL_SECONDS}


def consume(token, playlist_id):
    with _lock:
        ticket = _tickets.pop(token, None)
    if not ticket or ticket[0] <= time.monotonic():
        raise HTTPException(409, '本次核对已失效，请重新核对并确认。')
    if ticket[2] and ticket[2] != playlist_id:
        raise HTTPException(409, CHANGED)
    return ticket


def verify(ticket, review, private, cookie):
    # A slow account or remote read may outlive the remaining review window.
    if ticket[0] <= time.monotonic():
        raise HTTPException(409, '本次核对已失效，请重新核对并确认。')
    if review['private'] != private or _digest(review, cookie) != ticket[1]:
        raise HTTPException(409, CHANGED)
