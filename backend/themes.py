"""Authoritative V4 atmosphere theme definitions, custom theme CRUD, and theme song overrides."""
from copy import deepcopy
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
from typing import Annotated, Literal, TYPE_CHECKING
import uuid
import warnings

from fastapi import HTTPException
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import AfterValidator, BeforeValidator

from . import db

if TYPE_CHECKING:
    from .schemas import AtmosphereMaterial

LEGACY_THEME_ALIASES: dict[str, str] = {
    'sunset_sea': 'rain_study',
    'midnight_store': 'night_drive',
}

BUILTIN_THEME_IDS: tuple[str, ...] = (
    'default',
    'rain_study',
    'night_drive',
)

# Retained alias for backwards compatibility with existing imports/tests.
THEME_IDS: tuple[str, ...] = BUILTIN_THEME_IDS

CUSTOM_THEME_ID_RE = re.compile(r'^custom_[a-zA-Z0-9_-]{4,40}$')
BUILTIN_IMAGE_RE = re.compile(r'^/themes/[a-zA-Z0-9_-]+\.(?:webp|png|jpg)$')
ACCENT_RGB_RE = re.compile(r'^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$')

THEME_IMAGE_MAX_BYTES = 8 * 1024 * 1024
THEME_IMAGE_MAX_EDGE = 2560
THEME_IMAGE_MAX_PIXELS = 40_000_000
THEME_IMAGE_FORMATS: dict[str, tuple[str, str]] = {
    'PNG': ('png', 'image/png'),
    'JPEG': ('jpg', 'image/jpeg'),
    'WEBP': ('webp', 'image/webp'),
}
THEME_IMAGE_EXT_TO_MIME: dict[str, str] = {ext: mime for ext, mime in THEME_IMAGE_FORMATS.values()}
DEFAULT_THEME_CUTOFF = 55.0


def _normalize_legacy_theme(value):
    if isinstance(value, str):
        stripped = value.strip()
        return LEGACY_THEME_ALIASES.get(stripped, stripped)
    return value


def _validate_theme_id_format(value: str) -> str:
    if value in BUILTIN_THEME_IDS or CUSTOM_THEME_ID_RE.fullmatch(value):
        return value
    raise ValueError('无效的主题 ID。')


def validate_accent_rgb(value: str | None) -> str:
    if value is None:
        return ''
    if not isinstance(value, str):
        raise ValueError('强调色 accent_rgb 须为字符串。')
    trimmed = value.strip()
    if not trimmed:
        return ''
    match = ACCENT_RGB_RE.fullmatch(trimmed)
    if not match:
        raise ValueError('强调色 accent_rgb 须为三个 0 到 255 的整数，例如 "229, 154, 125"。')
    parts = [int(group) for group in match.groups()]
    if any(n < 0 or n > 255 for n in parts):
        raise ValueError('强调色 accent_rgb 须为三个 0 到 255 的整数，例如 "229, 154, 125"。')
    return f'{parts[0]}, {parts[1]}, {parts[2]}'


def validate_theme_image_ref(value: str | None, theme_id: str | None = None) -> str:
    if value is None:
        return ''
    if not isinstance(value, str):
        raise ValueError('主题图片路径须为字符串。')
    trimmed = value.strip()
    if not trimmed:
        return ''
    if BUILTIN_IMAGE_RE.fullmatch(trimmed):
        return trimmed
    if theme_id and trimmed == f'/api/themes/{theme_id}/image':
        return trimmed
    raise ValueError('主题图片路径不受支持，请通过主题图片上传接口设置。')


BuiltinThemeId = Annotated[
    Literal[
        'default',
        'rain_study',
        'night_drive',
    ],
    BeforeValidator(_normalize_legacy_theme),
]

ThemeId = Annotated[
    str,
    BeforeValidator(_normalize_legacy_theme),
    AfterValidator(_validate_theme_id_format),
]


THEMES: tuple[dict, ...] = (
    {
        'id': 'default',
        'name': '原声',
        'tagline': '听见同频之声',
        'alt_taglines': [
            '留一点空白给耳朵',
            '从第一声呼吸听起',
            '一首歌的留白',
            '此刻，听见回声',
        ],
        'image': None,
        'base_theme_id': 'default',
        'accent_rgb': '',
        'auto_atmosphere': False,
        'has_preset': False,
        'is_custom': False,
        'axes': {},
        'criteria': {},
        'positive_track_ids': [],
        'negative_track_ids': [],
        'positive_weights': {},
        'negative_weights': {},
        'cutoff_score': DEFAULT_THEME_CUTOFF,
        'theme_song_track_id': None,
        'theme_song': None,
        'created': None,
        'updated': None,
    },
    {
        'id': 'rain_study',
        'name': '晚风自习室',
        'tagline': '窗外起晚风，耳机里很安静。',
        'alt_taglines': [
            '落日收进页边，只剩旋律。',
            '灯下，翻过安静一页。',
            '笔尖走过一阵晚风。',
            '一盏灯，一片专注。',
        ],
        'image': '/themes/rain_study.jpg',
        'base_theme_id': 'rain_study',
        'accent_rgb': '',
        'auto_atmosphere': False,
        'has_preset': True,
        'is_custom': False,
        'axes': {'vocals': -0.95, 'energy': -0.55, 'tempo': -0.30, 'drums': -0.55, 'space': 0.30},
        'criteria': {
            'name': '晚风自习室 · 纯音专注',
            'description': '适合写作业与专注学习的纯音乐，严格纯器乐没有人声，节奏舒缓平稳、低能量柔和、不压抑也不吵闹，避免鼓点突兀与人声干扰',
            'model_prompt': 'calm soothing instrumental study music strictly without vocals, soft gentle piano acoustic guitar or warm lo-fi ambient, steady relaxing slow-to-mid tempo, peaceful focus background music, no singing, no voice, no loud drums',
            'filter_mode': 'hybrid',
            'active_axes': ['vocals', 'energy', 'tempo', 'drums', 'space'],
            'style': '',
            'vocals': '纯器乐，没有人声',
            'melody': '旋律重复简约',
            'rhythm': '慢速舒缓',
            'mood': '温暖治愈',
            'energy': '低能量、轻柔',
        },
        'positive_track_ids': [],
        'negative_track_ids': [],
        'positive_weights': {},
        'negative_weights': {},
        'cutoff_score': DEFAULT_THEME_CUTOFF,
        'theme_song_track_id': None,
        'theme_song': None,
        'created': None,
        'updated': None,
    },
    {
        'id': 'night_drive',
        'name': '公路兜风',
        'tagline': '油门踩下去，困意甩在后视镜里。',
        'alt_taglines': [
            '高架风声配鼓点，一路清醒到底。',
            '迎着海风踩节拍，一路清醒不犯困。',
            '引擎与低音同频，前方一路绿灯。',
            '放首提神的歌，把长路开短一点。',
        ],
        'image': '/themes/night_drive.jpg',
        'base_theme_id': 'night_drive',
        'accent_rgb': '',
        'auto_atmosphere': False,
        'has_preset': True,
        'is_custom': False,
        'axes': {'tempo': 0.60, 'energy': 0.65, 'drums': 0.60, 'bass': 0.45, 'mood': 0.35},
        'criteria': {
            'name': '公路兜风 · 提神防犯困',
            'description': '适合开车提神、防止犯困的高能量律动音乐，节奏明快、鼓点利落有力、低频扎实有推进感，让人一路保持清醒兴奋',
            'model_prompt': 'energetic upbeat driving music to stay awake on the road, fast catchy rhythm, punchy strong drums, high energy uplifting momentum, bright exciting groove, no sleepy slow ballads',
            'filter_mode': 'hybrid',
            'active_axes': ['tempo', 'energy', 'drums', 'bass', 'mood'],
            'style': '',
            'vocals': '',
            'melody': '旋律明快',
            'rhythm': '快速强烈',
            'mood': '明亮愉快',
            'energy': '高能量、强烈',
        },
        'positive_track_ids': [],
        'negative_track_ids': [],
        'positive_weights': {},
        'negative_weights': {},
        'cutoff_score': DEFAULT_THEME_CUTOFF,
        'theme_song_track_id': None,
        'theme_song': None,
        'created': None,
        'updated': None,
    },
)

