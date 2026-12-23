import {isEnglish, tr} from '../core/i18n';
import {useEffect, useId, useRef, useState, type CSSProperties} from 'react';
import {
  Aperture,
  Check,
  ImagePlus,
  Music,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  clearCustomAtmosphere,
  getThemeMaterial,
  getThemePreset,
  isValidAccentRgb,
  THEME_IMAGE_ACCEPT,
  setCustomAtmosphere,
  useAtmosphere,
  type ThemeId,
  type ThemePreset,
} from '../core/themes';
import '../components/themes/themes-stage2.css';
import {TitleArtAction} from '../components/themes/TitleArtDialog';

export type ThemeControlsProps = {
  onSelectTheme: (themeId: ThemeId) => void;
  onApplyThemePreset?: (theme: ThemePreset) => void;
  onOpenThemeSong?: (theme: ThemePreset) => void;
  onOpenCreateTheme?: () => void;
  onOpenEditTheme?: (theme: ThemePreset) => void;
  onDeleteTheme?: (theme: ThemePreset) => void;
  onToggleAutoAtmosphere: (enabled: boolean) => void;
  onNotice?: (message: string) => void;
  placement?: 'hero' | 'sidebar' | 'workspace';
};

function swatchProps(item: ThemePreset): {className: string; style?: CSSProperties} {
  if (item.is_custom && isValidAccentRgb(item.accent_rgb)) {
    return {
      className: 'is-custom-rgb',
      style: {'--swatch-custom-rgb': item.accent_rgb} as CSSProperties,
    };
  }
  return {className: `swatch-${item.base_theme_id}`};
}

