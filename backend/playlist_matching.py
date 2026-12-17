"""Resolve a cloud playlist against both the user's wording and account data."""

from __future__ import annotations

import re
import unicodedata

from fastapi import HTTPException


def _normalize(value: str) -> str:
    value = unicodedata.normalize('NFKC', value or '').casefold()
    return re.sub(r'\s+', '', value)


def extract_explicit_playlist_id(request_text: str, model_id: str = '', claimed_ids=()) -> str:
    """Extract an ID explicitly marked as a playlist ID in the user's wording."""
    ids = set(re.findall(
        r'(?:歌单\s*(?:id|编号)|playlist\s*(?:id|number)|playlist\?id=)\s*[:：#]?\s*(\d{1,20})(?!\d)',
        unicodedata.normalize('NFKC', request_text or ''),
        re.IGNORECASE,
    ))
    if str(model_id) in ids:
        return str(model_id)
    # Another tool call may be importing the explicit ID while this one
    # imports a separate playlist by name, in either order.
    ids.difference_update(claimed_ids)
    if len(ids) > 1:
        raise HTTPException(409, '原话中有多个歌单 ID，请明确每张歌单的 ID。')
    return next(iter(ids), '')


def _is_quoted(text: str, start: int, end: int) -> bool:
    left = text[start - 1] if start else ''
    right = text[end] if end < len(text) else ''
    return (left, right) in {('「', '」'), ('《', '》'), ('“', '”'), ('\"', '\"'), ("'", "'"), ('[', ']'), ('(', ')')}


def _mentioned_titles(request_text: str, playlists: list[dict]) -> list[dict]:
    """Return literal titles mentioned in the request, preferring longer spans."""
    normalized_text = _normalize(request_text)
    found = []
    for playlist in playlists:
        title = str(playlist.get('name') or '').strip()
        normalized_title = _normalize(title)
        if not normalized_title:
            continue
        start = 0
        while True:
            index = normalized_text.find(normalized_title, start)
            if index < 0:
                break
            end = index + len(normalized_title)
            # Avoid numeric-prefix confusion in either direction.
            if end < len(normalized_text) and normalized_text[end].isdigit():
                start = index + 1
                continue
            # Tiny Chinese words such as "我" and "歌" are common prose,
            # not reliable playlist references unless explicitly quoted.
            if len(normalized_title) == 1 and not normalized_title.isascii() and not _is_quoted(normalized_text, index, end):
                start = index + 1
                continue
            if len(normalized_title) == 1 and normalized_title.isdigit() and not _is_quoted(normalized_text, index, end):
                start = index + 1
                continue
            found.append((index, end, playlist))
            start = index + 1
    # Drop every title span contained by a longer mentioned title, even when
    # their starts differ ("歌单1" inside "夏日歌单1").
    exact = []
    for index, end, playlist in found:
        if any(other_index <= index and other_end >= end and other_end - other_index > end - index
               for other_index, other_end, _ in found):
            continue
        exact.append(playlist)
    return exact


def resolve_playlist_id(
    playlists: list[dict],
    *,
    requested_name: str = '',
    request_text: str = '',
    explicit_id: str = '',
    model_id: str = '',
) -> tuple[str, str | None]:
    """Resolve a requested playlist; return (ID, correction notice)."""
    if explicit_id:
        notice = None if not model_id or str(model_id) == str(explicit_id) else f'已按你明确指定的歌单 ID「{explicit_id}」修正识别。'
        return str(explicit_id), notice

    # Chat requests carry the original wording. Require a literal title match
    # so an LLM's shortened or fuzzy tool argument cannot pick a neighbor.
    if request_text:
        mentioned = _mentioned_titles(request_text, playlists)
        if not mentioned:
            raise HTTPException(409, '没有在原话中找到与账号歌单完全匹配的名称，请核对完整名称或提供歌单 ID。')
        query = _normalize(requested_name)
        exact = [p for p in mentioned if query and _normalize(str(p.get('name') or '')) == query]
        prefix = [p for p in mentioned if query and _normalize(str(p.get('name') or '')).startswith(query)]
        candidates = exact or prefix
        if not candidates and len(mentioned) == 1:
            title = _normalize(str(mentioned[0].get('name') or ''))
            if not query or query.startswith(title):
                candidates = mentioned
            else:
                raise HTTPException(409, '原话中的歌单与识别的名称不一致，请提供完整名称或歌单 ID。')
        unique = {str(p.get('id')): p for p in candidates}
        if len(unique) != 1:
            raise HTTPException(409, '原话中提到了多张歌单，请分别指定完整名称或提供歌单 ID。')
        playlist = next(iter(unique.values()))
        title = str(playlist.get('name') or '')
        resolved_id = str(playlist['id'])
        notice = None if query == _normalize(title) and (not model_id or str(model_id) == resolved_id) else f'已按你原话中的完整歌单名「{title}」修正识别。'
        return resolved_id, notice

    # Keep direct/internal callers compatible. Exact names are safe; fuzzy
    # matches are only accepted when they identify one unique playlist.
    query = _normalize(requested_name)
    exact = [p for p in playlists if _normalize(str(p.get('name') or '')) == query]
    matches = exact or [p for p in playlists if query and query in _normalize(str(p.get('name') or ''))]
    if len(matches) != 1:
        raise HTTPException(409, '找到多张相近歌单，请指定歌单 ID。' if matches else '在已读取的账号歌单中未找到该名称，请核对名称或提供歌单 ID。')
    return str(matches[0]['id']), None