THEME_MAP: dict[str, dict] = {theme['id']: theme for theme in THEMES}


def _theme_has_preset(criteria: dict, axes: dict, positive_ids: list[str], negative_ids: list[str]) -> bool:
    if positive_ids or negative_ids:
        return True
    for field in ('model_prompt', 'description', 'style', 'vocals', 'melody', 'rhythm', 'mood', 'energy'):
        if str(criteria.get(field) or '').strip():
            return True
    if any(abs(float(v)) >= 0.05 for v in (axes or {}).values() if isinstance(v, (int, float)) and np.isfinite(v)):
        return True
    if any(abs(float(v)) >= 0.05 for v in (criteria.get('axes') or {}).values() if isinstance(v, (int, float)) and np.isfinite(v)):
        return True
    return False


def _sanitize_axes(raw_axes: dict | None) -> dict[str, float]:
    from .classifier import AXIS_ALIASES, AXIS_KEYS
    if not isinstance(raw_axes, dict):
        return {}
    allowed = set(AXIS_KEYS) | set(AXIS_ALIASES)
    cleaned: dict[str, float] = {}
    for key, value in raw_axes.items():
        if key not in allowed:
            raise HTTPException(422, f'不支持的听感维度：{key}')
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not np.isfinite(value):
            raise HTTPException(422, f'听感维度 {key} 须为 -1 到 1 之间的有效数值。')
        fval = float(value)
        if fval < -1.0 or fval > 1.0:
            raise HTTPException(422, f'听感维度 {key} 须在 -1.0 到 1.0 之间。')
        canonical = AXIS_ALIASES.get(key, key)
        cleaned[canonical] = round(fval, 4)
    return cleaned


def _resolve_track_map(conn, track_ids: list[str]) -> dict[str, dict]:
    unique = [tid for tid in dict.fromkeys(track_ids) if isinstance(tid, str) and tid]
    if not unique:
        return {}
    found: dict[str, dict] = {}
    for offset in range(0, len(unique), 400):
        chunk = unique[offset:offset + 400]
        placeholders = ','.join('?' for _ in chunk)
        rows = conn.execute(f'SELECT * FROM tracks WHERE id IN ({placeholders})', chunk).fetchall()
        for row in rows:
            found[row['id']] = db.compact_track(row)
    return found


def _validate_ref_id_list(raw, label: str) -> list[str]:
    if not isinstance(raw, list):
        raise HTTPException(422, f'{label}须为字符串列表。')
    if len(raw) > 30:
        raise HTTPException(422, f'{label}最多包含 30 首歌曲。')
    cleaned: list[str] = []
    for item in raw:
        if not isinstance(item, str) or not item.strip():
            raise HTTPException(422, f'{label}中的每一项都须为非空歌曲 ID 字符串。')
        cleaned.append(item.strip())
    return list(dict.fromkeys(cleaned))


def _sanitize_weights(raw_weights: dict | None, allowed_ids: list[str], *, strict: bool = False) -> dict[str, float]:
    if raw_weights is None:
        return {}
    if not isinstance(raw_weights, dict):
        if strict:
            raise HTTPException(422, '参考歌曲权重须为映射对象。')
        return {}
    allowed = set(allowed_ids)
    cleaned: dict[str, float] = {}
    for key, value in raw_weights.items():
        if not isinstance(key, str) or not key.strip():
            if strict:
                raise HTTPException(422, '参考歌曲权重的键须为非空歌曲 ID 字符串。')
            continue
        tid = key.strip()
        if tid not in allowed:
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not np.isfinite(value):
            if strict:
                raise HTTPException(422, f'参考歌曲 {tid} 的权重须为 0.2 到 2.0 之间的有效数值。')
            continue
        fval = float(value)
        if fval < 0.2 or fval > 2.0:
            if strict:
                raise HTTPException(422, f'参考歌曲 {tid} 的权重须在 0.2 到 2.0 之间。')
            continue
        cleaned[tid] = round(fval, 4)
    return cleaned


def _coalesce_weights(primary, fallback) -> dict:
    if isinstance(primary, dict) and primary:
        return primary
    if isinstance(fallback, dict) and fallback:
        return fallback
    return {}


def _resolve_theme_weights(
    top_weights: dict | None,
    has_top_field: bool,
    criteria_obj: dict | None,
    weight_key: str,
    allowed_ids: list[str],
    fallback_weights: dict | None,
) -> dict[str, float]:
    if top_weights:
        return _sanitize_weights(top_weights, allowed_ids, strict=True)
    if isinstance(criteria_obj, dict) and weight_key in criteria_obj:
        return _sanitize_weights(criteria_obj.get(weight_key), allowed_ids, strict=True)
    if has_top_field and top_weights is not None:
        return {}
    return _sanitize_weights(fallback_weights, allowed_ids)


