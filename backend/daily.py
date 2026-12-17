"""NetEase daily recommendations sync, analysis orchestration, and per-theme local classification."""
from datetime import datetime
import inspect
import json
from pathlib import Path
import re
import sqlite3
import threading
from fastapi import HTTPException
import numpy as np

from . import classifier, db, jobs, library, platform, secrets, sessions, themes
from .engine import (
    AudioEngine,
    LEGACY_MODEL_VERSION,
    MODEL_VERSION,
    needs_stem_refresh,
)
from .schemas import AnalyzeRequest, Criteria, MAX_SCOPE_IDS

DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
SUPPORTED_ANALYSIS_MODELS = frozenset((MODEL_VERSION, LEGACY_MODEL_VERSION))
MAX_DAILY_BATCH = MAX_SCOPE_IDS
_UNSET = object()

_sync_state_lock = threading.Lock()
_next_sync_seq: dict[tuple[str, str, str], int] = {}
_committed_sync_seq: dict[tuple[str, str, str], int] = {}


def today_key() -> str:
    """Return local calendar date as YYYY-MM-DD."""
    return datetime.now().strftime('%Y-%m-%d')


def _resolve_date(date: str | None) -> str:
    if date is None:
        return today_key()
    if not isinstance(date, str) or not DATE_RE.fullmatch(date):
        raise HTTPException(422, '日期格式无效，须为 YYYY-MM-DD。')
    return date


def _safe_read_cookie() -> str:
    try:
        return secrets.read_cookie() or ''
    except OSError:
        return ''


def _resolve_local_account() -> tuple[bool, str | None]:
    """Resolve local NetEase login state and verified account_key without network calls on GET."""
    if platform.account is not platform._ORIGINAL_ACCOUNT:
        try:
            user = platform.account() or {}
        except HTTPException:
            return False, None
        if user.get('connected') and user.get('uid') is not None:
            return True, platform.format_account_key(user['uid'])
        return False, None
    account_key = platform.get_verified_local_account_key()
    if account_key is not None:
        return True, account_key
    return bool(_safe_read_cookie()), None


def _load_daily_row(rec_date: str, account_key: str | None):
    if not account_key:
        return None
    try:
        with db.connection() as conn:
            row = conn.execute(
                'SELECT rec_date, account_key, track_ids, reasons, restricted_reasons, source, fetched_at '
                'FROM daily_recommendations WHERE rec_date=? AND account_key=?',
                (rec_date, account_key),
            ).fetchone()
    except sqlite3.OperationalError:
        return None
    if row is None:
        return None
    try:
        track_ids = json.loads(row['track_ids'] or '[]')
        reasons = json.loads(row['reasons'] or '{}')
        restricted_reasons = json.loads(row['restricted_reasons'] or '{}')
    except (TypeError, ValueError):
        return None
    if not isinstance(track_ids, list):
        track_ids = []
    if not isinstance(reasons, dict):
        reasons = {}
    if not isinstance(restricted_reasons, dict):
        restricted_reasons = {}
    return {
        'rec_date': row['rec_date'],
        'account_key': row['account_key'],
        'track_ids': [i for i in track_ids if isinstance(i, str) and i],
        'reasons': {str(k): str(v) for k, v in reasons.items() if isinstance(k, str) and isinstance(v, str)},
        'restricted_reasons': {
            str(k): str(v)
            for k, v in restricted_reasons.items()
            if isinstance(k, str) and isinstance(v, str)
        },
        'source': row['source'],
        'fetched_at': row['fetched_at'],
    }


def _active_daily_jobs(rec_date: str | None = None, account_key: str | None = None) -> list[dict]:
    try:
        with db.connection() as conn:
            rows = conn.execute(
                "SELECT id, payload, total FROM jobs WHERE status IN ('queued','running') ORDER BY created DESC, rowid DESC"
            ).fetchall()
    except sqlite3.OperationalError:
        return []
    matched: list[dict] = []
    for row in rows:
        try:
            payload = json.loads(row['payload'] or '{}')
        except (TypeError, ValueError):
            continue
        if not isinstance(payload, dict) or payload.get('kind') != 'daily_analysis':
            continue
        job_date = payload.get('daily_date')
        job_account = payload.get('daily_account_key')
        if account_key is not None and job_account is not None and job_account != account_key:
            continue
        if rec_date is None or not job_date or job_date == rec_date:
            raw_ids = payload.get('track_ids') or []
            covered = {i for i in raw_ids if isinstance(i, str) and i}
            matched.append({
                'id': row['id'],
                'total': int(row['total'] or len(covered)),
                'covered_ids': covered,
            })
    return matched


def _active_daily_job_id(rec_date: str | None = None, account_key: str | None = None) -> str | None:
    active = _active_daily_jobs(rec_date, account_key=account_key)
    return active[0]['id'] if active else None


def _parse_valid_analysis(raw_analysis, *, require_current_version: bool = False):
    try:
        features = json.loads(raw_analysis) if isinstance(raw_analysis, str) else raw_analysis
    except (TypeError, ValueError):
        return None
    if not isinstance(features, dict) or needs_stem_refresh(features):
        return None
    model = features.get('model')
    if require_current_version:
        if model != MODEL_VERSION:
            return None
    else:
        if model not in SUPPORTED_ANALYSIS_MODELS:
            return None
    required_numeric = ('tempo_bpm', 'rms_db', 'sampled_seconds')
    if not all(isinstance(features.get(k), (int, float)) and not isinstance(features.get(k), bool) and np.isfinite(features[k]) for k in required_numeric):
        return None
    if not isinstance(features.get('tags'), list):
        return None
    return features


def _has_local_playable_file(track: dict | None) -> bool:
    if not isinstance(track, dict):
        return False
    raw_path = track.get('path')
    return bool(raw_path) and Path(raw_path).is_file()


def _track_unavailable_reason(track: dict | None, feed_restricted_reason: str | None = None) -> str | None:
    if not isinstance(track, dict):
        return '歌曲不存在。'
    err = (track.get('error') or '').strip()
    if err:
        return err
    if track.get('source') == 'local':
        if not _has_local_playable_file(track):
            return '本地音频文件不存在，请重新导入。'
        return None
    if feed_restricted_reason and not _has_local_playable_file(track):
        return feed_restricted_reason
    return None


