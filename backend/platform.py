import hashlib
import random
import math
import time
import os
import sqlite3
import threading
import tempfile
from pathlib import Path
from urllib.parse import urlparse
import httpx
from fastapi import HTTPException
from .config import BRIDGE, DATA
from .secrets import read_cookie, save_cookie as _secrets_save_cookie, clear_cookie as _secrets_clear_cookie, secret_lock
from . import db
from .audio import MAX_BYTES, content_hash, probe

ACTIVE_ACCOUNT_SETTING_KEY = 'netease_active_account'

_download_locks_guard = threading.Lock()
_download_locks = {}
_search_lock = threading.Lock()
_search_cache = {}
_last_search_at = 0.0
SEARCH_CACHE_TTL = 30.0
SEARCH_MIN_INTERVAL = 0.35
_playlist_tracks_lock = threading.Lock()
_playlist_tracks_cache = {}
PLAYLIST_TRACKS_CACHE_TTL = 30.0
_auth_epoch_lock = threading.RLock()
_auth_epoch = 0


def current_auth_epoch() -> int:
    with _auth_epoch_lock:
        return _auth_epoch


def _bump_auth_epoch() -> int:
    global _auth_epoch
    with _auth_epoch_lock:
        _auth_epoch += 1
        return _auth_epoch


def _cookie_digest(cookie: str | None) -> str:
    return hashlib.sha256((cookie or '').encode('utf-8')).hexdigest()


def format_account_key(uid) -> str:
    return f'uid:{uid}'


def record_active_account(uid, cookie: str | None = None) -> str:
    """Bind the verified NetEase account UID to the current cookie hash."""
    account_key = format_account_key(uid)
    active_cookie = read_cookie() if cookie is None else cookie
    payload = {
        'uid': str(uid),
        'account_key': account_key,
        'cookie_hash': _cookie_digest(active_cookie),
        'updated_at': db.utc_now_iso(),
    }
    try:
        db.set_setting(ACTIVE_ACCOUNT_SETTING_KEY, payload)
    except sqlite3.OperationalError:
        pass
    return account_key


def clear_active_account() -> None:
    with _auth_epoch_lock:
        try:
            with db.connection() as conn:
                deleted = conn.execute('DELETE FROM settings WHERE key=?', (ACTIVE_ACCOUNT_SETTING_KEY,)).rowcount
        except sqlite3.OperationalError:
            return
        if deleted:
            _bump_auth_epoch()


def clear_active_account_if_unchanged(expected_epoch: int, expected_cookie: str) -> bool:
    """Revoke under both locks and report whether the request still matched the session."""
    with secret_lock, _auth_epoch_lock:
        if _auth_epoch != expected_epoch:
            return False
        try:
            if read_cookie() != expected_cookie:
                return False
        except OSError:
            return False
        clear_active_account()
        return True


def get_verified_local_account_key() -> str | None:
    """Return the verified local account_key only if a cookie exists and matches the recorded hash."""
    try:
        cookie = read_cookie()
    except OSError:
        return None
    if not cookie:
        return None
    try:
        meta = db.setting(ACTIVE_ACCOUNT_SETTING_KEY)
    except sqlite3.OperationalError:
        return None
    if not isinstance(meta, dict):
        return None
    uid = meta.get('uid')
    cookie_hash = meta.get('cookie_hash')
    if uid is None or not str(uid).strip() or cookie_hash != _cookie_digest(cookie):
        return None
    return format_account_key(uid)


def save_cookie(value: str):
    with secret_lock:
        clear_active_account()
        clear_playlist_tracks_cache()
        _secrets_save_cookie(value)
        _bump_auth_epoch()


def clear_cookie():
    with secret_lock:
        clear_active_account()
        clear_playlist_tracks_cache()
        _secrets_clear_cookie()
        _bump_auth_epoch()


def clear_track_errors():
    from .library import mutation_lock
    with mutation_lock, db.connection() as conn:
        conn.execute("UPDATE tracks SET error=NULL WHERE source='netease' AND error IS NOT NULL")

