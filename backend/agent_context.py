"""Boundary between the trusted local catalogue and the conversation model.

The UI and the command validator keep real IDs. Only the model gets these
projections. Search lookups live for one chat request, never in a session.
"""
from collections import defaultdict
from copy import deepcopy
import re
from secrets import token_hex
from types import SimpleNamespace

from .classifier import AXIS_ALIASES, AXIS_KEYS, _normalize_axes, _resolve_active_axes
from .interpretation import OPTIONS


class AmbiguousTrackError(ValueError):
    """The user must choose a recording before the command can run."""


_AXES = frozenset((*AXIS_KEYS, *AXIS_ALIASES))
_HANDLE = re.compile(r'@[TN][0-9a-f]{8}-\d+')
_FILTERS = 'description model_prompt style vocals melody rhythm mood energy'.split()
_REFERENCES = ('positive_ids', 'negative_ids')
_REFERENCE_ACTIONS = (*_REFERENCES, 'add_positive_ids', 'remove_positive_ids',
                      'add_negative_ids', 'remove_negative_ids', 'swap_ids')
_PATH = re.compile(r'(?i)[a-z]:[\\/]|\\\\[^\\]+\\|file://|(?:^|\s)/(?:[^/\s]+/)+')


def _text(value):
    # A file path accidentally supplied as a tag/name must not leave the machine.
    return value if isinstance(value, str) and not _PATH.search(value) else ''


def _fields(source, names):
    """Allow only specified scalar fields. Never copy a nested object implicitly."""
    return {k: _text(v) if isinstance(v, str) else v for k in names.split()
            if k in source and isinstance(v := source[k], (str, int, float, bool, type(None)))}


def _numbers(source, names):
    if not isinstance(source, dict):
        return {}
    return {k: v for k, v in source.items() if k in names and isinstance(v, (int, float))}


def _titles(rows):
    return [{'title': _text(t.get('title'))} for t in rows]


def remember_observations(ctx, observations):
    """Retain local search matches outside the snapshot and online search handles.

    Preserve the order used for aliases when an import reorders the DB snapshot.
    """
    local = dict(ctx.get('_local_lookups', {}))
    online = dict(ctx.get('_online_lookups', {}))
    for obs in observations:
        data = obs.get('data') or {}
        if obs['type'] == 'search_netease':
            for song in data.get('songs', []):
                if song.get('platform_id') is not None:
                    online[str(song['platform_id'])] = _fields(song, 'title artist')
        elif obs['type'] == 'search_library' or obs['type'].startswith('import_netease'):
            for t in data.get('tracks', data.get('examples', [])):
                local[t['id']] = _fields(t, 'id title artist')
    order = dict.fromkeys([*ctx.get('_track_order', []), *(t['id'] for t in ctx.get('tracks', [])), *local])
    return {**ctx, '_local_lookups': local, '_online_lookups': online, '_track_order': tuple(order),
            '_lookup_nonce': ctx.get('_lookup_nonce') or token_hex(4)}


def _has_filter(ctx, tracks):
    criteria = ctx.get('criteria') or {}
    if any(_text(criteria.get(k)).strip() for k in _FILTERS):
        return True
    for side in ('positive', 'negative'):
        if criteria.get(f'{side}_ref_strength', 1) and any(
            tid in tracks for tid in criteria.get(f'{side}_ids', [])
        ):
            return True
    # Use the same active-axis mask and neutral band as actual scoring.
    axes = ctx.get('axes') or criteria.get('axes')
    return bool(_resolve_active_axes(SimpleNamespace(**criteria), _normalize_axes(axes)))


