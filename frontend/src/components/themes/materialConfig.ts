import type {AtmosphereMaterial} from '../../core/api';
import {BUILTIN_THEME_IDS, PRESET_ATMOSPHERE_MATERIALS, type BuiltinThemeId} from '../../core/themes';

export const BASE_MATERIAL_LABELS: Record<BuiltinThemeId, string> = {
  default: '原声清透',
  rain_study: '磨砂哑光',
  night_drive: '晴空通透',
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
    label: '雾面柔焦',
    min: 0,
    max: 48,
    step: 1,
    lowLabel: '清晰原图',
    highLabel: '浓雾朦胧',
    format: value => `${Math.round(value)}px`,
  },
  {
    key: 'brightness',
    label: '画面明暗',
    min: 0.30,
    max: 1.35,
    step: 0.02,
    lowLabel: '深沉暗调',
    highLabel: '通透高亮',
    format: value => `${Math.round(value * 100)}%`,
  },
  {
    key: 'saturate',
    label: '色彩浓郁度',
    min: 0.40,
    max: 1.80,
    step: 0.02,
    lowLabel: '淡雅胶片',
    highLabel: '浓郁氛围',
    format: value => `${Math.round(value * 100)}%`,
  },
  {
    key: 'opacity',
    label: '背景显露度',
    min: 0.00,
    max: 1.00,
    step: 0.02,
    lowLabel: '克制留白',
    highLabel: '氛围拉满',
    format: value => `${Math.round(value * 100)}%`,
  },
  {
    key: 'grain',
    label: '胶片颗粒感',
    min: 0.00,
    max: 0.12,
    step: 0.005,
    lowLabel: '纯净玻璃',
    highLabel: '细腻噪点',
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
