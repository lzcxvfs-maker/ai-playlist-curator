import {isEnglish, tr} from './i18n';
import type {Criteria, ResultComponents} from './api';

export const tasteAxes=[
  ['tempo',tr('节奏快慢', "Tempo"),tr('慢板舒缓', "Slow and relaxed"),tr('轻快紧凑', "Fast and tight")],
  ['energy',tr('松弛与张力', "Energy"),tr('舒缓松弛', "Laid-back"),tr('强烈张力', "Intense")],
  ['vocals',tr('人声比重', "Vocals"),tr('偏纯音乐', "Instrumental"),tr('人声为主', "Vocal-led")],
  ['brightness',tr('音色明暗', "Brightness"),tr('柔和沉暗', "Warm and dark"),tr('清亮通透', "Bright and clear")],
  ['richness',tr('层次饱满', "Texture"),tr('极简单纯', "Minimal"),tr('丰富饱满', "Full and layered")],
  ['drums',tr('鼓点律动', "Drums"),tr('几乎无鼓', "Almost none"),tr('鼓点明显', "Strong beat")],
  ['bass',tr('低频厚度', "Bass"),tr('轻盈干净', "Light and clean"),tr('低音浑厚', "Deep and full")],
  ['mood',tr('情绪氛围', "Mood"),tr('深沉忧郁', "Melancholy"),tr('轻松明快', "Cheerful")],
  ['space',tr('空间感', "Space"),tr('贴耳靠前', "Intimate"),tr('空旷空灵', "Airy")],
] as const;

export const AXIS_LABELS: Record<string, string> = Object.fromEntries(tasteAxes.map(([key, label]) => [key, label]));

export const AXIS_ORDER = [
  'tempo',
  'energy',
  'brightness',
  'richness',
  'vocals',
  'drums',
  'bass',
  'mood',
  'space',
] as const;

export const AXIS_ALIASES: Record<string, string> = {
  calm_energetic: 'energy',
  bright_dark: 'brightness',
  minimal_rich: 'richness',
};

export const AXIS_PLAIN_LABELS: Record<string, string> = {
  tempo: tr('速度', "Tempo"),
  energy: tr('能量', "Energy"),
  brightness: tr('明亮度', "Brightness"),
  richness: tr('丰满度', "Fullness"),
  vocals: tr('人声', "Vocals"),
  drums: tr('鼓点', "Drums"),
  bass: tr('低音', "Bass"),
  mood: tr('情绪', "Mood"),
  space: tr('空间感', "Space"),
};

const STYLE_HINT_RE =
  /流行|古典|爵士|摇滚|电子|民谣|嘻哈|说唱|英文|英语|中文|华语|欧美|日系|日语|韩语|粤语|国风|古风|电音|金属|乡村|布鲁斯|\b(?:pop|rock|jazz|classical|hip[- ]?hop|rap|electronic|edm|electropop|synth[- ]?pop|folk|r&b|metal|indie|country|blues|english|chinese|mandarin|cantonese|japanese|korean|western|piano|guitar|orchestral|acoustic)\b/i;

export function normalizeCanonicalAxes(rawAxes?: Record<string, number> | null): Record<string, number> {
  if (!rawAxes) return {};
  const normalized: Record<string, number> = {};
  for (const [key, value] of Object.entries(rawAxes)) {
    const canonical = AXIS_ALIASES[key];
    if (canonical && typeof value === 'number' && Number.isFinite(value)) {
      normalized[canonical] = Math.max(-1, Math.min(1, value));
    }
  }
  for (const [key, value] of Object.entries(rawAxes)) {
    if (key in AXIS_PLAIN_LABELS && typeof value === 'number' && Number.isFinite(value)) {
      normalized[key] = Math.max(-1, Math.min(1, value));
    }
  }
  return normalized;
}

export function activeAxisKeysFromAxes(rawAxes?: Record<string, number> | null): string[] {
  const norm = normalizeCanonicalAxes(rawAxes);
  return AXIS_ORDER.filter(key => Math.abs(norm[key] ?? 0) >= 0.05);
}

// A legacy session can declare dimensions without storing any directions.
// Keep it readable, but don't submit a different, text-only screening.
export function hasUnresolvedAxes(criteria: Criteria, axes: Record<string, number>) {
  if (criteria.filter_mode === 'style' || !criteria.active_axes?.length) return false;
  const active = activeAxisKeysFromAxes(axes);
  return criteria.active_axes.some(key => !active.includes(AXIS_ALIASES[key] || key));
}