def call(method, params=None, authenticated=False, cookie_override=None):
    cookie = read_cookie() if cookie_override is None else cookie_override
    if authenticated and not cookie:
        raise HTTPException(401, '请先在「设置与连接」中扫描网易云二维码并确认登录。')
    token = DATA / 'bridge-token'
    try:
        with httpx.Client(timeout=45, trust_env=False) as client:
            r = client.post(f'{BRIDGE}/{method}', json={**(params or {}), 'cookie': cookie}, headers={'X-Bridge-Token': token.read_text().strip()})
        result = r.json()
    except (httpx.HTTPError, OSError, ValueError) as exc:
        raise HTTPException(503, '网易云连接服务不可用，请使用 start.bat 启动完整应用。') from exc
    if not isinstance(result, dict):
        raise HTTPException(502, '网易云返回数据格式异常（非对象），已保留原缓存。')
    code = result.get('code', 200)
    if r.status_code == 503 and result.get('error') == 'SDK_INIT_INCOMPLETE':
        raise HTTPException(503, result['message'])
    if code == -460:
        raise HTTPException(503, '网易云网络风控暂时拒绝音频请求（-460）。请稍后使用本人账号复核，或导入已获授权的本地音频。')
    if r.status_code >= 400 or code not in (200, 800, 801, 802, 803):
        message = result.get('message') or result.get('msg') or f'平台返回状态 {code}'
        raise HTTPException(401 if code in (301, 302, 401) else 502, f'网易云：{message}（{code}）。请检查登录、账号权限或稍后重试。')
    return result

def _check_account_with_cookie(snapshot: str, *, allow_persist: bool) -> dict:
    start_epoch = current_auth_epoch()
    if not snapshot:
        if allow_persist:
            clear_active_account_if_unchanged(start_epoch, snapshot)
        return {'connected': False, 'message': '未登录；本地音乐分析可独立使用。'}
    try:
        result = call('login_status', cookie_override=snapshot)
    except HTTPException as exc:
        if allow_persist and exc.status_code == 401:
            clear_active_account_if_unchanged(start_epoch, snapshot)
        raise
    if not isinstance(result, dict):
        raise HTTPException(502, '网易云账号状态返回格式异常。')
    data_obj = result.get('data')
    profile = (data_obj.get('profile') if isinstance(data_obj, dict) else None) or result.get('profile')
    if not isinstance(profile, dict) or profile.get('userId') is None:
        if allow_persist and not clear_active_account_if_unchanged(start_epoch, snapshot):
            return {'connected': False, 'stale_epoch': True, 'message': '登录状态已变更，请重新验证。'}
        return {'connected': False, 'message': '登录已过期，请重新扫码。'}
    if allow_persist:
        with secret_lock, _auth_epoch_lock:
            if start_epoch != _auth_epoch:
                return {'connected': False, 'stale_epoch': True, 'message': '登录状态已变更，请重新验证。'}
            try:
                if read_cookie() == snapshot:
                    record_active_account(profile['userId'], snapshot)
            except OSError:
                pass
    return {'connected': True, 'uid': profile['userId'], 'nickname': profile.get('nickname'), 'avatar': profile.get('avatarUrl')}


def verify_account(cookie: str | None = None):
    """Verify NetEase account against an explicit cookie snapshot without re-reading a changed disk cookie."""
    snapshot = read_cookie() if cookie is None else cookie
    return _check_account_with_cookie(snapshot, allow_persist=True)


def account(cookie_override=None):
    snapshot = read_cookie() if cookie_override is None else cookie_override
    return _check_account_with_cookie(snapshot, allow_persist=(cookie_override is None))


_ORIGINAL_ACCOUNT = account
_ORIGINAL_VERIFY_ACCOUNT = verify_account


def _commit_verified_cookie(start_epoch: int, cookie: str, uid) -> bool:
    with secret_lock, _auth_epoch_lock:
        if start_epoch != _auth_epoch:
            return False
        save_cookie(cookie)
        record_active_account(uid, cookie)
        _bump_auth_epoch()
    clear_track_errors()
    return True


