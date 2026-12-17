import {useState, type CSSProperties} from 'react';
import {Eye, LayoutPanelLeft, Send} from 'lucide-react';
import type {AtmosphereMaterial} from '../../core/api';
import {getResolvedScheme, type Theme} from '../../core/theme';
import {
  getThemeImageSrc,
  getThemeMaterial,
  isBuiltinThemeId,
  isValidAccentRgb,
  type ThemePreset,
} from '../../core/themes';
import {SegmentedControl} from '../primitives/SegmentedControl';

export type PreviewSurfaceMode = 'hero' | 'workspace';

export type SettingsVisualPreviewProps = {
  preset: ThemePreset;
  themes: ThemePreset[];
  material: AtmosphereMaterial;
  unsavedMaterial: boolean;
  customImage: string | null;
  customRgb: string | null;
  colorMode: Theme;
  onColorModeChange: (next: Theme) => void;
  heroTitle: string;
};

const MINI_WAVE_HEIGHTS = [28, 52, 74, 44, 88, 62, 96, 56, 70, 38, 82, 64, 46, 72] as const;

export function SettingsVisualPreview({
  preset,
  themes,
  material,
  unsavedMaterial,
  customImage,
  customRgb,
  colorMode,
  onColorModeChange,
  heroTitle,
}: SettingsVisualPreviewProps) {
  const [previewMode, setPreviewMode] = useState<PreviewSurfaceMode>('hero');
  const [failedTitleArt, setFailedTitleArt] = useState<string | null>(null);

  const resolvedScheme = colorMode === 'system' ? getResolvedScheme() : colorMode;
  const visualBand = preset.is_custom
    ? preset.base_theme_id
    : (isBuiltinThemeId(preset.id) ? preset.id : 'default');
  const resolvedThemeImage = getThemeImageSrc(preset.id, resolvedScheme, themes);
  const imageSrc = customImage || resolvedThemeImage;
  const hasSavedMaterial = Boolean(preset.atmosphere_material);
  const materialDescriptor = getThemeMaterial(preset);

  const effectiveRgb = customImage ? customRgb : preset.accent_rgb;
  const swatchRgb = preset.is_custom && isValidAccentRgb(preset.accent_rgb) ? preset.accent_rgb : '';
  const stageStyle: CSSProperties = isValidAccentRgb(effectiveRgb)
    ? ({
        '--custom-atmo-rgb': effectiveRgb!,
        '--ambient-tint': `rgba(${effectiveRgb!}, 0.14)`,
      } as CSSProperties)
    : {};

  const photoStyle: CSSProperties = {
    filter: `blur(${(material.blur * 0.55).toFixed(1)}px) brightness(${material.brightness.toFixed(2)}) saturate(${material.saturate.toFixed(2)})`,
    opacity: previewMode === 'hero' ? material.opacity : Math.min(0.85, material.opacity * 0.52),
  };

  const titleArtSrc = preset.title_image && preset.title_image !== failedTitleArt ? preset.title_image : null;
  const displayTitle = heroTitle || preset.tagline || preset.name;

  return (
    <section
      className="settings-card settings-preview-card"
      data-settings-preview="true"
      aria-label="实时视觉效果预览"
    >
      <div className="settings-preview-head">
        <div className="settings-preview-meta">
          <div className="settings-preview-title-row">
            <Eye size={16} aria-hidden="true"/>
            <h2>实时视觉效果预览</h2>
            <span className="settings-preview-theme-pill">
              <span
                className={swatchRgb ? 'theme-swatch-dot is-custom-rgb' : `theme-swatch-dot swatch-${visualBand}`}
                style={swatchRgb ? ({'--swatch-custom-rgb': swatchRgb} as CSSProperties) : undefined}
                aria-hidden="true"
              />
              {preset.name}
            </span>
            <span className="settings-material-status" data-customized={hasSavedMaterial || unsavedMaterial}>
              {unsavedMaterial ? '已调整 · 未保存' : hasSavedMaterial ? '已自定义材质' : materialDescriptor.label}
            </span>
          </div>
          <p className="settings-card-desc">
            切换主题、深浅外观或调节左侧雾面参数时，画面与玻璃质感会在此实时同步。
          </p>
        </div>

        <div className="settings-preview-controls">
          <div className="settings-preview-mode-group" role="group" aria-label="预览页面形态">
            <button
              type="button"
              className="settings-preview-mode-btn"
              aria-pressed={previewMode === 'hero'}
              onClick={() => setPreviewMode('hero')}
            >
              首页效果
            </button>
            <button
              type="button"
              className="settings-preview-mode-btn"
              aria-pressed={previewMode === 'workspace'}
              onClick={() => setPreviewMode('workspace')}
            >
              <LayoutPanelLeft size={13} aria-hidden="true"/>
              工作台效果
            </button>
          </div>

          <SegmentedControl
            label="外观"
            value={colorMode}
            onChange={onColorModeChange}
            options={[
              {value: 'dark', label: '深色'},
              {value: 'light', label: '浅色'},
              {value: 'system', label: '跟随系统'},
            ]}
          />
        </div>
      </div>

      <div
        className="settings-preview-stage"
        data-band={visualBand}
        data-scheme={resolvedScheme}
        data-preview-mode={previewMode}
        data-has-image={Boolean(imageSrc)}
        style={stageStyle}
      >
        {imageSrc ? (
          <img
            key={imageSrc}
            className="settings-preview-photo"
            src={imageSrc}
            alt=""
            style={photoStyle}
          />
        ) : (
          <div className="settings-preview-airlight" aria-hidden="true"/>
        )}
        <div className="atmosphere-overlay" aria-hidden="true"/>
        <div className="atmosphere-tint" aria-hidden="true"/>
        {imageSrc && (
          <div
            className="atmosphere-grain"
            style={{opacity: material.grain}}
            aria-hidden="true"
          />
        )}

        {previewMode === 'hero' ? (
          <div className="settings-preview-hero">
            <div className="settings-preview-hero-top" aria-hidden="true">
              <span className="settings-preview-brand">TuneSeek</span>
              <div className="settings-preview-top-pills">
                <span>每日推荐</span>
                <span>历史</span>
              </div>
            </div>

            <div className="settings-preview-hero-center">
              {titleArtSrc ? (
                <img
                  className="settings-preview-title-art"
                  src={titleArtSrc}
                  alt={displayTitle}
                  onError={() => setFailedTitleArt(titleArtSrc)}
                />
              ) : (
                <p className="settings-preview-tagline">{displayTitle}</p>
              )}

              <div className="settings-preview-composer" aria-hidden="true">
                <span>说说想听什么感觉，或直接让助手帮你整理</span>
                <span className="settings-preview-send">
                  <Send size={11}/>
                </span>
              </div>

              <div className="settings-preview-band-strip" aria-hidden="true">
                <span className="is-active">{preset.name}</span>
                <span>·</span>
                <span>{materialDescriptor.label}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="settings-preview-ws" aria-hidden="true">
            <aside className="settings-preview-sidebar">
              <div className="settings-preview-brand">TuneSeek</div>
              <div className="settings-preview-nav-item is-active">筛选条件</div>
              <div className="settings-preview-nav-item">筛选结果</div>
              <div className="settings-preview-nav-item">选择歌曲</div>
            </aside>
            <div className="settings-preview-ws-main">
              <div className="settings-preview-ws-bar">
                <span>氛围工作台 · {preset.name}</span>
                <span className="settings-preview-cta">开始筛选</span>
              </div>
              <div className="settings-preview-ws-card">
                <div className="settings-preview-track-dot"/>
                <div className="settings-preview-track-info">
                  <strong>{preset.theme_song?.title || '夜风与弦乐的留白'}</strong>
                  <div className="settings-preview-wave">
                    {MINI_WAVE_HEIGHTS.map((height, idx) => (
                      <span
                        key={idx}
                        className={idx < 6 ? 'is-elapsed' : undefined}
                        style={{height: `${height}%`}}
                      />
                    ))}
                  </div>
                </div>
                <span className="settings-preview-score">92%</span>
              </div>
              <div className="settings-preview-player">
                <span>正在预览声学玻璃层次</span>
                <span className="settings-preview-player-pill">试听</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