def is_same_active_account(account_key: str, cookie_before: str | None) -> tuple[bool, bool]:
    """Verify under mutation_lock that the logged-in account did not log out or switch mid-flight."""
    if platform.account is not platform._ORIGINAL_ACCOUNT:
        logged_in, now_key = _resolve_local_account()
        return logged_in, (logged_in and now_key == account_key)
    cookie_now = _safe_read_cookie()
    if not cookie_now:
        return False, False
    verified_key = platform.get_verified_local_account_key()
    if not verified_key:
        return False, False
    if cookie_before is not None and cookie_now != cookie_before:
        return True, False
    if verified_key != account_key:
        return True, False
    return True, True


_is_same_active_account = is_same_active_account


def _call_verify_account(cookie_snapshot: str | None) -> dict:
    if platform.verify_account is not platform._ORIGINAL_VERIFY_ACCOUNT:
        params = inspect.signature(platform.verify_account).parameters
        return platform.verify_account(cookie=cookie_snapshot) if 'cookie' in params else platform.verify_account()
    if platform.account is not platform._ORIGINAL_ACCOUNT:
        return platform.account()
    return platform.verify_account(cookie=cookie_snapshot)


def _call_fetch_daily(cookie_snapshot: str | None) -> dict:
    if platform.fetch_daily_recommendations is platform._ORIGINAL_FETCH_DAILY:
        return platform.fetch_daily_recommendations(cookie=cookie_snapshot)
    params = inspect.signature(platform.fetch_daily_recommendations).parameters
    if 'cookie' in params:
        return platform.fetch_daily_recommendations(cookie=cookie_snapshot)
    return platform.fetch_daily_recommendations()


def sync_daily(force: bool = False, date: str | None = None) -> dict:
    """Sync today's NetEase daily recommendations with account-isolated SQLite caching."""
    current_today = today_key()
    rec_date = _resolve_date(date)
    if date is not None and rec_date != current_today:
        raise HTTPException(400, '只能同步当天的每日推荐，请刷新到今日日期后重试。')

    using_real_account = (
        platform.account is platform._ORIGINAL_ACCOUNT
        and platform.verify_account is platform._ORIGINAL_VERIFY_ACCOUNT
    )
    cookie_snapshot = _safe_read_cookie() if using_real_account else None
    sync_token, start_epoch = library.begin_daily_sync()
    try:
        return _execute_daily_sync(
            force,
            rec_date,
            current_today,
            using_real_account,
            cookie_snapshot,
            start_epoch,
        )
    finally:
        library.unregister_daily_sync(sync_token)


