import {isEnglish, tr} from '../core/i18n';
import {createContext,useContext,useEffect,useId,useState,type ReactNode} from 'react';
import {CircleAlert,Pause,Play} from 'lucide-react';
import {analysisApi,type AnalysisSettings,type BackgroundAnalysis} from '../core/api';
import {Button} from '../components/primitives/Button';

const QueueStatus = createContext<BackgroundAnalysis | null | undefined>(undefined);

function queueView(status:BackgroundAnalysis|null|undefined){
  if(status===undefined)return {label:tr('读取中', "Loading"),summary:tr('正在读取后台队列', "Loading background queue"),hint:tr('正在读取自动预分析开关和队列进度。', "Checking background analysis settings and progress.")};
  if(status===null)return {label:tr('重连中', "Retrying"),summary:tr('队列连接中断，正在重试', "Queue disconnected. Retrying…"),hint:tr('暂时无法确认后台状态，连接恢复后会自动更新。', "Status will update automatically when the connection returns.")};
  // Turning off automatic analysis also pauses the queue. Prefer the saved switch.
  if(!status.enabled)return {label:tr('已关闭', "Off"),summary:tr('已关闭', "Off"),hint:tr('新导入的歌曲不会自动预分析。已有缓存会保留，手动筛选仍可分析。', "New imports won’t be analyzed automatically. Cached results remain available, and filtering still runs analysis.")};
  if(status.status==='paused')return {
    label:tr('已暂停', "Paused"),summary:tr('已暂停', "Paused"),tone:'paused',
    hint:tr('自动预分析仍开启。手动暂停后可点「继续后台分析」。因前台筛选暂停时，筛选结束后会自动继续。', "Background analysis is on. Resume it manually, or wait for active filtering to finish if it paused automatically."),
  };
  if(status.status==='running'){
    const progress=`${status.completed}/${status.total}`;
    const task = status.current_title
      ? tr(`正在分析《${status.current_title}》`, `Analyzing “${status.current_title}”`)
      : tr('正在处理后台任务', 'Running background tasks');
    return {
      label:tr('分析中', "Analyzing"),summary:(isEnglish ? `Analyzing · ${progress}` : `分析中 · ${progress}`),tone:'running',
      hint:tr(`${task}，已完成 ${progress}，排队 ${status.queued} 首。`, `${task} · ${progress} done · ${status.queued} queued`),
    };
  }
  return {label:tr('后台', "Idle"),summary:status.queued?(isEnglish ? `Waiting to analyze ${status.queued} tracks` : `等待预分析 · ${status.queued} 首`):tr('暂无后台分析任务', "No background tasks"),
    hint:status.queued?(isEnglish ? `${status.queued} tracks waiting for analysis.` : `有 ${status.queued} 首歌曲等待预分析。`):tr('自动预分析已开启，当前没有任务。导入歌曲时会按上限自动分析，跳过已有有效缓存的歌曲。', "Background analysis is on. New imports are analyzed up to your limits. Tracks with valid cached results are skipped.")};
}

function QueueHelp({hint}:{hint:string}){
  const id=useId();
  const [visible,setVisible]=useState(false);
  return <>
    <button type="button" className="queue-help" aria-label={tr("后台状态说明", "About background analysis")} aria-describedby={id}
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
  useEffect(()=>{let live=true;void analysisApi.settings().then(value=>{if(live)setSettings(value);}).catch(()=>{if(live)setError(tr('暂时无法读取', "Status unavailable"));});return()=>{live=false;};},[]);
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
    }catch{setSettings(settings);setError(tr('保存失败，已恢复之前的设置。', "Couldn’t save. Restored previous settings."));}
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
      }catch{setError(tr('恢复失败，请重试', "Couldn’t resume. Try again."));}
    }else{
      try{
        await analysisApi.pause();
        setPausedLocal(true);
        window.dispatchEvent(new Event('analysis-settings-changed'));
      }catch{setError(tr('暂停失败，请重试', "Couldn’t pause. Try again."));}
    }
  }
  return <div className="analysis-settings">
    <div className="queue-summary">
      <div className="queue-heading">
        <strong role="status">{view.summary}</strong>
        <QueueHelp hint={view.hint}/>
      </div>
      {status?.enabled&&status.status==='running'&&<span>{status.current_title} {tr("· 排队", "· Queued")} {status.queued} {tr("首", "tracks")}</span>}
    </div>
    {settings&&<>
    <div className="analysis-switch-row">
      <span>{tr("自动预分析", "Background analysis")}</span>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={tr("自动预分析开关", "Toggle background analysis")}
        className="toggle-switch"
        onClick={()=>void save({auto_analyze_enabled:!enabled})}
      >
        <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
        <span className="toggle-state">{enabled?tr('已开启', "On"):tr('已关闭', "Off")}</span>
      </button>
    </div>
    <div className="analysis-limits">
      <label htmlFor={`${id}-local`}><span>{tr("本地上限", "Local limit")}</span><input id={`${id}-local`} type="number" min="0" max="2000" value={settings.auto_analyze_local_limit} onChange={e=>{const value=Number(e.target.value);if(Number.isInteger(value)&&value>=0&&value<=2000)void save({auto_analyze_local_limit:value});}}/></label>
      <label htmlFor={`${id}-cloud`}><span>{tr("网易云上限", "NetEase limit")}</span><input id={`${id}-cloud`} type="number" min="0" max="2000" value={settings.auto_analyze_netease_limit} onChange={e=>{const value=Number(e.target.value);if(Number.isInteger(value)&&value>=0&&value<=2000)void save({auto_analyze_netease_limit:value});}}/></label>
    </div>
    <Button variant="secondary" onClick={()=>void togglePause()}>
      {canResume?<Play size={15} aria-hidden="true"/>:<Pause size={15} aria-hidden="true"/>}
      {!enabled?tr('开启并继续后台分析', "Enable and resume analysis"):canResume?tr('继续后台分析', "Resume analysis"):tr('暂停后台分析', "Pause analysis")}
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
    <Button aria-label={(isEnglish ? `Background analysis · ${view.summary}` : `后台分析 · ${view.summary}`)} aria-expanded={open} aria-controls={id}
      onClick={()=>setOpen(value=>!value)}>
      <span className={`queue-dot ${view.tone||'idle'}`} aria-hidden="true"/><span>{view.label}</span>
    </Button>
    <QueueHelp hint={view.hint}/>
    {open&&<section id={id} className="queue-popover" aria-label={tr("后台分析设置", "Background analysis settings")}><AnalysisSettingsPanel/></section>}
  </div>;
}
