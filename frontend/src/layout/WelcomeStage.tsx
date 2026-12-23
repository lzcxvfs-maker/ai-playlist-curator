import {isEnglish, tr} from '../core/i18n';
import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {ArrowUp,FileAudio,ImagePlus,Paperclip,ScanLine,X} from 'lucide-react';
import {Button} from '../components/primitives/Button';
import {AgentNoteIndicator,type AgentNoteState} from '../components/chat/AgentNoteIndicator';
const imageTypes=new Set(['image/jpeg','image/png','image/webp','image/gif']);
async function readImage(file:File):Promise<string> {
  const source=URL.createObjectURL(file);
  try {
    const image=new Image();image.src=source;await image.decode();
    if(!image.naturalWidth||!image.naturalHeight)throw new Error(tr('无法读取图片', "Couldn’t read this image"));
    const ratio=Math.min(1,1280/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
    const context=canvas.getContext('2d');if(!context)throw new Error(tr('无法读取图片', "Couldn’t read this image"));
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
          setImageError(tr('暂时没能发送，可以重试。', "Couldn’t send. Try again."));
        })
        .finally(()=>{sending.current=false;});
    }
  },[busy,key]);
  async function addImages(files:File[]) {
    if(busy||readingRef.current||!files.length)return;
    setImageError('');
    if(files.some(file=>!imageTypes.has(file.type))){setImageError(tr('请选择 JPG、PNG、WebP 或 GIF 图片', "Choose a JPG, PNG, WebP or GIF image."));return;}
    if(files.length+images.length>4){setImageError(tr('一次最多添加 4 张图片，请先移除几张。', "Up to four images at once. Remove some first."));return;}
    if(files.some(file=>file.size>10*1024*1024)){setImageError(tr('图片有点大，请选择不超过 10 兆的图片。', "Choose an image up to 10 MB."));return;}
    readingRef.current=true;setReading(true);
    try {
      const added = await Promise.all(files.map(readImage));
      const current = snapshot();
      if (current.images.length + added.length > 4) {
        setImageError(tr('一次最多添加 4 张图片，请先移除几张。', "Up to four images at once. Remove some first."));
        return;
      }
      setDraft(key, {...current, images: [...current.images, ...added]});
    }
    catch{setImageError(tr('请选择 JPG、PNG、WebP 或 GIF 图片', "Choose a JPG, PNG, WebP or GIF image."));}
    finally{readingRef.current=false;setReading(false);}
  }
  async function send() {
    if (!(text.trim() || images.length) || readingRef.current) return;
    if (busy || sending.current) {
      queuedDraft.current = {text: text.trim(), images: [...images]};
      setDraft(key, emptyDraft);
      setQueuedNotice(tr('正在处理上一条指令，请稍候，完成后将自动发送', "Your message will be sent when the current request finishes."));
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
      setImageError(tr('暂时没能发送，可以重试。', "Couldn’t send. Try again."));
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
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden aria-label={tr("选择图片", "Choose images")} onChange={e=>{void addImages(Array.from(e.target.files||[]));e.target.value='';}}/>
    {!!images.length&&<div className="composer-images" role="group" aria-label={tr("待发送的图片", "Images to send")}>{images.map((src,index)=><div className="composer-image" key={index}><img src={src} alt={(isEnglish ? `Attached image ${index+1}` : `待发送图片 ${index+1}`)} width={56} height={56}/><Button className="image-remove" aria-label={tr("移除这张图片", "Remove image")} title={tr("移除这张图片", "Remove image")} disabled={busy||reading} onClick={()=>{setDraft(key,{text,images:images.filter((_,i)=>i!==index)});setImageError('');}}><X size={16}/></Button></div>)}</div>}
    <label className="sr-only" htmlFor={inputId}>{tr("说说你想听的感觉", "What do you feel like hearing?")}</label>
    <textarea id={inputId} maxLength={2000} rows={2} placeholder={tr("说说想听什么感觉，或直接让助手帮你整理", "Describe a sound or ask me to organize your music")} value={text} onChange={e=>setDraft(key,{text:e.target.value,images})} onPaste={e=>{const files=Array.from(e.clipboardData.items).filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter((file):file is File=>!!file);if(files.length){e.preventDefault();void addImages(files);}}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send();}}}/>
    {imageError&&<p className="composer-feedback" role="alert">{imageError}</p>}{reading&&<p className="composer-feedback" role="status">{tr("正在准备图片…", "Preparing images…")}</p>}{queuedNotice&&<p className="composer-feedback" role="status">{queuedNotice}</p>}
    <div className="composer-tools"><div className="composer-attachments">
      {heroScope && (
        <Button className="scope-trigger" onClick={heroScope.open}><ScanLine size={16} aria-hidden="true"/>
          {heroScope.count ? (isEnglish ? `Selection · ${heroScope.count} tracks` : `范围 · ${heroScope.count} 首`) : tr('范围', "Selection")}</Button>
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
          onClick={() => setAttachmentsOpen(value => !value)}><Paperclip size={16} aria-hidden="true"/>{tr("附件", "Attachments")}</button>
        {attachmentsOpen && <div className="attachment-options">
          <Button onClick={() => chooseAttachment(() => input.current?.click())} disabled={busy || reading}><ImagePlus size={16}/>{tr("添加图片", "Add image")}</Button>
          <Button onClick={() => chooseAttachment(onImport)} disabled={busy}><FileAudio size={16}/>{tr("导入本地音乐", "Import local music")}</Button>
        </div>}
      </div>
    </div>
      <div className="composer-actions">
        {showModelNote&&noteState&&<AgentNoteIndicator state={busy?'thinking':noteState} modelName={modelName} onClick={onNoteClick}/>}
        {busy?<Button onClick={handleCancel}>{tr("停止等待", "Stop waiting")}</Button>:<Button type="submit" variant="primary" aria-label={tr("发送", "Send")} title={tr("发送", "Send")} disabled={(!text.trim()&&!images.length)||reading} reason={reading?tr('正在准备图片', "Preparing images"):tr('说说你想听的感觉，或添加一张图片', "Describe a sound or attach an image")}><ArrowUp size={20}/></Button>}
      </div>
    </div>
  </form>;
}