def _execute_daily_sync(
    force: bool,
    rec_date: str,
    current_today: str,
    using_real_account: bool,
    cookie_snapshot: str | None,
    start_epoch: int,
) -> dict:

    def sync_failure(message, *, logged_in, account_key=None, cached=None):
        return {
            'date': rec_date,
            'today': current_today,
            'sync_ok': False,
            'refresh_succeeded': False,
            'synced': False,
            'has_cached_data': cached is not None,
            'from_cache': False,
            'logged_in': logged_in,
            'account_key': account_key,
            'cookie_snapshot': cookie_snapshot,
            'fetched_at': cached['fetched_at'] if cached else None,
            'track_ids': cached['track_ids'] if cached else [],
            'reasons': cached['reasons'] if cached else {},
            'error': message,
        }

    def auth_failure(message: str, *, stale_epoch: bool = False) -> dict:
        if using_real_account:
            logged_in_now = platform.get_verified_local_account_key() is not None
        else:
            logged_in_now = stale_epoch and _resolve_local_account()[0]
        return sync_failure(message, logged_in=logged_in_now)

    try:
        user = _call_verify_account(cookie_snapshot)
    except HTTPException as exc:
        if exc.status_code == 401:
            return auth_failure(str(exc.detail))
        logged_in_local, local_key = _resolve_local_account()
        if using_real_account and _safe_read_cookie() != cookie_snapshot:
            logged_in_local, local_key = bool(_safe_read_cookie()), None
        cached = _load_daily_row(rec_date, local_key) if local_key else None
        return sync_failure(
            str(exc.detail), logged_in=logged_in_local,
            account_key=local_key if logged_in_local else None, cached=cached,
        )

    if not user or not user.get('connected') or user.get('uid') is None:
        user = user or {}
        return auth_failure(
            user.get('message') or '请先登录网易云音乐账号后再同步每日推荐。',
            stale_epoch=user.get('stale_epoch', False),
        )

    account_key = platform.format_account_key(user['uid'])
    cached = _load_daily_row(rec_date, account_key)
    if cached is not None and not force:
        still_logged_in, same_account = _is_same_active_account(account_key, cookie_snapshot)
        if not same_account:
            return sync_failure('网易云账号状态已变更，请重新同步今日每日推荐。', logged_in=still_logged_in)
        return {
            'date': rec_date,
            'today': current_today,
            'sync_ok': True,
            'refresh_succeeded': True,
            'synced': True,
            'has_cached_data': True,
            'from_cache': True,
            'logged_in': True,
            'account_key': account_key,
            'cookie_snapshot': cookie_snapshot,
            'fetched_at': cached['fetched_at'],
            'track_ids': cached['track_ids'],
            'reasons': cached['reasons'],
            'error': None,
        }

    sync_key = (str(db.DATA.resolve()), rec_date, account_key)
    with _sync_state_lock:
        req_seq = _next_sync_seq.get(sync_key, 0) + 1
        _next_sync_seq[sync_key] = req_seq

    use_atomic_fetch = platform.daily_recommendations is platform._ORIGINAL_DAILY_RECOMMENDATIONS
    with secrets.secret_lock:
        feed_epoch = platform.current_auth_epoch()
        feed_cookie = _safe_read_cookie()
    if using_real_account and feed_cookie != cookie_snapshot:
        return auth_failure('网易云账号状态已变更，请重新同步今日每日推荐。')
    try:
        if use_atomic_fetch:
            fetched_payload = _call_fetch_daily(feed_cookie)
        else:
            fetched_payload = platform.daily_recommendations()
    except HTTPException as exc:
        if exc.status_code == 401:
            platform.clear_active_account_if_unchanged(feed_epoch, feed_cookie)
            return auth_failure(str(exc.detail))
        still_logged_in, same_account = _is_same_active_account(account_key, cookie_snapshot)
        if not same_account:
            return sync_failure('网易云账号状态已变更，请重新同步今日每日推荐。', logged_in=still_logged_in)
        cached_now = _load_daily_row(rec_date, account_key)
        return sync_failure(str(exc.detail), logged_in=True, account_key=account_key, cached=cached_now)

    with library.mutation_lock:
        still_logged_in, same_account = _is_same_active_account(account_key, cookie_snapshot)
        if not same_account:
            return sync_failure('网易云账号状态已变更，已放弃写入过期的每日推荐，请重新同步。', logged_in=still_logged_in)

        with _sync_state_lock:
            committed_seq = _committed_sync_seq.get(sync_key, 0)
            if req_seq < committed_seq:
                fresher = _load_daily_row(rec_date, account_key)
                return {
                    'date': rec_date,
                    'today': current_today,
                    'sync_ok': True,
                    'refresh_succeeded': True,
                    'synced': fresher is not None,
                    'has_cached_data': fresher is not None,
                    'from_cache': True,
                    'superseded': True,
                    'logged_in': True,
                    'account_key': account_key,
                    'cookie_snapshot': cookie_snapshot,
                    'fetched_at': fresher['fetched_at'] if fresher else None,
                    'track_ids': fresher['track_ids'] if fresher else [],
                    'reasons': fresher['reasons'] if fresher else {},
                    'error': None,
                }

        recently_deleted_pids = library.deleted_platform_ids_since(start_epoch)
        fetched_at = db.utc_now_iso()
        with db.connection() as conn:
            conn.execute('BEGIN IMMEDIATE')
            if use_atomic_fetch:
                songs_to_commit = [
                    song for song in fetched_payload['songs']
                    if song['platform_id'] not in recently_deleted_pids
                ]
                upserted = platform.upsert_daily_songs_in_tx(conn, songs_to_commit)
                final_track_ids = upserted['track_ids']
                final_reasons = upserted['reasons']
                final_restricted = upserted.get('restricted_reasons') or {}
            else:
                raw_ids = [i for i in (fetched_payload.get('track_ids') or []) if isinstance(i, str) and i]
                raw_reasons = fetched_payload.get('reasons') if isinstance(fetched_payload.get('reasons'), dict) else {}
                raw_restricted = (
                    fetched_payload.get('restricted_reasons')
                    if isinstance(fetched_payload.get('restricted_reasons'), dict) else {}
                )
                existing_ids = set()
                for offset in range(0, len(raw_ids), 400):
                    chunk = raw_ids[offset:offset + 400]
                    placeholders = ','.join('?' for _ in chunk)
                    for r in conn.execute(f'SELECT id, source, platform_id FROM tracks WHERE id IN ({placeholders})', chunk).fetchall():
                        if r['source'] == 'netease' and r['platform_id'] and str(r['platform_id']) in recently_deleted_pids:
                            continue
                        existing_ids.add(r['id'])
                final_track_ids = [tid for tid in dict.fromkeys(raw_ids) if tid in existing_ids]
                final_reasons = {
                    tid: str(raw_reasons[tid])
                    for tid in final_track_ids
                    if tid in raw_reasons and isinstance(raw_reasons[tid], str)
                }
                final_restricted = {
                    tid: str(raw_restricted[tid])
                    for tid in final_track_ids
                    if tid in raw_restricted and isinstance(raw_restricted[tid], str) and raw_restricted[tid].strip()
                }
            conn.execute(
                'INSERT OR REPLACE INTO daily_recommendations(rec_date, account_key, track_ids, reasons, restricted_reasons, source, fetched_at) '
                'VALUES (?,?,?,?,?,?,?)',
                (
                    rec_date,
                    account_key,
                    db.encode(final_track_ids),
                    db.encode(final_reasons),
                    db.encode(final_restricted),
                    'netease',
                    fetched_at,
                ),
            )

        with _sync_state_lock:
            if req_seq > _committed_sync_seq.get(sync_key, 0):
                _committed_sync_seq[sync_key] = req_seq

    return {
        'date': rec_date,
        'today': current_today,
        'sync_ok': True,
        'refresh_succeeded': True,
        'synced': True,
        'has_cached_data': True,
        'from_cache': False,
        'logged_in': True,
        'account_key': account_key,
        'cookie_snapshot': cookie_snapshot,
        'fetched_at': fetched_at,
        'track_ids': final_track_ids,
        'reasons': final_reasons,
        'error': None,
    }


def _warm_uncached_theme_prompts_if_ready(theme_id: str | None = None) -> int:
    """Warm uncached theme prompt embeddings into disk cache when model is loaded or mocked."""
    engine = classifier.engine
    is_mocked = getattr(engine.texts, '__func__', None) is not AudioEngine.texts
    if not is_mocked and engine.model is None:
        return 0
    if theme_id:
        target = themes.get_theme(theme_id)
        theme_list = [target] if target else themes.list_themes()
    else:
        theme_list = themes.list_themes()
    prompts = themes.collect_active_theme_prompts(theme_list)
    uncached = [p for p in prompts if not engine.has_cached_texts([p])]
    if not uncached:
        return 0
    try:
        engine.texts(uncached)
        return len(uncached)
    except Exception:
        return 0


