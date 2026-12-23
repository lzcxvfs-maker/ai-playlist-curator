import {isEnglish, tr} from '../core/i18n';
import {useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode} from 'react';
import {Columns2, PanelLeftClose, PanelRightClose} from 'lucide-react';
import './surface-shell.css';

const storageKey = 'tuneseek-split-ratio';
const defaultRatio = 60;
const minimum = 28;
const maximum = 72;
const clamp = (value: number) => Math.round(Math.max(minimum, Math.min(maximum, value)) * 10) / 10;

function initialRatio() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved?.trim() && Number.isFinite(Number(saved))) return clamp(Number(saved));
  } catch { /* The divider also works without storage. */ }
  return defaultRatio;
}

type Props = {
  surface: 'chat' | 'workspace';
  split: boolean;
  workspace: ReactNode;
  dialogue: ReactNode;
  undoControls: ReactNode;
  onExpand: () => void;
  onFocus: (surface: 'chat' | 'workspace') => void;
};

export function SurfaceCanvas({surface, split, workspace, dialogue, undoControls, onExpand, onFocus}: Props) {
  const [ratio, setRatio] = useState(initialRatio);
  const [dragging, setDragging] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{left: number; width: number; offset: number; pointer: number} | null>(null);
  const ratioRef = useRef(ratio);

  function resize(value: number) {
    ratioRef.current = clamp(value);
    setRatio(ratioRef.current);
  }
  function save() {
    try { localStorage.setItem(storageKey, String(ratioRef.current)); } catch { /* Optional preference. */ }
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || !canvas.current) return;
    const bounds = canvas.current.getBoundingClientRect();
    const handle = event.currentTarget.getBoundingClientRect();
    drag.current = {left: bounds.left, width: bounds.width - handle.width, offset: event.clientX - handle.left, pointer: event.pointerId};
    event.currentTarget.focus({preventScroll: true});
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    event.preventDefault();
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active && active.pointer === event.pointerId && active.width > 0) {
      resize((event.clientX - active.left - active.offset) * 100 / active.width);
    }
  }
  function finish() {
    if (!drag.current) return;
    drag.current = null;
    save();
    setDragging(false);
  }
  useEffect(() => {
    if (!split) {
      drag.current = null;
      setDragging(false);
    }
  }, [split]);
  function keyResize(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 10 : 2;
    const destinations: Record<string, number | undefined> = {ArrowLeft: ratio - step, ArrowRight: ratio + step, Home: minimum, End: maximum, Enter: defaultRatio};
    const next = destinations[event.key];
    if (next === undefined) return;
    event.preventDefault();
    resize(next);
    save();
  }

  return <div ref={canvas} className="surface-main" data-split={split} data-resizing={dragging}
    style={split ? {gridTemplateColumns: `minmax(0, ${ratio}fr) 12px minmax(0, ${100 - ratio}fr)`} : undefined}>
    {surface === 'workspace' && <section id="workspace-pane" className="surface-pane workspace-pane" aria-label={tr("工作台", "Workspace")}>
      <div className="pane-tools">
        {undoControls}
        {split && <button type="button" onClick={() => onFocus('chat')}>
          <PanelLeftClose size={16} aria-hidden="true"/><span>{tr("返回纯对话", "Back to chat")}</span>
        </button>}
        {!split && <button type="button" onClick={onExpand}>
          <Columns2 size={16} aria-hidden="true"/><span>{tr("展开对话", "Expand chat")}</span>
        </button>}
      </div>
      {workspace}
    </section>}
    {split && <div role="separator" aria-label={tr("调整工作台和对话宽度", "Resize workspace and chat")} aria-orientation="vertical"
      aria-controls="workspace-pane" aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={ratio}
      aria-valuetext={(isEnglish ? `Workspace ${ratio}%` : `工作台 ${ratio}%`)} tabIndex={0} className="surface-divider"
      onPointerDown={start} onPointerMove={move} onLostPointerCapture={finish}
      onPointerUp={finish} onPointerCancel={finish} onKeyDown={keyResize}
      onDoubleClick={() => {resize(defaultRatio); save();}}/>}
    {(surface === 'chat' || split) && <section className="surface-pane dialogue-pane" aria-label={tr("对话助手", "Chat assistant")} data-entity-id="chat">
      <div className="pane-tools">
        {!split && undoControls}
        <button type="button" onClick={split ? () => onFocus('workspace') : onExpand}>
          {split ? <PanelRightClose size={16} aria-hidden="true"/> : <Columns2 size={16} aria-hidden="true"/>}
          <span>{split ? tr('收起对话', "Collapse chat") : tr('展开工作台', "Expand workspace")}</span>
        </button>
      </div>
      <div className="chat-pane">{dialogue}</div>
    </section>}
  </div>;
}