def connect_cookie(cookie):
    cookie = cookie.strip()
    if '\n' in cookie or '\r' in cookie or 'MUSIC_U=' not in cookie:
        raise HTTPException(422, '请输入本人已登录网易云网页的 Cookie，须包含 MUSIC_U。')
    start_epoch = current_auth_epoch()
    user = account(cookie_override=cookie)
    if not user.get('connected') or user.get('uid') is None:
        raise HTTPException(401, 'Cookie 无效或已过期，请重新扫码或复制本人登录后的 Cookie。')
    if not _commit_verified_cookie(start_epoch, cookie, user['uid']):
        raise HTTPException(409, '登录状态已变更，请重新验证。')
    return user

def capabilities():
    """Probe reads only; never create a playlist to test a permission."""
    checks = []
    try:
        user = account()
        checks.append({'name': '账号登录', 'status': 'passed' if user['connected'] else 'authorization_required', 'message': user.get('message', '登录有效')})
    except HTTPException as exc:
        user = {'connected': False}
        checks.append({'name': '账号登录', 'status': 'unavailable', 'message': exc.detail})
    for name, method, params in [('公开搜索', 'cloudsearch', {'keywords': '莫扎特', 'type': 1, 'limit': 1}),
                                 ('歌曲详情', 'song_detail', {'ids': '1901371647'})]:
        try:
            result = call(method, params)
            checks.append({'name': name, 'status': 'passed', 'message': f'平台响应 {result.get("code", 200)}'})
        except HTTPException as exc:
            checks.append({'name': name, 'status': 'unavailable', 'message': exc.detail})
    if user.get('connected'):
        for name, method in [('读取收藏', 'likelist'), ('读取歌单', 'user_playlist')]:
            try:
                call(method, {'uid': user['uid'], 'limit': 1}, authenticated=True)
                checks.append({'name': name, 'status': 'passed', 'message': '账号读取权限有效'})
            except HTTPException as exc:
                checks.append({'name': name, 'status': 'unavailable', 'message': exc.detail})
    else:
        checks.extend({'name': name, 'status': 'authorization_required', 'message': '连接账号后可验证'} for name in ['读取收藏', '读取歌单'])
    checks.append({'name': '创建与批量加歌', 'status': 'confirmation_required' if user.get('connected') else 'authorization_required',
                   'message': '在歌单确认页执行真实写入并回读验证；诊断不会创建测试歌单'})
    return {'checks': checks}

def qr_create():
    key_result = call('login_qr_key')
    key = key_result.get('data', {}).get('unikey')
    if not key:
        raise HTTPException(502, '平台未返回登录二维码 key。')
    result = call('login_qr_create', {'key': key, 'qrimg': True})
    return {'key': key, **result.get('data', {})}

def qr_check(key):
    start_epoch = current_auth_epoch()
    result = call('login_qr_check', {'key': key})
    if result.get('code') == 803:
        cookie = result.get('cookie')
        if not cookie:
            raise HTTPException(502, '授权已返回，但平台未提供登录凭据，请重试。')
        try:
            user = account(cookie_override=cookie)
        except HTTPException:
            pass
        else:
            if user.get('connected') and user.get('uid') is not None:
                _commit_verified_cookie(start_epoch, cookie, user['uid'])
    return {'code': result.get('code'), 'message': result.get('message', '')}

def normalize_song(song):
    if not isinstance(song, dict) or song.get('id') is None or isinstance(song.get('id'), (dict, list, bool)):
        raise HTTPException(502, '网易云返回歌曲数据格式异常。')
    raw_artists = song.get('ar') if song.get('ar') is not None else song.get('artists')
    artists = raw_artists if isinstance(raw_artists, list) else []
    artist_names = [
        str(a.get('name')).strip()
        for a in artists
        if isinstance(a, dict) and a.get('name') is not None and str(a.get('name')).strip()
    ]
    raw_album = song.get('al') if song.get('al') is not None else song.get('album')
    album = raw_album if isinstance(raw_album, dict) else {}
    raw_title = song.get('name')
    if isinstance(raw_title, str) and raw_title.strip():
        title = raw_title.strip()
    elif isinstance(raw_title, (int, float)) and not isinstance(raw_title, bool):
        title = str(raw_title)
    else:
        title = '未知歌曲'
    raw_dur = song.get('dt') if song.get('dt') is not None else song.get('duration')
    try:
        dur_ms = float(raw_dur) if raw_dur is not None and not isinstance(raw_dur, bool) else 0.0
        if not math.isfinite(dur_ms) or dur_ms < 0.0 or dur_ms > 1e12:
            dur_ms = 0.0
    except (TypeError, ValueError):
        dur_ms = 0.0
    album_name = album.get('name')
    cover_url = album.get('picUrl')
    return {
        'platform_id': str(song['id']),
        'title': title,
        'artist': ' / '.join(artist_names),
        'album': str(album_name) if isinstance(album_name, (str, int, float)) and not isinstance(album_name, bool) else '',
        'cover': str(cover_url) if isinstance(cover_url, str) else '',
        'duration': dur_ms / 1000.0,
    }


