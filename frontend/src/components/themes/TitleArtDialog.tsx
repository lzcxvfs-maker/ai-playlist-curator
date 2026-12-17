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
        if (file.size > 8 * 1024 * 1024) throw new Error('标题艺术字大小不能超过 8 MB。');
        const blob = await themeImageBlob(file).catch(() => null);
        if (!blob || !['image/png', 'image/webp'].includes(blob.type)) throw new Error('请选择有效的 PNG 或 WebP 标题艺术字。');
        if (!active) return;
        url = URL.createObjectURL(blob);
        const image = new Image();
        image.src = url;
        await image.decode();
        if (image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error('图片分辨率过大。');
        if (active) setChecked({file, url});
      } catch (e) {
        if (active) setChecked({file, error: e instanceof Error && !(e instanceof DOMException)
          ? e.message : '图片无法读取，请选择完整的 PNG 或 WebP。'});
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
    <legend>标题艺术字</legend>
    <div className="title-art-preview">
      {src ? <img src={src} alt="标题艺术字预览"/> : <span>{fallback}</span>}
    </div>
    <p id={hintId} className="theme-field-hint">支持透明 PNG / WebP，最大 8 MB</p>
    <div className="theme-image-actions">
      <input ref={input} type="file" hidden accept=".png,.webp,image/png,image/webp" aria-label="上传标题艺术字"
        aria-describedby={hintId} onChange={event => {
          const file = event.target.files?.[0];
          if (file) draft.select(file);
          event.target.value = '';
        }}/>
      <Button variant="secondary" onClick={() => input.current?.click()}>{src ? '更换图片' : '选择图片'}</Button>
      {(src || draft.selection) && <Button onClick={() => draft.select(null)}>恢复文字标题</Button>}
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
      setError(friendly(e instanceof Error ? e.message : '保存失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="theme-modal-dialog title-art-dialog" aria-labelledby={titleId}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
    onCancel={event => { event.stopPropagation(); if (busy) event.preventDefault(); }}
    onClose={event => { event.stopPropagation(); onClose(); }}>
    <header className="theme-modal-head"><h1 id={titleId}>{theme.name} · 标题艺术字</h1></header>
    <div className="theme-modal-body">
      <TitleArtField draft={draft} current={theme.title_image} fallback={theme.tagline || theme.name} disabled={busy}/>
      {error && <p className="theme-field-error" role="alert">{error}</p>}
    </div>
    <footer className="theme-modal-foot">
      <Button disabled={busy} onClick={() => dialog.current?.close()}>取消</Button>
      <Button variant="primary" disabled={busy || !draft.ready || draft.selection === undefined}
        onClick={() => void save()}>{busy ? '正在保存…' : '保存'}</Button>
    </footer>
  </dialog>;
}

export function TitleArtAction({theme, labelText}: {theme: ThemePreset; labelText?: string}) {
  const [open, setOpen] = useState(false);
  const label = `设置「${theme.name}」的标题艺术字`;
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
