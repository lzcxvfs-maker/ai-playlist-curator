"""Persistent arrangement state and cache-only rescoring. No audio/model writes."""
import json
import logging
import re
import time
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from fastapi import HTTPException
from pydantic import ValidationError
from . import db, themes
from .classifier import (
    rank, acoustic_axes, AXIS_KEYS, AXIS_ALIASES, BORDERLINE_MARGIN, classify_tier,
    _normalize_axes, _resolve_active_axes,
)
from .engine import FULL_MODEL_VERSION, LEGACY_FULL_MODEL_VERSION, MODEL_VERSION, needs_stem_refresh
from .schemas import (
    Criteria, SessionCreateRequest, SessionPayload, RescoreRequest, SessionPatchRequest,
    ApplyThemeRequest, MAX_SCOPE_IDS, MAX_OVERRIDE_IDS, MAX_REFERENCE_IDS, cutoff_from_strictness, strictness_from_cutoff,
)

logger = logging.getLogger(__name__)
_cache_readers = ThreadPoolExecutor(max_workers=8, thread_name_prefix='cached-vectors')


def _safe_error_loc(loc: tuple) -> str:
    parts: list[str] = []
    prev = None
    for part in loc:
        if isinstance(part, int):
            parts.append(f'[{part}]')
        elif prev in ('positive_weights', 'negative_weights', 'axes'):
            parts.append('*')
        else:
            parts.append(str(part))
        prev = part
    return '.'.join(parts) or 'payload'


def _validation_error_summary(exc: ValidationError) -> tuple[int, str]:
    errs = exc.errors(include_url=False, include_context=False, include_input=False)
    summary = ', '.join(
        f"{_safe_error_loc(e.get('loc', ()))}:{e.get('type', 'validation_error')}"
        for e in errs[:10]
    )
    return len(errs), summary or 'unknown'


def _dedupe_clamp_ids(raw, limit: int, label: str, session_id: str | None) -> list[str]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        logger.warning('Session %s field %s had invalid type %s; coerced to [] on read', session_id or '-', label, type(raw).__name__)
        return []
    cleaned = list(dict.fromkeys(item for item in raw if isinstance(item, str) and item))
    if len(cleaned) != len(raw):
        logger.warning('Session %s field %s deduplicated/filtered from %d to %d items on read', session_id or '-', label, len(raw), len(cleaned))
    if len(cleaned) > limit:
        logger.warning('Session %s field %s truncated from %d to %d on read', session_id or '-', label, len(cleaned), limit)
        cleaned = cleaned[:limit]
    return cleaned