def normalize_search_song(song):
    item = normalize_song(song)
    privilege = song.get('privilege') if isinstance(song.get('privilege'), dict) else {}
    raw_fee = song.get('fee') if song.get('fee') is not None else privilege.get('fee')
    fee = int(raw_fee) if isinstance(raw_fee, (int, float)) and not isinstance(raw_fee, bool) or (isinstance(raw_fee, str) and raw_fee.isdigit()) else None
    st = privilege.get('st')
    pl = privilege.get('pl')
    if fee is not None:
        item['fee'] = fee
    if st is not None and int(st) < 0:
        item['playable'] = False
        item['playability_hint'] = '暂无版权或已下架'
    elif pl is not None and int(pl) == 0:
        item['playable'] = False
        item['playability_hint'] = 'VIP 专享或受限，仅可试听片段' if fee == 1 else '暂不可完整播放'
    elif fee == 1:
        item['playable'] = False
        item['playability_hint'] = 'VIP 专享（可能仅限试听片段）'
    elif fee == 4:
        item['playable'] = False
        item['playability_hint'] = '付费专辑歌曲（需购买后播放）'
    elif fee in (0, 8):
        item['playable'] = True
        item['playability_hint'] = '可完整试听'
    return item


def clear_search_cache():
    global _last_search_at
    with _search_lock:
        _search_cache.clear()
        _last_search_at = 0.0


def clear_playlist_tracks_cache():
    with _playlist_tracks_lock:
        _playlist_tracks_cache.clear()


def playlist_tracks_preview(playlist_id: str, limit: int = 5):
    bounded = max(1, min(20, int(limit)))
    key = (str(playlist_id), bounded)
    with _playlist_tracks_lock:
        now = time.monotonic()
        cached = _playlist_tracks_cache.get(key)
        if cached is not None:
            cached_at, songs, cached_call = cached
            if now - cached_at < PLAYLIST_TRACKS_CACHE_TTL and cached_call is call:
                return {'playlist_id': str(playlist_id), 'songs': [dict(s) for s in songs]}
            _playlist_tracks_cache.pop(key, None)
    raw = call('playlist_track_all', {'id': str(playlist_id), 'limit': bounded, 'offset': 0}, authenticated=True)
    songs = []
    for song in (raw.get('songs', []) if isinstance(raw, dict) else [])[:bounded]:
        item = normalize_search_song(song)
        item['id'] = item['platform_id']
        songs.append(item)
    with _playlist_tracks_lock:
        now = time.monotonic()
        expired = [k for k, (ts, _, _) in _playlist_tracks_cache.items() if now - ts >= PLAYLIST_TRACKS_CACHE_TTL]
        for k in expired:
            _playlist_tracks_cache.pop(k, None)
        _playlist_tracks_cache[key] = (now, songs, call)
    return {'playlist_id': str(playlist_id), 'songs': [dict(s) for s in songs]}