class _View:
    def __init__(self, ctx):
        self.ctx = ctx
        self.tracks = {**ctx.get('_local_lookups', {}), **{t['id']: t for t in ctx.get('tracks', [])}}
        self.online = ctx.get('_online_lookups', {})
        self.scope = set(ctx.get('scope', []))
        c = ctx.get('criteria') or {}
        self.refs = {tid for key in _REFERENCES for tid in c.get(key, [])}
        self.active = _has_filter(ctx, self.tracks)
        self.visible = self.scope | self.refs
        self.job_id = ctx.get('job_id') or ctx.get('last_job_id')
        self.names = defaultdict(list)
        for tid, track in self.tracks.items():
            title = _text(track.get('title')).strip()
            if title:
                self.names[title.casefold()].append(tid)
        # An old alias copied from chat history must never point to another
        # recording after importing, reordering or switching conversations.
        self.aliases = {}
        self.handles = {}
        nonce = ctx.get('_lookup_nonce', '')
        order = dict.fromkeys([*ctx.get('_track_order', []), *self.tracks])
        for index, tid in enumerate(order, 1):
            if tid not in self.tracks:
                continue
            title = _text(self.tracks[tid].get('title')).strip()
            if not title or len(title) > 64 or len(self.names[title.casefold()]) > 1:
                self.aliases[tid] = f'@T{nonce}-{index}'
                self.handles[self.aliases[tid]] = tid
        self.remote = {pid: f'@N{nonce}-{i}' for i, pid in enumerate(self.online, 1)}

    def name(self, tid):
        return self.aliases.get(tid) or _text(self.tracks.get(tid, {}).get('title')).strip()

    def names_for(self, ids, allowed=None):
        return [self.name(tid) for tid in ids if tid in self.tracks and (allowed is None or tid in allowed)]

    def track(self, row, *, measurements=False):
        tid = row.get('id')
        result = {'title': _text(row.get('title'))}
        if tid in self.aliases:
            result['id'] = self.aliases[tid]
        if measurements and self.active and tid in self.scope and row.get('analysis'):
            audio = row['analysis']
            values = _numbers(audio, {'tempo_bpm', 'rms_db', 'spectral_centroid_hz', 'dynamic_range_db',
                                      'sampled_seconds', 'vocal_ratio', 'has_vocals'})
            if stems := _numbers(audio.get('stems'), {'drums', 'bass', 'vocals', 'other'}):
                values['stems'] = stems
            if values:
                result['analysis'] = values
        return result

    def criteria(self):
        c = self.ctx.get('criteria') or {}
        result = _fields(c, 'name positive_ref_strength negative_ref_strength strictness filter_mode '
                            + ' '.join(_FILTERS))
        result['axes'] = _numbers(c.get('axes'), _AXES)
        result['active_axes'] = [k for k in c.get('active_axes', []) if k in _AXES]
        for key in _REFERENCES:
            result[key] = self.names_for(c.get(key, []))
            weights = key.replace('_ids', '_weights')
            raw = self.ctx.get(weights) or c.get(weights) or {}
            result[weights] = {self.name(tid): w for tid, w in _numbers(raw, c.get(key, [])).items()
                               if tid in self.tracks}
        return result

    def results(self, rows):
        if not self.active:
            return []
        results = []
        for row in rows:
            tid = row.get('track_id')
            if tid not in self.scope or tid not in self.tracks:
                continue
            result = _fields(row, 'score accepted included tier best_segment_start')
            result['track_id'] = self.name(tid)
            comp = row.get('components') or {}
            details = _numbers(comp, {'positive_cosine', 'negative_cosine', 'reference_score',
                                      'acoustic_score', 'text_cosine', 'vocal_adjustment', 'has_vocals'})
            for side in ('positive', 'negative'):
                key = f'nearest_{side}_id'
                ref = comp.get(key)
                if ref in self.ctx['criteria'].get(f'{side}_ids', []) and ref in self.tracks:
                    details[key] = self.name(ref)
            result['components'] = details
            results.append(result)
        return results[:120]

    def projected(self):
        scope = self.ctx.get('scope') or []
        return {'scope': self.names_for(scope[:120]), 'scope_count': len(scope),
                'candidate_count': len(self.scope), 'criteria': self.criteria(),
                'axes': _numbers(self.ctx.get('axes'), _AXES)}