export function ThemeSwitcher({
  onSelectTheme,
  onApplyThemePreset,
  onOpenThemeSong,
  onOpenCreateTheme,
  onOpenEditTheme,
  onDeleteTheme,
  onToggleAutoAtmosphere,
  onNotice,
  placement = 'hero',
}: ThemeControlsProps) {
  const {themes, themeId, autoAtmosphere, customImage, customSource} = useAtmosphere();
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const activePreset = getThemePreset(themeId, themes);
  const material = getThemeMaterial(activePreset);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  async function handleFile(file: File | undefined) {
    if (!file || uploading) return;
    setUploading(true);
    setError('');
    try {
      if (await setCustomAtmosphere(file)) onNotice?.(tr('已换上你的氛围背景，色调已自动融合', "Background updated. Colors matched automatically."));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('暂时无法读取这张图片', "Couldn’t read this image."));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className={`theme-switcher theme-switcher-${placement}`} ref={rootRef}>
      <input
        ref={fileRef}
        type="file"
        accept={THEME_IMAGE_ACCEPT}
        hidden
        aria-label={tr("上传自定义氛围图", "Upload a custom background")}
        onChange={e => {
          void handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <button
        ref={triggerRef}
        type="button"
        className={placement === 'sidebar' ? 'v3-icon-button theme-trigger-icon' : 'theme-trigger'}
        aria-label={(isEnglish ? `Theme · ${activePreset.name}` : `氛围主题：${activePreset.name}`)}
        title={(isEnglish ? `Theme · ${activePreset.name}` : `氛围主题：${activePreset.name}`)}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(v => !v)}
      >
        <Aperture size={15} aria-hidden="true"/>
        {placement !== 'sidebar' && <span>{activePreset.name}</span>}
      </button>

      {open && (
        <section
          id={panelId}
          className="theme-popover"
          aria-label={tr("氛围主题", "Themes")}
          data-placement={placement}
        >
          <header className="theme-popover-head">
            <div>
              <strong>{tr("氛围主题", "Themes")}</strong>
              <small>
                {customImage
                  ? (customSource === 'vision' ? tr('识图氛围 · 柔雾护眼层', "Image colors · soft overlay") : tr('自定义底图 · 柔雾护眼层', "Custom background · soft overlay"))
                  : (isEnglish ? `${material.label} · Change appearance only` : `${material.label} · 点击仅切换视觉皮肤`)}
              </small>
            </div>
          </header>

          <div className="theme-list" role="radiogroup" aria-label={tr("选择主题皮肤", "Select appearance")}>
            {themes.map(item => {
              const selected = item.id === themeId && !customImage;
              const isBand = item.id === themeId;
              const swatch = swatchProps(item);
              const songTitle = item.theme_song?.title;
              return (
                <div
                  key={item.id}
                  className="theme-option-row"
                  data-theme-row={item.id}
                  data-active={isBand}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isBand}
                    className="theme-option"
                    data-theme-id={item.id}
                    data-active={isBand}
                    title={tr("切换界面视觉皮肤，不影响当前筛选条件", "Change appearance without changing your filters")}
                    onClick={() => {
                      onSelectTheme(item.id);
                    }}
                  >
                    <span
                      className={`theme-swatch ${swatch.className}`}
                      style={swatch.style}
                      data-swatch="split"
                      aria-hidden="true"
                    />
                    <span className="theme-option-copy">
                      <strong>{item.name}</strong>
                      <small>{item.tagline || getThemeMaterial(item).label}</small>
                    </span>
                    {selected && <Check size={14} className="theme-check" aria-hidden="true"/>}
                  </button>

                  <div className="theme-option-actions">
                    {placement === 'workspace' && item.has_preset && onApplyThemePreset && (
                      <button
                        type="button"
                        className="theme-action-chip"
                        data-apply-theme-id={item.id}
                        title={(isEnglish ? `Apply filters and references from “${item.name}” to this chat` : `将「${item.name}」的筛选条件与参考曲套用到当前会话`)}
                        onClick={() => {
                          setOpen(false);
                          onApplyThemePreset(item);
                        }}
                      >
                        <SlidersHorizontal size={11} aria-hidden="true"/>
                        {tr("套用筛选条件", "Apply filters")}
                      </button>
                    )}
                    {onOpenThemeSong && (
                      <button
                        type="button"
                        className="theme-action-icon"
                        data-theme-song-btn={item.id}
                        data-has-song={Boolean(songTitle)}
                        aria-label={(isEnglish ? `Set a theme song for “${item.name}”` : `设定「${item.name}」的主题曲`)}
                        title={songTitle ? (isEnglish ? `Theme song “${songTitle}” · Click to change` : `主题曲：《${songTitle}》（点击更换）`) : (isEnglish ? `Choose a theme song for “${item.name}”` : `为「${item.name}」设定主题曲`)}
                        onClick={() => {
                          setOpen(false);
                          onOpenThemeSong(item);
                        }}
                      >
                        <Music size={13} aria-hidden="true"/>
                      </button>
                    )}
                    <TitleArtAction theme={item}/>
                    {item.is_custom && onOpenEditTheme && (
                      <button
                        type="button"
                        className="theme-action-icon"
                        data-edit-theme-id={item.id}
                        aria-label={(isEnglish ? `Edit theme “${item.name}”` : `编辑主题「${item.name}」`)}
                        title={(isEnglish ? `Edit “${item.name}”` : `编辑「${item.name}」`)}
                        onClick={() => {
                          setOpen(false);
                          onOpenEditTheme(item);
                        }}
                      >
                        <Pencil size={13} aria-hidden="true"/>
                      </button>
                    )}
                    {item.is_custom && onDeleteTheme && (
                      <button
                        type="button"
                        className="theme-action-chip"
                        data-delete-theme-id={item.id}
                        aria-label={(isEnglish ? `Delete theme “${item.name}”` : `删除主题「${item.name}」`)}
                        title={(isEnglish ? `Delete “${item.name}”` : `删除「${item.name}」`)}
                        onClick={() => {
                          setOpen(false);
                          onDeleteTheme(item);
                        }}
                      >
                        <Trash2 size={13} aria-hidden="true"/>{tr("删除", "Delete")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="theme-popover-foot">
            {onOpenCreateTheme && (
              <button
                type="button"
                className="theme-create-btn"
                onClick={() => {
                  setOpen(false);
                  onOpenCreateTheme();
                }}
              >
                <Plus size={14} aria-hidden="true"/>
                <span>{tr("存为自定义主题", "Save as custom theme")}</span>
              </button>
            )}

            <button
              type="button"
              className="theme-auto-toggle"
              aria-pressed={autoAtmosphere}
              onClick={() => onToggleAutoAtmosphere(!autoAtmosphere)}
            >
              <Sparkles size={14} aria-hidden="true"/>
              <span>{tr("随音/随图自动氛围", "Match ambiance to music or images")}</span>
              <span className="theme-auto-state">{autoAtmosphere ? tr('已开', "On") : tr('关闭', "Off")}</span>
            </button>

            <div className="theme-upload-row">
              {customImage && <img className="theme-upload-thumb" src={customImage} alt={tr("当前氛围图", "Current background")}/>}
              <button
                type="button"
                className="theme-upload-btn"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus size={14} aria-hidden="true"/>
                <span>{uploading ? tr('读取中…', "Loading…") : tr('上传氛围图', "Upload background")}</span>
              </button>
              {customImage && (
                <button
                  type="button"
                  className="theme-reset-btn"
                  onClick={() => {
                    clearCustomAtmosphere();
                    onNotice?.((isEnglish ? `Restored the original background for “${activePreset.name}”` : `已恢复「${activePreset.name}」内置氛围`));
                  }}
                >
                  <RotateCcw size={13} aria-hidden="true"/>
                  <span>{tr("恢复", "Restore")}</span>
                </button>
              )}
            </div>
            {error && <p className="theme-error" role="alert">{error}</p>}
          </div>
        </section>
      )}
    </div>
  );
}

export function ThemeDirectSwitch({
  themeName,
  checked,
  entityId,
  onToggle,
}: {
  themeName: string;
  checked: boolean;
  entityId: string;
  onToggle: (next: boolean) => void;
}) {
  const tipId = useId();
  return (
    <div
      className="theme-direct-tip-host"
      data-entity-id={entityId}
      data-active={checked ? 'true' : undefined}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={(isEnglish ? `Use “${themeName}” for quick filtering` : `套用「${themeName}」模板直接出歌`)}
        aria-describedby={tipId}
        className="theme-direct-switch-bare"
        onClick={() => onToggle(!checked)}
      >
        <span className="theme-direct-track" aria-hidden="true">
          <span className="theme-direct-thumb"/>
        </span>
      </button>
      <div id={tipId} role="tooltip" className="theme-direct-tooltip">
        <div className="theme-direct-tooltip-head">
          <strong>{tr("套用「", "Quick mode · “")}{themeName}{tr("」模板直出", "”")}</strong>
          <span className="theme-direct-tooltip-state" data-on={checked ? 'true' : undefined}>
            {checked ? tr('已开启', "On") : tr('已关闭', "Off")}
          </span>
        </div>
        <p>{tr("开启后跳过筛选条件页，选完歌曲直接按当前主题模板出歌。", "Skip the Filters page and use this theme’s preset as soon as you select tracks.")}</p>
      </div>
    </div>
  );
}

export function HeroBandStrip({
  onSelectTheme,
  onManage,
  dailyCounts,
  dailySynced = false,
}: {
  onSelectTheme: (themeId: ThemeId) => void;
  onManage: () => void;
  dailyCounts?: Record<string, number>;
  dailySynced?: boolean;
}) {
  const {themes, themeId} = useAtmosphere();
  return (
    <div className="hero-band-strip">
      <button type="button" className="hero-band-label" onClick={onManage}
        title={tr("创建、编辑和管理界面主题", "Create, edit and manage themes")} aria-label={tr("管理主题", "Manage themes")}>
        {themes.some(item => item.is_custom) ? tr('管理主题', "Manage themes") : tr('界面主题', "Themes")} <SlidersHorizontal size={13} aria-hidden="true"/>
      </button>
      <div className="hero-band-options" role="radiogroup" aria-label={tr("快捷切换界面主题", "Quick theme switcher")}>
        {themes.map(item => {
          const swatch = swatchProps(item);
          const hitCount = dailySynced && item.id !== 'default' ? (dailyCounts?.[item.id] ?? 0) : 0;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={themeId === item.id}
              className="hero-band-item"
              data-band-id={item.id}
              data-custom-theme={item.is_custom ? 'true' : undefined}
              data-active={themeId === item.id}
              title={tr("切换界面视觉主题，不影响筛选条件", "Change themes without changing filters")}
              onClick={() => onSelectTheme(item.id)}
            >
              <span
                className={`theme-swatch-dot ${swatch.className}`}
                style={swatch.style}
                data-swatch="split"
                aria-hidden="true"
              />
              <span>{item.name}</span>
              {hitCount > 0 && (
                <span className="hero-band-count" aria-label={(isEnglish ? `${hitCount} matches today` : `今日命中 ${hitCount} 首`)}>
                  {hitCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