def search_songs(keyword: str, limit: int = 6, offset: int = 0):
    global _last_search_at
    clean_keyword = keyword.strip()
    key = (clean_keyword.casefold(), limit) if offset == 0 else (clean_keyword.casefold(), limit, offset)
    with _search_lock:
        now = time.monotonic()
        cached = _search_cache.get(key)
        if cached is not None:
            cached_at, payload, cached_call = cached
            if now - cached_at < SEARCH_CACHE_TTL and cached_call is call:
                return {'songs': [dict(s) for s in payload['songs']], 'total': payload['total']}
            _search_cache.pop(key, None)
        wait = SEARCH_MIN_INTERVAL - (now - _last_search_at)
        if wait > 0:
            time.sleep(wait)
        _last_search_at = time.monotonic()
        raw = call('cloudsearch', {'keywords': clean_keyword, 'type': 1, 'limit': limit, 'offset': offset})
        result = raw.get('result', {}) if isinstance(raw, dict) else {}
        songs = [normalize_search_song(s) for s in result.get('songs', [])[:limit]]
        payload = {'songs': songs, 'total': result.get('songCount', 0)}
        expired = [k for k, (ts, _, _) in _search_cache.items() if time.monotonic() - ts >= SEARCH_CACHE_TTL]
        for k in expired:
            _search_cache.pop(k, None)
        _search_cache[key] = (time.monotonic(), payload, call)
        return {'songs': [dict(s) for s in songs], 'total': payload['total']}

def import_collection(ids: list[str], sample_count: int | None = None) -> dict:
    """Sample the entire source before applying the per-import size limit."""
    total = len(ids)
    sampled = sample_count is not None and total > sample_count
    selected = random.sample(ids, sample_count) if sampled else ids
    return {
        'tracks': import_ids(selected[:2000]),
        'total': total,
        'truncated': total > 2000 and not sampled,
        'sampled': sampled,
    }


def import_ids(ids):
    songs = []
    for start in range(0, len(ids), 200):
        songs.extend(call('song_detail', {'ids': ','.join(ids[start:start+200])}).get('songs', []))
    imported = []
    with db.connection() as conn:
        for song in songs:
            item = normalize_song(song)
            old = conn.execute("SELECT * FROM tracks WHERE source='netease' AND platform_id=?", (item['platform_id'],)).fetchone()
            if old:
                conn.execute('UPDATE tracks SET error=NULL WHERE id=?', (old['id'],))
                imported.append(db.track_dict(conn.execute('SELECT * FROM tracks WHERE id=?', (old['id'],)).fetchone()))
                continue
            track_id = db.uid()
            conn.execute('INSERT INTO tracks(id,title,artist,album,source,platform_id,duration,cover,added) VALUES(?,?,?,?,?,?,?,?,?)', (track_id, item['title'], item['artist'], item['album'], 'netease', item['platform_id'], item['duration'], item['cover'], time.time()))
            imported.append(db.track_dict(conn.execute('SELECT * FROM tracks WHERE id=?', (track_id,)).fetchone()))
    return imported


def _is_valid_scalar_text(value) -> bool:
    return isinstance(value, (str, int, float)) and not isinstance(value, bool)