def _normalize_session_payload_for_read(raw_payload, *, session_id: str | None = None) -> dict:
    """Defensively normalize persisted session rows on read so legacy oversized rows never break GET /api/sessions."""
    if not isinstance(raw_payload, dict):
        logger.warning('Session %s payload had invalid type %s; using defaults on read', session_id or '-', type(raw_payload).__name__)
        return SessionPayload().model_dump()
    data = dict(raw_payload)
    data['theme_id'] = themes.normalize_theme_id(data.get('theme_id')) or 'default'
    data['scope_ids'] = _dedupe_clamp_ids(data.get('scope_ids'), MAX_SCOPE_IDS, 'scope_ids', session_id)
    data['loose_track_ids'] = _dedupe_clamp_ids(data.get('loose_track_ids'), MAX_SCOPE_IDS, 'loose_track_ids', session_id)

    raw_folders = data.get('library_folders')
    if isinstance(raw_folders, list):
        if len(raw_folders) > 100:
            logger.warning('Session %s library_folders truncated from %d to 100 on read', session_id or '-', len(raw_folders))
            raw_folders = raw_folders[:100]
        norm_folders = []
        for folder in raw_folders:
            if not isinstance(folder, dict):
                continue
            item = dict(folder)
            item['track_ids'] = _dedupe_clamp_ids(item.get('track_ids'), MAX_SCOPE_IDS, 'library_folders.track_ids', session_id)
            norm_folders.append(item)
        data['library_folders'] = norm_folders
    elif raw_folders is not None:
        data['library_folders'] = []

    raw_overrides = data.get('overrides') if isinstance(data.get('overrides'), dict) else {}
    data['overrides'] = {
        'pinned_ids': _dedupe_clamp_ids(raw_overrides.get('pinned_ids'), MAX_OVERRIDE_IDS, 'overrides.pinned_ids', session_id),
        'excluded_ids': _dedupe_clamp_ids(raw_overrides.get('excluded_ids'), MAX_OVERRIDE_IDS, 'overrides.excluded_ids', session_id),
    }

    raw_criteria = dict(data['criteria']) if isinstance(data.get('criteria'), dict) else {}
    pos_ids = _dedupe_clamp_ids(raw_criteria.get('positive_ids'), MAX_REFERENCE_IDS, 'criteria.positive_ids', session_id)
    pos_set = set(pos_ids)
    neg_ids = [
        i for i in _dedupe_clamp_ids(raw_criteria.get('negative_ids'), MAX_REFERENCE_IDS, 'criteria.negative_ids', session_id)
        if i not in pos_set
    ]
    raw_criteria['positive_ids'] = pos_ids
    raw_criteria['negative_ids'] = neg_ids
    if isinstance(raw_criteria.get('active_axes'), list) and len(raw_criteria['active_axes']) > 12:
        logger.warning('Session %s criteria.active_axes truncated from %d to 12 on read', session_id or '-', len(raw_criteria['active_axes']))
        raw_criteria['active_axes'] = raw_criteria['active_axes'][:12]
    data['criteria'] = raw_criteria

    raw_messages = data.get('messages')
    if isinstance(raw_messages, list) and len(raw_messages) > 200:
        logger.warning('Session %s messages truncated from %d to 200 on read', session_id or '-', len(raw_messages))
        data['messages'] = raw_messages[-200:]

    try:
        return SessionPayload.model_validate(data).model_dump()
    except ValidationError as exc:
        err_count, err_summary = _validation_error_summary(exc)
        logger.warning(
            'Session %s required defensive fallback normalization on read (%d error(s): %s)',
            session_id or '-',
            err_count,
            err_summary,
        )
        if isinstance(data.get('cutoff_count'), (int, float)) and not isinstance(data.get('cutoff_count'), bool):
            data['cutoff_count'] = max(0, min(MAX_SCOPE_IDS, int(data['cutoff_count'])))
        else:
            data['cutoff_count'] = None
        if isinstance(data.get('cutoff_score'), (int, float)) and not isinstance(data.get('cutoff_score'), bool) and np.isfinite(data['cutoff_score']):
            data['cutoff_score'] = max(0.0, min(100.0, float(data['cutoff_score'])))
        else:
            data['cutoff_score'] = themes.DEFAULT_THEME_CUTOFF
        for key in ('positive_weights', 'negative_weights'):
            if not isinstance(data.get(key), dict):
                data[key] = {}
        if isinstance(data.get('messages'), list):
            from .schemas import SessionMessage
            valid_msgs = []
            for msg in data['messages']:
                try:
                    valid_msgs.append(SessionMessage.model_validate(msg).model_dump())
                except ValidationError:
                    continue
            data['messages'] = valid_msgs[-200:]
        try:
            return SessionPayload.model_validate(data).model_dump()
        except ValidationError as exc2:
            err_count2, err_summary2 = _validation_error_summary(exc2)
            logger.warning(
                'Session %s reset to default payload on read after fallback (%d error(s): %s)',
                session_id or '-',
                err_count2,
                err_summary2,
            )
            return SessionPayload(theme_id=data['theme_id']).model_dump()


def _vector_pair(track_id):
    return track_id, load_vector(track_id), load_vector(track_id, segments=True), load_vector(track_id, full=True)

def decode(row):
    try:
        raw_payload = json.loads(row['payload'])
    except (TypeError, ValueError):
        raw_payload = {}
    payload = _normalize_session_payload_for_read(raw_payload, session_id=row['id'])
    return {**dict(row), 'payload': payload}

def list_sessions():
    with db.connection() as conn:
        return [decode(r) for r in conn.execute('SELECT * FROM sessions ORDER BY updated DESC LIMIT 50')]

