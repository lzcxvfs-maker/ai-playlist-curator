import {isEnglish, tr} from './i18n';
import {useSyncExternalStore} from 'react';
import type {CompactTrack} from '../api';
import {themeApi, type AtmosphereMaterial} from './api';
export type {AtmosphereMaterial};

export type BuiltinThemeId =
  | 'default'
  | 'rain_study'
  | 'night_drive';

export type ThemeId = string;

export type ThemePreset = {
  id: ThemeId;
  name: string;
  tagline: string;
  alt_taglines: string[];
  image: string | null;
  title_image: string | null;
  base_theme_id: BuiltinThemeId;
  accent_rgb: string;
  auto_atmosphere: boolean;
  has_preset: boolean;
  has_custom_criteria?: boolean;
  is_custom: boolean;
  axes: Record<string, number>;
  criteria: Record<string, unknown>;
  positive_track_ids: string[];
  negative_track_ids: string[];
  positive_weights?: Record<string, number>;
  negative_weights?: Record<string, number>;
  cutoff_score: number;
  theme_song_track_id: string | null;
  theme_song: CompactTrack | null;
  atmosphere_material?: AtmosphereMaterial | null;
  created: string | number | null;
  updated: string | number | null;
};

export type MaterialDescriptor = {
  label: string;
  detail: string;
};

export const BUILTIN_THEME_IDS: readonly BuiltinThemeId[] = [
  'default',
  'rain_study',
  'night_drive',
] as const;

export const LEGACY_THEME_ALIASES: Record<string, BuiltinThemeId> = {
  midnight_store: 'night_drive',
  sunset_sea: 'rain_study',
};

export const VALID_THEME_IDS = new Set<BuiltinThemeId>(BUILTIN_THEME_IDS);
const CUSTOM_THEME_ID_RE = /^custom_[a-zA-Z0-9_-]{4,40}$/;
const ACCENT_RGB_RE = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/;

export const THEME_MATERIALS: Record<BuiltinThemeId, MaterialDescriptor> = {
  default: {label: tr('清透空气柔光', "Soft light"), detail: tr('极简呼吸光场', "A subtle pulse of light")},
  rain_study: {label: tr('暖调磨砂哑光玻璃', "Warm frosted glass"), detail: tr('护眼磨砂与晚风暖光', "A soft glow at dusk")},
  night_drive: {label: tr('晴空通透琉璃', "Clear glass"), detail: tr('海岸阳光与清爽微光', "Sunlight by the coast")},
};

export const PRESET_ATMOSPHERE_MATERIALS: Record<BuiltinThemeId, AtmosphereMaterial> = {
  default: {blur: 14, brightness: 0.92, saturate: 1.05, opacity: 0.72, grain: 0.02},
  rain_study: {blur: 20, brightness: 0.68, saturate: 0.96, opacity: 0.78, grain: 0.032},
  night_drive: {blur: 16, brightness: 0.72, saturate: 1.18, opacity: 0.82, grain: 0.020},
};

