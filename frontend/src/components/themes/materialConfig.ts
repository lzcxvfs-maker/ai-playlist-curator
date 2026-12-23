import {tr} from '../../core/i18n';
import type {AtmosphereMaterial} from '../../core/api';
import {BUILTIN_THEME_IDS, PRESET_ATMOSPHERE_MATERIALS, type BuiltinThemeId} from '../../core/themes';

export const BASE_MATERIAL_LABELS: Record<BuiltinThemeId, string> = {
  default: tr('原声清透', 'Clear'),
  rain_study: tr('磨砂哑光', 'Frosted'),
  night_drive: tr('晴空通透', 'Bright'),
};

export type MaterialSliderDef = {
  key: keyof AtmosphereMaterial;
  label: string;
  min: number;
  max: number;
  step: number;
  lowLabel: string;
  highLabel: string;
  format: (value: number) => string;
};

export const MATERIAL_SLIDERS: readonly MaterialSliderDef[] = [
  {
    key: 'blur',
    label: tr('雾面柔焦', 'Blur'),
    min: 0,
    max: 48,
    step: 1,
    lowLabel: tr('清晰原图', 'Sharp'),
    highLabel: tr('浓雾朦胧', 'Hazy'),
    format: value => `${Math.round(value)}px`,
  },
  {
    key: 'brightness',
    label: tr('画面明暗', 'Brightness'),
    min: 0.30,
    max: 1.35,
    step: 0.02,
    lowLabel: tr('深沉暗调', 'Dark'),
    highLabel: tr('通透高亮', 'Bright'),
    format: value => `${Math.round(value * 100)}%`,
  },
  {
    key: 'saturate',
    label: tr('色彩浓郁度', 'Saturation'),
    min: 0.40,
    max: 1.80,
    step: 0.02,
    lowLabel: tr('淡雅胶片', 'Muted'),
    highLabel: tr('浓郁氛围', 'Vivid'),
    format: value => `${Math.round(value * 100)}%`,
  },
  {
    key: 'opacity',
    label: tr('背景显露度', 'Background opacity'),
    min: 0.00,
    max: 1.00,
    step: 0.02,
    lowLabel: tr('克制留白', 'Subtle'),
    highLabel: tr('氛围拉满', 'Full'),
    format: value => `${Math.round(value * 100)}%`,
  },
  {
    key: 'grain',
    label: tr('胶片颗粒感', 'Film grain'),
    min: 0.00,
    max: 0.12,
    step: 0.005,
    lowLabel: tr('纯净玻璃', 'Smooth'),
    highLabel: tr('细腻噪点', 'Grainy'),
    format: value => `${Math.round((value / 0.12) * 100)}%`,
  },
];

export type MaterialTemplate = {
  id: BuiltinThemeId;
  label: string;
  material: AtmosphereMaterial;
};

export const MATERIAL_TEMPLATES: readonly MaterialTemplate[] = BUILTIN_THEME_IDS.map(id => ({
  id,
  label: BASE_MATERIAL_LABELS[id],
  material: PRESET_ATMOSPHERE_MATERIALS[id],
}));

export function areMaterialsEqual(a: AtmosphereMaterial, b: AtmosphereMaterial): boolean {
  return (
    Math.abs(a.blur - b.blur) < 0.05 &&
    Math.abs(a.brightness - b.brightness) < 0.005 &&
    Math.abs(a.saturate - b.saturate) < 0.005 &&
    Math.abs(a.opacity - b.opacity) < 0.005 &&
    Math.abs(a.grain - b.grain) < 0.001
  );
}