def get(session_id):
    with db.connection() as conn:
        row = conn.execute('SELECT * FROM sessions WHERE id=?', (session_id,)).fetchone()
    if row is None:
        raise HTTPException(404, '这次歌单整理已不存在。')
    return decode(row)

def create(request=None):
    request = request or SessionCreateRequest()
    payload = request.payload.model_copy(update={'theme_id': themes.normalize_theme_id(request.payload.theme_id) or 'default'})
    now, session_id = time.time(), db.uid()
    with db.connection() as conn:
        conn.execute('INSERT INTO sessions VALUES(?,?,?,?,?)',
                     (session_id, request.name, db.encode(payload.model_dump()), now, now))
    return get(session_id)

def current():
    records = list_sessions()
    return records[0] if records else create()

def _merge_screening_fields(current, changes):
    merged = {**current, **changes}
    strictness = (changes.get('criteria') or {}).get('strictness')
    if strictness is not None and 'cutoff_score' not in changes:
        old_score = current.get('cutoff_score')
        if old_score is None or (isinstance(old_score, (int, float)) and np.isfinite(old_score)
                                 and strictness != strictness_from_cutoff(old_score)):
            merged['cutoff_score'] = cutoff_from_strictness(strictness)
            merged['cutoff_count'] = changes.get('cutoff_count')
    # Editing a reopened playlist creates a new selection, including API/Agent
    # edits that don't pass through the workspace's change handler.
    if current.get('opened_playlist_id') and 'opened_playlist_id' not in changes:
        fields = ('scope_ids', 'criteria', 'overrides', 'axes', 'positive_weights',
                  'negative_weights', 'cutoff_score', 'cutoff_count')
        if any(merged.get(key) != current.get(key) for key in fields):
            merged['opened_playlist_id'] = ''
    return merged


def patch(session_id, request):
    changes = request.model_dump(exclude_unset=True)
    with db.connection() as conn:
        conn.execute('BEGIN IMMEDIATE')
        row = conn.execute('SELECT * FROM sessions WHERE id=?', (session_id,)).fetchone()
        if row is None:
            raise HTTPException(404, '这次歌单整理已不存在。')
        try:
            raw_current = json.loads(row['payload'])
        except (TypeError, ValueError) as exc:
            logger.warning('Session %s patch rejected: unreadable raw payload JSON', session_id)
            raise HTTPException(400, '当前会话配置已损坏，无法安全更新，请先修复或新建会话。') from exc
        if not isinstance(raw_current, dict):
            logger.warning('Session %s patch rejected: non-dict raw payload (%s)', session_id, type(raw_current).__name__)
            raise HTTPException(400, '当前会话配置格式无效，无法安全更新。')
        expected = changes.pop('expected_version', None)
        if expected is not None and expected != raw_current.get('version', 1):
            raise HTTPException(409, '这次整理已在别处更新，请刷新后再试。')
        name = changes.pop('name', row['name'])
        merged = _merge_screening_fields(raw_current, changes)
        if 'theme_id' not in merged or merged['theme_id'] is None or isinstance(merged['theme_id'], str):
            merged['theme_id'] = themes.normalize_theme_id(merged.get('theme_id')) or 'default'
        try:
            payload = SessionPayload.model_validate(merged)
        except ValidationError as exc:
            err_count, err_summary = _validation_error_summary(exc)
            logger.warning(
                'Session %s patch rejected due to payload validation (%d error(s): %s)',
                session_id,
                err_count,
                err_summary,
            )
            raise HTTPException(400, '当前会话配置超出容量限制或格式无效，已保留原会话数据；请先精简或修复相关字段后再试。') from exc
        valid = {r[0] for r in conn.execute('SELECT id FROM tracks')}
        payload.scope_ids = [i for i in payload.scope_ids if i in valid]
        payload.loose_track_ids = [i for i in payload.loose_track_ids if i in valid]
        for folder in payload.library_folders:
            folder.track_ids = [i for i in folder.track_ids if i in valid]
        for key in ('positive_ids', 'negative_ids'):
            setattr(payload.criteria, key, [i for i in getattr(payload.criteria, key) if i in valid])
        for key in ('positive_weights', 'negative_weights'):
            setattr(payload, key, {i: w for i, w in getattr(payload, key).items() if i in valid})
            setattr(payload.criteria, key, {i: w for i, w in getattr(payload.criteria, key).items() if i in valid})
        for key in ('pinned_ids', 'excluded_ids'):
            setattr(payload.overrides, key, [i for i in getattr(payload.overrides, key) if i in valid])
        payload.version = payload.version + 1
        conn.execute('UPDATE sessions SET name=?,payload=?,updated=? WHERE id=?',
                     (name, db.encode(payload.model_dump()), time.time(), session_id))
        result = decode(conn.execute('SELECT * FROM sessions WHERE id=?', (session_id,)).fetchone())
    return result

