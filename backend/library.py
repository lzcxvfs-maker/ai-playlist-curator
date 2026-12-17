"""Local library deletion. Never calls the music platform or removes source files."""
import json
import re
import threading
import time
from collections import deque
from functools import wraps
from pathlib import Path

from fastapi import HTTPException
from . import db
from .config import DATA

# Serialize deletion with request-time readers/writers (GPU jobs are checked below).
mutation_lock = threading.RLock()
DELETE_HISTORY_LIMIT = 4096
_delete_epoch_lock = threading.Lock()
_delete_epoch = 0
_recent_deleted_platform_ids: deque[tuple[int, str, str]] = deque()
_active_daily_syncs: dict[int, int] = {}
_next_sync_token = 0


def current_delete_epoch() -> int:
    """Return the monotonic in-process track deletion epoch."""
    with _delete_epoch_lock:
        return _delete_epoch


def register_daily_sync(epoch: int | None = None) -> int:
    """Pin deleted-track history at or after `epoch` until unregistered."""
    global _next_sync_token
    with _delete_epoch_lock:
        _next_sync_token += 1
        token = _next_sync_token
        _active_daily_syncs[token] = _delete_epoch if epoch is None else int(epoch)
        return token


def begin_daily_sync() -> tuple[int, int]:
    """Atomically capture current delete epoch and register an active sync."""
    global _next_sync_token
    with _delete_epoch_lock:
        _next_sync_token += 1
        token = _next_sync_token
        epoch = _delete_epoch
        _active_daily_syncs[token] = epoch
        return token, epoch


def unregister_daily_sync(token: int) -> None:
    """Release an active sync pin and prune expired deleted-track history."""
    with _delete_epoch_lock:
        _active_daily_syncs.pop(token, None)
        _prune_deleted_history_locked()


def _prune_deleted_history_locked() -> None:
    if len(_recent_deleted_platform_ids) <= DELETE_HISTORY_LIMIT:
        return
    if not _active_daily_syncs:
        while len(_recent_deleted_platform_ids) > DELETE_HISTORY_LIMIT:
            _recent_deleted_platform_ids.popleft()
        return
    min_active_epoch = min(_active_daily_syncs.values())
    while (
        len(_recent_deleted_platform_ids) > DELETE_HISTORY_LIMIT
        and _recent_deleted_platform_ids[0][0] <= min_active_epoch
    ):
        _recent_deleted_platform_ids.popleft()


def deleted_platform_ids_since(epoch: int) -> set[str]:
    """Return NetEase platform_ids deleted in the current DATA store after `epoch`."""
    data_key = str(db.DATA.resolve())
    with _delete_epoch_lock:
        return {
            pid
            for entry_epoch, entry_data, pid in _recent_deleted_platform_ids
            if entry_epoch > epoch and entry_data == data_key
        }


def _record_deleted_track(row) -> None:
    global _delete_epoch
    data_key = str(db.DATA.resolve())
    pid = str(row['platform_id']).strip() if row['source'] == 'netease' and row['platform_id'] is not None else ''
    with _delete_epoch_lock:
        _delete_epoch += 1
        if pid:
            _recent_deleted_platform_ids.append((_delete_epoch, data_key, pid))
            _prune_deleted_history_locked()


