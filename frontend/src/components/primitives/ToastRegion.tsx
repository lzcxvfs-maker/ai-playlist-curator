import {tr} from '../../core/i18n';
import {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';

export type NoticeAction = {label: string; run: () => void};
export type Notice = {message: string; action?: NoticeAction};

export function ToastRegion({message, action, dismiss}: Notice & {dismiss?: () => void}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!message) setHovered(false);
    if (!action) setFocused(false);
  }, [message, action]);
  useEffect(() => {
    if (!message || !dismiss || hovered || focused) return;
    const timer = window.setTimeout(dismiss, action ? 8500 : 5000);
    return () => window.clearTimeout(timer);
  }, [message, action, dismiss, hovered, focused]);

  const region = <div className={`toast-region ${message ? 'visible' : ''}${action ? ' actionable' : ''}`}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    onKeyDown={event => {if (event.key === 'Escape') dismiss?.();}}>
    <span role="status" aria-live="polite">{message}</span>
    {action && <>
      <button type="button" onClick={() => {dismiss?.(); action.run();}}>{action.label}</button>
      <button type="button" aria-label={tr('关闭提示', 'Dismiss')} onClick={dismiss}><X size={15} aria-hidden="true"/></button>
    </>}
  </div>;
  const settings = message && document.querySelector('dialog.settings-page-dialog[open]');
  return settings ? createPortal(region, settings) : region;
}
