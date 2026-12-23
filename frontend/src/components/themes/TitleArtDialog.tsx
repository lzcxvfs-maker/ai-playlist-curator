import {tr} from '../../core/i18n';
import {useEffect, useId, useRef, useState} from 'react';
import {Type} from 'lucide-react';
import {friendly, themeApi} from '../../core/api';
import {recordSavedTheme, themeImageBlob, type ThemePreset} from '../../core/themes';
import {Button} from '../primitives/Button';

// undefined keeps the stored art; null explicitly restores the text title.
type Selection = File | null | undefined;

export function useTitleArtDraft() {
  const [selection, select] = useState<Selection>(undefined);
  const [checked, setChecked] = useState<{file: File; url?: string; error?: string} | null>(null);

  useEffect(() => {
    if (!selection) {
      setChecked(null);
      return;
    }
    const file = selection;
    let active = true;
    let url: string | undefined;
    async function inspect() {
      try {
        if (file.size > 8 * 1024 * 1024) throw new Error(tr('标题艺术字大小不能超过 8 MB。', 'Choose title art no larger than 8 MB.'));
        const blob = await themeImageBlob(file).catch(() => null);
        if (!blob || !['image/png', 'image/webp'].includes(blob.type)) throw new Error(tr('请选择有效的 PNG 或 WebP 标题艺术字。', 'Choose a valid PNG or WebP image.'));
        if (!active) return;
        url = URL.createObjectURL(blob);
        const image = new Image();
        image.src = url;
        await image.decode();
        if (image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error(tr('图片分辨率过大。', 'Image resolution is too high.'));
        if (active) setChecked({file, url});
      } catch (e) {
        if (active) setChecked({file, error: e instanceof Error && !(e instanceof DOMException)
          ? e.message : tr('图片无法读取，请选择完整的 PNG 或 WebP。', 'Couldn’t read the image. Choose a valid PNG or WebP.')});
      }
    }
    void inspect();
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [selection]);

  const result = selection && checked?.file === selection ? checked : null;
  return {selection, select, preview: result?.url, error: result?.error, ready: !selection || Boolean(result?.url)};
}

export function saveTitleArt(theme: ThemePreset, selection: Selection): Promise<ThemePreset> {
  if (selection) return themeApi.uploadTitleImage(theme.id, selection);
  if (selection === null && theme.title_image) return themeApi.deleteTitleImage(theme.id);
  return Promise.resolve(theme);
}

export function TitleArtField({draft, current, fallback, disabled}: {
  draft: ReturnType<typeof useTitleArtDraft>;
  current?: string | null;
  fallback: string;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const src = draft.selection === undefined ? current : draft.preview;
  return <fieldset className="title-art-field" disabled={disabled}>
    <legend>{tr('标题艺术字', 'Title art')}</legend>
    <div className="title-art-preview">
      {src ? <img src={src} alt={tr('标题艺术字预览', 'Title art preview')}/> : <span>{fallback}</span>}
    </div>
    <p id={hintId} className="theme-field-hint">{tr('支持透明 PNG / WebP，最大 8 MB', 'Transparent PNG or WebP up to 8 MB')}</p>
    <div className="theme-image-actions">
      <input ref={input} type="file" hidden accept=".png,.webp,image/png,image/webp" aria-label={tr('上传标题艺术字', 'Upload title art')}
        aria-describedby={hintId} onChange={event => {
          const file = event.target.files?.[0];
          if (file) draft.select(file);
          event.target.value = '';
        }}/>
      <Button variant="secondary" onClick={() => input.current?.click()}>{src ? tr('更换图片', 'Change image') : tr('选择图片', 'Choose image')}</Button>
      {(src || draft.selection) && <Button onClick={() => draft.select(null)}>{tr('恢复文字标题', 'Restore text title')}</Button>}
    </div>
    {draft.error && <p className="theme-field-error" role="alert">{draft.error}</p>}
  </fieldset>;
}

export function TitleArtDialog({theme, onClose}: {theme: ThemePreset; onClose: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const draft = useTitleArtDraft();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function save() {
    setBusy(true);
    setError('');
    try {
      recordSavedTheme(await saveTitleArt(theme, draft.selection));
      dialog.current?.close();
    } catch (e) {
      setError(friendly(e instanceof Error ? e.message : tr('保存失败，请重试。', 'Couldn’t save. Try again.')));
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="theme-modal-dialog title-art-dialog" aria-labelledby={titleId}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
    onCancel={event => { event.stopPropagation(); if (busy) event.preventDefault(); }}
    onClose={event => { event.stopPropagation(); onClose(); }}>
    <header className="theme-modal-head"><h1 id={titleId}>{theme.name} {tr('· 标题艺术字', '· Title art')}</h1></header>
    <div className="theme-modal-body">
      <TitleArtField draft={draft} current={theme.title_image} fallback={theme.tagline || theme.name} disabled={busy}/>
      {error && <p className="theme-field-error" role="alert">{error}</p>}
    </div>
    <footer className="theme-modal-foot">
      <Button disabled={busy} onClick={() => dialog.current?.close()}>{tr('取消', 'Cancel')}</Button>
      <Button variant="primary" disabled={busy || !draft.ready || draft.selection === undefined}
        onClick={() => void save()}>{busy ? tr('正在保存…', 'Saving…') : tr('保存', 'Save')}</Button>
    </footer>
  </dialog>;
}

export function TitleArtAction({theme, labelText}: {theme: ThemePreset; labelText?: string}) {
  const [open, setOpen] = useState(false);
  const label = tr(`设置「${theme.name}」的标题艺术字`, `Set title art for “${theme.name}”`);
  return <>
    <button
      type="button"
      className={labelText ? 'theme-action-chip' : 'theme-action-icon'}
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      onClick={() => setOpen(true)}
    >
      <Type size={labelText ? 12 : 14} aria-hidden="true"/>
      {labelText && <span>{labelText}</span>}
    </button>
    {open && <TitleArtDialog theme={theme} onClose={() => setOpen(false)}/>}
  </>;
}