def projected_context(ctx):
    view = _View(ctx)
    result = view.projected()
    # A scope or filter can change between two model calls. Supply only
    # measurements from the new scope, never the previous job's scores.
    ids = list(dict.fromkeys([*ctx.get('scope', []), *sorted(view.refs)]))
    result['session_tracks'] = [
        view.track(view.tracks[tid], measurements=True)
        for tid in ids[:120] if tid in view.tracks and (view.active or tid in view.aliases)
    ]
    return result


def _recipe_hints(item):
    """Keep free text, reference songs and weights private until a recipe is loaded."""
    data = item.get('payload')
    if not isinstance(data, dict):
        return {}
    tags = [data[k] for k, options in OPTIONS.items() if data.get(k) and data[k] in options]
    active = data.get('active_axes')
    axes = _resolve_active_axes(SimpleNamespace(
        filter_mode=data.get('filter_mode'),
        active_axes=[k for k in active if isinstance(k, str) and k in _AXES] if isinstance(active, list) else [],
    ), _normalize_axes(_numbers(data.get('axes'), _AXES)))
    hints = {}
    if tags:
        hints['tags'] = tags
    if axes:
        hints['axes'] = {k: round(v, 2) for k, v in axes.items()}
    return hints


def compact_context(ctx, compact, *, recipe_hints=False):
    """Create an allowlisted snapshot for both legacy and session chat."""
    view = _View(ctx)
    out = _fields(compact, 'mode surface split route result_view result_sort playlist_name player_playing '
                           'cutoff_count cutoff_score stage theme_id appearance auto_atmosphere '
                           'netease_connected session_id library_count session_scope_count '
                           'cached_library_count workspace_open active_tab')
    out.update(view.projected())
    for key in ('tracks', 'cached_library_tracks'):
        if key in compact:
            out[key] = _titles(compact[key])
    if 'session_tracks' in compact:
        out['session_tracks'] = [view.track(t, measurements=True) for t in compact['session_tracks']
                                 if t.get('id') in view.visible]
    elif view.active:
        out['session_tracks'] = [view.track(t, measurements=True) for t in view.tracks.values()
                                 if t.get('id') in view.visible][:120]
    for key in ('standards', 'sessions', 'playlists'):
        out[key] = [_fields(item, 'id name') for item in compact.get(key, [])]
    if recipe_hints:
        for summary, item in zip(out['standards'], compact.get('standards', [])):
            summary.update(_recipe_hints(item))
    out['available_themes'] = [_fields(t, 'id name tagline is_custom base_theme_id has_preset theme_song_title')
                               for t in compact.get('available_themes', [])]
    out['cloud_playlists'] = [_fields(p, 'id name trackCount subscribed') for p in compact.get('cloud_playlists', [])]
    out['library_folders'] = [{**_fields(f, 'id name kind'), 'count': len(f.get('track_ids', []))}
                              for f in compact.get('library_folders') or []]
    out['playing_track_id'] = view.name(compact.get('playing_track_id'))
    job = compact.get('job')
    out['job'] = None
    if job and view.job_id and view.job_id == job.get('id'):
        out['job'] = {**_fields(job, 'id status progress total'), 'results': view.results(job.get('results') or [])}
    if view.active:
        for key in ('selected', 'result_order'):
            out[key] = view.names_for(compact.get(key, []), view.scope)[:120]
        out['overrides'] = {key: view.names_for((compact.get('overrides') or {}).get(key, []), view.scope)[:120]
                            for key in ('pinned_ids', 'excluded_ids')}
    return out