export const BUILTIN_THEMES: ThemePreset[] = [
  {
    id: 'default',
    name: tr('原声', "Original"),
    tagline: tr('听见同频之声', "Find your sound"),
    alt_taglines: [
      tr('留一点空白给耳朵', "Leave room to listen"),
      tr('从第一声呼吸听起', "Start with a breath"),
      tr('一首歌的留白', "The space between notes"),
      tr('此刻，听见回声', "Listen for the echo"),
    ],
    image: null,
    title_image: null,
    base_theme_id: 'default',
    accent_rgb: '',
    auto_atmosphere: false,
    has_preset: false,
    is_custom: false,
    axes: {},
    criteria: {},
    positive_track_ids: [],
    negative_track_ids: [],
    cutoff_score: 55,
    theme_song_track_id: null,
    theme_song: null,
    created: null,
    updated: null,
  },
  {
    id: 'rain_study',
    name: tr('晚风自习室', "Evening Study"),
    tagline: tr('窗外起晚风，耳机里很安静。', "A quiet night in headphones"),
    alt_taglines: [
      tr('落日收进页边，只剩旋律。', "Just you and the melody"),
      tr('灯下，翻过安静一页。', "Turn a page in the lamplight"),
      tr('笔尖走过一阵晚风。', "A breeze across the page"),
      tr('一盏灯，一片专注。', "One light. One thought."),
    ],
    image: '/themes/rain_study.jpg',
    title_image: null,
    base_theme_id: 'rain_study',
    accent_rgb: '',
    auto_atmosphere: false,
    has_preset: true,
    is_custom: false,
    axes: {vocals: -0.95, energy: -0.55, tempo: -0.30, drums: -0.55, space: 0.30},
    criteria: {
      name: '晚风自习室 · 静心专注',
      description: '写作业专注专用，严格纯器乐无人声、舒缓柔和、低能量不吵闹，适合晚风与灯光下的安静阅读与学习',
      style: '',
      vocals: '纯器乐，没有人声',
      melody: '旋律重复简约',
      rhythm: '慢速舒缓',
      mood: '温暖治愈',
      energy: '低能量、轻柔',
    },
    positive_track_ids: [],
    negative_track_ids: [],
    cutoff_score: 55,
    theme_song_track_id: null,
    theme_song: null,
    created: null,
    updated: null,
  },
  {
    id: 'night_drive',
    name: tr('公路兜风', "Road Trip"),
    tagline: tr('油门踩下去，困意甩在后视镜里。', "Turn it up and hit the road"),
    alt_taglines: [
      tr('高架风声配鼓点，一路清醒到底。', "A beat for the open road"),
      tr('迎着海风踩节拍，一路清醒不犯困。', "Ride the coastal breeze"),
      tr('引擎与低音同频，前方一路绿灯。', "Bass in sync with the engine"),
      tr('放首提神的歌，把长路开短一点。', "A song to shorten the drive"),
    ],
    image: '/themes/night_drive.jpg',
    title_image: null,
    base_theme_id: 'night_drive',
    accent_rgb: '',
    auto_atmosphere: false,
    has_preset: true,
    is_custom: false,
    axes: {tempo: 0.60, energy: 0.65, drums: 0.60, bass: 0.45, mood: 0.35},
    criteria: {
      name: '公路兜风 · 提神防犯困',
      description: '适合开车提神、防止犯困的高能量律动音乐，节奏明快、鼓点利落有力、低频扎实有推进感，让人一路保持清醒兴奋',
      style: '',
      vocals: '',
      melody: '旋律明快',
      rhythm: '快速强烈',
      mood: '明亮愉快',
      energy: '高能量、强烈',
    },
    positive_track_ids: [],
    negative_track_ids: [],
    cutoff_score: 55,
    theme_song_track_id: null,
    theme_song: null,
    created: null,
    updated: null,
  },
];

export function isBuiltinThemeId(value: string | null | undefined): value is BuiltinThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value as BuiltinThemeId);
}

export function isValidAccentRgb(value: string | null | undefined): boolean {
  if (!value) return false;
  const match = ACCENT_RGB_RE.exec(value);
  if (!match) return false;
  return match.slice(1, 4).every(part => {
    const n = Number(part);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

function sanitizeWeightMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === 'string' && key && typeof value === 'number' && Number.isFinite(value)) {
      result[key] = value;
    }
  }
  return result;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeAtmosphereMaterial(raw: unknown): AtmosphereMaterial | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.blur !== 'number' || !Number.isFinite(obj.blur) ||
    typeof obj.brightness !== 'number' || !Number.isFinite(obj.brightness) ||
    typeof obj.saturate !== 'number' || !Number.isFinite(obj.saturate) ||
    typeof obj.opacity !== 'number' || !Number.isFinite(obj.opacity) ||
    typeof obj.grain !== 'number' || !Number.isFinite(obj.grain)
  ) {
    return null;
  }
  return {
    blur: clampNumber(obj.blur, 0, 48),
    brightness: clampNumber(obj.brightness, 0.30, 1.35),
    saturate: clampNumber(obj.saturate, 0.40, 1.80),
    opacity: clampNumber(obj.opacity, 0.00, 1.00),
    grain: clampNumber(obj.grain, 0.00, 0.12),
  };
}

