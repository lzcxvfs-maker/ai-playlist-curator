import {createContext,useContext,useEffect,useId,useState,type ReactNode} from 'react';
import {CircleAlert,Pause,Play} from 'lucide-react';
import {analysisApi,type AnalysisSettings,type BackgroundAnalysis} from '../core/api';
import {Button} from '../components/primitives/Button';

const QueueStatus = createContext<BackgroundAnalysis | null | undefined>(undefined);

function queueView(status:BackgroundAnalysis|null|undefined){
  if(status===undefined)return {label:'读取中',summary:'正在读取后台队列',hint:'正在读取自动预分析开关和队列进度。'};
  if(status===null)return {label:'重连中',summary:'队列连接中断，正在重试',hint:'暂时无法确认后台状态，连接恢复后会自动更新。'};
  // Turning off automatic analysis also pauses the queue. Prefer the saved switch.
  if(!status.enabled)return {label:'已关闭',summary:'已关闭',hint:'新导入的歌曲不会自动预分析。已有缓存会保留，手动筛选仍可分析。'};
  if(status.status==='paused')return {
    label:'已暂停',summary:'已暂停',tone:'paused',
    hint:'自动预分析仍开启。手动暂停后可点「继续后台分析」。因前台筛选暂停时，筛选结束后会自动继续。',
  };
  if(status.status==='running'){
    const progress=`${status.completed}/${status.total}`;
    return {
      label:'分析中',summary:`分析中 · ${progress}`,tone:'running',
      hint:`${status.current_title?`正在分析《${status.current_title}》`:'正在处理后台任务'}，已完成 ${progress}，排队 ${status.queued} 首。`,
    };
  }
  return {label:'后台',summary:status.queued?`等待预分析 · ${status.queued} 首`:'暂无后台分析任务',
    hint:status.queued?`有 ${status.queued} 首歌曲等待预分析。`:'自动预分析已开启，当前没有任务。导入歌曲时会按上限自动分析，跳过已有有效缓存的歌曲。'};
}

function QueueHelp({hint}:{hint:string}){
  const id=useId();
  const [visible,setVisible]=useState(false);
  return <>
    <button type="button" className="queue-help" aria-label="后台状态说明" aria-describedby={id}
      onMouseEnter={()=>setVisible(true)} onMouseLeave={()=>setVisible(false)}
      onFocus={()=>setVisible(true)} onBlur={()=>setVisible(false)}
      onKeyDown={e=>{if(e.key==='Escape'&&visible){e.stopPropagation();setVisible(false);}}}>
      <CircleAlert size={15} aria-hidden="true"/>
    </button>
    <span role="tooltip" className="queue-tip" id={id} hidden={!visible}>{hint}</span>
  </>;
}

