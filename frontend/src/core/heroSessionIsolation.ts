import type {Payload} from './api.ts';
import {initialCriteria} from './defaultCriteria.ts';
type CriteriaRecord = Record<string, unknown>;
const emptyCriteriaMaps = new Set(['axes', 'positive_weights', 'negative_weights']);

export type HeroSessionState = {
  hasResults?: boolean;
  hasTask?: boolean;
  hasImportedTracks?: boolean;
  isEditing?: boolean;
};

function hasValues(values: Record<string, number> | undefined): boolean {
  return Object.values(values || {}).some(value => value !== 0);
}

function sameDefaultValue(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && actual.every((value, index) => value === expected[index]);
  }
  return actual === expected;
}

function isEmptyDefaultMap(key: string, value: unknown): boolean {
  if (!emptyCriteriaMaps.has(key) || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.length === 0 || (key === 'axes' && entries.every(([, axis]) => axis === 0));
}

function sameCriteriaAsDefault(criteria: Payload['criteria']): boolean {
  const values = criteria as CriteriaRecord;
  for (const [key, expected] of Object.entries(initialCriteria)) {
    const actual = values[key];
    // SessionPayload's backend default name differs from the workspace label.
    if (key === 'name' && (actual === undefined || ['新的听感标准', '我的听感标准', 'New filters', 'My filters'].includes(String(actual)) || actual === expected)) continue;
    if (actual === undefined) continue;
    if (!sameDefaultValue(actual, expected)) return false;
  }
  for (const [key, actual] of Object.entries(values)) {
    if (key in initialCriteria || actual === undefined) continue;
    if (!isEmptyDefaultMap(key, actual)) return false;
  }
  return true;
}

export function shouldStartFreshHeroConversation(payload: Payload, state: HeroSessionState = {}): boolean {
  return Boolean(
    payload.messages.length ||
    payload.stage !== 'welcome' ||
    payload.scope_ids.length ||
    payload.opened_playlist_id ||
    payload.last_job_id ||
    (payload.library_folders || []).length ||
    (payload.loose_track_ids || []).length ||
    !sameCriteriaAsDefault(payload.criteria) ||
    hasValues(payload.axes) ||
    hasValues(payload.positive_weights) ||
    hasValues(payload.negative_weights) ||
    payload.cutoff_count != null ||
    (payload.cutoff_score !== undefined && payload.cutoff_score !== 55) ||
    payload.overrides.pinned_ids.length ||
    payload.overrides.excluded_ids.length ||
    state.hasResults ||
    state.hasTask ||
    state.hasImportedTracks ||
    state.isEditing,
  );
}