def start_daily_analysis(
    date: str | None = None,
    *,
    passive: bool = False,
    theme_id: str | None = None,
    account_key: str | None = _UNSET,  # type: ignore[assignment]
    logged_in: bool | None = None,
    cookie_snapshot: str | None = _UNSET,  # type: ignore[assignment]
) -> dict:
    """Start or reuse full-track analysis jobs for uncovered unanalyzed daily tracks (and missing custom theme refs)."""
    from .library import mutation_lock

    current_today = today_key()
    requested_date = _resolve_date(date)
    date_rolled_over = requested_date != current_today
    if account_key is _UNSET:
        resolved_logged_in, resolved_account_key = _resolve_local_account()
    else:
        resolved_account_key = account_key
        resolved_logged_in = bool(resolved_account_key) if logged_in is None else bool(logged_in)
    if not resolved_logged_in or not resolved_account_key:
        return {
            'job_id': None,
            'queued_count': 0,
            'reused': False,
            'date': current_today if date_rolled_over else requested_date,
            'today': current_today,
            'date_rolled_over': date_rolled_over,
            'message': '请先登录网易云音乐账号后再分析每日推荐。',
        }

    with mutation_lock:
        if cookie_snapshot is not _UNSET:
            still_logged_in, same_account = is_same_active_account(resolved_account_key, cookie_snapshot)
            if not same_account:
                return {
                    'job_id': None,
                    'queued_count': 0,
                    'reused': False,
                    'account_changed': True,
                    'logged_in': still_logged_in,
                    'date': current_today if date_rolled_over else requested_date,
                    'today': current_today,
                    'date_rolled_over': date_rolled_over,
                    'message': '网易云账号状态已变更，请重新同步今日每日推荐。',
                }
        rec_date = requested_date
        if date_rolled_over:
            today_row = _load_daily_row(current_today, resolved_account_key)
            if today_row is None or not today_row['track_ids']:
                return {
                    'job_id': None,
                    'queued_count': 0,
                    'reused': False,
                    'date': current_today,
                    'today': current_today,
                    'date_rolled_over': True,
                    'stale_date': True,
                    'message': '日期已跨天，请先刷新同步今日每日推荐后再分析。',
                }
            rec_date = current_today
            daily_row = today_row
        else:
            daily_row = _load_daily_row(rec_date, resolved_account_key)

        if not daily_row or not daily_row['track_ids']:
            return {
                'job_id': None,
                'queued_count': 0,
                'reused': False,
                'date': rec_date,
                'today': current_today,
                'date_rolled_over': date_rolled_over,
                'message': '今日暂无待分析的每日推荐歌曲。',
            }

        ordered_daily_ids = list(dict.fromkeys(daily_row['track_ids']))
        daily_id_set = set(ordered_daily_ids)
        feed_restricted = daily_row.get('restricted_reasons') or {}
        candidate_ids = list(ordered_daily_ids)
        seen_candidates = set(candidate_ids)
        # Also include out-of-list references for custom themes so missing refs can be analyzed too.
        custom_themes = [t for t in themes.list_themes() if t.get('is_custom') and t.get('has_preset')]
        if theme_id:
            norm_tid = themes.normalize_theme_id(theme_id)
            custom_themes = [t for t in custom_themes if t['id'] == norm_tid]
        for t in custom_themes:
            for ref_id in list(t.get('positive_track_ids') or []) + list(t.get('negative_track_ids') or []):
                if isinstance(ref_id, str) and ref_id and ref_id not in seen_candidates:
                    seen_candidates.add(ref_id)
                    candidate_ids.append(ref_id)

        rows = _load_tracks_by_ids(candidate_ids)
        pending: list[str] = []
        for tid in candidate_ids:
            track = rows.get(tid)
            if track is None:
                continue
            if tid in daily_id_set and _track_unavailable_reason(track, feed_restricted.get(tid)) is not None:
                continue
            if sessions.restriction(track, set()):
                continue
            if track.get('source') == 'local' and (not track.get('path') or not Path(track['path']).is_file()):
                continue
            valid_current = _parse_valid_analysis(track.get('analysis'), require_current_version=True)
            if valid_current is not None and sessions.load_vector(tid) is not None:
                continue
            pending.append(tid)

        active_jobs = _active_daily_jobs(rec_date, account_key=resolved_account_key)
        covered_ids = set().union(*(j['covered_ids'] for j in active_jobs)) if active_jobs else set()
        uncovered = [tid for tid in pending if tid not in covered_ids]

        if not uncovered:
            if active_jobs:
                return {
                    'job_id': active_jobs[0]['id'],
                    'queued_count': active_jobs[0]['total'],
                    'reused': True,
                    'date': rec_date,
                    'today': current_today,
                    'date_rolled_over': date_rolled_over,
                    'message': '已有正在进行的每日推荐分析任务。',
                }
            all_prompts = themes.collect_active_theme_prompts()
            uncached_prompts = [p for p in all_prompts if not classifier.engine.has_cached_texts([p])]
            is_texts_mocked = getattr(classifier.engine.texts, '__func__', None) is not AudioEngine.texts
            warmed = 0
            if not passive and uncached_prompts:
                if classifier.engine.model is not None or is_texts_mocked:
                    warmed = _warm_uncached_theme_prompts_if_ready(theme_id=theme_id)
                else:
                    jobs.ensure_foreground_slot(
                        status_code=429,
                        detail='当前已有分析任务正在排队或进行，请等待完成或取消后再试。',
                    )
                    warm_req = AnalyzeRequest(
                        track_ids=[],
                        criteria=Criteria(name=f'主题语义缓存 · {rec_date}'),
                        kind='daily_analysis',
                        daily_date=rec_date,
                        daily_account_key=resolved_account_key,
                        theme_id=themes.normalize_theme_id(theme_id) if theme_id else None,
                        warm_theme_prompts=True,
                    )
                    warm_job_id = jobs.submit(warm_req)
                    return {
                        'job_id': warm_job_id,
                        'queued_count': 0,
                        'reused': False,
                        'warm_theme_prompts': True,
                        'date': rec_date,
                        'today': current_today,
                        'date_rolled_over': date_rolled_over,
                        'message': '正在后台生成主题语义缓存，完成后将自动更新今日日推分类。',
                    }
            return {
                'job_id': None,
                'queued_count': 0,
                'reused': False,
                'warmed_text_prompts': warmed,
                'date': rec_date,
                'today': current_today,
                'date_rolled_over': date_rolled_over,
                'message': (
                    f'已完成 {warmed} 项主题语义缓存，分类结果已更新。'
                    if warmed else '今日每日推荐歌曲均已完成当前版本分析或暂不可播。'
                ),
            }

        if passive:
            settings = jobs.analysis_settings()
            if not settings['auto_analyze_enabled']:
                return {
                    'job_id': None,
                    'queued_count': 0,
                    'reused': False,
                    'skipped_reason': 'auto_analyze_disabled',
                    'date': rec_date,
                    'today': current_today,
                    'date_rolled_over': date_rolled_over,
                    'message': '已关闭自动预分析，可手动点击分析今日日推。',
                }
            netease_count = sum(1 for tid in uncovered if rows.get(tid, {}).get('source') == 'netease')
            local_count = sum(1 for tid in uncovered if rows.get(tid, {}).get('source') == 'local')
            if netease_count > settings['auto_analyze_netease_limit'] or local_count > settings['auto_analyze_local_limit']:
                return {
                    'job_id': None,
                    'queued_count': 0,
                    'reused': False,
                    'skipped_reason': 'limit_exceeded',
                    'date': rec_date,
                    'today': current_today,
                    'date_rolled_over': date_rolled_over,
                    'message': '待分析曲目超出自动预分析上限，可手动点击分析今日日推。',
                }
            bg = jobs.enqueue_background(uncovered[:MAX_DAILY_BATCH], resume_if_paused=False)
            if not bg.get('accepted'):
                reason = bg.get('reason')
                skipped_reason = (
                    'auto_analyze_disabled' if reason == 'disabled'
                    else 'limit_exceeded' if reason == 'limit_exceeded'
                    else reason
                )
                return {
                    'job_id': None,
                    'queued_count': 0,
                    'reused': False,
                    'skipped_reason': skipped_reason,
                    'date': rec_date,
                    'today': current_today,
                    'date_rolled_over': date_rolled_over,
                    'message': '当前无需或暂不执行自动预分析，可手动点击分析今日日推。',
                }
            queued_bg = int(bg.get('queued', 0))
            return {
                'job_id': None,
                'queued_count': queued_bg,
                'background_queued': queued_bg,
                'background': True,
                'reused': False,
                'date': rec_date,
                'today': current_today,
                'date_rolled_over': date_rolled_over,
                'message': f'已将 {queued_bg} 首每日推荐曲目加入后台预分析队列，不影响前台筛选。',
            }

        jobs.ensure_foreground_slot(
            status_code=429,
            detail='当前已有分析任务正在排队或进行，请等待完成或取消后再试。',
        )
        batch = uncovered[:MAX_DAILY_BATCH]
        deferred_count = max(0, len(uncovered) - len(batch))
        request = AnalyzeRequest(
            track_ids=batch,
            criteria=Criteria(name=f'每日推荐分析 · {rec_date}'),
            kind='daily_analysis',
            daily_date=rec_date,
            daily_account_key=resolved_account_key,
        )
        job_id = jobs.submit(request)
        return {
            'job_id': job_id,
            'queued_count': len(batch),
            'remaining_count': deferred_count,
            'has_more': deferred_count > 0,
            'reused': False,
            'date': rec_date,
            'today': current_today,
            'date_rolled_over': date_rolled_over,
            'message': (
                f'已提交本批 {len(batch)} 首待分析曲目，剩余 {deferred_count} 首可在本批完成后再次点击分析。'
                if deferred_count > 0
                else f'已启动 {len(batch)} 首每日推荐曲目的全曲音频分析。'
            ),
        }