def fetch_daily_recommendations(cookie: str | None = None):
    """Fetch and strictly validate NetEase daily songs without touching SQLite or holding mutation_lock."""
    raw = call('recommend_songs', authenticated=True, cookie_override=cookie)
    if not isinstance(raw, dict):
        raise HTTPException(502, '网易云每日推荐返回结构异常，已保留原缓存。')
    data = raw.get('data')
    songs = None
    if isinstance(data, dict) and 'dailySongs' in data:
        if not isinstance(data['dailySongs'], list):
            raise HTTPException(502, '网易云每日推荐返回格式异常（dailySongs 不是列表），已保留原缓存。')
        songs = data['dailySongs']
    elif 'recommend' in raw:
        if not isinstance(raw['recommend'], list):
            raise HTTPException(502, '网易云每日推荐返回格式异常（recommend 不是列表），已保留原缓存。')
        songs = raw['recommend']
    else:
        raise HTTPException(502, '网易云每日推荐返回结构异常，缺少歌曲列表，已保留原缓存。')

    reason_by_pid: dict[str, str] = {}
    raw_reasons = data.get('recommendReasons') if isinstance(data, dict) else None
    if isinstance(raw_reasons, list):
        for entry in raw_reasons:
            if isinstance(entry, dict) and entry.get('songId') is not None:
                text = str(entry.get('reason') or entry.get('recommendReason') or '').strip()
                if text:
                    reason_by_pid[str(entry['songId'])] = text

    normalized: list[dict] = []
    seen_pids: set[str] = set()
    for song in songs:
        if not isinstance(song, dict) or song.get('id') is None or isinstance(song.get('id'), (dict, list, bool)):
            raise HTTPException(502, '网易云每日推荐曲目结构异常，已保留原缓存。')
        if 'name' in song and song['name'] is not None and not _is_valid_scalar_text(song['name']):
            raise HTTPException(502, '网易云每日推荐曲目标题格式异常，已保留原缓存。')
        for artist_key in ('ar', 'artists'):
            if artist_key in song and song[artist_key] is not None:
                artist_list = song[artist_key]
                if not isinstance(artist_list, list):
                    raise HTTPException(502, '网易云每日推荐歌手字段格式异常，已保留原缓存。')
                for artist in artist_list:
                    if not isinstance(artist, dict) or not isinstance(artist.get('name'), str) or not artist['name'].strip():
                        raise HTTPException(502, '网易云每日推荐歌手字段格式异常，已保留原缓存。')
        for album_key in ('al', 'album'):
            if album_key in song and song[album_key] is not None:
                album = song[album_key]
                if not isinstance(album, dict):
                    raise HTTPException(502, '网易云每日推荐专辑字段格式异常，已保留原缓存。')
                if 'name' in album and album['name'] is not None and not isinstance(album['name'], str):
                    raise HTTPException(502, '网易云每日推荐专辑名称格式异常，已保留原缓存。')
                if 'picUrl' in album and album['picUrl'] is not None and not isinstance(album['picUrl'], str):
                    raise HTTPException(502, '网易云每日推荐专辑封面字段格式异常，已保留原缓存。')
        item = normalize_song(song)
        pid = item['platform_id']
        if pid in seen_pids:
            continue
        seen_pids.add(pid)
        raw_reason = song.get('recommendReason') or song.get('reason') or reason_by_pid.get(pid) or ''
        item['reason'] = str(raw_reason).strip() if isinstance(raw_reason, (str, int, float)) else ''
        priv = song.get('privilege')
        if isinstance(priv, dict):
            st = priv.get('st')
            pl = priv.get('pl')
            if isinstance(st, (int, float)) and not isinstance(st, bool) and st < 0:
                item['restricted_reason'] = '暂无版权或已下架，暂不可播'
            elif isinstance(pl, (int, float)) and not isinstance(pl, bool) and pl == 0:
                item['restricted_reason'] = '暂无完整播放权限（VIP 专享或受限），暂不可播'
        normalized.append(item)
    return {'songs': normalized}


_ORIGINAL_FETCH_DAILY = fetch_daily_recommendations


def upsert_daily_songs_in_tx(conn, songs: list[dict]) -> dict:
    """Upsert validated daily song metadata within an active SQLite transaction without overwriting audio/analysis/errors."""
    track_ids: list[str] = []
    tracks: list[dict] = []
    reasons: dict[str, str] = {}
    restricted_reasons: dict[str, str] = {}
    seen_pids: set[str] = set()
    for item in songs:
        pid = item['platform_id']
        if pid in seen_pids:
            continue
        seen_pids.add(pid)
        old = conn.execute(
            "SELECT * FROM tracks WHERE source='netease' AND platform_id=?",
            (pid,),
        ).fetchone()
        if old is not None:
            # Preserve existing path, sha256, analysis, and error untouched.
            track_id = old['id']
            tracks.append(db.track_dict(old))
        else:
            track_id = db.uid()
            conn.execute(
                'INSERT INTO tracks(id,title,artist,album,source,platform_id,duration,cover,added) VALUES(?,?,?,?,?,?,?,?,?)',
                (
                    track_id,
                    item['title'],
                    item['artist'],
                    item['album'],
                    'netease',
                    pid,
                    item['duration'],
                    item['cover'],
                    time.time(),
                ),
            )
            created_row = conn.execute('SELECT * FROM tracks WHERE id=?', (track_id,)).fetchone()
            tracks.append(db.track_dict(created_row))
        track_ids.append(track_id)
        reason = (item.get('reason') or '').strip()
        if reason:
            reasons[track_id] = reason
        restricted_reason = (item.get('restricted_reason') or '').strip()
        if restricted_reason:
            restricted_reasons[track_id] = restricted_reason
    return {
        'track_ids': track_ids,
        'tracks': tracks,
        'reasons': reasons,
        'restricted_reasons': restricted_reasons,
    }