function sanitizeThemeItem(raw: Partial<ThemePreset>): ThemePreset | null {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  const isBuiltin = isBuiltinThemeId(raw.id);
  const isCustom = !isBuiltin && CUSTOM_THEME_ID_RE.test(raw.id);
  if (!isBuiltin && !isCustom) return null;
  const fallbackBuiltin = isBuiltin
    ? BUILTIN_THEMES.find(item => item.id === raw.id) || BUILTIN_THEMES[0]
    : BUILTIN_THEMES[0];
  const rawBaseId = typeof raw.base_theme_id === 'string'
    ? (LEGACY_THEME_ALIASES[raw.base_theme_id] ?? raw.base_theme_id)
    : undefined;
  const baseId: BuiltinThemeId = isBuiltin
    ? (raw.id as BuiltinThemeId)
    : isBuiltinThemeId(rawBaseId)
      ? rawBaseId
      : 'default';
  const accentRgb = isValidAccentRgb(raw.accent_rgb) ? raw.accent_rgb!.trim() : '';
  const alternatives = Array.isArray(raw.alt_taglines)
    ? raw.alt_taglines.filter((s): s is string => typeof s === 'string' && Boolean(s.trim()))
    : [];
  return {
    id: raw.id,
    name: isBuiltin && isEnglish ? fallbackBuiltin.name : (typeof raw.name === 'string' && raw.name.trim()) ? raw.name.trim() : fallbackBuiltin.name,
    tagline: isBuiltin && isEnglish ? fallbackBuiltin.tagline : typeof raw.tagline === 'string' ? raw.tagline : fallbackBuiltin.tagline,
    alt_taglines: isBuiltin && (isEnglish || !alternatives.length) ? fallbackBuiltin.alt_taglines : alternatives,
    image: isBuiltin ? fallbackBuiltin.image : (typeof raw.image === 'string' && raw.image.trim() ? raw.image.trim() : null),
    title_image: typeof raw.title_image === 'string' && raw.title_image.startsWith(`/api/themes/${raw.id}/title-image?v=`)
      ? raw.title_image : null,
    base_theme_id: baseId,
    accent_rgb: accentRgb,
    auto_atmosphere: Boolean(raw.auto_atmosphere),
    has_preset: raw.has_preset !== undefined ? Boolean(raw.has_preset) : fallbackBuiltin.has_preset,
    has_custom_criteria: Boolean(raw.has_custom_criteria),
    is_custom: isCustom,
    axes: raw.axes && typeof raw.axes === 'object' ? {...raw.axes} : fallbackBuiltin.axes,
    criteria: raw.criteria && typeof raw.criteria === 'object' ? {...raw.criteria} : fallbackBuiltin.criteria,
    positive_track_ids: Array.isArray(raw.positive_track_ids) ? raw.positive_track_ids.filter((s): s is string => typeof s === 'string') : [],
    negative_track_ids: Array.isArray(raw.negative_track_ids) ? raw.negative_track_ids.filter((s): s is string => typeof s === 'string') : [],
    positive_weights: sanitizeWeightMap(raw.positive_weights),
    negative_weights: sanitizeWeightMap(raw.negative_weights),
    cutoff_score: typeof raw.cutoff_score === 'number' && Number.isFinite(raw.cutoff_score) ? raw.cutoff_score : 55,
    theme_song_track_id: typeof raw.theme_song_track_id === 'string' && raw.theme_song_track_id ? raw.theme_song_track_id : null,
    theme_song: raw.theme_song && typeof raw.theme_song === 'object' ? raw.theme_song : null,
    atmosphere_material: sanitizeAtmosphereMaterial(raw.atmosphere_material),
    created: (typeof raw.created === 'string' || typeof raw.created === 'number') ? raw.created : null,
    updated: (typeof raw.updated === 'string' || typeof raw.updated === 'number') ? raw.updated : null,
  };
}

export function getThemeMaterial(theme: ThemePreset): MaterialDescriptor {
  if (!theme.is_custom && isBuiltinThemeId(theme.id)) {
    return THEME_MATERIALS[theme.id];
  }
  const base = THEME_MATERIALS[theme.base_theme_id] || THEME_MATERIALS.default;
  return {
    label: theme.image ? (isEnglish ? `Custom background · ${base.label}` : `自定义背景 · ${base.label}`) : (isEnglish ? `Custom · ${base.label}` : `自定义 · ${base.label}`),
    detail: theme.tagline || base.detail,
  };
}

function resolveBuiltinThemeImage(band: BuiltinThemeId, scheme: 'light' | 'dark'): string | null {
  if (band === 'default') return null;
  if (band === 'night_drive' && scheme === 'light') return '/themes/night_drive-light.jpg';
  return `/themes/${band}.jpg`;
}