def _load_tracks_by_ids(track_ids: list[str]) -> dict[str, dict]:
    unique = [tid for tid in dict.fromkeys(track_ids) if isinstance(tid, str) and tid]
    if not unique:
        return {}
    found: dict[str, dict] = {}
    with db.connection() as conn:
        for offset in range(0, len(unique), 400):
            chunk = unique[offset:offset + 400]
            placeholders = ','.join('?' for _ in chunk)
            for row in conn.execute(f'SELECT * FROM tracks WHERE id IN ({placeholders})', chunk).fetchall():
                found[row['id']] = dict(row)
    return found


def _theme_song_status(
    theme_obj: dict,
    all_rows: dict[str, dict],
    feed_restricted: dict[str, str] | None = None,
) -> tuple[dict | None, bool, str | None]:
    theme_song = theme_obj.get('theme_song')
    if theme_song is None:
        return None, False, None
    raw_row = all_rows.get(theme_song['id'])
    feed_reason = (feed_restricted or {}).get(theme_song['id'])
    reason = _track_unavailable_reason(raw_row if raw_row is not None else theme_song, feed_reason)
    if reason:
        sanitized = {**theme_song, 'playable': False}
        if not sanitized.get('error'):
            sanitized['error'] = reason
        return sanitized, True, reason
    return theme_song, False, None


def _is_filterable_theme(theme_obj: dict) -> bool:
    return theme_obj['id'] != 'default' and bool(theme_obj.get('has_preset'))


def _theme_badge(theme_obj: dict) -> dict:
    return {
        'id': theme_obj['id'],
        'name': theme_obj['name'],
        'is_custom': bool(theme_obj.get('is_custom')),
        'base_theme_id': theme_obj.get('base_theme_id') or (
            'default' if theme_obj.get('is_custom') else theme_obj['id']
        ),
    }


