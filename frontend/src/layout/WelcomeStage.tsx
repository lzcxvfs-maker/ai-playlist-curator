import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {ArrowUp,FileAudio,ImagePlus,Paperclip,ScanLine,X} from 'lucide-react';
import {Button} from '../components/primitives/Button';
import {AgentNoteIndicator,type AgentNoteState} from '../components/chat/AgentNoteIndicator';
const imageTypes=new Set(['image/jpeg','image/png','image/webp','image/gif']);
async function readImage(file:File):Promise<string> {
  const source=URL.createObjectURL(file);
  try {
    const image=new Image();image.src=source;await image.decode();
    if(!image.naturalWidth||!image.naturalHeight)throw new Error('无法读取图片');
    const ratio=Math.min(1,1280/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
    const context=canvas.getContext('2d');if(!context)throw new Error('无法读取图片');
    context.drawImage(image,0,0,canvas.width,canvas.height);
    return canvas.toDataURL(file.type==='image/jpeg'?'image/jpeg':'image/png',.9);
  } finally {URL.revokeObjectURL(source);}
}
type Draft = {text: string; images: string[]};
const emptyDraft: Draft = {text: '', images: []};
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
function subscribeDraft(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
function setDraft(key: string, value: Draft) {
  if (value.text || value.images.length) drafts.set(key, value);
  else drafts.delete(key);
  listeners.forEach(notify => notify());
}

type ComposerProps = {
  busy: boolean;
  onSend: (text: string, images?: string[]) => boolean | void | Promise<boolean | void>;
  onImport: () => void;
  onCancel: () => void;
  inputId?: string;
  noteState?: AgentNoteState;
  modelName?: string;
  onNoteClick?: () => void;
  draftKey?: string;
  heroScope?: {count: number; open: () => void};
  showModelNote?: boolean;
};
export function Composer({busy,onSend,onImport,onCancel,inputId='message-input',noteState,modelName,onNoteClick,draftKey,heroScope,showModelNote=false}:ComposerProps) {
  const instance = useId();
  const key = draftKey ?? instance;
  const snapshot = () => drafts.get(key) ?? emptyDraft;
  const {text, images} = useSyncExternalStore(subscribeDraft, snapshot);
  const [imageError,setImageError]=useState(''),[reading,setReading]=useState(false),[queuedNotice,setQueuedNotice]=useState('');
  const [attachmentsOpen,setAttachmentsOpen]=useState(false);
  const attachmentTrigger=useRef<HTMLButtonElement>(null);
  const input=useRef<HTMLInputElement>(null),readingRef=useRef(false),sending=useRef(false),queuedDraft=useRef<Draft|null>(null);
  const onSendRef=useRef(onSend);
  onSendRef.current=onSend;
  useEffect(()=>{
    if(!busy&&queuedDraft.current&&!sending.current){
      const next=queuedDraft.current;
      queuedDraft.current=null;
      setQueuedNotice('');
      sending.current=true;
      void Promise.resolve(onSendRef.current(next.text,next.images))
        .then(accepted=>{
          if(accepted===false&&snapshot()===emptyDraft)setDraft(key,next);
        })
        .catch(()=>{
          if(snapshot()===emptyDraft)setDraft(key,next);
          setImageError('暂时没能发送，可以重试。');
        })
        .finally(()=>{sending.current=false;});
    }
  },[busy,key]);
  async function addImages(files:File[]) {
    if(busy||readingRef.current||!files.length)return;
    setImageError('');
    if(files.some(file=>!imageTypes.has(file.type))){setImageError('请选择 JPG、PNG、WebP 或 GIF 图片');return;}
    if(files.length+images.length>4){setImageError('一次最多添加 4 张图片，请先移除几张。');return;}
    if(files.some(file=>file.size>10*1024*1024)){setImageError('图片有点大，请选择不超过 10 兆的图片。');return;}
    readingRef.current=true;setReading(true);
    try {
      const added = await Promise.all(files.map(readImage));
      const current = snapshot();
      if (current.images.length + added.length > 4) {
        setImageError('一次最多添加 4 张图片，请先移除几张。');
        return;
      }
      setDraft(key, {...current, images: [...current.images, ...added]});
    }
    catch{setImageError('请选择 JPG、PNG、WebP 或 GIF 图片');}
    finally{readingRef.current=false;setReading(false);}
  }
  async function send() {
    if (!(text.trim() || images.length) || readingRef.current) return;
    if (busy || sending.current) {
      queuedDraft.current = {text: text.trim(), images: [...images]};
      setDraft(key, emptyDraft);
      setQueuedNotice('正在处理上一条指令，请稍候，完成后将自动发送');
      return;
    }
    const sent = snapshot();
    sending.current = true;
    setQueuedNotice('');
    setDraft(key, emptyDraft);
    try {
      const accepted = await onSend(text.trim(), images);
      if (accepted === false && snapshot() === emptyDraft) setDraft(key, sent);
      setImageError('');
    } catch {
      if (snapshot() === emptyDraft) setDraft(key, sent);
      setImageError('暂时没能发送，可以重试。');
    } finally { sending.current = false; }
  }
  function handleCancel() {
    queuedDraft.current = null;
    setQueuedNotice('');
    onCancel();
  }
  function chooseAttachment(choose: () => void) {
    setAttachmentsOpen(false);
    attachmentTrigger.current?.focus();
    choose();
  }
  return <form className="composer" onSubmit={e=>{e.preventDefault();send();}} data-entity-id="message" data-ai-highlight="false">
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden aria-label="选择图片" onChange={e=>{void addImages(Array.from(e.target.files||[]));e.target.value='';}}/>
    {!!images.length&&<div className="composer-images" role="group" aria-label="待发送的图片">{images.map((src,index)=><div className="composer-image" key={index}><img src={src} alt={`待发送图片 ${index+1}`} width={56} height={56}/><Button className="image-remove" aria-label="移除这张图片" title="移除这张图片" disabled={busy||reading} onClick={()=>{setDraft(key,{text,images:images.filter((_,i)=>i!==index)});setImageError('');}}><X size={16}/></Button></div>)}</div>}
    <label className="sr-only" htmlFor={inputId}>说说你想听的感觉</label>
    <textarea id={inputId} maxLength={2000} rows={2} placeholder="说说想听什么感觉，或直接让助手帮你整理" value={text} onChange={e=>setDraft(key,{text:e.target.value,images})} onPaste={e=>{const files=Array.from(e.clipboardData.items).filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter((file):file is File=>!!file);if(files.length){e.preventDefault();void addImages(files);}}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send();}}}/>
    {imageError&&<p className="composer-feedback" role="alert">{imageError}</p>}{reading&&<p className="composer-feedback" role="status">正在准备图片…</p>}{queuedNotice&&<p className="composer-feedback" role="status">{queuedNotice}</p>}
    <div className="composer-tools"><div className="composer-attachments">
      {heroScope && (
        <Button className="scope-trigger" onClick={heroScope.open}><ScanLine size={16} aria-hidden="true"/>
          {heroScope.count ? `范围 · ${heroScope.count} 首` : '范围'}</Button>
      )}
      <div className="attachment-menu" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAttachmentsOpen(false);
      }} onKeyDown={event => {
        if (event.key === 'Escape') {
          attachmentTrigger.current?.focus();
          setAttachmentsOpen(false);
        }
      }}>
        <button type="button" ref={attachmentTrigger} aria-expanded={attachmentsOpen}
          onClick={() => setAttachmentsOpen(value => !value)}><Paperclip size={16} aria-hidden="true"/>附件</button>
        {attachmentsOpen && <div className="attachment-options">
          <Button onClick={() => chooseAttachment(() => input.current?.click())} disabled={busy || reading}><ImagePlus size={16}/>添加图片</Button>
          <Button onClick={() => chooseAttachment(onImport)} disabled={busy}><FileAudio size={16}/>导入本地音乐</Button>
        </div>}
      </div>
    </div>
      <div className="composer-actions">
        {showModelNote&&noteState&&<AgentNoteIndicator state={busy?'thinking':noteState} modelName={modelName} onClick={onNoteClick}/>}
        {busy?<Button onClick={handleCancel}>停止等待</Button>:<Button type="submit" variant="primary" aria-label="发送" title="发送" disabled={(!text.trim()&&!images.length)||reading} reason={reading?'正在准备图片':'说说你想听的感觉，或添加一张图片'}><ArrowUp size={20}/></Button>}
      </div>
    </div>
  </form>;
}