export function getThemeImageSrc(themeId: ThemeId, scheme: 'light' | 'dark', themes?: ThemePreset[]): string | null {
  const list = themes || state.themes;
  const preset = list.find(item => item.id === themeId);
  if (preset?.is_custom) {
    if (preset.image) {
      return preset.updated ? `${preset.image}?v=${encodeURIComponent(String(preset.updated))}` : preset.image;
    }
    return resolveBuiltinThemeImage(preset.base_theme_id, scheme);
  }
  const band = isBuiltinThemeId(themeId) ? themeId : 'default';
  return resolveBuiltinThemeImage(band, scheme);
}

export type AtmosphereState = {
  themes: ThemePreset[];
  themeId: ThemeId;
  heroTitle: string;
  autoAtmosphere: boolean;
  customImage: string | null;
  customSource: 'upload' | 'vision' | null;
  customRgb: string | null;
  loaded: boolean;
};

let state: AtmosphereState = {
  themes: BUILTIN_THEMES,
  themeId: 'default',
  heroTitle: '',
  autoAtmosphere: false,
  customImage: null,
  customSource: null,
  customRgb: null,
  loaded: false,
};

const listeners = new Set<() => void>();
const bandEvent = 'tuneseek-band-change';

function emit() {
  listeners.forEach(fn => fn());
}

export function normalizeThemeId(value: string | null | undefined, themes?: ThemePreset[]): ThemeId {
  if (!value || typeof value !== 'string') return 'default';
  const trimmed = value.trim();
  const mapped = LEGACY_THEME_ALIASES[trimmed] ?? trimmed;
  if (isBuiltinThemeId(mapped)) return mapped;
  const list = themes || state.themes;
  if (list.some(item => item.id === mapped)) return mapped;
  // Allow provisional custom theme IDs before /api/themes finishes its initial fetch;
  // refreshThemes() reconciles deleted themes back to 'default'.
  if (!state.loaded && !themes && CUSTOM_THEME_ID_RE.test(mapped)) return mapped;
  return 'default';
}

export function getThemePreset(themeId: ThemeId, themes?: ThemePreset[]): ThemePreset {
  const list = themes || state.themes;
  return list.find(item => item.id === themeId) || list[0] || BUILTIN_THEMES[0];
}

const ATMOSPHERE_MATERIAL_PROPS = [
  '--atmo-blur',
  '--atmo-brightness',
  '--atmo-saturate',
  '--atmo-hero-opacity',
  '--atmo-workspace-opacity',
  '--atmo-grain-opacity',
] as const;

export function applyAtmosphereMaterialVars(material: AtmosphereMaterial | null): void {
  const root = document.documentElement;
  if (!material) {
    for (const prop of ATMOSPHERE_MATERIAL_PROPS) {
      root.style.removeProperty(prop);
    }
    delete root.dataset.customMaterial;
    return;
  }
  root.style.setProperty('--atmo-blur', `${material.blur.toFixed(1)}px`);
  root.style.setProperty('--atmo-brightness', `${material.brightness.toFixed(2)}`);
  root.style.setProperty('--atmo-saturate', `${material.saturate.toFixed(2)}`);
  root.style.setProperty('--atmo-hero-opacity', `${material.opacity.toFixed(2)}`);
  root.style.setProperty(
    '--atmo-workspace-opacity',
    `${Math.min(0.85, Math.max(0, material.opacity * 0.52)).toFixed(2)}`,
  );
  root.style.setProperty('--atmo-grain-opacity', `${material.grain.toFixed(3)}`);
  root.dataset.customMaterial = 'true';
}

export function applyThemeToDom(themeId: ThemeId, themes?: ThemePreset[]): void {
  const list = themes || state.themes;
  const resolved = list.find(item => item.id === themeId) || BUILTIN_THEMES[0];
  const visualBand: BuiltinThemeId = resolved.is_custom
    ? resolved.base_theme_id
    : (isBuiltinThemeId(resolved.id) ? resolved.id : 'default');

  const root = document.documentElement;
  root.dataset.band = visualBand;
  root.dataset.themeId = resolved.id;

  const hasEphemeralCustom = Boolean(state.customImage);
  const hasThemeCustomImage = Boolean(resolved.is_custom && resolved.image);

  if (hasEphemeralCustom || hasThemeCustomImage) root.dataset.customAtmosphere = 'true';
  else delete root.dataset.customAtmosphere;
  const rgb = hasEphemeralCustom ? state.customRgb : resolved.accent_rgb;
  if (rgb && isValidAccentRgb(rgb)) {
    root.style.setProperty('--custom-atmo-rgb', rgb);
    root.style.setProperty('--ambient-tint', `rgba(${rgb}, 0.14)`);
  } else {
    root.style.removeProperty('--custom-atmo-rgb');
    root.style.removeProperty('--ambient-tint');
  }

  applyAtmosphereMaterialVars(resolved.atmosphere_material ?? null);

  window.dispatchEvent(
    new CustomEvent(bandEvent, {
      detail: {
        themeId: resolved.id,
        band: visualBand,
        customImage: hasEphemeralCustom || hasThemeCustomImage,
      },
    }),
  );
}