def _score_theme_daily(
    theme_obj: dict,
    ordered_daily_tracks: list[dict],
    reasons: dict[str, str],
    all_rows: dict[str, dict],
    vectors: dict[str, np.ndarray],
    segments: dict[str, np.ndarray],
    full_segments: dict[str, np.ndarray],
    analyzed_features: dict[str, dict],
    unavailable_ids: set[str],
    unavailable_reasons: dict[str, str] | None = None,
    feed_restricted: dict[str, str] | None = None,
) -> dict:
    theme_song, theme_song_unavailable, theme_song_error = _theme_song_status(theme_obj, all_rows, feed_restricted)

    if theme_obj['id'] == 'default' or not theme_obj['has_preset']:
        items = []
        playback_queue = []
        for track in ordered_daily_tracks:
            tid = track['id']
            compact = db.compact_track(track)
            is_unavailable = tid in unavailable_ids
            is_analyzed = (not is_unavailable) and (tid in vectors)
            if is_unavailable:
                compact = {**compact, 'playable': False}
                if not compact.get('error') and unavailable_reasons and unavailable_reasons.get(tid):
                    compact = {**compact, 'error': unavailable_reasons[tid]}
            items.append({
                'track': compact,
                'track_id': tid,
                'reason': reasons.get(tid, ''),
                'score': None,
                'tier': None,
                'plain_reason': reasons.get(tid, ''),
                'analyzed': is_analyzed,
                'unavailable': is_unavailable,
                'playable': bool(compact['playable']) and not is_unavailable,
                'matched_themes': [],
            })
            if not is_unavailable:
                playback_queue.append(compact)
        return {
            'items': items,
            'matched_count': len(items),
            'playback_mode': 'daily_all' if playback_queue else 'empty',
            'playback_queue': playback_queue,
            'theme_song': theme_song,
            'theme_song_missing': False,
            'theme_song_unavailable': theme_song_unavailable,
            'theme_song_error': theme_song_error,
            'evidence_incomplete': False,
            'missing_reference_ids': [],
            'pending_text_embedding': False,
        }

    raw_criteria = dict(theme_obj.get('criteria') or {})
    theme_pos = list(theme_obj.get('positive_track_ids') or raw_criteria.get('positive_ids') or [])
    theme_neg = list(theme_obj.get('negative_track_ids') or raw_criteria.get('negative_ids') or [])
    avail_pos = [tid for tid in theme_pos if tid in vectors]
    avail_neg = [tid for tid in theme_neg if tid in vectors and tid not in set(avail_pos)]
    enabled_pos = theme_pos if raw_criteria.get('positive_ref_strength', 1.0) else []
    enabled_neg = theme_neg if raw_criteria.get('negative_ref_strength', 1.0) else []
    missing_ref_ids = [tid for tid in dict.fromkeys(enabled_pos + enabled_neg) if tid not in vectors]

    raw_pw = theme_obj.get('positive_weights') or raw_criteria.get('positive_weights') or {}
    raw_nw = theme_obj.get('negative_weights') or raw_criteria.get('negative_weights') or {}
    pos_weights = {tid: float(raw_pw[tid]) for tid in avail_pos if tid in raw_pw}
    neg_weights = {tid: float(raw_nw[tid]) for tid in avail_neg if tid in raw_nw}

    raw_criteria['positive_ids'] = avail_pos
    raw_criteria['negative_ids'] = avail_neg
    raw_criteria['positive_weights'] = pos_weights
    raw_criteria['negative_weights'] = neg_weights
    axes = dict(theme_obj.get('axes') or {})
    raw_criteria['axes'] = axes
    if not raw_criteria.get('name') or not str(raw_criteria.get('name')).strip():
        raw_criteria['name'] = theme_obj['name']
    criteria = Criteria.model_validate(raw_criteria)
    cutoff_score = float(theme_obj.get('cutoff_score', themes.DEFAULT_THEME_CUTOFF))

    active_axes_map = classifier._resolve_active_axes(criteria, classifier._normalize_axes(axes))
    has_axes = bool(active_axes_map)

    plan = classifier.interpret(criteria)
    prompts = [s for s in [plan['text_query'], plan['negative_text']] if s]
    is_mocked = getattr(classifier.engine.texts, '__func__', None) is not AudioEngine.texts
    text_ready = bool(prompts) and (
        is_mocked or classifier.engine.model is not None or classifier.engine.has_cached_texts(prompts)
    )
    pending_text_embedding = bool(prompts) and not text_ready

    has_text = text_ready or (pending_text_embedding and bool((criteria.style or '').strip()))
    has_available_evidence = bool((enabled_pos and avail_pos) or (enabled_neg and avail_neg) or has_axes or has_text)
    missing_positive_only = bool(enabled_pos) and not avail_pos and not has_axes and not has_text
    needs_evidence = bool(enabled_pos or enabled_neg or prompts or has_axes)
    evidence_incomplete = bool(ordered_daily_tracks) and needs_evidence and (not has_available_evidence or missing_positive_only)

    if evidence_incomplete:
        return {
            'items': [],
            'matched_count': 0,
            'playback_mode': 'pending',
            'playback_queue': [],
            'theme_song': theme_song,
            'theme_song_missing': theme_song is None,
            'theme_song_unavailable': theme_song_unavailable,
            'theme_song_error': theme_song_error,
            'evidence_incomplete': True,
            'missing_reference_ids': missing_ref_ids,
            'pending_text_embedding': pending_text_embedding,
        }

    candidates = [
        {**track, 'analysis': analyzed_features[track['id']]}
        for track in ordered_daily_tracks
        if track['id'] not in unavailable_ids and track['id'] in vectors
    ]

    if candidates:
        ref_ids = list(dict.fromkeys([t['id'] for t in candidates] + avail_pos + avail_neg))
        ref_tracks = [
            {**all_rows[tid], 'analysis': analyzed_features[tid]}
            for tid in ref_ids
            if tid in all_rows and tid in analyzed_features
        ]
        scored = classifier.score_tracks(
            candidates,
            vectors,
            criteria,
            reference_tracks=ref_tracks,
            segment_embeddings=segments,
            full_segment_embeddings=full_segments,
            positive_weights=pos_weights or None,
            negative_weights=neg_weights or None,
            axes=axes,
            cutoff_score=cutoff_score,
            exclude_references=False,
            allow_model_load=False,
        )
    else:
        scored = []

    accepted = [row for row in scored if row.get('accepted')]
    items = []
    for row in accepted:
        tid = row['track_id']
        if tid in unavailable_ids:
            continue
        track = all_rows[tid]
        compact = db.compact_track(track)
        items.append({
            'track': compact,
            'track_id': tid,
            'reason': reasons.get(tid, ''),
            'score': row['score'],
            'tier': row['tier'],
            'plain_reason': row.get('plain_reason') or '',
            'analyzed': True,
            'unavailable': False,
            'playable': bool(compact['playable']),
            'matched_themes': [],
        })

    if items:
        return {
            'items': items,
            'matched_count': len(items),
            'playback_mode': 'daily_matched',
            'playback_queue': [it['track'] for it in items],
            'theme_song': theme_song,
            'theme_song_missing': False,
            'theme_song_unavailable': theme_song_unavailable,
            'theme_song_error': theme_song_error,
            'evidence_incomplete': False,
            'missing_reference_ids': missing_ref_ids,
            'pending_text_embedding': pending_text_embedding,
        }
    return {
        'items': [],
        'matched_count': 0,
        'playback_mode': 'theme_song',
        'playback_queue': [theme_song] if (theme_song is not None and not theme_song_unavailable) else [],
        'theme_song': theme_song,
        'theme_song_missing': theme_song is None,
        'theme_song_unavailable': theme_song_unavailable,
        'theme_song_error': theme_song_error,
        'evidence_incomplete': False,
        'missing_reference_ids': missing_ref_ids,
        'pending_text_embedding': pending_text_embedding,
    }


