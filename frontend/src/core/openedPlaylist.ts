import type {Payload, Playlist, Scores} from './api';

// The saved track list defines membership and order. The recipe can reference
// songs both inside and outside that list, without changing either.
export function openPlaylistPatch(playlist: Playlist): Partial<Payload> {
  const {track_ids, criteria} = playlist;
  return {
    opened_playlist_id: playlist.id,
    scope_ids: track_ids,
    criteria,
    axes: criteria.axes || {},
    positive_weights: criteria.positive_weights || {},
    negative_weights: criteria.negative_weights || {},
    cutoff_count: track_ids.length,
    overrides: {pinned_ids: track_ids, excluded_ids: []},
    stage: 'workspace',
  };
}

// Only the unchanged saved selection can use the saved playlist's publishing
// route. In particular, a stale ID must not silently publish a different list.
export function matchesOpenedPlaylist(payload: Payload, playlist: Playlist): boolean {
  const ids = playlist.track_ids;
  const pinned = new Set(payload.overrides.pinned_ids);
  return payload.opened_playlist_id === playlist.id &&
    payload.overrides.excluded_ids.length === 0 &&
    ids.length === payload.scope_ids.length &&
    ids.every((id, i) => id === payload.scope_ids[i] && pinned.has(id));
}

export function selectedTrackIds(payload: Payload, scores?: Scores | null): string[] {
  if (!scores) return [];
  const restricted = new Set(scores.restricted.map(row => row.track_id));
  const scope = new Set(payload.scope_ids);
  const included = new Set(scores.results.filter(row =>
    row.included && scope.has(row.track_id) && !restricted.has(row.track_id)
  ).map(row => row.track_id));
  return payload.opened_playlist_id
    ? [...scope].filter(id => included.has(id))
    : [...included];
}
