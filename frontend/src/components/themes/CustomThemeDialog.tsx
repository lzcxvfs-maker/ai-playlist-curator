import {tr} from '../../core/i18n';
import {useEffect, useId, useMemo, useRef, useState, type CSSProperties} from 'react';
import {ChevronDown, ImagePlus, Music2, RotateCcw, SlidersHorizontal, Sparkles, Trash2, X} from 'lucide-react';
import {friendly, themeApi, type AtmosphereMaterial, type Payload, type Track} from '../../core/api';
import {coverUrl} from '../../core/audioPlayer';
import {
  BUILTIN_THEMES,
  PRESET_ATMOSPHERE_MATERIALS,
  THEME_IMAGE_ACCEPT,
  extractDominantRgb,
  previewThemeMaterial,
  recordSavedTheme,
  refreshThemes,
  restoreActiveThemeDom,
  themeImageBlob,
  type BuiltinThemeId,
  type ThemePreset,
} from '../../core/themes';
import {Button} from '../primitives/Button';
import {ThemeSongDialog} from './ThemeSongDialog';
import {saveTitleArt, TitleArtField, useTitleArtDraft} from './TitleArtDialog';
import {BASE_MATERIAL_LABELS, MATERIAL_SLIDERS} from './materialConfig';
import './themes-stage2.css';

const MAX_THEME_IMAGE_BYTES = 8 * 1024 * 1024;

export type CustomThemeDialogProps = {
  open: boolean;
  editingTheme?: ThemePreset | null;
  sessionId?: string;
  sessionPayload?: Payload | null;
  tracks: Track[];
  onClose: () => void;
  onDelete: (theme: ThemePreset) => void;
  onSaved?: (theme: ThemePreset, imageChanged: boolean, activate: boolean) => void;
};