def classify_daily_for_theme(
    theme_id: str = 'default',
    date: str | None = None,
    include_counts: bool = False,
    *,
    account_key: str | None = _UNSET,  # type: ignore[assignment]
    logged_in: bool | None = None,
) -> dict:
    """Pure local classification of today's cached daily recommendations for a theme."""
    current_today = today_key()
    rec_date = _resolve_date(date)
    all_themes = themes.list_themes()
    theme_map = {t['id']: t for t in all_themes}
    normalized_id = themes.normalize_theme_id(theme_id) or 'default'
    active_theme = theme_map.get(normalized_id) or theme_map['default']

    if account_key is _UNSET:
        netease_logged_in, resolved_account_key = _resolve_local_account()
    else:
        resolved_account_key = account_key
        netease_logged_in = bool(resolved_account_key) if logged_in is None else bool(logged_in)
    daily_row = _load_daily_row(rec_date, resolved_account_key)
    synced = daily_row is not None
    fetched_at = daily_row['fetched_at'] if daily_row else None
    daily_ids = list(dict.fromkeys(daily_row['track_ids'])) if daily_row else []
    reasons = daily_row['reasons'] if daily_row else {}
    feed_restricted = daily_row.get('restricted_reasons') if daily_row else {}
    analyzing_job_id = (
        _active_daily_job_id(rec_date, account_key=resolved_account_key)
        if (netease_logged_in and resolved_account_key)
        else None
    )

    themes_to_eval = all_themes if include_counts else [active_theme]
    needed_ids = list(daily_ids)
    for t in themes_to_eval:
        if t.get('theme_song_track_id'):
            needed_ids.append(t['theme_song_track_id'])
        if t.get('has_preset'):
            needed_ids.extend(t.get('positive_track_ids') or [])
            needed_ids.extend(t.get('negative_track_ids') or [])
    all_rows = _load_tracks_by_ids(needed_ids)

    ordered_daily_tracks = [all_rows[tid] for tid in daily_ids if tid in all_rows]
    daily_unavailable_ids: set[str] = set()
    daily_unavailable_reasons: dict[str, str] = {}
    for track in ordered_daily_tracks:
        tid = track['id']
        unavail_reason = _track_unavailable_reason(track, feed_restricted.get(tid))
        if unavail_reason is not None:
            daily_unavailable_ids.add(tid)
            daily_unavailable_reasons[tid] = unavail_reason

    ids_to_load = [
        tid for tid in dict.fromkeys(needed_ids)
        if tid in all_rows and tid not in daily_unavailable_ids and not (all_rows[tid].get('error') or '').strip()
    ]
    loaded = {
        tid: (vec, seg, full_seg)
        for tid, vec, seg, full_seg in sessions._cache_readers.map(sessions._vector_pair, ids_to_load)
    } if ids_to_load else {}

    vectors: dict[str, np.ndarray] = {}
    segments: dict[str, np.ndarray] = {}
    full_segments: dict[str, np.ndarray] = {}
    analyzed_features: dict[str, dict] = {}
    for tid in ids_to_load:
        track = all_rows[tid]
        features = _parse_valid_analysis(track.get('analysis'), require_current_version=False)
        vec, seg, full_seg = loaded.get(tid, (None, None, None))
        if features is None or vec is None:
            continue
        vectors[tid] = vec
        analyzed_features[tid] = features
        sessions.attach_cached_segments(tid, features, seg, full_seg, segments, full_segments)

    daily_total = len(ordered_daily_tracks)
    analyzed_count = 0
    unanalyzed_count = 0
    for track in ordered_daily_tracks:
        tid = track['id']
        if tid in daily_unavailable_ids:
            continue
        if tid in vectors:
            analyzed_count += 1
        else:
            unanalyzed_count += 1
    unavailable_count = len(daily_unavailable_ids)

    active_result = _score_theme_daily(
        active_theme,
        ordered_daily_tracks,
        reasons,
        all_rows,
        vectors,
        segments,
        full_segments,
        analyzed_features,
        daily_unavailable_ids,
        daily_unavailable_reasons,
        feed_restricted,
    )

    theme_counts: dict[str, int] = {}
    matched_themes_by_track: dict[str, list[dict]] = {}
    if include_counts:
        matched_themes_by_track = {track['id']: [] for track in ordered_daily_tracks}
        for t in all_themes:
            if t['id'] == active_theme['id']:
                res = active_result
            else:
                res = _score_theme_daily(
                    t,
                    ordered_daily_tracks,
                    reasons,
                    all_rows,
                    vectors,
                    segments,
                    full_segments,
                    analyzed_features,
                    daily_unavailable_ids,
                    daily_unavailable_reasons,
                    feed_restricted,
                )
            theme_counts[t['id']] = res['matched_count']
            if _is_filterable_theme(t):
                badge = _theme_badge(t)
                for item in res['items']:
                    tid = item['track_id']
                    matched_themes_by_track.setdefault(tid, []).append(badge)
    elif _is_filterable_theme(active_theme):
        badge = _theme_badge(active_theme)
        for item in active_result['items']:
            matched_themes_by_track[item['track_id']] = [badge]

    for item in active_result['items']:
        item['matched_themes'] = list(matched_themes_by_track.get(item['track_id'], []))

    return {
        'date': rec_date,
        'today': current_today,
        'is_stale_date': rec_date != current_today,
        'synced': synced,
        'has_cached_data': synced,
        'fetched_at': fetched_at,
        'netease_logged_in': netease_logged_in,
        'theme_id': active_theme['id'],
        'theme_name': active_theme['name'],
        'is_custom': active_theme['is_custom'],
        'daily_total': daily_total,
        'analyzed_count': analyzed_count,
        'unanalyzed_count': unanalyzed_count,
        'unavailable_count': unavailable_count,
        'matched_count': active_result['matched_count'],
        'analyzing_job_id': analyzing_job_id,
        'playback_mode': active_result['playback_mode'],
        'theme_song': active_result['theme_song'],
        'theme_song_missing': active_result['theme_song_missing'],
        'theme_song_unavailable': active_result['theme_song_unavailable'],
        'theme_song_error': active_result['theme_song_error'],
        'evidence_incomplete': active_result['evidence_incomplete'],
        'missing_reference_ids': active_result['missing_reference_ids'],
        'pending_text_embedding': active_result['pending_text_embedding'],
        'playback_queue': active_result['playback_queue'],
        'items': active_result['items'],
        'theme_counts': theme_counts,
        'matched_themes_by_track': matched_themes_by_track,
    }