export function previewThemeMaterial(baseBand: BuiltinThemeId, material: AtmosphereMaterial | null): void {
  const root = document.documentElement;
  root.dataset.band = baseBand;
  applyAtmosphereMaterialVars(material);
}

export function restoreActiveThemeDom(): void {
  applyThemeToDom(state.themeId, state.themes);
}

const lastTitles = new Map<ThemeId, string>();
const lastVisibleTitles = new Map<ThemeId, string>();
let titleThemeId: ThemeId | undefined;
let atmosphereRevision = 0;

export function recordVisibleHeroTitle(id: ThemeId, title: string) {
  lastVisibleTitles.set(id, title);
}

function syncDom() {
  const preset = getThemePreset(state.themeId);
  const titles = [...new Set([preset.tagline, ...preset.alt_taglines].map(s => s.trim()).filter(Boolean))];
  if (!titles.length) titles.push(preset.name);
  if (preset.id !== titleThemeId || !titles.includes(state.heroTitle)) {
    // Several workspace or AI switches can happen between two visits to Hero.
    const unseen = titles.length > 1 ? titles.filter(s => s !== lastVisibleTitles.get(preset.id)) : titles;
    const choices = unseen.length > 1 ? unseen.filter(s => s !== lastTitles.get(preset.id)) : unseen;
    const heroTitle = choices[Math.floor(Math.random() * choices.length)];
    state = {...state, heroTitle};
    lastTitles.set(preset.id, heroTitle);
    titleThemeId = preset.id;
  }
  applyThemeToDom(state.themeId, state.themes);
}

export function getAtmosphereState(): AtmosphereState {
  return state;
}

export function useAtmosphere(): AtmosphereState {
  return useSyncExternalStore(
    fn => {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    () => state,
  );
}

let refreshReqSeq = 0;

function updateThemeList(themes: ThemePreset[]) {
  const activeRemoved = !themes.some(item => item.id === state.themeId);
  if (activeRemoved) atmosphereRevision++;
  state = {...state, themes, loaded: true,
    ...(activeRemoved ? {themeId: 'default', customImage: null, customSource: null, customRgb: null} : {})};
  syncDom();
  emit();
}

export function forgetDeletedTheme(id: ThemeId) {
  if (isBuiltinThemeId(id)) return;
  refreshReqSeq++;
  lastTitles.delete(id);
  lastVisibleTitles.delete(id);
  updateThemeList(state.themes.filter(item => item.id !== id));
}

export function recordSavedTheme(saved: ThemePreset) {
  const preset = sanitizeThemeItem(saved);
  if (!preset) return;
  refreshReqSeq++;
  const existing = state.themes.some(item => item.id === preset.id);
  updateThemeList(existing
    ? state.themes.map(item => item.id === preset.id ? preset : item)
    : [...state.themes, preset]);
}

export async function refreshThemes(signal?: AbortSignal): Promise<ThemePreset[]> {
  const reqSeq = ++refreshReqSeq;
  try {
    const response = await themeApi.list(signal);
    if (signal?.aborted || reqSeq !== refreshReqSeq) {
      return state.themes;
    }
    if (Array.isArray(response.themes) && response.themes.length) {
      const merged = response.themes
        .map(item => sanitizeThemeItem(item))
        .filter((item): item is ThemePreset => item !== null);
      if (merged.length) {
        updateThemeList(merged);
        return merged;
      }
    }
    return state.themes;
  } catch {
    // Discard aborted/superseded errors and keep loaded=false on initial failure so loadThemes() can retry.
    return state.themes;
  }
}

export async function loadThemes(signal?: AbortSignal): Promise<ThemePreset[]> {
  if (state.loaded) return state.themes;
  return refreshThemes(signal);
}

export function setBandState(next: {themeId?: ThemeId; autoAtmosphere?: boolean; clearCustom?: boolean}): void {
  const themeId = next.themeId !== undefined ? normalizeThemeId(next.themeId) : state.themeId;
  const autoAtmosphere = next.autoAtmosphere !== undefined ? next.autoAtmosphere : state.autoAtmosphere;
  const clearCustom = next.clearCustom ?? (next.themeId !== undefined && next.themeId !== state.themeId);
  if (clearCustom || themeId !== state.themeId) atmosphereRevision++;
  state = {
    ...state,
    themeId,
    autoAtmosphere,
    ...(clearCustom ? {customImage: null, customSource: null, customRgb: null} : {}),
  };
  syncDom();
  emit();
}

export async function extractDominantRgb(src: string): Promise<string | null> {
  if (!src) return null;
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 12;
        canvas.height = 12;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(null); return; }
        ctx.drawImage(img, 0, 0, 12, 12);
        const data = ctx.getImageData(0, 0, 12, 12).data;
        let r = 0, g = 0, b = 0, weight = 0;
        for (let i = 0; i < data.length; i += 4) {
          const cr = data[i], cg = data[i + 1], cb = data[i + 2];
          const max = Math.max(cr, cg, cb), min = Math.min(cr, cg, cb);
          const sat = max ? (max - min) / max : 0;
          const luma = (cr * 0.299 + cg * 0.587 + cb * 0.114) / 255;
          const w = data[i + 3] / 255 * (0.35 + sat * 1.4 + (luma > 0.12 && luma < 0.88 ? 0.5 : 0));
          r += cr * w;
          g += cg * w;
          b += cb * w;
          weight += w;
        }
        if (!weight) { resolve(null); return; }
        resolve(`${Math.round(r / weight)}, ${Math.round(g / weight)}, ${Math.round(b / weight)}`);
      } catch {
        resolve(null);
      }
    };
    img.src = src;
  });
}