def delete(session_id):
    with db.connection() as conn:
        if not conn.execute('DELETE FROM sessions WHERE id=?', (session_id,)).rowcount:
            raise HTTPException(404, '这次歌单整理已不存在。')
    return {'id': session_id, 'deleted': True}


def apply_theme(session_id, request: ApplyThemeRequest):
    theme = themes.get_theme(request.theme_id)
    if theme is None:
        raise HTTPException(404, '主题不存在。')
    with db.connection() as conn:
        conn.execute('BEGIN IMMEDIATE')
        row = conn.execute('SELECT * FROM sessions WHERE id=?', (session_id,)).fetchone()
        if row is None:
            raise HTTPException(404, '这次歌单整理已不存在。')
        current_payload = json.loads(row['payload'])
        if isinstance(current_payload, dict) and current_payload.get('theme_id'):
            current_payload['theme_id'] = themes.normalize_theme_id(current_payload['theme_id']) or 'default'
        try:
            payload = SessionPayload(**current_payload)
        except ValidationError as exc:
            raise HTTPException(400, '当前会话配置超出容量限制，请先精简范围或调整后再试。') from exc
        payload.theme_id = theme['id']
        if request.auto_atmosphere is not None:
            payload.auto_atmosphere = request.auto_atmosphere
        if request.force:
            payload.opened_playlist_id = ''
            valid = {r[0] for r in conn.execute('SELECT id FROM tracks')}
            if theme['has_preset']:
                base_criteria = Criteria().model_dump()
                base_criteria.update(theme['criteria'])
                existing_pos = [i for i in (theme.get('positive_track_ids') or []) if i in valid]
                existing_neg = [i for i in (theme.get('negative_track_ids') or []) if i in valid and i not in set(existing_pos)]
                raw_pw = themes._coalesce_weights(theme.get('positive_weights'), base_criteria.get('positive_weights'))
                raw_nw = themes._coalesce_weights(theme.get('negative_weights'), base_criteria.get('negative_weights'))
                pos_weights = {i: float(raw_pw[i]) for i in existing_pos if i in raw_pw}
                neg_weights = {i: float(raw_nw[i]) for i in existing_neg if i in raw_nw}
                base_criteria['positive_ids'] = existing_pos
                base_criteria['negative_ids'] = existing_neg
                base_criteria['positive_weights'] = pos_weights
                base_criteria['negative_weights'] = neg_weights
                base_criteria['axes'] = dict(theme['axes'])
                payload.criteria = Criteria.model_validate(base_criteria)
                payload.axes = dict(theme['axes'])
                payload.positive_weights = pos_weights
                payload.negative_weights = neg_weights
                payload.cutoff_score = float(theme.get('cutoff_score', themes.DEFAULT_THEME_CUTOFF))
                payload.cutoff_count = None
            else:
                payload.criteria = payload.criteria.model_copy(update={
                    'description': '', 'model_prompt': '', 'filter_mode': 'auto', 'active_axes': [],
                    'style': '', 'vocals': '', 'melody': '', 'rhythm': '', 'mood': '', 'energy': '',
                    'positive_ids': [], 'negative_ids': [],
                    'positive_ref_strength': 1.0, 'negative_ref_strength': 1.0, 'strictness': 50,
                    'positive_weights': {}, 'negative_weights': {}, 'axes': {},
                })
                payload.axes = {}
                payload.positive_weights = {}
                payload.negative_weights = {}
                payload.cutoff_score = themes.DEFAULT_THEME_CUTOFF
                payload.cutoff_count = None
        payload.version = current_payload.get('version', 1) + 1
        try:
            validated_payload = SessionPayload.model_validate(payload.model_dump())
        except ValidationError as exc:
            raise HTTPException(400, '套用主题后的会话配置超出容量限制，已保留原会话。') from exc
        conn.execute('UPDATE sessions SET payload=?,updated=? WHERE id=?',
                     (db.encode(validated_payload.model_dump()), time.time(), session_id))
        result = decode(conn.execute('SELECT * FROM sessions WHERE id=?', (session_id,)).fetchone())
    rescore_data = rescore(session_id, allow_model_load=False) if request.force else None
    return {**result, 'rescore': rescore_data}