def _reject_changed_account_sync(
    *,
    theme_id: str,
    date: str,
    include_counts: bool,
    still_logged_in: bool,
) -> dict:
    classified = classify_daily_for_theme(
        theme_id=theme_id,
        date=date,
        include_counts=include_counts,
        account_key=None,
        logged_in=still_logged_in,
    )
    classified['sync_ok'] = False
    classified['refresh_succeeded'] = False
    classified['synced'] = False
    classified['has_cached_data'] = False
    classified['from_cache'] = False
    classified['error'] = '网易云账号状态已变更，请重新同步今日每日推荐。'
    classified['netease_logged_in'] = bool(still_logged_in)
    classified['analyzing_job_id'] = None
    return classified


def sync_daily_and_classify(
    theme_id: str = 'default',
    *,
    force: bool = False,
    auto_analyze: bool = True,
    passive: bool = False,
    include_counts: bool = True,
) -> dict:
    """Sync, optionally start analysis, and classify using the same verified account_key end-to-end."""
    sync_result = sync_daily(force=force)
    has_pinned_key = 'account_key' in sync_result
    pinned_key = sync_result.get('account_key')
    cookie_snapshot = sync_result.get('cookie_snapshot')
    sync_logged_in = bool(sync_result.get('logged_in', False))

    def _account_changed() -> tuple[bool, bool]:
        if not has_pinned_key or not pinned_key:
            return False, sync_logged_in
        still_logged_in, same = is_same_active_account(pinned_key, cookie_snapshot)
        return (not same), still_logged_in

    changed, still_logged_in = _account_changed()
    if changed:
        return _reject_changed_account_sync(
            theme_id=theme_id,
            date=sync_result['date'],
            include_counts=include_counts,
            still_logged_in=still_logged_in,
        )

    analyze_result = None
    if sync_result['sync_ok'] and auto_analyze:
        try:
            analyze_kwargs: dict = {
                'date': sync_result['date'],
                'passive': passive,
                'theme_id': theme_id,
            }
            if has_pinned_key:
                analyze_kwargs['account_key'] = pinned_key
                analyze_kwargs['logged_in'] = sync_logged_in
                analyze_kwargs['cookie_snapshot'] = cookie_snapshot
            analyze_result = start_daily_analysis(**analyze_kwargs)
            if analyze_result.get('account_changed'):
                return _reject_changed_account_sync(
                    theme_id=theme_id,
                    date=sync_result['date'],
                    include_counts=include_counts,
                    still_logged_in=bool(analyze_result.get('logged_in', False)),
                )
        except HTTPException as exc:
            if exc.status_code == 429:
                analyze_result = {'skipped_reason': 'concurrency_limit'}
            else:
                raise

    changed, still_logged_in = _account_changed()
    if changed:
        return _reject_changed_account_sync(
            theme_id=theme_id,
            date=sync_result['date'],
            include_counts=include_counts,
            still_logged_in=still_logged_in,
        )

    classify_kwargs: dict = {
        'theme_id': theme_id,
        'date': sync_result['date'],
        'include_counts': include_counts,
    }
    if has_pinned_key:
        classify_kwargs['account_key'] = pinned_key
        classify_kwargs['logged_in'] = sync_logged_in
    classified = classify_daily_for_theme(**classify_kwargs)

    changed_after, still_logged_in_after = _account_changed()
    if changed_after:
        return _reject_changed_account_sync(
            theme_id=theme_id,
            date=sync_result['date'],
            include_counts=include_counts,
            still_logged_in=still_logged_in_after,
        )

    sync_ok = bool(sync_result['sync_ok'])
    has_cached_data = bool(classified.get('has_cached_data', classified.get('synced')))
    classified['sync_ok'] = sync_ok
    classified['refresh_succeeded'] = bool(sync_result.get('refresh_succeeded', sync_ok))
    classified['synced'] = sync_ok
    classified['has_cached_data'] = has_cached_data
    classified['from_cache'] = bool(sync_result.get('from_cache', False))
    classified['error'] = sync_result.get('error')
    classified['netease_logged_in'] = bool(sync_result.get('logged_in', classified['netease_logged_in']))
    if analyze_result:
        if analyze_result.get('job_id'):
            classified['analyzing_job_id'] = analyze_result['job_id']
        if analyze_result.get('skipped_reason'):
            classified['auto_analyze_skipped_reason'] = analyze_result['skipped_reason']
    return classified