def _tool_data(view, name, data):
    if name == 'search_library':
        return {**_fields(data, 'total_matches returned library_total'),
                'tracks': [view.track(t) for t in data.get('tracks', [])]}
    if name == 'search_netease':
        return {'songs': [{'title': _text(song.get('title')), 'platform_id': view.remote[str(song['platform_id'])]}
                          for song in data.get('songs', []) if str(song.get('platform_id')) in view.remote]}
    if name == 'list_netease_playlists':
        return {**_fields(data, 'more offset'),
                'playlists': [_fields(p, 'id name trackCount subscribed') for p in data.get('playlists', [])]}
    if name.startswith('import_netease'):
        return {**_fields(data, 'count total truncated sampled sample_count folder_id folder_name folder_kind'),
                'track_ids': view.names_for(data.get('track_ids', [])[:120]),
                'examples': [view.track(t) for t in data.get('examples', [])]}
    if name == 'explain_matches':
        # Session explanations are freshly rescored. Legacy chats can have
        # a fallback "latest job" unrelated to the current request.
        bound = view.ctx.get('session_id') or (view.job_id and view.job_id == (view.ctx.get('job') or {}).get('id'))
        return {'measurements': [view.track(t, measurements=True) for t in data.get('measurements', [])
                                 if view.active and t.get('id') in view.scope],
                'results': view.results(data.get('results', [])) if bound else []}
    if name == 'inspect_cover':
        return _fields(data, 'description')
    if name in ('save_custom_theme', 'set_theme_song'):
        out = _fields(data, 'theme_id name theme_name')
        song = data.get('theme_song') or (data.get('theme') or {}).get('theme_song')
        out['theme_song'] = _fields(song, 'title') if song else None
        return out
    if name == 'sync_daily_recommendations':
        return {**_fields(data, 'date sync_ok synced has_cached_data netease_logged_in theme_name daily_total '
                                'analyzed_count unanalyzed_count unavailable_count matched_count playback_mode play'),
                'items': _titles(data.get('items', []))}
    return {}


def project_observations(ctx, observations):
    """Project server results and browser plans, preserving native tool order."""
    view = _View(remember_observations(ctx, observations))
    output = []
    for obs in observations:
        safe = _fields(obs, 'type status')
        if 'projected' in obs:
            safe['projected'] = _fields(obs['projected'], 'before_count after_count added_count removed_count '
                                                         'available_more positive_count negative_count analyzed_ref_count')
        if 'data' in obs:
            safe['data'] = _tool_data(view, obs['type'], obs['data'])
        if obs.get('status') == 'failed':
            safe['message'] = '操作未完成，请查看页面提示。'
        output.append(safe)
    return output


def _choose(value, candidates):
    if len(candidates) > 1:
        raise AmbiguousTrackError(f'有多首同名的《{_text(value)}》，请告诉我歌手或在列表中选择具体版本。')
    return candidates[0] if candidates else value


def _resolve_song(value, tracks, handles, names):
    if value in handles:
        return handles[value]
    if _HANDLE.fullmatch(value):
        raise ValueError('歌曲代号已过期，请重新查找。')
    if value in tracks:
        return value  # compatible with validated legacy IDs
    name = value.strip().casefold()
    candidates = names.get(name) or names.get(name.strip('《》「」').strip(), [])
    if not candidates and '|' in name:
        title, artist = (part.strip() for part in name.rsplit('|', 1))
        candidates = [tid for tid in names.get(title.strip('《》「」').strip(), [])
                      if (tracks[tid].get('artist') or '').strip().casefold() == artist]
    return _choose(value, candidates)


def resolve_actions(ctx, batch):
    """Resolve only song arguments. Leave final authority to validate_context_actions."""
    view = _View(ctx)
    online_handles = {handle: pid for pid, handle in view.remote.items()}
    online_names = defaultdict(list)
    for pid, row in view.online.items():
        if title := _text(row.get('title')).strip():
            online_names[title.casefold()].append(pid)

    def local(value):
        return _resolve_song(value, view.tracks, view.handles, view.names)

    def remote(value):
        return _resolve_song(value, view.online, online_handles, online_names)

    result = deepcopy(batch)
    for action in result:
        name, args = action['type'], action['arguments']
        for key in ('track_id', 'expand_id', 'theme_song_track_id'):
            if args.get(key):
                args[key] = local(args[key])
        for key in ('ids', 'track_ids', *_REFERENCE_ACTIONS):
            if args.get(key):
                lookup = remote if name == 'import_netease' else local
                args[key] = [lookup(v) for v in args[key]]
        if name == 'select_scope' and not args.get('ids') and args.get('keyword'):
            keyword = args['keyword'].strip().casefold()
            if len(view.names.get(keyword, [])) > 1 and not args.get('sample_count'):
                _choose(args['keyword'], view.names[keyword])
    return result
