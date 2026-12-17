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
  if (!payload) return '将保存当前对话的视觉与听感设置';
  const parts: string[] = [];
  const desc = payload.criteria.description?.trim();
  if (desc) parts.push(`描述「${desc.slice(0, 18)}${desc.length > 18 ? '…' : ''}」`);
  const activeAxisCount = Object.values(payload.axes || {}).filter(v => Math.abs(v) >= 0.05).length;
  if (activeAxisCount > 0) parts.push(`${activeAxisCount} 维滑块`);
  if (payload.criteria.positive_ids.length > 0) parts.push(`${payload.criteria.positive_ids.length} 首正向参考`);
  if (payload.criteria.negative_ids.length > 0) parts.push(`${payload.criteria.negative_ids.length} 首负向参考`);
  if (!parts.length) {
    return '当前会话尚未设置具体筛选条件，保存后可作为自定义视觉主题，也可随时再编辑。';
  }
  return `将自动快照当前会话的 ${parts.join('、')}与入选线（${Math.round(payload.cutoff_score)} 分），供首页每日推荐分类与工作台一键套用。`;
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
      setError('主题背景图大小不能超过 8 MB。');
      return;
    }
    setError('');
    setReadingImage(true);
    let preview: string | null = null;
    try {
      preview = URL.createObjectURL(await themeImageBlob(file));
      const rgb = await extractDominantRgb(preview);
      if (opGen !== imageOpGenRef.current) return;
      if (!rgb) throw new Error('未能读取图片颜色，请选择完整且含有可见内容的图片。');
      revokeObjectUrl();
      objectUrlRef.current = preview;
      setImageFile(file);
      setImagePreviewUrl(preview);
      setImageCleared(false);
      setAccentRgb(rgb);
    } catch (e) {
      if (opGen === imageOpGenRef.current) setError(e instanceof Error ? e.message : '图片读取失败');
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
        setError('主题已保存，但图片或艺术字未上传完成。可以直接重试保存，不会重复创建。');
        return;
      }
      recordSavedTheme(saved);
      void refreshThemes();
      onSaved?.(saved, Boolean(imageFile) || imageCleared, activate);
      dialogRef.current?.close();
    } catch (e) {
      setError(friendly(e instanceof Error ? e.message : '主题保存失败，请重试。'));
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
            <h1 id={titleId}>{isEdit ? `编辑主题「${editingTheme?.name}」` : '存为自定义主题'}</h1>
            <p>{isEdit ? '修改主题名称、标语、视觉基调、背景图或回退主题曲' : '把当前调教好的听感偏好固化为可复用的主题方案'}</p>
          </div>
          <Button
            variant="icon"
            aria-label="关闭自定义主题窗口"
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
              <label htmlFor={nameId}>主题名称（必填）</label>
              <input
                ref={nameInputRef}
                id={nameId}
                type="text"
                required
                maxLength={40}
                value={name}
                disabled={busy}
                aria-invalid={showNameError || undefined}
                placeholder="例如：深夜城市漫步、日系钢琴自习"
                onBlur={() => setNameTouched(true)}
                onChange={event => setName(event.target.value)}
              />
              {showNameError && <p className="theme-field-error" role="alert">请填写主题名称。</p>}
            </div>

            <div className="field">
              <label htmlFor={taglineId}>一句话标语（可选）</label>
              <input
                id={taglineId}
                type="text"
                maxLength={120}
                value={tagline}
                disabled={busy}
                placeholder="切换至该主题时展示在首页主标题，例如：晚风拂过耳机里的弦乐。"
                onChange={event => setTagline(event.target.value)}
              />
            </div>

            <TitleArtField draft={titleArt} current={editingTheme?.title_image}
              fallback={tagline.trim() || name.trim() || '文字标题'} disabled={busy}/>

            <fieldset className="theme-base-group">
              <legend>主题基底风格 &amp; 配套色</legend>
              <div className="theme-base-grid" role="radiogroup" aria-label="选择主题基底风格 &amp; 配套色">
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
                  <span id={materialGroupId} className="theme-material-title">氛围材质微调</span>
                  <span className="theme-material-badge" data-customized={materialCustomized}>
                    {materialCustomized ? '已微调' : `${BASE_MATERIAL_LABELS[baseThemeId]}默认`}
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
                  恢复预设材质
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
                          aria-valuetext={`${slider.format(value)} · ${slider.lowLabel}到${slider.highLabel}`}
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
              <label>背景图（可选，自动提取主题融合色调）</label>
              <input
                ref={fileInputRef}
                type="file"
                accept={THEME_IMAGE_ACCEPT}
                hidden
                aria-label="上传自定义主题背景图"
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
                  <strong>{imageFile ? imageFile.name : imagePreviewUrl ? '已设置自定义背景图' : '沿用所选视觉基调底图'}</strong>
                  <small>
                    {accentRgb ? (
                      <>
                        <span
                          className="theme-rgb-dot"
                          style={{'--swatch-custom-rgb': accentRgb} as CSSProperties}
                          aria-hidden="true"
                        />
                        已提取融合主色
                      </>
                    ) : (
                      '支持 PNG / JPG / WebP，不超过 8 MB'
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
                    {readingImage ? '正在读取…' : imagePreviewUrl ? '更换' : '上传背景图'}
                  </Button>
                  {imagePreviewUrl && (
                    <Button
                      variant="ghost"
                      type="button"
                      aria-label="清除主题背景图"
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
              <label>回退主题曲（可选）</label>
              <div className="theme-song-slot">
                <span className="theme-song-slot-cover">
                  {selectedSong && coverUrl(selectedSong) ? (
                    <img src={coverUrl(selectedSong)} alt="" width={38} height={38}/>
                  ) : (
                    <Music2 size={18} aria-hidden="true"/>
                  )}
                </span>
                <div className="theme-song-slot-copy">
                  <strong>{selectedSong ? selectedSong.title : '暂不设定，后续随时可改'}</strong>
                  <small>{selectedSong ? (selectedSong.artist || '本地音乐') : '今日无匹配推荐时自动回退播放'}</small>
                </div>
                <div className="theme-song-slot-actions">
                  <Button
                    variant="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => setSongPickerOpen(true)}
                  >
                    {selectedSong ? '更换主题曲' : '选择主题曲'}
                  </Button>
                  {selectedSong && (
                    <Button
                      variant="ghost"
                      type="button"
                      aria-label="清除已选主题曲"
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
                <Trash2 size={14} aria-hidden="true"/>删除主题
              </Button>
            )}
            <Button variant="secondary" type="button" disabled={busy} onClick={() => dialogRef.current?.close()}>
              取消
            </Button>
            <Button variant={isEdit?'primary':'secondary'} type="submit" disabled={busy || readingImage || !titleArt.ready || !trimmedName}>
              {busy ? '正在保存…' : isEdit ? '保存修改' : '保存主题'}
            </Button>
            {!isEdit && <Button variant="primary" type="submit" value="activate" disabled={busy || readingImage || !titleArt.ready || !trimmedName}>
              保存并切换
            </Button>}
          </footer>
        </form>
      </dialog>

      <ThemeSongDialog
        open={songPickerOpen}
        pickerOnly
        selectedTrackId={themeSongTrackId}
        themeLabel={trimmedName || editingTheme?.name || '新主题'}
        tracks={tracks}
        onClose={() => setSongPickerOpen(false)}
        onPick={track => setThemeSongTrackId(track ? track.id : null)}
      />
    </>
  );
}
