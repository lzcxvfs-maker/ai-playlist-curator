import {isEnglish, tr} from '../../core/i18n';
import {trackCount} from './workspaceText';
import {formatMinutes} from '../../core/api';
import {useEffect,useRef,type PointerEvent} from 'react';
import {Minus,Plus,GripHorizontal} from 'lucide-react';
import {Button} from '../primitives/Button';
type Props={count:number;total:number;offset?:number;includedCount:number;seconds:number;highlight:boolean;busy:boolean;onChange:(count:number)=>void;onPreview:(count:number|null)=>void};
export function CutoffLine({count,total,offset=0,includedCount,seconds,highlight,busy,onChange,onPreview}:Props) {
  const element=useRef<HTMLDivElement>(null),cleanup=useRef<(()=>void)|null>(null);
  useEffect(()=>()=>cleanup.current?.(),[]);
  useEffect(()=>{
    const el=element.current;
    if(!el)return;
    const scroller=el.closest<HTMLElement>('.stage-canvas');
    const toolbar=scroller?.querySelector<HTMLElement>('.v2-results-toolbar');
    if(!scroller||!toolbar)return;
    const elRect=el.getBoundingClientRect();
    const tbRect=toolbar.getBoundingClientRect();
    if(elRect.top<tbRect.bottom+4){
      scroller.scrollTop=Math.max(0,scroller.scrollTop-(tbRect.bottom+8-elRect.top));
    }
  },[count]);
  function start(event:PointerEvent<HTMLButtonElement>) {
    if(busy||event.button!==0)return;
    event.preventDefault();cleanup.current?.();
    const rows=Array.from(element.current?.parentElement?.querySelectorAll<HTMLElement>('[data-scored="true"]')||[]);
    let preview=count;
    const move=(e:globalThis.PointerEvent)=>{const centers=rows.map(row=>{const box=row.getBoundingClientRect();return box.top+box.height/2;});preview=Math.min(total,offset+centers.filter(y=>e.clientY>y).length);onPreview(preview);};
    const clear=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',cancel);cleanup.current=null;};
    const end=()=>{clear();onPreview(null);if(preview!==count)onChange(preview);};
    const cancel=()=>{clear();onPreview(null);};
    cleanup.current=clear;window.addEventListener('pointermove',move);window.addEventListener('pointerup',end,{once:true});window.addEventListener('pointercancel',cancel,{once:true});
  }
  return <div ref={element} className="cutoff-line" style={{order:count*2}} data-entity-id="cutoff" data-ai-highlight={highlight} data-cutoff-count={count}>
    <Button className="cutoff-step-btn" aria-label={tr("少选一首", "Keep one fewer track")} title={tr("少选一首", "Keep one fewer track")} disabled={busy||count===0} reason={busy?tr('正在保存调整', "Saving changes"):tr('已到第一首之前', "Already above the first track")} onClick={()=>onChange(Math.max(0,count-1))}><Minus size={14}/></Button>
    <button type="button" className="cutoff-handle" title={tr("上下拖动，调整要留下的首数", "Drag up or down to change how many tracks to keep")} disabled={busy} onPointerDown={start}>
      <GripHorizontal size={16}/><span>{isEnglish ? `${trackCount(includedCount)} selected · about` : `以上 ${includedCount} 首将收入歌单 · 约`} {formatMinutes(seconds)} {tr("分钟", "min")}</span>
    </button>
    <Button className="cutoff-step-btn" aria-label={tr("多选一首", "Keep one more track")} title={tr("多选一首", "Keep one more track")} disabled={busy||count>=total} reason={busy?tr('正在保存调整', "Saving changes"):tr('已经选到最后一首', "All tracks selected")} onClick={()=>onChange(Math.min(total,count+1))}><Plus size={14}/></Button>
  </div>;
}