function isPointerOutside(event: PointerEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

function summarizeSessionSnapshot(payload?: Payload | null): string {
  if (!payload) return tr('将保存当前对话的视觉与听感设置', 'Save the appearance and music preferences from this chat.');
  const parts: string[] = [];
  const desc = payload.criteria.description?.trim();
  if (desc) parts.push(tr(`描述「${desc.slice(0, 18)}${desc.length > 18 ? '…' : ''}」`, `description “${desc.slice(0, 18)}${desc.length > 18 ? '…' : ''}”`));
  const activeAxisCount = Object.values(payload.axes || {}).filter(v => Math.abs(v) >= 0.05).length;
  if (activeAxisCount > 0) parts.push(tr(`${activeAxisCount} 维滑块`, `${activeAxisCount} active ${activeAxisCount === 1 ? 'slider' : 'sliders'}`));
  if (payload.criteria.positive_ids.length > 0) parts.push(tr(`${payload.criteria.positive_ids.length} 首正向参考`, `${payload.criteria.positive_ids.length} to match`));
  if (payload.criteria.negative_ids.length > 0) parts.push(tr(`${payload.criteria.negative_ids.length} 首负向参考`, `${payload.criteria.negative_ids.length} to avoid`));
  if (!parts.length) {
    return tr('当前会话尚未设置具体筛选条件，保存后可作为自定义视觉主题，也可随时再编辑。', 'No filters yet. Save a visual theme now and edit it any time.');
  }
  return tr(`将自动快照当前会话的 ${parts.join('、')}与入选线（${Math.round(payload.cutoff_score)} 分），供首页每日推荐分类与工作台一键套用。`, `Save your current settings (${parts.join(', ')}) and cutoff (${Math.round(payload.cutoff_score)}) for Daily Picks and quick filtering in the workspace.`);
}

export function CustomThemeDialog({
  open,
  editingTheme = null,
  sessionId,
  sessionPayload,
  tracks,
  onClose,
  onDelete,
  onSaved,
}: CustomThemeDialogProps) {
  const isEdit = Boolean(editingTheme);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const nameId = useId();
  const taglineId = useId();
  const baseGroupId = useId();
  const materialGroupId = useId();

  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [tagline, setTagline] = useState('');
  const [baseThemeId, setBaseThemeId] = useState<BuiltinThemeId>('default');
  const [materialDraft, setMaterialDraft] = useState<AtmosphereMaterial>(() => ({...PRESET_ATMOSPHERE_MATERIALS.default}));
  const [materialCustomized, setMaterialCustomized] = useState(false);
  const [materialPanelOpen, setMaterialPanelOpen] = useState(false);
  const [accentRgb, setAccentRgb] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const titleArt = useTitleArtDraft();
  const resetTitleArt = titleArt.select;
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageCleared, setImageCleared] = useState(false);
  const [readingImage, setReadingImage] = useState(false);
  const [themeSongTrackId, setThemeSongTrackId] = useState<string | null>(null);
  const [songPickerOpen, setSongPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  busyRef.current = busy;
  const imageOpGenRef = useRef(0);
  const createdIdRef = useRef<string | null>(null);
  const readyOpenRef = useRef(false);
  const wasOpenRef = useRef(false);
  const sessionSnapshot = useRef(sessionPayload);
  sessionSnapshot.current = sessionPayload;

  const objectUrlRef = useRef<string | null>(null);
  function revokeObjectUrl() {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      imageOpGenRef.current++;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      resetTitleArt(undefined);
      imageOpGenRef.current++;
      setReadingImage(false);
      createdIdRef.current = null;
      revokeObjectUrl();
      if (editingTheme) {
        const initBase = editingTheme.base_theme_id || 'default';
        const initMaterial = editingTheme.atmosphere_material
          ? {...editingTheme.atmosphere_material}
          : {...PRESET_ATMOSPHERE_MATERIALS[initBase]};
        const initCustomized = Boolean(editingTheme.atmosphere_material);
        setName(editingTheme.name);
        setTagline(editingTheme.tagline || '');
        setBaseThemeId(initBase);
        setMaterialDraft(initMaterial);
        setMaterialCustomized(initCustomized);
        setMaterialPanelOpen(initCustomized);
        setAccentRgb(editingTheme.accent_rgb || '');
        setImageFile(null);
        setImagePreviewUrl(
          editingTheme.image
            ? (editingTheme.updated ? `${editingTheme.image}?v=${encodeURIComponent(String(editingTheme.updated))}` : editingTheme.image)
            : null,
        );
        setImageCleared(false);
        setThemeSongTrackId(editingTheme.theme_song_track_id || null);
        readyOpenRef.current = true;
        previewThemeMaterial(initBase, initCustomized ? initMaterial : null);
      } else {
        const defaultName = sessionSnapshot.current?.criteria.mood?.trim()
          || sessionSnapshot.current?.criteria.style?.trim()
          || '';
        const initMaterial = {...PRESET_ATMOSPHERE_MATERIALS.default};
        setName(defaultName);
        setTagline('');
        setBaseThemeId('default');
        setMaterialDraft(initMaterial);
        setMaterialCustomized(false);
        setMaterialPanelOpen(false);
        setAccentRgb('');
        setImageFile(null);
        setImagePreviewUrl(null);
        setImageCleared(false);
        setThemeSongTrackId(null);
        readyOpenRef.current = true;
        previewThemeMaterial('default', null);
      }
      setNameTouched(false);
      setError('');
      setSongPickerOpen(false);
      if (!el.open) el.showModal();
      requestAnimationFrame(() => nameInputRef.current?.focus());
    } else {
      readyOpenRef.current = false;
      if (el.open) {
        el.close();
        revokeObjectUrl();
      }
    }
    return () => {
      if (!open) revokeObjectUrl();
    };
  }, [open, editingTheme, resetTitleArt]);

  useEffect(() => {
    if (!open || !readyOpenRef.current) return;
    previewThemeMaterial(baseThemeId, materialCustomized ? materialDraft : null);
  }, [open, baseThemeId, materialCustomized, materialDraft]);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      return () => {
        restoreActiveThemeDom();
      };
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      restoreActiveThemeDom();
    }
  }, [open]);

  // Progressive fallback for browsers without native <dialog closedby="any">
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || 'closedBy' in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const onDown = (event: PointerEvent) => {
      pressedOutside = isPointerOutside(event, el);
    };
    const onUp = (event: PointerEvent) => {
      if (!busyRef.current && pressedOutside && isPointerOutside(event, el)) {
        el.close();
      }
      pressedOutside = false;
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  }, []);

  const selectedSong = useMemo(() => {
    if (!themeSongTrackId) return null;
    const fromLib = tracks.find(t => t.id === themeSongTrackId);
    if (fromLib) return fromLib;
    if (editingTheme?.theme_song && editingTheme.theme_song.id === themeSongTrackId) {
      return editingTheme.theme_song;
    }
    return null;
  }, [themeSongTrackId, tracks, editingTheme]);

  async function handleSelectImage(file: File | undefined) {
    if (!file) return;
    const opGen = ++imageOpGenRef.current;
    if (file.size > MAX_THEME_IMAGE_BYTES) {
      setReadingImage(false);
      setError(tr('主题背景图大小不能超过 8 MB。', 'Choose a background image no larger than 8 MB.'));
      return;
    }
    setError('');
    setReadingImage(true);
    let preview: string | null = null;
    try {
      preview = URL.createObjectURL(await themeImageBlob(file));
      const rgb = await extractDominantRgb(preview);
      if (opGen !== imageOpGenRef.current) return;
      if (!rgb) throw new Error(tr('未能读取图片颜色，请选择完整且含有可见内容的图片。', 'Couldn’t detect any colors. Choose a valid image with visible content.'));
      revokeObjectUrl();
      objectUrlRef.current = preview;
      setImageFile(file);
      setImagePreviewUrl(preview);
      setImageCleared(false);
      setAccentRgb(rgb);
    } catch (e) {
      if (opGen === imageOpGenRef.current) setError(e instanceof Error ? e.message : tr('图片读取失败', 'Couldn’t read the image'));
    } finally {
      if (preview && preview !== objectUrlRef.current) URL.revokeObjectURL(preview);
      if (opGen === imageOpGenRef.current) setReadingImage(false);
    }
  }

  function handleClearImage() {
    imageOpGenRef.current++;
    setReadingImage(false);
    revokeObjectUrl();
    setImageFile(null);
    setImagePreviewUrl(null);
    setImageCleared(true);
    setAccentRgb('');
  }

  function handleSelectBaseTheme(nextBaseId: BuiltinThemeId) {
    setBaseThemeId(nextBaseId);
    setMaterialDraft({...PRESET_ATMOSPHERE_MATERIALS[nextBaseId]});
    setMaterialCustomized(false);
  }

  function handleMaterialChange(key: keyof AtmosphereMaterial, value: number) {
    if (!Number.isFinite(value)) return;
    setMaterialDraft(prev => ({...prev, [key]: value}));
    setMaterialCustomized(true);
  }

  function handleResetMaterial() {
    setMaterialDraft({...PRESET_ATMOSPHERE_MATERIALS[baseThemeId]});
    setMaterialCustomized(false);
  }

  const trimmedName = name.trim();
  const showNameError = nameTouched && !trimmedName;
  const previewImageStyle: CSSProperties = {
    filter: `blur(${(materialDraft.blur * 0.22).toFixed(1)}px) brightness(${materialDraft.brightness.toFixed(2)}) saturate(${materialDraft.saturate.toFixed(2)})`,
    opacity: materialDraft.opacity,
  };

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const activate = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'activate';
    setNameTouched(true);
    if (busy || readingImage || !titleArt.ready || !trimmedName) return;
    setBusy(true);
    setError('');
    try {
      let saved: ThemePreset;
      const existingId = isEdit && editingTheme ? editingTheme.id : createdIdRef.current;
      const materialPayload = materialCustomized ? materialDraft : null;
      if (existingId) {
        saved = await themeApi.patch(existingId, {
          name: trimmedName,
          tagline: tagline.trim(),
          base_theme_id: baseThemeId,
          ...(imageCleared ? {image: '', accent_rgb: ''} : {}),
          theme_song_track_id: themeSongTrackId,
          atmosphere_material: materialPayload,
        });
      } else {
        saved = await themeApi.create({
          name: trimmedName,
          tagline: tagline.trim(),
          base_theme_id: baseThemeId,
          ...(sessionId ? {session_id: sessionId} : {}),
          theme_song_track_id: themeSongTrackId,
          atmosphere_material: materialPayload,
        });
        createdIdRef.current = saved.id;
      }
      try {
        if (imageFile) {
          saved = await themeApi.uploadImage(saved.id, imageFile, accentRgb);
        }
        saved = await saveTitleArt(saved, titleArt.selection);
      } catch {
        void refreshThemes();
        setError(tr('主题已保存，但图片或艺术字未上传完成。可以直接重试保存，不会重复创建。', 'Theme saved. The background or title art didn’t finish uploading. Save again to retry without creating a duplicate.'));
        return;
      }
      recordSavedTheme(saved);
      void refreshThemes();
      onSaved?.(saved, Boolean(imageFile) || imageCleared, activate);
      dialogRef.current?.close();
    } catch (e) {
      setError(friendly(e instanceof Error ? e.message : tr('主题保存失败，请重试。', 'Couldn’t save the theme. Try again.')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <dialog
        ref={dialogRef}
        className="theme-modal-dialog custom-theme-dialog"
        aria-labelledby={titleId}
        data-entity-id="custom-theme-dialog"
        {...({closedby: busy ? 'none' : 'any'} as Record<string, string>)}
        onCancel={event => {
          if (busy) event.preventDefault();
        }}
        onClose={() => {
          if (dialogRef.current) dialogRef.current.returnValue = '';
          imageOpGenRef.current++;
          revokeObjectUrl();
          resetTitleArt(undefined);
          onClose();
        }}
      >
        <header className="theme-modal-head">
          <div className="theme-modal-head-copy">
            <h1 id={titleId}>{isEdit ? tr(`编辑主题「${editingTheme?.name}」`, `Edit theme “${editingTheme?.name}”`) : tr('存为自定义主题', 'Save as custom theme')}</h1>
            <p>{isEdit ? tr('修改主题名称、标语、视觉基调、背景图或回退主题曲', 'Change the name, tagline, style, background or fallback song.') : tr('把当前调教好的听感偏好固化为可复用的主题方案', 'Save your music preferences as a reusable theme.')}</p>
          </div>
          <Button
            variant="icon"
            aria-label={tr('关闭自定义主题窗口', 'Close custom theme dialog')}
            disabled={busy}
            onClick={() => dialogRef.current?.close()}
          >
            <X size={16} aria-hidden="true"/>
          </Button>
        </header>

        <form className="theme-modal-form" onSubmit={event => void handleSubmit(event)} noValidate>
          <div className="theme-modal-body">
            {!isEdit && (
              <div className="theme-snapshot-note">
                <Sparkles size={15} aria-hidden="true"/>
                <span>{summarizeSessionSnapshot(sessionPayload)}</span>
              </div>
            )}

            <div className="field">
              <label htmlFor={nameId}>{tr('主题名称（必填）', 'Theme name (required)')}</label>
              <input
                ref={nameInputRef}
                id={nameId}
                type="text"
                required
                maxLength={40}
                value={name}
                disabled={busy}
                aria-invalid={showNameError || undefined}
                placeholder={tr('例如：深夜城市漫步、日系钢琴自习', 'Late-night walk, Piano for studying')}
                onBlur={() => setNameTouched(true)}
                onChange={event => setName(event.target.value)}
              />
              {showNameError && <p className="theme-field-error" role="alert">{tr('请填写主题名称。', 'Enter a theme name.')}</p>}
            </div>

            <div className="field">
              <label htmlFor={taglineId}>{tr('一句话标语（可选）', 'Tagline (optional)')}</label>
              <input
                id={taglineId}
                type="text"
                maxLength={120}
                value={tagline}
                disabled={busy}
                placeholder={tr('切换至该主题时展示在首页主标题，例如：晚风拂过耳机里的弦乐。', 'Shown on Home. Try “An evening breeze and strings.”')}
                onChange={event => setTagline(event.target.value)}
              />
            </div>

            <TitleArtField draft={titleArt} current={editingTheme?.title_image}
              fallback={tagline.trim() || name.trim() || tr('文字标题', 'Text title')} disabled={busy}/>

            <fieldset className="theme-base-group">
              <legend>{tr('主题基底风格 & 配套色', 'Base style and colors')}</legend>
              <div className="theme-base-grid" role="radiogroup" aria-label={tr('选择主题基底风格 & 配套色', 'Choose a base style and colors')}>
                {BUILTIN_THEMES.map(item => {
                  const id = item.id as BuiltinThemeId;
                  const selected = baseThemeId === id;
                  return (
                    <label
                      key={item.id}
                      className="theme-base-option"
                      data-base-theme-id={item.id}
                      data-selected={selected}
                    >
                      <input
                        type="radio"
                        name={baseGroupId}
                        value={item.id}
                        checked={selected}
                        disabled={busy}
                        onChange={() => handleSelectBaseTheme(id)}
                      />
                      <span className={`theme-swatch-dot swatch-${item.id}`} aria-hidden="true"/>
                      <span className="theme-base-option-copy">
                        <strong>{item.name}</strong>
                        <small>{BASE_MATERIAL_LABELS[id]}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <section className="theme-material-section" aria-labelledby={materialGroupId}>
              <div className="theme-material-header">
                <button
                  type="button"
                  className="theme-material-toggle"
                  aria-expanded={materialPanelOpen}
                  aria-controls={`${materialGroupId}-panel`}
                  disabled={busy}
                  onClick={() => setMaterialPanelOpen(prev => !prev)}
                >
                  <SlidersHorizontal size={14} aria-hidden="true"/>
                  <span id={materialGroupId} className="theme-material-title">{tr('氛围材质微调', 'Fine-tune effects')}</span>
                  <span className="theme-material-badge" data-customized={materialCustomized}>
                    {materialCustomized ? tr('已微调', 'Customized') : tr(`${BASE_MATERIAL_LABELS[baseThemeId]}默认`, `${BASE_MATERIAL_LABELS[baseThemeId]} default`)}
                  </span>
                  <ChevronDown
                    size={14}
                    className={`theme-material-chevron${materialPanelOpen ? ' is-open' : ''}`}
                    aria-hidden="true"
                  />
                </button>
                <Button
                  variant="ghost"
                  type="button"
                  className="theme-material-reset"
                  disabled={busy || !materialCustomized}
                  onClick={handleResetMaterial}
                >
                  <RotateCcw size={13} aria-hidden="true"/>
                  {tr('恢复预设材质', 'Reset effects')}
                </Button>
              </div>

              {materialPanelOpen && (
                <div id={`${materialGroupId}-panel`} className="theme-material-panel">
                  {MATERIAL_SLIDERS.map(slider => {
                    const sliderId = `${materialGroupId}-${slider.key}`;
                    const value = materialDraft[slider.key];
                    return (
                      <div key={slider.key} className="theme-material-row">
                        <div className="theme-material-row-head">
                          <label htmlFor={sliderId}>{slider.label}</label>
                          <output htmlFor={sliderId}>{slider.format(value)}</output>
                        </div>
                        <input
                          id={sliderId}
                          type="range"
                          min={slider.min}
                          max={slider.max}
                          step={slider.step}
                          value={value}
                          disabled={busy}
                          aria-valuetext={tr(`${slider.format(value)} · ${slider.lowLabel}到${slider.highLabel}`, `${slider.format(value)} · ${slider.lowLabel} to ${slider.highLabel}`)}
                          onChange={event => handleMaterialChange(slider.key, event.currentTarget.valueAsNumber)}
                        />
                        <div className="theme-material-poles" aria-hidden="true">
                          <span>{slider.lowLabel}</span>
                          <span>{slider.highLabel}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="field">
              <label>{tr('背景图（可选，自动提取主题融合色调）', 'Background image (optional, colors matched automatically)')}</label>
              <input
                ref={fileInputRef}
                type="file"
                accept={THEME_IMAGE_ACCEPT}
                hidden
                aria-label={tr('上传自定义主题背景图', 'Upload a custom theme background')}
                onChange={event => {
                  void handleSelectImage(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              <div className="theme-image-box">
                {imagePreviewUrl ? (
                  <span className="theme-image-preview-frame">
                    <img className="theme-image-preview" src={imagePreviewUrl} alt="" style={previewImageStyle}/>
                    <span
                      className="theme-image-preview-grain"
                      style={{opacity: Math.min(1, materialDraft.grain * 3)}}
                      aria-hidden="true"
                    />
                  </span>
                ) : baseThemeId !== 'default' ? (
                  <span className="theme-image-preview-frame" aria-hidden="true">
                    <img
                      className="theme-image-base-preview"
                      src={`/themes/${baseThemeId}.jpg`}
                      alt=""
                      style={previewImageStyle}
                    />
                    <span
                      className="theme-image-preview-grain"
                      style={{opacity: Math.min(1, materialDraft.grain * 3)}}
                      aria-hidden="true"
                    />
                  </span>
                ) : (
                  <span className="theme-image-preview" aria-hidden="true">
                    <ImagePlus size={18}/>
                  </span>
                )}
                <div className="theme-image-copy">
                  <strong>{imageFile ? imageFile.name : imagePreviewUrl ? tr('已设置自定义背景图', 'Custom background set') : tr('沿用所选视觉基调底图', 'Using the selected style’s background')}</strong>
                  <small>
                    {accentRgb ? (
                      <>
                        <span
                          className="theme-rgb-dot"
                          style={{'--swatch-custom-rgb': accentRgb} as CSSProperties}
                          aria-hidden="true"
                        />
                        {tr('已提取融合主色', 'Main color detected')}
                      </>
                    ) : (
                      tr('支持 PNG / JPG / WebP，不超过 8 MB', 'PNG, JPG or WebP up to 8 MB')
                    )}
                  </small>
                </div>
                <div className="theme-image-actions">
                  <Button
                    variant="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {readingImage ? tr('正在读取…', 'Loading…') : imagePreviewUrl ? tr('更换', 'Change') : tr('上传背景图', 'Upload background')}
                  </Button>
                  {imagePreviewUrl && (
                    <Button
                      variant="ghost"
                      type="button"
                      aria-label={tr('清除主题背景图', 'Remove background')}
                      disabled={busy}
                      onClick={handleClearImage}
                    >
                      <Trash2 size={14} aria-hidden="true"/>
                    </Button>
                  )}
                </div>
              </div>
            </div>

            <div className="field">
              <label>{tr('回退主题曲（可选）', 'Fallback theme song (optional)')}</label>
              <div className="theme-song-slot">
                <span className="theme-song-slot-cover">
                  {selectedSong && coverUrl(selectedSong) ? (
                    <img src={coverUrl(selectedSong)} alt="" width={38} height={38}/>
                  ) : (
                    <Music2 size={18} aria-hidden="true"/>
                  )}
                </span>
                <div className="theme-song-slot-copy">
                  <strong>{selectedSong ? selectedSong.title : tr('暂不设定，后续随时可改', 'Choose later')}</strong>
                  <small>{selectedSong ? (selectedSong.artist || tr('本地音乐', 'Local music')) : tr('今日无匹配推荐时自动回退播放', 'Plays when none of today’s picks match')}</small>
                </div>
                <div className="theme-song-slot-actions">
                  <Button
                    variant="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => setSongPickerOpen(true)}
                  >
                    {selectedSong ? tr('更换主题曲', 'Change song') : tr('选择主题曲', 'Choose song')}
                  </Button>
                  {selectedSong && (
                    <Button
                      variant="ghost"
                      type="button"
                      aria-label={tr('清除已选主题曲', 'Remove selected song')}
                      disabled={busy}
                      onClick={() => setThemeSongTrackId(null)}
                    >
                      <Trash2 size={14} aria-hidden="true"/>
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {error && <p className="theme-field-error" role="alert">{error}</p>}
          </div>

          <footer className="theme-modal-foot">
            {editingTheme?.is_custom && (
              <Button variant="ghost" className="theme-modal-foot-spacer" type="button" disabled={busy}
                onClick={() => onDelete(editingTheme)}>
                <Trash2 size={14} aria-hidden="true"/>{tr('删除主题', 'Delete theme')}
              </Button>
            )}
            <Button variant="secondary" type="button" disabled={busy} onClick={() => dialogRef.current?.close()}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button variant={isEdit?'primary':'secondary'} type="submit" disabled={busy || readingImage || !titleArt.ready || !trimmedName}>
              {busy ? tr('正在保存…', 'Saving…') : isEdit ? tr('保存修改', 'Save changes') : tr('保存主题', 'Save theme')}
            </Button>
            {!isEdit && <Button variant="primary" type="submit" value="activate" disabled={busy || readingImage || !titleArt.ready || !trimmedName}>
              {tr('保存并切换', 'Save and switch')}
            </Button>}
          </footer>
        </form>
      </dialog>

      <ThemeSongDialog
        open={songPickerOpen}
        pickerOnly
        selectedTrackId={themeSongTrackId}
        themeLabel={trimmedName || editingTheme?.name || tr('新主题', 'New theme')}
        tracks={tracks}
        onClose={() => setSongPickerOpen(false)}
        onPick={track => setThemeSongTrackId(track ? track.id : null)}
      />
    </>
  );
}
