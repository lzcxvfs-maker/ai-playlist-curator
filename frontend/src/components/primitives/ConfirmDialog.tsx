import {tr} from '../../core/i18n';
import {useEffect,useId,useRef,useState} from 'react';
import {Button} from './Button';
export function ConfirmDialog({open,title,description,onClose,onConfirm,variant='primary',confirmLabel=tr('确认', 'Confirm'),cancelLabel=tr('取消', 'Cancel')}:{open:boolean;title:string;description:string;onClose:()=>void;onConfirm:()=>Promise<void>;variant?:'primary'|'danger'|'cloud-write';confirmLabel?:string;cancelLabel?:string}) {
  const ref=useRef<HTMLDialogElement>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const titleId=useId();
  useEffect(()=>{const element=ref.current;if(!element)return;if(open&&!element.open){setError('');element.showModal();}else if(!open&&element.open)element.close();},[open]);
  useEffect(()=>{const d=ref.current;if(!d)return;const contain=(event:WheelEvent)=>{if(event.target===d)event.preventDefault();};d.addEventListener('wheel',contain,{passive:false});return ()=>d.removeEventListener('wheel',contain);},[]);
  return <dialog ref={ref} className="confirm-dialog" aria-labelledby={titleId} data-entity-id="confirm" data-ai-highlight="false" onCancel={e=>{if(busy)e.preventDefault();}} onClose={()=>{if(ref.current)ref.current.returnValue='';onClose();}}>
    <h1 id={titleId} className="dialog-title">{title}</h1><p>{description}</p>{error&&<p role="alert">{error}</p>}
    <footer><Button autoFocus disabled={busy} reason={tr('正在处理', 'Working')} onClick={()=>ref.current?.close()}>{cancelLabel}</Button><Button variant={variant} disabled={busy} reason={tr('正在处理', 'Working')} onClick={()=>{setBusy(true);void onConfirm().then(()=>ref.current?.close()).catch(()=>{if(ref.current)setError(tr('暂时没能完成，请重试。', 'Couldn’t finish. Try again.'));}).finally(()=>{if(ref.current)setBusy(false);});}}>{busy?tr('正在处理…', 'Working…'):confirmLabel}</Button></footer>
  </dialog>;
}