def compute_calibrated_axes(
    positive_ids,
    current_axes: dict | None,
    current_criteria: dict | None,
    *,
    overwrite_touched: bool = False,
    touched_keys=(),
) -> dict:
    """Compute calibrated 9-axis values and updated criteria from analyzed positive references."""
    pos_set = {i for i in (positive_ids or []) if isinstance(i, str) and i}
    measured = []
    if pos_set:
        with db.connection() as conn:
            for row in conn.execute('SELECT id,analysis FROM tracks WHERE analysis IS NOT NULL'):
                if row['id'] not in pos_set:
                    continue
                try:
                    features = json.loads(row['analysis'])
                except (ValueError, TypeError):
                    continue
                if isinstance(features, dict) and features.get('model') == MODEL_VERSION and load_vector(row['id']) is not None:
                    measured.append(acoustic_axes(features))
    axes = {key: 0.0 for key in AXIS_KEYS}
    existing_axes = current_axes or {}
    axes.update(existing_axes)
    for alias, key in AXIS_ALIASES.items():
        if key not in existing_axes and alias in axes:
            axes[key] = axes[alias]
    touched = {AXIS_ALIASES.get(key, key) for key in (touched_keys or ())}
    calibrated = []
    next_criteria = dict(current_criteria or {})
    if measured:
        for key in AXIS_KEYS:
            if not overwrite_touched and (key in touched or axes[key] != 0):
                continue
            mean = float(np.mean([item[key] for item in measured]))
            axes[key] = 0.0 if abs(mean) < .15 else round(float(np.clip(mean, -.75, .75)), 3)
            calibrated.append(key)
        for alias, key in AXIS_ALIASES.items():
            if alias in axes:
                axes[alias] = axes[key]
        active_axes = [key for key in AXIS_KEYS if abs(float(axes.get(key, 0.0) or 0.0)) >= 0.05]
        next_criteria['active_axes'] = active_axes
        if active_axes and next_criteria.get('filter_mode') == 'style':
            next_criteria['filter_mode'] = 'hybrid'
    else:
        active_axes = [key for key in AXIS_KEYS if abs(float(axes.get(key, 0.0) or 0.0)) >= 0.05]
    return {
        'axes': axes,
        'active_axes': active_axes,
        'criteria': next_criteria,
        'calibrated_keys': calibrated,
        'analyzed_ref_count': len(measured),
    }


def calibrate_axes(session_id, request):
    record = get(session_id)
    payload = record['payload']
    result = compute_calibrated_axes(
        payload['criteria']['positive_ids'],
        payload.get('axes'),
        payload.get('criteria'),
        overwrite_touched=bool(request.overwrite_touched),
        touched_keys=request.touched_keys,
    )
    if result['analyzed_ref_count']:
        patch(
            session_id,
            SessionPatchRequest(
                axes=result['axes'],
                criteria=result['criteria'],
                expected_version=payload.get('version', 1),
            ),
        )
    return {
        'axes': result['axes'],
        'active_axes': result['active_axes'],
        'calibrated_keys': result['calibrated_keys'],
        'analyzed_ref_count': result['analyzed_ref_count'],
    }

def normalize_title(title):
    return re.sub(r'\s+', '', title).casefold()