export function AnalysisSettingsPanel(){
  const status=useContext(QueueStatus);
  const [settings,setSettings]=useState<AnalysisSettings|null>(null),[error,setError]=useState('');
  const [pausedLocal,setPausedLocal]=useState(false);
  const id=useId();
  useEffect(()=>{let live=true;void analysisApi.settings().then(value=>{if(live)setSettings(value);}).catch(()=>{if(live)setError('暂时无法读取');});return()=>{live=false;};},[]);
  useEffect(()=>{
    if(status?.status==='paused')setPausedLocal(true);
    else if(status?.status==='running'||status?.status==='idle')setPausedLocal(false);
  },[status?.status]);
  async function save(patch:Partial<AnalysisSettings>){
    if(!settings)return;
    const next={...settings,...patch};
    setSettings(next);setError('');
    try{
      setSettings(await analysisApi.saveSettings(patch));
      window.dispatchEvent(new Event('analysis-settings-changed'));
    }catch{setSettings(settings);setError('保存失败，已恢复之前的设置。');}
  }
  const view=queueView(status);
  // Both entry points and the assistant can change the switch while this panel stays open.
  const enabled=status?.enabled ?? settings?.auto_analyze_enabled ?? false;
  const canResume=!enabled || (status ? status.status==='paused' : pausedLocal);
  async function togglePause(){
    setError('');
    if(canResume){
      try{
        await analysisApi.resume();
        setPausedLocal(false);
        setSettings(prev=>prev?{...prev,auto_analyze_enabled:true}:prev);
        window.dispatchEvent(new Event('analysis-settings-changed'));
      }catch{setError('恢复失败，请重试');}
    }else{
      try{
        await analysisApi.pause();
        setPausedLocal(true);
        window.dispatchEvent(new Event('analysis-settings-changed'));
      }catch{setError('暂停失败，请重试');}
    }
  }
  return <div className="analysis-settings">
    <div className="queue-summary">
      <div className="queue-heading">
        <strong role="status">{view.summary}</strong>
        <QueueHelp hint={view.hint}/>
      </div>
      {status?.enabled&&status.status==='running'&&<span>{status.current_title} · 排队 {status.queued} 首</span>}
    </div>
    {settings&&<>
    <div className="analysis-switch-row">
      <span>自动预分析</span>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="自动预分析开关"
        className="toggle-switch"
        onClick={()=>void save({auto_analyze_enabled:!enabled})}
      >
        <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
        <span className="toggle-state">{enabled?'已开启':'已关闭'}</span>
      </button>
    </div>
    <div className="analysis-limits">
      <label htmlFor={`${id}-local`}><span>本地上限</span><input id={`${id}-local`} type="number" min="0" max="2000" value={settings.auto_analyze_local_limit} onChange={e=>{const value=Number(e.target.value);if(Number.isInteger(value)&&value>=0&&value<=2000)void save({auto_analyze_local_limit:value});}}/></label>
      <label htmlFor={`${id}-cloud`}><span>网易云上限</span><input id={`${id}-cloud`} type="number" min="0" max="2000" value={settings.auto_analyze_netease_limit} onChange={e=>{const value=Number(e.target.value);if(Number.isInteger(value)&&value>=0&&value<=2000)void save({auto_analyze_netease_limit:value});}}/></label>
    </div>
    <Button variant="secondary" onClick={()=>void togglePause()}>
      {canResume?<Play size={15} aria-hidden="true"/>:<Pause size={15} aria-hidden="true"/>}
      {!enabled?'开启并继续后台分析':canResume?'继续后台分析':'暂停后台分析'}
    </Button>
  </>}{error&&<p role="alert">{error}</p>}</div>;
}

export function BackgroundQueueProvider({children}: {children: ReactNode}) {
  const [status, setStatus] = useState<BackgroundAnalysis | null>();
  useEffect(() => {
    let active = true;
    let inFlight = false, refreshPending = false;
    let completed: number | undefined;
    let prevStatus: BackgroundAnalysis['status'] | undefined;
    let prevTotal: number | undefined;
    async function refresh() {
      if (inFlight) { refreshPending = true; return; }
      inFlight = true;
      try {
        const next = await analysisApi.background();
        if (!active) return;
        setStatus(next);
        const progressed = completed !== undefined && completed !== next.completed;
        const becameIdle = prevStatus !== undefined && prevStatus !== 'idle' && next.status === 'idle';
        const batchChanged = prevTotal !== undefined && prevTotal !== next.total;
        if (progressed || becameIdle || batchChanged) {
          window.dispatchEvent(new Event('background-analysis-progress'));
        }
        completed = next.completed;
        prevStatus = next.status;
        prevTotal = next.total;
      } catch { if(active)setStatus(null); }
      finally {
        inFlight = false;
        if (active && refreshPending) {
          refreshPending = false;
          void refresh();
        }
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 2500);
    window.addEventListener('analysis-settings-changed', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('analysis-settings-changed', refresh);
    };
  }, []);
  return <QueueStatus.Provider value={status}>{children}</QueueStatus.Provider>;
}

export function BackgroundQueue(){
  const status=useContext(QueueStatus),[open,setOpen]=useState(false),id=useId();
  useEffect(()=>{if(!open)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setOpen(false);};document.addEventListener('keydown',close);return()=>document.removeEventListener('keydown',close);},[open]);
  const view=queueView(status);
  return <div className="background-queue">
    <Button aria-label={`后台分析 · ${view.summary}`} aria-expanded={open} aria-controls={id}
      onClick={()=>setOpen(value=>!value)}>
      <span className={`queue-dot ${view.tone||'idle'}`} aria-hidden="true"/><span>{view.label}</span>
    </Button>
    <QueueHelp hint={view.hint}/>
    {open&&<section id={id} className="queue-popover" aria-label="后台分析设置"><AnalysisSettingsPanel/></section>}
  </div>;
}