def daily_recommendations():
    """Fetch NetEase daily recommended songs and upsert metadata without overwriting local audio/analysis/errors."""
    from .library import begin_daily_sync, deleted_platform_ids_since, mutation_lock, unregister_daily_sync
    sync_token, start_epoch = begin_daily_sync()
    try:
        fetched = fetch_daily_recommendations()
        with mutation_lock, db.connection() as conn:
            conn.execute('BEGIN IMMEDIATE')
            recently_deleted = deleted_platform_ids_since(start_epoch)
            songs = [s for s in fetched['songs'] if s['platform_id'] not in recently_deleted]
            return upsert_daily_songs_in_tx(conn, songs)
    finally:
        unregister_daily_sync(sync_token)


_ORIGINAL_DAILY_RECOMMENDATIONS = daily_recommendations

def ensure_audio(track):
    # A ref-counted lock serializes playback preparation and job prefetch for
    # this song only. No global mutation lock is held during network requests.
    track_id = track['id']
    with _download_locks_guard:
        entry = _download_locks.setdefault(track_id, [threading.Lock(), 0])
        entry[1] += 1
    try:
        with entry[0]:
            with db.connection() as conn:
                row = conn.execute('SELECT * FROM tracks WHERE id=?', (track_id,)).fetchone()
            if row is None:
                raise HTTPException(404, '歌曲不存在。')
            return _download_audio(dict(row))
    finally:
        with _download_locks_guard:
            entry[1] -= 1
            if not entry[1]:
                _download_locks.pop(track_id, None)


def _download_audio(track):
    if track['path'] and Path(track['path']).exists():
        return Path(track['path'])
    if track['source'] != 'netease':
        raise ValueError('本地音频文件不存在，请重新导入。')
    response = call('song_url_v1', {'id': track['platform_id'], 'level': 'standard'})
    records = response.get('data') or []
    audio = records[0] if records else {}
    url = audio.get('url')
    if not url:
        raise ValueError('平台未授权该歌曲音频（VIP、版权或地区限制）。可导入您有权使用的本地音频；不会绕过权限。')
    if audio.get('freeTrialInfo'):
        raise ValueError('平台只提供试听片段；为避免以片段冒充完整歌曲，本次不参与分析。请使用已获授权的完整本地音频。')
    parsed = urlparse(url)
    if parsed.scheme not in ('https', 'http') or not any((parsed.hostname or '').endswith('.' + host) for host in ('music.126.net', 'music.163.com', '126.net')):
        raise ValueError('平台返回不受支持的音频地址。')
    extension = str(audio.get('type', 'mp3')).lower()
    if extension not in ('mp3', 'flac', 'm4a', 'wav', 'aac', 'ogg'):
        extension = 'mp3'
    target = DATA / 'audio' / f"{track['id']}.{extension}"
    descriptor, temporary_name = tempfile.mkstemp(prefix=target.stem + '-', suffix='.tmp.' + extension, dir=target.parent)
    os.close(descriptor)
    temporary = Path(temporary_name)
    try:
        with httpx.Client(timeout=90, trust_env=False, follow_redirects=False) as client, client.stream('GET', url) as response:
            response.raise_for_status()
            size = 0
            with temporary.open('wb') as f:
                for chunk in response.iter_bytes(1024*1024):
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise ValueError('音频文件超过 300 MB 限制。')
                    f.write(chunk)
        duration, _ = probe(temporary)
        if track['duration'] and duration < track['duration'] * 0.85:
            raise ValueError('音频时长明显短于歌曲元数据，可能为试听片段，未参与分析。')
        digest = content_hash(temporary)
        from .library import mutation_lock
        with mutation_lock, db.connection() as conn:
            if conn.execute('SELECT id FROM tracks WHERE id=?', (track['id'],)).fetchone() is None:
                raise HTTPException(404, '歌曲已移除，请重新导入后再试。')
            os.replace(temporary, target)
            conn.execute('UPDATE tracks SET path=?,sha256=?,duration=?,error=NULL WHERE id=?', (str(target), digest, duration, track['id']))
        return target
    finally:
        temporary.unlink(missing_ok=True)