def restriction(track, local_titles):
    error = track.get('error') or ''
    if not error:
        return None
    trial = '试听片段' in error or '仅试听' in error
    permission = any(k in error for k in ('无播放权', 'VIP', '版权', '地区限制', '未授权'))
    if not (trial or permission):
        return None
    return {'track_id': track['id'], 'title': track['title'], 'artist': track['artist'],
            'reason_code': 'trial_only' if trial else 'no_permission' if permission else 'unavailable',
            'message': '只有试听片段，暂不参与完整歌曲比较' if trial else '当前账号暂时无法播放完整歌曲',
            'can_match_local': normalize_title(track['title']) in local_titles}

@lru_cache(maxsize=4096)
def _read_vector(path, modified_ns, size, segments):
    value = np.load(path, allow_pickle=False)
    if segments:
        valid = value.ndim == 2 and 0 < value.shape[0] <= 1000 and value.shape[1] == 512
    else:
        valid = value.shape == (512,)
    if not valid or not np.isfinite(value).all():
        return None
    norms = np.linalg.norm(value, axis=-1, keepdims=True)
    if np.any(norms < 1e-8):
        return None
    value = np.asarray(value / norms, dtype=np.float32)
    value.flags.writeable = False
    return value

def load_vector(track_id, segments=False, full=False):
    # Track IDs are database values, nevertheless never permit a cache path escape.
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,128}', track_id):
        return None
    suffix = '.fullseg.npy' if full else '.seg.npy' if segments else '.npy'
    path = db.DATA / 'features' / f'{track_id}{suffix}'
    try:
        stat = path.stat()
        return _read_vector(str(path), stat.st_mtime_ns, stat.st_size, bool(segments or full))
    except (OSError, ValueError, EOFError):
        return None

def attach_cached_segments(track_id, features, part, full_part, segments, full_segments):
    """A cache entry is usable only with its matching window metadata."""
    if part is not None and part.shape[0] == len(features.get('windows') or []):
        segments[track_id] = part
    if (full_part is not None
            and features.get('full_model') in (FULL_MODEL_VERSION, LEGACY_FULL_MODEL_VERSION)
            and full_part.shape[0] == len(features.get('full_windows') or [])):
        full_segments[track_id] = full_part