def locked(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        with mutation_lock:
            return fn(*args, **kwargs)
    return wrapped


def without_reference(payload, track_id):
    return {**payload, **{k: [v for v in payload.get(k, []) if v != track_id]
                         for k in ('positive_ids', 'negative_ids')},
            **{k: {i: w for i, w in payload[k].items() if i != track_id}
               for k in ('positive_weights', 'negative_weights') if k in payload}}


def owned_file(path, folder):
    """Resolve junctions/symlinks before checking the exact managed directory."""
    if not path:
        return None
    candidate = Path(path)
    root = DATA.resolve() / folder
    resolved = candidate.resolve()
    if resolved.is_relative_to(root) and candidate.is_file() and not candidate.is_symlink():
        return candidate
    return None


@locked
def delete_track(track_id):
    from .jobs import protect_background_track
    protect_background_track(track_id)
    staged = []
    try:
        with db.connection() as conn:
            conn.execute('BEGIN IMMEDIATE')
            row = conn.execute('SELECT * FROM tracks WHERE id=?', (track_id,)).fetchone()
            if row is None:
                raise HTTPException(404, '歌曲不存在。')
            history = conn.execute('SELECT * FROM jobs').fetchall()
            for job in history:
                payload = json.loads(job['payload'])
                ids = payload.get('track_ids', []) + payload.get('criteria', {}).get('positive_ids', []) + payload.get('criteria', {}).get('negative_ids', [])
                if job['status'] in ('queued', 'running') and track_id in ids:
                    raise HTTPException(409, '这首歌曲正在参与分析，请等待任务结束，或停止分析后再删除。')

            files = []
            audio = owned_file(row['path'], 'audio')
            # Old/imported databases may contain shared paths. Retain the other copy.
            shared = any(r['path'] and Path(r['path']).resolve() == audio.resolve()
                         for r in conn.execute('SELECT path FROM tracks WHERE id<>?', (track_id,))) if audio else False
            if audio and not shared:
                files.append(audio)
            if re.fullmatch('[a-f0-9]{32}', track_id):
                for folder, suffix in [('covers', '.jpg'), ('features', '.npy'), ('features', '.seg.npy'), ('features', '.fullseg.npy'), ('features', '.full_seg.npy')]:
                    file = owned_file(DATA / folder / (track_id + suffix), folder)
                    if file:
                        files.append(file)
            # Rename first: Windows playback/permission failures leave all DB rows intact.
            # These short-lived siblings are a transaction staging area, not backups.
            for file in files:
                temporary = file.with_name(file.name + '.delete-' + track_id)
                file.rename(temporary)
                staged.append((file, temporary))

            for standard in conn.execute('SELECT * FROM criteria').fetchall():
                payload = json.loads(standard['payload'])
                cleaned = without_reference(payload, track_id)
                if cleaned != payload:
                    conn.execute('UPDATE criteria SET payload=?,updated=? WHERE id=?', (db.encode(cleaned), time.time(), standard['id']))
            for playlist in conn.execute('SELECT * FROM playlists').fetchall():
                ids = [t for t in json.loads(playlist['track_ids']) if t != track_id]
                criteria = without_reference(json.loads(playlist['criteria']), track_id)
                # published_ids is remote write history, not a local track reference.
                conn.execute('UPDATE playlists SET track_ids=?,criteria=? WHERE id=?', (db.encode(ids), db.encode(criteria), playlist['id']))
            for job in history:
                payload = json.loads(job['payload'])
                removed_reference = track_id in payload.get('criteria', {}).get('positive_ids', []) + payload.get('criteria', {}).get('negative_ids', [])
                payload['track_ids'] = [t for t in payload.get('track_ids', []) if t != track_id]
                payload['criteria'] = without_reference(payload.get('criteria', {}), track_id)
                results = [r for r in json.loads(job['results'] or '[]') if r.get('track_id') != track_id]
                errors = [e for e in json.loads(job['errors'] or '[]') if e.get('track_id') != track_id]
                conn.execute('UPDATE jobs SET payload=?,results=?,errors=? WHERE id=?', (db.encode(payload), db.encode(results), db.encode(errors), job['id']))
                if removed_reference and job['status'] == 'completed':
                    conn.execute("UPDATE jobs SET status='outdated',message='参考歌曲已删除，历史评分不再适用于当前标准，请重新分析。' WHERE id=?", (job['id'],))
            for session in conn.execute('SELECT * FROM sessions').fetchall():
                payload = json.loads(session['payload'])
                before = db.encode(payload)
                payload['scope_ids'] = [i for i in payload.get('scope_ids', []) if i != track_id]
                if 'loose_track_ids' in payload:
                    payload['loose_track_ids'] = [i for i in payload['loose_track_ids'] if i != track_id]
                for folder in payload.get('library_folders', []):
                    folder['track_ids'] = [i for i in folder.get('track_ids', []) if i != track_id]
                payload['criteria'] = without_reference(payload.get('criteria', {}), track_id)
                payload['overrides'] = {k: [i for i in payload.get('overrides', {}).get(k, []) if i != track_id]
                                        for k in ('pinned_ids', 'excluded_ids')}
                for key in ('positive_weights', 'negative_weights'):
                    payload.setdefault(key, {}).pop(track_id, None)
                if db.encode(payload) != before:
                    payload['version'] = payload.get('version', 1) + 1
                    conn.execute('UPDATE sessions SET payload=?,updated=? WHERE id=?', (db.encode(payload), time.time(), session['id']))
            now_iso = db.utc_now_iso()
            conn.execute('UPDATE theme_overrides SET theme_song_track_id=NULL,updated=? WHERE theme_song_track_id=?', (now_iso, track_id))
            for theme_row in conn.execute('SELECT id,payload,theme_song_track_id FROM custom_themes').fetchall():
                try:
                    t_payload = json.loads(theme_row['payload'] or '{}')
                except (TypeError, ValueError):
                    t_payload = {}
                changed = False
                new_song_id = theme_row['theme_song_track_id']
                if new_song_id == track_id:
                    new_song_id = None
                    changed = True
                if isinstance(t_payload, dict):
                    before_t = db.encode(t_payload)
                    for key in ('positive_track_ids', 'negative_track_ids'):
                        if isinstance(t_payload.get(key), list):
                            t_payload[key] = [i for i in t_payload[key] if i != track_id]
                    for key in ('positive_weights', 'negative_weights'):
                        if isinstance(t_payload.get(key), dict):
                            t_payload[key].pop(track_id, None)
                    if isinstance(t_payload.get('criteria'), dict):
                        t_payload['criteria'] = without_reference(t_payload['criteria'], track_id)
                    if db.encode(t_payload) != before_t:
                        changed = True
                if changed:
                    conn.execute(
                        'UPDATE custom_themes SET payload=?,theme_song_track_id=?,updated=? WHERE id=?',
                        (db.encode(t_payload), new_song_id, now_iso, theme_row['id']),
                    )
            for daily_row in conn.execute('SELECT rec_date,account_key,track_ids,reasons,restricted_reasons FROM daily_recommendations').fetchall():
                try:
                    d_ids = json.loads(daily_row['track_ids'] or '[]')
                    d_reasons = json.loads(daily_row['reasons'] or '{}')
                    d_restricted = json.loads(daily_row['restricted_reasons'] or '{}')
                except (TypeError, ValueError):
                    continue
                if isinstance(d_ids, list) and track_id in d_ids:
                    next_ids = [i for i in d_ids if i != track_id]
                    if isinstance(d_reasons, dict):
                        d_reasons.pop(track_id, None)
                    if isinstance(d_restricted, dict):
                        d_restricted.pop(track_id, None)
                    conn.execute(
                        'UPDATE daily_recommendations SET track_ids=?,reasons=?,restricted_reasons=? WHERE rec_date=? AND account_key=?',
                        (
                            db.encode(next_ids),
                            db.encode(d_reasons if isinstance(d_reasons, dict) else {}),
                            db.encode(d_restricted if isinstance(d_restricted, dict) else {}),
                            daily_row['rec_date'],
                            daily_row['account_key'],
                        ),
                    )
            conn.execute('DELETE FROM tracks WHERE id=?', (track_id,))
    except Exception as exc:
        for original, temporary in reversed(staged):
            temporary.rename(original)
        if isinstance(exc, OSError):
            raise HTTPException(409, '音乐副本正在被使用或不可写，请停止试听后重试删除。') from exc
        raise
    _record_deleted_track(row)
    warnings = []
    for _, temporary in staged:
        try:
            temporary.unlink()
        except OSError:
            warnings.append('记录已删除；有一个暂存副本被系统占用，将在下次启动时清理。')
    return {'id': track_id, 'deleted': True, 'warnings': warnings}


def cleanup_staging():
    """Retry only our committed deletion artifacts; never scan user source folders."""
    for folder in ('audio', 'covers', 'features'):
        for path in (DATA / folder).glob('*.delete-*'):
            match = re.fullmatch(r'(.+)\.delete-([a-f0-9]{32})', path.name)
            if match and owned_file(path, folder):
                try:
                    with db.connection() as conn:
                        exists = conn.execute('SELECT 1 FROM tracks WHERE id=?', (match[2],)).fetchone()
                    original = path.with_name(match[1])
                    if exists:
                        if not original.exists():
                            path.rename(original)  # A crash rolled back the DB transaction.
                    else:
                        path.unlink()
                except OSError:
                    pass


@locked
def delete_playlist(playlist_id):
    with db.connection() as conn:
        if not conn.execute('DELETE FROM playlists WHERE id=?', (playlist_id,)).rowcount:
            raise HTTPException(404, '歌单不存在。')
        row = conn.execute('SELECT payload FROM criteria WHERE id=?', (playlist_id,)).fetchone()
        if row:
            try:
                payload = json.loads(row['payload'])
            except (TypeError, ValueError):
                payload = {}
            if isinstance(payload, dict) and payload.get('source') == 'playlist':
                conn.execute('DELETE FROM criteria WHERE id=?', (playlist_id,))
    return {'id': playlist_id, 'deleted': True, 'remote_deleted': False}


@locked
def delete_criteria(criteria_id):
    with db.connection() as conn:
        if not conn.execute('DELETE FROM criteria WHERE id=?', (criteria_id,)).rowcount:
            raise HTTPException(404, '分类标准不存在。')
    return {'id': criteria_id, 'deleted': True}