def _custom_payload(row) -> dict:
    try:
        payload = json.loads(row['payload'] or '{}')
    except (TypeError, ValueError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _decode_material(raw_material: str | None) -> dict | None:
    from .schemas import AtmosphereMaterial

    try:
        return AtmosphereMaterial.model_validate_json(raw_material).model_dump() if raw_material else None
    except ValueError:
        return None


def _decode_custom_row(row, track_map: dict[str, dict]) -> dict:
    payload = _custom_payload(row)
    criteria = payload.get('criteria') if isinstance(payload.get('criteria'), dict) else {}
    axes = payload.get('axes') if isinstance(payload.get('axes'), dict) else {}
    pos_ids = [i for i in (payload.get('positive_track_ids') or []) if isinstance(i, str) and i]
    neg_ids = [i for i in (payload.get('negative_track_ids') or []) if isinstance(i, str) and i]
    pos_weights = _sanitize_weights(
        _coalesce_weights(payload.get('positive_weights'), criteria.get('positive_weights')),
        pos_ids,
    )
    neg_weights = _sanitize_weights(
        _coalesce_weights(payload.get('negative_weights'), criteria.get('negative_weights')),
        neg_ids,
    )
    from .schemas import strictness_from_cutoff
    raw_cutoff = payload.get('cutoff_score', DEFAULT_THEME_CUTOFF)
    try:
        cutoff = float(raw_cutoff)
        if not np.isfinite(cutoff) or cutoff < 0 or cutoff > 100:
            cutoff = DEFAULT_THEME_CUTOFF
    except (TypeError, ValueError):
        cutoff = DEFAULT_THEME_CUTOFF
    criteria = {'positive_ref_strength': 1.0, 'negative_ref_strength': 1.0, **criteria,
                'strictness': strictness_from_cutoff(cutoff)}
    alt_taglines = [str(item) for item in (payload.get('alt_taglines') or []) if isinstance(item, str)]
    auto_atmosphere = bool(payload.get('auto_atmosphere', False))
    song_id = row['theme_song_track_id'] or None
    song = track_map.get(song_id) if song_id else None
    image_val = (row['image'] or '').strip() or None
    base_id = LEGACY_THEME_ALIASES.get(row['base_theme_id'], row['base_theme_id'])
    if base_id not in BUILTIN_THEME_IDS:
        base_id = 'default'
    return {
        'id': row['id'],
        'atmosphere_material': _decode_material(row['atmosphere_material']),
        'name': row['name'],
        'tagline': row['tagline'] or '',
        'alt_taglines': alt_taglines,
        'image': image_val,
        'title_image': payload.get('title_image'),
        'base_theme_id': base_id,
        'accent_rgb': row['accent_rgb'] or '',
        'auto_atmosphere': auto_atmosphere,
        'has_preset': (_theme_has_preset(criteria, axes, pos_ids, neg_ids) or cutoff != DEFAULT_THEME_CUTOFF
                       or any(criteria.get(k, 1.0) != 1.0 for k in ('positive_ref_strength', 'negative_ref_strength'))),
        'is_custom': True,
        'has_custom_criteria': False,
        'axes': deepcopy(axes),
        'criteria': deepcopy(criteria),
        'positive_track_ids': pos_ids,
        'negative_track_ids': neg_ids,
        'positive_weights': pos_weights,
        'negative_weights': neg_weights,
        'cutoff_score': cutoff,
        'theme_song_track_id': song_id if song is not None else None,
        'theme_song': song,
        'created': row['created'],
        'updated': row['updated'],
    }


def _build_builtin_theme(base: dict, override_row, track_map: dict[str, dict]) -> dict:
    item = deepcopy(base)
    payload = _custom_payload(override_row) if override_row else {}
    fields = ('criteria', 'axes', 'positive_track_ids', 'negative_track_ids',
              'positive_weights', 'negative_weights', 'cutoff_score')
    item['has_custom_criteria'] = item['has_preset'] and all(key in payload for key in fields)
    if item['has_custom_criteria']:
        item.update({key: payload[key] for key in fields})
    item['atmosphere_material'] = _decode_material(override_row['atmosphere_material']) if override_row else None
    item['title_image'] = override_row['title_image'] if override_row else None
    song_id = override_row['theme_song_track_id'] if override_row else None
    song = track_map.get(song_id) if song_id else None
    item['theme_song_track_id'] = song_id if song is not None else None
    item['theme_song'] = song
    item['updated'] = override_row['updated'] if override_row else None
    return item


def normalize_theme_id(theme_id: str | None) -> str | None:
    if theme_id is None:
        return None
    mapped = _normalize_legacy_theme(theme_id)
    if mapped in BUILTIN_THEME_IDS:
        return mapped
    if isinstance(mapped, str) and CUSTOM_THEME_ID_RE.fullmatch(mapped):
        try:
            with db.connection() as conn:
                exists = conn.execute('SELECT 1 FROM custom_themes WHERE id=?', (mapped,)).fetchone()
            if exists:
                return mapped
        except sqlite3.OperationalError:
            pass
    return 'default'


def _delete_empty_override(conn, theme_id: str) -> None:
    conn.execute(
        "DELETE FROM theme_overrides WHERE theme_id=? AND COALESCE(title_image,'')='' "
        "AND COALESCE(title_image_file,'')='' AND atmosphere_material IS NULL AND theme_song_track_id IS NULL "
        "AND COALESCE(payload,'')=''",
        (theme_id,),
    )


def set_theme_material(theme_id: str, material: 'AtmosphereMaterial | None') -> dict:
    value = material.model_dump_json() if material is not None else None
    now = db.utc_now_iso()
    with db.connection() as conn:
        if theme_id in BUILTIN_THEME_IDS:
            conn.execute(
                'INSERT INTO theme_overrides(theme_id,atmosphere_material,updated) VALUES (?,?,?) '
                'ON CONFLICT(theme_id) DO UPDATE SET atmosphere_material=excluded.atmosphere_material, '
                'updated=excluded.updated',
                (theme_id, value, now),
            )
            if value is None:
                _delete_empty_override(conn, theme_id)
        else:
            updated = conn.execute('UPDATE custom_themes SET atmosphere_material=?, updated=? WHERE id=?',
                                   (value, now, theme_id))
            if not updated.rowcount:
                raise KeyError(theme_id)
    theme = get_theme(theme_id)
    if theme is None:
        raise KeyError(theme_id)
    return theme


def list_themes() -> list[dict]:
    try:
        with db.connection() as conn:
            overrides = {
                r['theme_id']: r
                for r in conn.execute('SELECT * FROM theme_overrides').fetchall()
            }
            custom_rows = [
                row for row in conn.execute('SELECT * FROM custom_themes ORDER BY created ASC').fetchall()
                if isinstance(row['id'], str) and CUSTOM_THEME_ID_RE.fullmatch(row['id'])
            ]
            song_ids = [
                r['theme_song_track_id'] for r in overrides.values() if r['theme_song_track_id']
            ] + [
                r['theme_song_track_id'] for r in custom_rows if r['theme_song_track_id']
            ]
            track_map = _resolve_track_map(conn, song_ids)
    except sqlite3.OperationalError:
        return [_build_builtin_theme(base, None, {}) for base in THEMES]
    result = [_build_builtin_theme(base, overrides.get(base['id']), track_map) for base in THEMES]
    result.extend(_decode_custom_row(row, track_map) for row in custom_rows)
    return result


def get_theme(theme_id: str | None) -> dict | None:
    if not theme_id or not isinstance(theme_id, str):
        return None
    mapped = _normalize_legacy_theme(theme_id)
    if mapped in THEME_MAP:
        try:
            with db.connection() as conn:
                ov = conn.execute(
                    'SELECT * FROM theme_overrides WHERE theme_id=?',
                    (mapped,),
                ).fetchone()
                track_map = _resolve_track_map(conn, [ov['theme_song_track_id']]) if (ov and ov['theme_song_track_id']) else {}
            return _build_builtin_theme(THEME_MAP[mapped], ov, track_map)
        except sqlite3.OperationalError:
            return _build_builtin_theme(THEME_MAP[mapped], None, {})
    if not CUSTOM_THEME_ID_RE.fullmatch(mapped):
        return None
    try:
        with db.connection() as conn:
            row = conn.execute('SELECT * FROM custom_themes WHERE id=?', (mapped,)).fetchone()
            if row is None:
                return None
            track_map = _resolve_track_map(conn, [row['theme_song_track_id']]) if row['theme_song_track_id'] else {}
        return _decode_custom_row(row, track_map)
    except sqlite3.OperationalError:
        return None


def _ensure_tracks_exist(conn, track_ids: list[str], error_detail: str = '引用的歌曲不存在。') -> None:
    unique = [tid for tid in dict.fromkeys(track_ids) if isinstance(tid, str) and tid]
    if not unique:
        return
    found = set(_resolve_track_map(conn, unique).keys())
    if any(tid not in found for tid in unique):
        raise HTTPException(404, error_detail)


def _normalize_theme_criteria(raw_criteria: dict, axes: dict[str, float], pos_ids: list[str], neg_ids: list[str],
                              pos_weights: dict[str, float] | None = None,
                              neg_weights: dict[str, float] | None = None,
                              *, explicit_active_axes: bool = False) -> dict:
    from .schemas import Criteria
    merged = dict(raw_criteria or {})
    merged['positive_ids'] = list(pos_ids)
    merged['negative_ids'] = list(neg_ids)
    merged['positive_weights'] = dict(pos_weights or {})
    merged['negative_weights'] = dict(neg_weights or {})
    merged['axes'] = dict(axes)
    if not merged.get('name') or not str(merged.get('name')).strip():
        merged['name'] = '自定义听感主题'
    try:
        validated = Criteria.model_validate(merged).model_dump()
    except Exception as exc:
        raise HTTPException(422, f'听感筛选条件无效：{exc}') from exc
    if not explicit_active_axes and validated.get('filter_mode') != 'style' and not validated.get('active_axes'):
        validated['active_axes'] = [k for k, v in axes.items() if abs(float(v)) >= 0.05]
    return validated


def _theme_cutoff(criteria, explicit_score, criteria_patch, previous_score):
    from .schemas import cutoff_from_strictness, strictness_from_cutoff
    score = explicit_score
    if score is None:
        score = (cutoff_from_strictness(criteria['strictness'])
                 if previous_score is None or 'strictness' in (criteria_patch or {}) else previous_score)
    criteria['strictness'] = strictness_from_cutoff(score)
    return score


def _criteria_snapshot(conn, request) -> tuple[dict, bool]:
    snapshot_criteria: dict = {}
    snapshot_axes: dict = {}
    snapshot_pos: list[str] = []
    snapshot_neg: list[str] = []
    snapshot_pos_weights: dict[str, float] = {}
    snapshot_neg_weights: dict[str, float] = {}
    snapshot_cutoff: float | None = None
    snapshot_auto_atmo: bool = False

    if request.session_id:
        row = conn.execute('SELECT payload FROM sessions WHERE id=?', (request.session_id,)).fetchone()
        if row is None:
            raise HTTPException(404, '指定的对话会话不存在。')
        s_payload = json.loads(row['payload'] or '{}')
        snapshot_criteria = dict(s_payload.get('criteria') or {})
        snapshot_axes = dict(s_payload.get('axes') or snapshot_criteria.get('axes') or {})
        raw_pos = [i for i in (snapshot_criteria.get('positive_ids') or []) if isinstance(i, str) and i]
        raw_neg = [i for i in (snapshot_criteria.get('negative_ids') or []) if isinstance(i, str) and i]
        existing_refs = set(_resolve_track_map(conn, raw_pos + raw_neg).keys())
        snapshot_pos = [i for i in dict.fromkeys(raw_pos) if i in existing_refs]
        snapshot_neg = [i for i in dict.fromkeys(raw_neg) if i in existing_refs and i not in snapshot_pos]
        raw_pw = _coalesce_weights(s_payload.get('positive_weights'), snapshot_criteria.get('positive_weights'))
        raw_nw = _coalesce_weights(s_payload.get('negative_weights'), snapshot_criteria.get('negative_weights'))
        snapshot_pos_weights = _sanitize_weights(raw_pw, snapshot_pos)
        snapshot_neg_weights = _sanitize_weights(raw_nw, snapshot_neg)
        snapshot_cutoff = s_payload.get('cutoff_score')
        snapshot_auto_atmo = bool(s_payload.get('auto_atmosphere', False))

    raw_criteria = dict(snapshot_criteria)
    explicit_active_axes = False
    if request.criteria is not None:
        explicit_active_axes = 'active_axes' in request.criteria
        raw_criteria.update(request.criteria)
    elif 'active_axes' in snapshot_criteria:
        explicit_active_axes = True

    axes = _sanitize_axes(request.axes if request.axes is not None else snapshot_axes)

    if request.positive_track_ids is not None:
        pos_ids = _validate_ref_id_list(request.positive_track_ids, '正向参考歌曲')
        _ensure_tracks_exist(conn, pos_ids, '正向参考歌曲不存在。')
    elif request.criteria is not None and 'positive_ids' in request.criteria:
        pos_ids = _validate_ref_id_list(request.criteria.get('positive_ids'), '正向参考歌曲')
        _ensure_tracks_exist(conn, pos_ids, '正向参考歌曲不存在。')
    else:
        pos_ids = snapshot_pos

    if request.negative_track_ids is not None:
        neg_ids = _validate_ref_id_list(request.negative_track_ids, '负向参考歌曲')
        _ensure_tracks_exist(conn, neg_ids, '负向参考歌曲不存在。')
    elif request.criteria is not None and 'negative_ids' in request.criteria:
        neg_ids = _validate_ref_id_list(request.criteria.get('negative_ids'), '负向参考歌曲')
        _ensure_tracks_exist(conn, neg_ids, '负向参考歌曲不存在。')
    else:
        neg_ids = snapshot_neg

    if set(pos_ids) & set(neg_ids):
        raise HTTPException(422, '同一首歌不能同时作为正向与负向参考。')

    req_pos_weights = getattr(request, 'positive_weights', None)
    req_neg_weights = getattr(request, 'negative_weights', None)
    pos_weights = _resolve_theme_weights(
        req_pos_weights, req_pos_weights is not None, request.criteria,
        'positive_weights', pos_ids, snapshot_pos_weights,
    )
    neg_weights = _resolve_theme_weights(
        req_neg_weights, req_neg_weights is not None, request.criteria,
        'negative_weights', neg_ids, snapshot_neg_weights,
    )

    criteria = _normalize_theme_criteria(
        raw_criteria, axes, pos_ids, neg_ids, pos_weights, neg_weights,
        explicit_active_axes=explicit_active_axes,
    )
    cutoff = _theme_cutoff(criteria, request.cutoff_score, request.criteria, snapshot_cutoff)
    payload = {
        'criteria': criteria,
        'axes': axes,
        'positive_track_ids': pos_ids,
        'negative_track_ids': neg_ids,
        'positive_weights': pos_weights,
        'negative_weights': neg_weights,
        'cutoff_score': cutoff,
    }
    return payload, snapshot_auto_atmo


def create_custom_theme(request) -> dict:
    from .library import mutation_lock

    with mutation_lock, db.connection() as conn:
        conn.execute('BEGIN IMMEDIATE')
        payload, snapshot_auto_atmo = _criteria_snapshot(conn, request)
        theme_song_id = (request.theme_song_track_id or '').strip() or None
        if theme_song_id is not None:
            _ensure_tracks_exist(conn, [theme_song_id], '指定的主题曲不存在。')

        auto_atmo = bool(request.auto_atmosphere if request.auto_atmosphere is not None else snapshot_auto_atmo)

        theme_id = f'custom_{uuid.uuid4().hex[:10]}'
        try:
            image_ref = validate_theme_image_ref(request.image, theme_id)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

        now = db.utc_now_iso()
        payload.update({
            'alt_taglines': list(request.alt_taglines or []),
            'auto_atmosphere': auto_atmo,
        })
        conn.execute(
            'INSERT INTO custom_themes(id,name,tagline,base_theme_id,accent_rgb,image,payload,theme_song_track_id,created,updated,atmosphere_material) '
            'VALUES(?,?,?,?,?,?,?,?,?,?,?)',
            (
                theme_id,
                request.name,
                request.tagline,
                request.base_theme_id,
                request.accent_rgb,
                image_ref,
                db.encode(payload),
                theme_song_id,
                now,
                now,
                request.atmosphere_material.model_dump_json() if request.atmosphere_material else None,
            ),
        )
    return get_theme(theme_id)


def update_theme_criteria(theme_id: str, request: 'ThemeCriteriaUpdateRequest') -> dict:
    from .library import mutation_lock
    from .schemas import ThemeCriteriaUpdateRequest

    theme_id = _normalize_legacy_theme(theme_id)
    if theme_id == 'default':
        raise HTTPException(400, '「原声」主题不包含预设筛选条件，如需保存请使用「存为自定义主题」。')
    with mutation_lock, db.connection() as conn:
        conn.execute('BEGIN IMMEDIATE')
        builtin = theme_id in BUILTIN_THEME_IDS
        if not builtin:
            row = conn.execute('SELECT payload FROM custom_themes WHERE id=?', (theme_id,)).fetchone()
            if row is None:
                raise HTTPException(404, '主题不存在。')
            if request.reset:
                raise HTTPException(400, '自定义主题没有出厂默认条件。')
        now = db.utc_now_iso()
        if request.reset:
            conn.execute('UPDATE theme_overrides SET payload=NULL, updated=? WHERE theme_id=?', (now, theme_id))
            _delete_empty_override(conn, theme_id)
        else:
            source = ThemeCriteriaUpdateRequest(session_id=request.session_id) if request.session_id else request
            payload, _ = _criteria_snapshot(conn, source)
            if builtin:
                conn.execute(
                    'INSERT INTO theme_overrides(theme_id,payload,updated) VALUES (?,?,?) '
                    'ON CONFLICT(theme_id) DO UPDATE SET payload=excluded.payload, updated=excluded.updated',
                    (theme_id, db.encode(payload), now),
                )
            else:
                conn.execute('UPDATE custom_themes SET payload=?, updated=? WHERE id=?',
                             (db.encode({**_custom_payload(row), **payload}), now, theme_id))
    return get_theme(theme_id)


def update_custom_theme(theme_id: str, request) -> dict:
    from .library import mutation_lock

    mapped = _normalize_legacy_theme(theme_id)
    if mapped in BUILTIN_THEME_IDS:
        raise HTTPException(400, '内置主题不支持修改定义；设置主题曲请使用专用接口。')
    if not isinstance(mapped, str) or not CUSTOM_THEME_ID_RE.fullmatch(mapped):
        raise HTTPException(404, '自定义主题不存在。')

    changes = request.model_dump(exclude_unset=True)
    remove_uploaded_image = False

    with mutation_lock:
        with db.connection() as conn:
            conn.execute('BEGIN IMMEDIATE')
            row = conn.execute('SELECT * FROM custom_themes WHERE id=?', (mapped,)).fetchone()
            if row is None:
                raise HTTPException(404, '自定义主题不存在。')
            payload = _custom_payload(row)

            name = changes.get('name', row['name'])
            tagline = changes.get('tagline', row['tagline'])
            base_theme_id = changes.get('base_theme_id', row['base_theme_id'])
            accent_rgb = changes.get('accent_rgb', row['accent_rgb'])
            image_ref = row['image']
            existing_image_file = payload.get('image_file') if isinstance(payload.get('image_file'), str) else None
            if 'image' in changes:
                try:
                    image_ref = validate_theme_image_ref(changes['image'], mapped)
                except ValueError as exc:
                    raise HTTPException(422, str(exc)) from exc
                if row['image'] == f'/api/themes/{mapped}/image' and image_ref != row['image']:
                    remove_uploaded_image = True
                    existing_image_file = None

            theme_song_id = row['theme_song_track_id']
            if 'theme_song_track_id' in changes:
                theme_song_id = (changes['theme_song_track_id'] or '').strip() or None
                if theme_song_id is not None:
                    _ensure_tracks_exist(conn, [theme_song_id], '指定的主题曲不存在。')

            existing_axes = dict(payload.get('axes') or {})
            axes = _sanitize_axes(changes['axes']) if 'axes' in changes and changes['axes'] is not None else existing_axes

            pos_ids = list(payload.get('positive_track_ids') or [])
            if 'positive_track_ids' in changes and changes['positive_track_ids'] is not None:
                pos_ids = _validate_ref_id_list(changes['positive_track_ids'], '正向参考歌曲')
                _ensure_tracks_exist(conn, pos_ids, '正向参考歌曲不存在。')
            elif 'criteria' in changes and isinstance(changes['criteria'], dict) and 'positive_ids' in changes['criteria']:
                pos_ids = _validate_ref_id_list(changes['criteria'].get('positive_ids'), '正向参考歌曲')
                _ensure_tracks_exist(conn, pos_ids, '正向参考歌曲不存在。')

            neg_ids = list(payload.get('negative_track_ids') or [])
            if 'negative_track_ids' in changes and changes['negative_track_ids'] is not None:
                neg_ids = _validate_ref_id_list(changes['negative_track_ids'], '负向参考歌曲')
                _ensure_tracks_exist(conn, neg_ids, '负向参考歌曲不存在。')
            elif 'criteria' in changes and isinstance(changes['criteria'], dict) and 'negative_ids' in changes['criteria']:
                neg_ids = _validate_ref_id_list(changes['criteria'].get('negative_ids'), '负向参考歌曲')
                _ensure_tracks_exist(conn, neg_ids, '负向参考歌曲不存在。')

            if set(pos_ids) & set(neg_ids):
                raise HTTPException(422, '同一首歌不能同时作为正向与负向参考。')

            existing_criteria = dict(payload.get('criteria') or {})
            prev_pw = _coalesce_weights(payload.get('positive_weights'), existing_criteria.get('positive_weights'))
            prev_nw = _coalesce_weights(payload.get('negative_weights'), existing_criteria.get('negative_weights'))
            pos_weights = _resolve_theme_weights(
                changes.get('positive_weights'), 'positive_weights' in changes,
                changes.get('criteria'), 'positive_weights', pos_ids, prev_pw,
            )
            neg_weights = _resolve_theme_weights(
                changes.get('negative_weights'), 'negative_weights' in changes,
                changes.get('criteria'), 'negative_weights', neg_ids, prev_nw,
            )

            raw_criteria = dict(existing_criteria)
            explicit_active_axes = 'active_axes' in raw_criteria
            if 'criteria' in changes and changes['criteria'] is not None:
                if 'active_axes' in changes['criteria']:
                    explicit_active_axes = True
                raw_criteria.update(changes['criteria'])
            if 'axes' in changes and not ('criteria' in changes and isinstance(changes['criteria'], dict) and 'active_axes' in changes['criteria']):
                explicit_active_axes = False
                if raw_criteria.get('filter_mode') != 'style':
                    raw_criteria['active_axes'] = [k for k, v in axes.items() if abs(float(v)) >= 0.05]

            criteria = _normalize_theme_criteria(
                raw_criteria, axes, pos_ids, neg_ids, pos_weights, neg_weights,
                explicit_active_axes=explicit_active_axes,
            )
            cutoff = _theme_cutoff(criteria, changes.get('cutoff_score'), changes.get('criteria'),
                                   payload.get('cutoff_score', DEFAULT_THEME_CUTOFF))
            alt_taglines = list(changes['alt_taglines']) if 'alt_taglines' in changes and changes['alt_taglines'] is not None else list(payload.get('alt_taglines') or [])
            auto_atmo = bool(changes['auto_atmosphere']) if 'auto_atmosphere' in changes and changes['auto_atmosphere'] is not None else bool(payload.get('auto_atmosphere', False))

            next_payload = {
                'title_image': payload.get('title_image'),
                'title_image_file': payload.get('title_image_file'),
                'criteria': criteria,
                'axes': axes,
                'positive_track_ids': pos_ids,
                'negative_track_ids': neg_ids,
                'positive_weights': pos_weights,
                'negative_weights': neg_weights,
                'cutoff_score': cutoff,
                'alt_taglines': alt_taglines,
                'auto_atmosphere': auto_atmo,
            }
            if existing_image_file and image_ref == f'/api/themes/{mapped}/image':
                next_payload['image_file'] = existing_image_file
            now = db.utc_now_iso()
            material = row['atmosphere_material']
            if 'atmosphere_material' in changes:
                material = request.atmosphere_material.model_dump_json() if request.atmosphere_material else None
            conn.execute(
                'UPDATE custom_themes SET name=?,tagline=?,base_theme_id=?,accent_rgb=?,image=?,payload=?,theme_song_track_id=?,updated=?,atmosphere_material=? WHERE id=?',
                (name, tagline, base_theme_id, accent_rgb, image_ref, db.encode(next_payload), theme_song_id, now, material, mapped),
            )
        if remove_uploaded_image:
            _remove_theme_images(mapped)
    return get_theme(mapped)


def _themes_dir() -> Path:
    root = db.DATA.resolve()
    folder = root / 'themes'
    folder.mkdir(parents=True, exist_ok=True)
    if folder.is_symlink() or folder.resolve() != folder:
        raise HTTPException(500, '主题图片目录异常，无法读写。')
    return folder


def _remove_theme_images(theme_id: str, *, keep_filename: str | None = None) -> None:
    if not CUSTOM_THEME_ID_RE.fullmatch(theme_id):
        return
    root = db.DATA.resolve()
    folder = root / 'themes'
    if not folder.is_dir() or folder.is_symlink() or folder.resolve() != folder:
        return
    pattern = re.compile(rf'^{re.escape(theme_id)}(?:_[a-f0-9]+)?\.(?:png|jpg|webp)$')
    try:
        entries = list(folder.iterdir())
    except OSError:
        return
    for candidate in entries:
        if not pattern.fullmatch(candidate.name):
            continue
        if keep_filename and candidate.name == keep_filename:
            continue
        try:
            if candidate.is_file() and not candidate.is_symlink() and candidate.resolve().parent == folder:
                candidate.unlink(missing_ok=True)
        except OSError:
            pass


def delete_custom_theme(theme_id: str) -> dict:
    from .library import mutation_lock

    mapped = _normalize_legacy_theme(theme_id)
    if mapped in BUILTIN_THEME_IDS:
        raise HTTPException(400, '内置主题不能删除。')
    if not isinstance(mapped, str) or not CUSTOM_THEME_ID_RE.fullmatch(mapped):
        raise HTTPException(404, '自定义主题不存在。')

    with mutation_lock:
        with db.connection() as conn:
            conn.execute('BEGIN IMMEDIATE')
            old_title = _title_file_path(mapped, _title_record(conn, mapped).get('title_image_file'))
            conn.execute('DELETE FROM custom_themes WHERE id=?', (mapped,))
        if old_title:
            old_title.unlink(missing_ok=True)
        _remove_theme_images(mapped)
    return {'id': mapped, 'deleted': True}


def set_theme_song(theme_id: str, track_id: str | None) -> dict:
    from .library import mutation_lock

    mapped = _normalize_legacy_theme(theme_id)
    clean_track_id = (track_id or '').strip() or None

    with mutation_lock, db.connection() as conn:
        conn.execute('BEGIN IMMEDIATE')
        is_builtin = mapped in BUILTIN_THEME_IDS
        if not is_builtin:
            if not isinstance(mapped, str) or not CUSTOM_THEME_ID_RE.fullmatch(mapped):
                raise HTTPException(404, '主题不存在。')
            exists = conn.execute('SELECT 1 FROM custom_themes WHERE id=?', (mapped,)).fetchone()
            if exists is None:
                raise HTTPException(404, '主题不存在。')
        if clean_track_id is not None:
            _ensure_tracks_exist(conn, [clean_track_id], '指定的主题曲不存在。')
        now = db.utc_now_iso()
        if is_builtin:
            conn.execute(
                'INSERT INTO theme_overrides(theme_id, theme_song_track_id, updated) VALUES (?,?,?) '
                'ON CONFLICT(theme_id) DO UPDATE SET theme_song_track_id=excluded.theme_song_track_id, updated=excluded.updated',
                (mapped, clean_track_id, now),
            )
        else:
            conn.execute(
                'UPDATE custom_themes SET theme_song_track_id=?, updated=? WHERE id=?',
                (clean_track_id, now, mapped),
            )
    return get_theme(mapped)


def _sanitize_theme_image_bytes(raw: bytes, *, title_art: bool = False) -> tuple[bytes, str]:
    formats = 'PNG 或 WebP' if title_art else 'PNG、JPG 或 WebP'
    if not raw:
        raise HTTPException(422, f'请上传有效的 {formats} 图片。')
    if len(raw) > THEME_IMAGE_MAX_BYTES:
        raise HTTPException(413, '主题图片大小不能超过 8 MB。')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as source:
                fmt = (source.format or '').upper()
                if title_art and fmt not in ('PNG', 'WEBP'):
                    raise HTTPException(422, '标题艺术字仅支持 PNG 或 WebP。')
                if fmt not in THEME_IMAGE_FORMATS:
                    raise HTTPException(422, '仅支持 PNG、JPG 或 WebP 格式的主题图片。')
                if source.width * source.height > THEME_IMAGE_MAX_PIXELS:
                    raise HTTPException(422, '图片分辨率过大，请换一张尺寸更合适的图片。')
                source.verify()
            with Image.open(io.BytesIO(raw)) as source:
                source.seek(0)
                source.load()
                fmt = (source.format or '').upper()
                ext, _ = THEME_IMAGE_FORMATS[fmt]
                transposed = ImageOps.exif_transpose(source)
                has_alpha = 'A' in transposed.getbands() or 'transparency' in transposed.info
                mode = 'RGBA' if title_art or (fmt in ('PNG', 'WEBP') and has_alpha) else 'RGB'
                converted = transposed.convert(mode)
                if not title_art:
                    converted.thumbnail((THEME_IMAGE_MAX_EDGE, THEME_IMAGE_MAX_EDGE), Image.Resampling.LANCZOS)
                converted.info.clear()
                output = io.BytesIO()
                save_kwargs = {'quality': 90} if fmt in ('JPEG', 'WEBP') else {}
                if title_art and fmt == 'WEBP':
                    save_kwargs = {'lossless': True, 'exact': True}
                converted.save(output, format=fmt, **save_kwargs)
                return output.getvalue(), ext
    except HTTPException:
        raise
    except (OSError, ValueError, SyntaxError, UnidentifiedImageError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise HTTPException(422, f'图片文件无法安全读取，请上传正常的 {formats} 图片。') from exc


def ensure_custom_theme_writable(theme_id: str) -> str:
    mapped = _normalize_legacy_theme(theme_id)
    if mapped in BUILTIN_THEME_IDS:
        raise HTTPException(400, '内置主题不支持更换背景图。')
    if not isinstance(mapped, str) or not CUSTOM_THEME_ID_RE.fullmatch(mapped):
        raise HTTPException(404, '自定义主题不存在。')
    with db.connection() as conn:
        exists = conn.execute('SELECT 1 FROM custom_themes WHERE id=?', (mapped,)).fetchone()
    if exists is None:
        raise HTTPException(404, '自定义主题不存在。')
    return mapped


def save_theme_image(theme_id: str, raw: bytes, accent_rgb: str | None = None) -> dict:
    from .library import mutation_lock

    mapped = ensure_custom_theme_writable(theme_id)
    encoded, ext = _sanitize_theme_image_bytes(raw)
    image_url = f'/api/themes/{mapped}/image'
    rev = uuid.uuid4().hex[:12]
    filename = f'{mapped}_{rev}.{ext}'

    with mutation_lock:
        folder = _themes_dir()
        target = folder / filename
        fd, temp_name = tempfile.mkstemp(prefix=f'{mapped}-', suffix=f'.tmp.{ext}', dir=folder)
        temp_path = Path(temp_name)
        placed = False
        try:
            with os.fdopen(fd, 'wb') as handle:
                handle.write(encoded)
            with db.connection() as conn:
                conn.execute('BEGIN IMMEDIATE')
                row = conn.execute('SELECT payload FROM custom_themes WHERE id=?', (mapped,)).fetchone()
                if row is None:
                    raise HTTPException(404, '自定义主题不存在。')
                payload = _custom_payload(row)
                payload['image_file'] = filename
                os.replace(temp_path, target)
                placed = True
                conn.execute(
                    'UPDATE custom_themes SET image=?, accent_rgb=COALESCE(?, accent_rgb), payload=?, updated=? WHERE id=?',
                    (image_url, accent_rgb, db.encode(payload), db.utc_now_iso(), mapped),
                )
        except Exception:
            if placed:
                try:
                    target.unlink(missing_ok=True)
                except OSError:
                    pass
            raise
        finally:
            temp_path.unlink(missing_ok=True)
        _remove_theme_images(mapped, keep_filename=filename)
    return get_theme(mapped)


def read_theme_image_bytes(theme_id: str) -> tuple[bytes, str]:
    from .library import mutation_lock

    if not isinstance(theme_id, str) or not CUSTOM_THEME_ID_RE.fullmatch(theme_id):
        raise HTTPException(404, '主题图片不存在。')
    with mutation_lock:
        with db.connection() as conn:
            row = conn.execute('SELECT image, payload FROM custom_themes WHERE id=?', (theme_id,)).fetchone()
        if row is None:
            raise HTTPException(404, '自定义主题不存在。')
        if (row['image'] or '').strip() != f'/api/themes/{theme_id}/image':
            raise HTTPException(404, '该自定义主题暂未启用上传背景图。')
        root = db.DATA.resolve()
        folder = root / 'themes'
        if not folder.is_dir() or folder.is_symlink() or folder.resolve() != folder:
            raise HTTPException(404, '主题图片不存在。')
        image_file = _custom_payload(row).get('image_file')
        if isinstance(image_file, str) and image_file:
            match = re.fullmatch(rf'{re.escape(theme_id)}(?:_[a-f0-9]+)?\.(png|jpg|webp)', image_file)
            if not match:
                raise HTTPException(404, '该自定义主题暂未上传背景图。')
            candidate = folder / image_file
            if candidate.is_file() and not candidate.is_symlink() and candidate.resolve().parent == folder:
                return candidate.read_bytes(), THEME_IMAGE_EXT_TO_MIME[match.group(1)]
            raise HTTPException(404, '该自定义主题暂未上传背景图。')
        for ext, media_type in (('webp', 'image/webp'), ('png', 'image/png'), ('jpg', 'image/jpeg')):
            candidate = folder / f'{theme_id}.{ext}'
            if candidate.is_file() and not candidate.is_symlink() and candidate.resolve().parent == folder:
                return candidate.read_bytes(), media_type
        raise HTTPException(404, '该自定义主题暂未上传背景图。')


def _title_record(conn, theme_id: str) -> dict:
    if theme_id in BUILTIN_THEME_IDS:
        row = conn.execute('SELECT * FROM theme_overrides WHERE theme_id=?', (theme_id,)).fetchone()
        return dict(row) if row else {}
    if CUSTOM_THEME_ID_RE.fullmatch(theme_id):
        row = conn.execute('SELECT payload FROM custom_themes WHERE id=?', (theme_id,)).fetchone()
        if row:
            return _custom_payload(row)
    raise HTTPException(404, '主题不存在。')


def _title_file_path(theme_id: str, filename: str | None) -> Path | None:
    if not isinstance(filename, str) or not re.fullmatch(rf'{re.escape(theme_id)}_title_[0-9a-f]+\.(png|webp)', filename):
        return None
    folder = db.DATA.resolve() / 'themes'
    candidate = folder / filename
    if not folder.is_symlink() and not candidate.is_symlink() and candidate.is_file() and candidate.resolve() == candidate:
        return candidate
    return None


def set_title_image(theme_id: str, raw: bytes | None) -> dict:
    from .library import mutation_lock

    mapped = _normalize_legacy_theme(theme_id)
    encoded = _sanitize_theme_image_bytes(raw, title_art=True) if raw is not None else None
    with mutation_lock:
        new_file = None
        filename = url = None
        try:
            with db.connection() as conn:
                conn.execute('BEGIN IMMEDIATE')
                record = _title_record(conn, mapped)
                old_file = _title_file_path(mapped, record.get('title_image_file'))
                if encoded:
                    content, ext = encoded
                    rev = uuid.uuid4().hex
                    filename = f'{mapped}_title_{rev}.{ext}'
                    target = _themes_dir() / filename
                    # Readers can only discover this unique file after the transaction commits.
                    with target.open('xb') as handle:
                        new_file = target
                        handle.write(content)
                    url = f'/api/themes/{mapped}/title-image?v={rev}'
                now = db.utc_now_iso()
                if mapped in BUILTIN_THEME_IDS:
                    conn.execute(
                        'INSERT INTO theme_overrides(theme_id,title_image,title_image_file,updated) VALUES (?,?,?,?) '
                        'ON CONFLICT(theme_id) DO UPDATE SET title_image=excluded.title_image, '
                        'title_image_file=excluded.title_image_file, updated=excluded.updated',
                        (mapped, url, filename, now),
                    )
                    if url is None:
                        _delete_empty_override(conn, mapped)
                else:
                    record.update(title_image=url, title_image_file=filename)
                    conn.execute('UPDATE custom_themes SET payload=?, updated=? WHERE id=?',
                                 (db.encode(record), now, mapped))
        except Exception:
            if new_file:
                new_file.unlink(missing_ok=True)
            raise
        if old_file:
            old_file.unlink(missing_ok=True)
        return get_theme(mapped)


def read_title_image_bytes(theme_id: str, version: str | None) -> tuple[bytes, str]:
    from .library import mutation_lock

    mapped = _normalize_legacy_theme(theme_id)
    with mutation_lock, db.connection() as conn:
        record = _title_record(conn, mapped)
        path = _title_file_path(mapped, record.get('title_image_file'))
        if path:
            rev = path.stem.removeprefix(f'{mapped}_title_')
            if record.get('title_image') == f'/api/themes/{mapped}/title-image?v={rev}' and version in (None, rev):
                try:
                    return path.read_bytes(), THEME_IMAGE_EXT_TO_MIME[path.suffix[1:]]
                except FileNotFoundError:
                    pass
        raise HTTPException(404, '该主题暂无标题艺术字。')


def collect_active_theme_prompts(theme_list: list[dict] | None = None) -> list[str]:
    """Return all unique non-empty interpreted text prompts across active preset themes."""
    from .classifier import interpret
    from .schemas import Criteria

    prompts: list[str] = []
    for theme in (theme_list if theme_list is not None else list_themes()):
        if not theme.get('has_preset'):
            continue
        raw = dict(theme.get('criteria') or {})
        raw.setdefault('name', theme.get('name') or '主题')
        try:
            plan = interpret(Criteria.model_validate(raw))
        except Exception:
            fallback = str(raw.get('model_prompt') or '').strip()
            if fallback:
                prompts.append(fallback)
            continue
        for key in ('text_query', 'negative_text'):
            text = (plan.get(key) or '').strip()
            if text:
                prompts.append(text)
    return list(dict.fromkeys(prompts))


def has_user_screening_input(criteria, axes: dict | None = None) -> bool:
    """Return True if the user provided any explicit references, text/enum conditions, or non-zero axes."""
    if criteria.positive_ids or criteria.negative_ids:
        return True
    for field in ('model_prompt', 'description', 'style', 'vocals', 'melody', 'rhythm', 'mood', 'energy'):
        if (getattr(criteria, field, '') or '').strip():
            return True
    if any(float(v) != 0.0 for v in (axes or {}).values()):
        return True
    if any(float(v) != 0.0 for v in (getattr(criteria, 'axes', None) or {}).values()):
        return True
    return False


def resolve_effective_screening(criteria, axes: dict | None, theme_id: str | None):
    """Apply non-default theme presets only when the user has not supplied conditions/references/axes."""
    base_axes = dict(axes or {})
    if has_user_screening_input(criteria, base_axes):
        return criteria, base_axes, False
    theme = get_theme(theme_id)
    if not theme or not theme['has_preset']:
        return criteria, base_axes, False
    update_fields = dict(theme['criteria'])
    if theme.get('positive_track_ids'):
        update_fields.setdefault('positive_ids', list(theme['positive_track_ids']))
    if theme.get('negative_track_ids'):
        update_fields.setdefault('negative_ids', list(theme['negative_track_ids']))
    if theme.get('positive_weights'):
        update_fields.setdefault('positive_weights', dict(theme['positive_weights']))
    if theme.get('negative_weights'):
        update_fields.setdefault('negative_weights', dict(theme['negative_weights']))
    merged_criteria = criteria.model_copy(update=update_fields)
    merged_axes = dict(theme['axes'])
    return merged_criteria, merged_axes, True