def rescore(session_id, request=None, *, allow_model_load=True):
    started = time.perf_counter()
    record = get(session_id)
    changes = (request or RescoreRequest()).model_dump(exclude_unset=True)
    merged = _merge_screening_fields(record['payload'], changes)
    merged['theme_id'] = themes.normalize_theme_id(merged.get('theme_id')) or 'default'
    payload = SessionPayload(**merged)
    references = payload.criteria.positive_ids + payload.criteria.negative_ids
    ids = list(dict.fromkeys(payload.scope_ids + references))
    with db.connection() as conn:
        rows = {r['id']: dict(r) for r in conn.execute('SELECT * FROM tracks')}
    local_titles = {normalize_title(t['title']) for t in rows.values() if t['source'] == 'local' and t['path'] and Path(t['path']).is_file()}
    eligible = [i for i in ids if i in rows and not restriction(rows[i], local_titles)]
    loaded = {i: (v, s, f) for i, v, s, f in _cache_readers.map(_vector_pair, eligible)}
    metadata = {}
    for track_id in ids:
        try:
            features = json.loads(rows.get(track_id, {}).get('analysis') or 'null')
        except (ValueError, TypeError):
            features = None
        metadata[track_id] = features if isinstance(features, dict) else None
    versions = {f.get('model') for f in metadata.values() if f}
    mixed_versions = len(versions) > 1
    stale = [i for i, f in metadata.items() if f and f.get('model') != MODEL_VERSION]
    vectors, segments, full_segments, available, missing, restricted = {}, {}, {}, [], [], []
    for track_id in ids:
        track = rows.get(track_id)
        if track is None:
            missing.append(track_id)
            continue
        limited = restriction(track, local_titles)
        if limited:
            restricted.append(limited)
            continue
        vector, part, full_part = loaded[track_id]
        features = metadata[track_id]
        valid_features = isinstance(features, dict) and all(isinstance(features.get(k), (float, int)) and np.isfinite(features[k]) for k in ('tempo_bpm', 'rms_db', 'sampled_seconds')) and isinstance(features.get('tags'), list)
        if vector is None or not valid_features or needs_stem_refresh(features) or (mixed_versions and track_id in stale):
            missing.append(track_id)
            continue
        vectors[track_id] = vector
        attach_cached_segments(track_id, features, part, full_part, segments, full_segments)
        available.append({**track, 'analysis': features})
    # Pure skin switches (PATCH {theme_id}) must never inject theme criteria/axes/references.
    configured = payload.criteria
    criteria = configured.model_copy(update={
        'positive_ids': [i for i in configured.positive_ids if i in vectors],
        'negative_ids': [i for i in configured.negative_ids if i in vectors],
    })
    candidates = [t for t in available if t['id'] in payload.scope_ids]
    missing_positive = configured.positive_ref_strength and configured.positive_ids and not criteria.positive_ids
    missing_negative = configured.negative_ref_strength and configured.negative_ids and not criteria.negative_ids
    if missing_positive or (missing_negative and not (criteria.positive_ids and criteria.positive_ref_strength)):
        has_text = any(getattr(criteria, k).strip() for k in ('model_prompt', 'description', 'style', 'vocals', 'melody', 'rhythm', 'mood', 'energy'))
        if not has_text and not _resolve_active_axes(criteria, _normalize_axes(payload.axes or criteria.axes)):
            candidates = []  # Missing enabled reference evidence cannot imply a perfect match.
    pos_weights = themes._coalesce_weights(payload.positive_weights, criteria.positive_weights)
    neg_weights = themes._coalesce_weights(payload.negative_weights, criteria.negative_weights)
    results = rank(candidates, vectors, criteria, available, segment_embeddings=segments,
                   full_segment_embeddings=full_segments,
                   positive_weights=pos_weights, negative_weights=neg_weights,
                   axes=payload.axes, cutoff_score=payload.cutoff_score,
                   allow_model_load=allow_model_load) if candidates else []
    if payload.cutoff_count is not None:
        if payload.cutoff_count <= 0:
            effective_tier_cutoff = (results[0]['score'] if results else 100.0) + BORDERLINE_MARGIN + 0.1
        elif payload.cutoff_count < len(results):
            effective_tier_cutoff = (results[payload.cutoff_count - 1]['score'] + results[payload.cutoff_count]['score']) / 2.0
        else:
            effective_tier_cutoff = (results[-1]['score'] if results else 0.0) - BORDERLINE_MARGIN - 0.1
    else:
        effective_tier_cutoff = payload.cutoff_score
    for index, item in enumerate(results, 1):
        tid = item['track_id']
        state = 'excluded' if tid in payload.overrides.excluded_ids else 'pinned' if tid in payload.overrides.pinned_ids else 'none'
        item['override_state'] = state
        item['included'] = False if state == 'excluded' else True if state == 'pinned' else index <= payload.cutoff_count if payload.cutoff_count is not None else item['score'] >= payload.cutoff_score
        item['tier'] = classify_tier(item['score'], effective_tier_cutoff, override_state=state)
    tier_counts = {
        'recommended': sum(r['tier'] == 'recommended' for r in results),
        'borderline': sum(r['tier'] == 'borderline' for r in results),
        'excluded': sum(r['tier'] == 'excluded' for r in results),
    }
    return {'session_id': session_id, 'elapsed_ms': round((time.perf_counter() - started) * 1000, 3),
            'threshold': payload.cutoff_score, 'cutoff_score': payload.cutoff_score, 'cutoff_count': payload.cutoff_count,
            'borderline_margin': BORDERLINE_MARGIN,
            'included_duration_seconds': float(sum(max(0, rows[r['track_id']]['duration'] or 0) for r in results if r['included'])),
            'results': results, 'missing_ids': missing, 'missing_reference_ids': [i for i in references if i not in vectors],
            'stale_ids': stale, 'mixed_versions': mixed_versions, 'current_model_version': MODEL_VERSION,
            'restricted': restricted, 'tier_counts': tier_counts,
            'counts': {'total': len(set(payload.scope_ids)), 'scored': len(results),
                'included': sum(r['included'] for r in results), 'pinned': sum(r['override_state'] == 'pinned' for r in results),
                'excluded': sum(r['override_state'] == 'excluded' for r in results), 'missing': len(missing), 'restricted': len(restricted)}}
