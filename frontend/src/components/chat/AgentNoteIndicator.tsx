import {tr} from '../../core/i18n';
import {useEffect,useId,useRef,type JSX} from 'react';
import {friendly} from '../../core/api';
import {Button} from '../primitives/Button';

export type AgentNoteState = 'checking' | 'connected' | 'local' | 'thinking' | 'disconnected';

function RestMark(): JSX.Element {return <AgentNoteGlyph state="disconnected"/>;}
export function AgentNoteGlyph({state}:{state:AgentNoteState}): JSX.Element {
  const active=state==='thinking'||state==='checking';
  return <svg className={`agent-equalizer seeking-ring-icon${active?' is-animated is-listening':''}`} data-equalizer={state} viewBox="0 0 28 28" width="24" height="24" fill="none" aria-hidden="true">
    <path className="seeking-ring-arc" d="M23.5 11.8A10.2 10.2 0 1 1 16.4 4.2" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1.5" strokeLinecap="round"/>
    <circle className="seeking-ring-dot" cx="23.4" cy="6.2" r="1.5" fill={active?'var(--beacon-red)':'currentColor'} fillOpacity={active?1:0.62}/>
    {[6,11,8.5,5].map((height,index)=><rect key={index} x={7.2+index*3.6} y={(28-height)/2} width="2.1" height={height} rx=".8" fill="currentColor" style={{animationDelay:`${index*110}ms`}}/>)}
  </svg>;
}

export function AgentNoteIndicator({state,modelName,onClick,label,className}:{state:AgentNoteState;modelName?:string;onClick?:()=>void;label?:string;className?:string}): JSX.Element {
  const statusLabel=label??{checking:tr('正在检查连接…', 'Checking connection…'),connected:tr('模型已连接', 'Model connected'),local:tr('本地助手已就绪', 'Local assistant ready'),thinking:tr('正在聆听思考…', 'Thinking…'),disconnected:tr('暂时无法连接', 'Can’t connect')}[state];
  const safeName=modelName?friendly(modelName).replace(/SVG/gi,tr('图形', 'graphic')):'';
  const props={className:`agent-note-indicator${className?` ${className}`:''}`,'data-note-state':state,title:state==='connected'&&safeName?`${statusLabel} · ${safeName}`:statusLabel};
  const content=<><AgentNoteGlyph state={state}/><span role="status" aria-live="polite">{statusLabel}</span></>;
  return onClick?<button type="button" {...props} onClick={onClick}>{content}</button>:<div {...props}>{content}</div>;
}

export function ConnectionAlertDialog({open,reason,checking,onClose,onRetry,onOpenSettings}:{open:boolean;reason?:string;checking:boolean;onClose:()=>void;onRetry:()=>void;onOpenSettings:()=>void}): JSX.Element {
  const ref=useRef<HTMLDialogElement>(null),outsideDown=useRef(false),titleId=useId(),descriptionId=useId();
  useEffect(()=>{const dialog=ref.current!;if(open&&!dialog.open){dialog.returnValue='';dialog.showModal();}else if(!open&&dialog.open)dialog.close();},[open]);
  function outside(event:React.PointerEvent<HTMLDialogElement>){const dialog=ref.current!;const rect=dialog.getBoundingClientRect();return event.target===dialog&&(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom);}
  function close(){ref.current?.close();}
  // Keep provider/server details out of the reminder, even if a caller supplies them.
  const safeReason=reason&&!/API|Base URL|Token|Cookie|Session|Scope|LLM|JSON|HTTP|SVG|DPAPI|GPU|Vision|\bKey\b/i.test(reason)?reason:undefined;
  return <dialog ref={ref} className="confirm-dialog connection-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
    onPointerDown={event=>{outsideDown.current=outside(event);}}
    onPointerUp={event=>{if(outsideDown.current&&outside(event))close();outsideDown.current=false;}}
    onPointerCancel={()=>{outsideDown.current=false;}}
    onClose={()=>{ref.current!.returnValue='';outsideDown.current=false;onClose();}}>
    <RestMark/><h1 id={titleId} className="dialog-title">{tr('对话模型暂时无法连接', 'Can’t connect to the chat model')}</h1>
    <p id={descriptionId}>{safeReason||tr('目前未能连上已配置的对话服务，可能是网络波动、服务地址或访问密钥有误。你可以在设置里核对后再试。', 'Check your network, service URL and API key in Settings, then try again.')}</p>
    <footer className="connection-dialog-actions"><Button autoFocus onClick={close}>{tr('暂不处理', 'Not now')}</Button><Button disabled={checking} onClick={onRetry}>{checking?tr('正在检测…', 'Checking…'):tr('重新检测', 'Try again')}</Button><Button variant="primary" onClick={()=>{close();onOpenSettings();}}>{tr('前往设置检查', 'Open settings')}</Button></footer>
  </dialog>;
}