export async function setCustomAtmosphere(image: File | string, source: 'upload' | 'vision' = 'upload'): Promise<boolean> {
  const revision = ++atmosphereRevision;
  const src = typeof image === 'string' ? image : await readAtmosphereFile(image);
  const rgb = await extractDominantRgb(src);
  if (revision !== atmosphereRevision) return false;
  if (!rgb && source === 'upload') throw new Error(tr('未能读取图片颜色，请选择含有可见内容的图片。', "Couldn’t sample the image colors. Choose an image with visible content."));
  state = {...state, customImage: src, customSource: source, customRgb: rgb};
  syncDom();
  emit();
  return true;
}

export function clearCustomAtmosphere(): void {
  atmosphereRevision++;
  if (!state.customImage) return;
  state = {...state, customImage: null, customSource: null, customRgb: null};
  syncDom();
  emit();
}

export const THEME_IMAGE_ACCEPT = '.jpg,.jpeg,.jfif,.png,.webp,image/jpeg,image/png,image/webp';

export async function themeImageBlob(file: File): Promise<Blob> {
  // Windows may supply a blank or vendor-specific MIME type. Inspect the bytes
  // and give the browser decoder a canonical MIME, including for blob previews.
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const signature = String.fromCharCode(...bytes);
  let mime: string;
  if (signature.startsWith('\x89PNG\r\n\x1a\n')) mime = 'image/png';
  else if (signature.startsWith('\xff\xd8\xff')) mime = 'image/jpeg';
  else if (signature.startsWith('RIFF') && signature.slice(8) === 'WEBP') mime = 'image/webp';
  else throw new Error(tr('请选择有效的 JPG、PNG 或 WebP 图片。', "Choose a valid JPG, PNG or WebP image."));
  return file.slice(0, file.size, mime);
}

export async function readAtmosphereFile(file: File): Promise<string> {
  if (file.size > 12 * 1024 * 1024) throw new Error(tr('图片超过 12MB，请换一张轻一些的图片', "Choose an image smaller than 12 MB."));
  const blob = await themeImageBlob(file);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error(tr('图片解码失败，请选择完整的 JPG、PNG 或 WebP 图片。', "Couldn’t decode the image. Choose a valid JPG, PNG or WebP file.")); });
    const maxEdge = 1600;
    const ratio = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(tr('暂时无法读取这张图片', "Couldn’t read this image."));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(blob.type, 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

syncDom();