export function requireResolvedAxes(criteria: Criteria, axes: Record<string, number>) {
  if (hasUnresolvedAxes(criteria, axes)) {
    throw new Error(tr('旧条件缺少听感数值。请在「筛选条件」调整滑块，或点「重置」取消滑块限制。', "These older filters have no sound settings. Adjust the sliders in Filters or select Reset to clear them."));
  }
}

// Keep the session controls and the saved criteria snapshot in lockstep.
export function criteriaActionPatch(previous: Criteria, patch: Partial<Criteria>) {
  const criteria = {...previous, ...patch};
  if (patch.axes === undefined && patch.filter_mode !== 'style' && patch.active_axes?.length !== 0) {
    return {criteria};
  }
  const axes = patch.filter_mode === 'style' ? {} : normalizeCanonicalAxes(patch.axes);
  return {axes, criteria: {...criteria, axes, active_axes: activeAxisKeysFromAxes(axes)}};
}

export function sliderPatch(previous: Criteria, current: Record<string, number>, key: string, value: number) {
  return criteriaActionPatch(previous, {axes: {...normalizeCanonicalAxes(current), [key]: value}});
}

export type ActiveLayerSummary = {
  mode: 'style' | 'acoustic' | 'hybrid';
  activeAxes: string[];
  text: string;
};

export function formatActiveLayerSummary(
  criteria: Criteria,
  axes: Record<string, number>,
  resultComponents?: ResultComponents | null,
): ActiveLayerSummary {
  const normAxes = normalizeCanonicalAxes(axes);
  const requestedMode = criteria.filter_mode || resultComponents?.filter_mode || 'auto';
  const rawExplicit = criteria.active_axes?.length
    ? criteria.active_axes
    : resultComponents?.active_axes || [];
  const explicitActive: string[] = [];
  for (const item of rawExplicit) {
    const canonical = AXIS_ALIASES[item] || item;
    if (canonical in AXIS_PLAIN_LABELS && !explicitActive.includes(canonical)) {
      explicitActive.push(canonical);
    }
  }

  let activeAxes: string[] = [];
  if (requestedMode === 'style' && explicitActive.length === 0) {
    activeAxes = [];
  } else if (explicitActive.length > 0) {
    activeAxes = explicitActive.filter(key => Math.abs(normAxes[key] ?? 0) >= 0.05);
  } else {
    activeAxes = AXIS_ORDER.filter(key => Math.abs(normAxes[key] ?? 0) >= 0.05);
  }

  let mode: 'style' | 'acoustic' | 'hybrid';
  if (requestedMode === 'style') {
    mode = activeAxes.length > 0 ? 'hybrid' : 'style';
  } else if (requestedMode === 'acoustic' || requestedMode === 'hybrid') {
    mode = activeAxes.length > 0 ? requestedMode : 'style';
  } else if (activeAxes.length === 0) {
    mode = 'style';
  } else {
    const textBlob = [criteria.style || '', criteria.description || '', criteria.model_prompt || '']
      .filter(Boolean)
      .join(' ');
    const hasStyleSignal =
      criteria.positive_ids.length > 0 ||
      !!(criteria.style || '').trim() ||
      STYLE_HINT_RE.test(textBlob);
    mode = hasStyleSignal ? 'hybrid' : 'acoustic';
  }

  if (mode === 'style' || activeAxes.length === 0) {
    return {
      mode: 'style',
      activeAxes: [],
      text: tr('已激活：曲风与语境（声学维度未启用）', "Using genre and context only"),
    };
  }

  const labels = activeAxes.map(key => AXIS_PLAIN_LABELS[key] || key).join(tr('、', ', '));
  if (mode === 'acoustic') {
    return {
      mode: 'acoustic',
      activeAxes,
      text: (isEnglish ? `Using sound features only · ${labels}` : `已激活：${labels}（声学主导）`),
    };
  }
  return {
    mode: 'hybrid',
    activeAxes,
    text: (isEnglish ? `Using genre and sound features · ${labels}` : `已激活：曲风参考 + ${labels}（双层联合）`),
  };
}
