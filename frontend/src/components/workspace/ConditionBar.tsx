import {criterionLabel, presetDescription} from '../../core/criteriaLabels';
import {isEnglish, tr} from '../../core/i18n';
import {trackCount} from './workspaceText';
import {useEffect,useId,useRef,useState,type CSSProperties} from 'react';
import {ArrowLeftRight,ChevronDown,ChevronUp,Music2,Plus,RotateCcw,X} from 'lucide-react';
import {api,cutoffFromStrictness,deleteIfExists,musicApi,snapshotCriteria,strictnessFromCutoff,friendly,type NeteasePlaylist,type Payload,type Playlist,type Scores,type ThemePreset,type Track} from '../../core/api';
import {coverUrl,playTrack} from '../../core/audioPlayer';
import type {CommandBus} from '../../core/commandBus';
import {formatActiveLayerSummary, normalizeCanonicalAxes, sliderPatch, tasteAxes} from '../../core/layerSummary';
import {Button} from '../primitives/Button';
import {PickerNowPlayingBar,PickerTrackRow} from './PickerPreviewControls';
import {PagedTracks} from './TrackPager';

const CORE_AXIS_KEYS = new Set<string>(['tempo', 'energy', 'vocals']);

function Slider({value,onCommit,label,disabled=false}:{value:number;onCommit:(v:number)=>Promise<unknown>;label:string;disabled?:boolean}) {
  const [draft,setDraft]=useState(value),sent=useRef(value),latest=useRef(value),commitRef=useRef<()=>void>(()=>{}),id=useId();
  useEffect(()=>{setDraft(value);latest.current=value;sent.current=value;},[value]);
  const commit=()=>{const next=latest.current;if(next!==value&&next!==sent.current){sent.current=next;void onCommit(next).catch(()=>{sent.current=value;});}};commitRef.current=commit;
  useEffect(()=>{const finish=()=>commitRef.current();window.addEventListener('pointerup',finish);return()=>window.removeEventListener('pointerup',finish);},[]);
  const pos=(draft+1)*50;
  const fillStyle={'--fill-start':`${Math.min(50,pos)}%`,'--fill-end':`${Math.max(50,pos)}%`} as CSSProperties;
  return <>
    <label className="sr-only" htmlFor={id}>{label}</label>
    <input
      id={id}
      type="range"
      min={-1}
      max={1}
      step="0.05"
      value={draft}
      data-active={draft!==0}
      style={fillStyle}
      disabled={disabled}
      onChange={e=>{
        const raw=Number(e.target.value);
        const snapped=Math.abs(raw)<0.025?0:raw;
        latest.current=snapped;
        setDraft(snapped);
      }}
      onDoubleClick={()=>{if(!disabled&&draft!==0){latest.current=0;setDraft(0);commit();}}}
      onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerUp={commit}
      onKeyUp={commit}
      onBlur={commit}
    />
  </>;
}

type Props={
  payload:Payload;
  tracks:Track[];
  scores:Scores|null;
  highlight:string;
  busy:boolean;
  onChange:(update:(prev:Payload)=>Partial<Payload>,summary:string)=>Promise<unknown>;
  bus:CommandBus;
  onNotice:(message:string)=>void;
  onSaved:(id:string,name:string)=>void;
  onOpenRecipes:()=>void;
  onScreen?:(description:string)=>Promise<void>;
  onUseAllAndScreen?:(description:string)=>Promise<void>;
  onImport?:()=>void;
  onGoTracks?:()=>void;
  screening?:boolean;
  hasPendingAnalysis?:boolean;
  onCalibrate?:()=>Promise<void>;
  onSaveCustomTheme?:()=>void;
  activeThemePreset?:ThemePreset;
  onSaveActiveThemeCriteria?:(theme:ThemePreset)=>Promise<unknown>;
  onResetActiveThemeCriteria?:(theme:ThemePreset)=>Promise<unknown>;
  connected?:boolean|null|'error';
  onRefreshTracks?:()=>Promise<Track[]>;
};

export function TrackStatusTag({track}:{track:Track}) {
  if (track.error) {
    return <span className="track-status-tag restricted" title={track.error}>{tr("受限", "Restricted")}</span>;
  }
  if (!track.analysis) {
    return <span className="track-status-tag">{tr("未分析", "Not analyzed")}</span>;
  }
  return null;
}

type ScreeningRangeProps = {
  label: string;
  value: number;
  max: number;
  step: number;
  disabled: boolean;
  format: (value: number) => string;
  hint: (value: number, editing: boolean) => string;
  onCommit: (value: number) => Promise<unknown>;
  reset?: number;
};

function ScreeningRange({label, value, max, step, disabled, format, hint, onCommit, reset}: ScreeningRangeProps) {
  const id = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragging = useRef(false);
  const revision = useRef(0);
  const shown = draft ?? value;

  function commit() {
    clearTimeout(timer.current);
    const next = pending.current;
    if (next === null) return;
    pending.current = null;
    const currentRevision = revision.current;
    void onCommit(next).catch(() => {}).finally(() => {
      if (revision.current === currentRevision) setDraft(null);
    });
  }

  function edit(next: number) {
    clearTimeout(timer.current);
    revision.current++;
    pending.current = next;
    setDraft(next);
    if (!dragging.current) timer.current = setTimeout(commit, 220);
  }

  useEffect(() => () => clearTimeout(timer.current), []);
  const caption = hint(shown, draft !== null);
  return <div className="screening-range" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
    <label htmlFor={id}>{label}</label>
    <input id={id} type="range" min={0} max={max} step={step} disabled={disabled} value={shown}
      aria-valuetext={`${format(shown)} · ${caption}`}
      onChange={e => edit(e.currentTarget.valueAsNumber)}
      onPointerDown={e => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerUp={() => { dragging.current = false; commit(); }}
      onLostPointerCapture={() => { dragging.current = false; commit(); }}
      onBlur={commit}/>
    <output htmlFor={id}>{format(shown)}</output>
    <span className="screening-range-hint">{caption}</span>
    {reset !== undefined && shown !== reset && <Button variant="icon" disabled={disabled}
      aria-label={(isEnglish ? `Reset ${label} to 100%` : `重置${label}为 100%`)} title={tr("恢复标准", "Restore default")}
      onClick={() => { edit(reset); commit(); }}><RotateCcw size={14}/></Button>}
  </div>;
}

function strengthCue(value: number) {
  if (value === 0) return tr('不启用', "Off");
  if (value < 1) return tr('轻', "Light");
  if (value === 1) return tr('标准', "Standard");
  return value < 2 ? tr('强', "Strong") : tr('极强', "Very strong");
}

export function StrictnessControl({payload, busy, onChange}: Pick<Props, 'payload' | 'busy' | 'onChange'>) {
  return <ScreeningRange label={tr("筛选严格度", "Filter strictness")} max={100} step={1} disabled={busy}
    value={payload.cutoff_count === null ? strictnessFromCutoff(payload.cutoff_score) : payload.criteria.strictness}
    format={String} hint={(value, editing) => !editing && payload.cutoff_count !== null
      ? (isEnglish ? `Top ${trackCount(payload.cutoff_count)} locked · Drag to set a score cutoff` : `当前按前 ${payload.cutoff_count} 首锁定 · 拖动切回按分数线`)
      : (isEnglish ? `Cutoff · ${editing ? cutoffFromStrictness(value) : payload.cutoff_score}` : `入选线 ${editing ? cutoffFromStrictness(value) : payload.cutoff_score} 分`)}
    onCommit={strictness => onChange(prev => ({criteria: {...prev.criteria, strictness},
      cutoff_score: cutoffFromStrictness(strictness), cutoff_count: null}), tr('调整筛选严格度', "Adjust strictness"))}/>;
}

const MAX_REFS = 30;

function ReferenceGroup({kind,payload,tracks,busy,connected,onRefreshTracks,onChange}:{kind:'positive'|'negative';payload:Payload;tracks:Track[];busy:boolean;connected?:boolean|null|'error';onRefreshTracks?:()=>Promise<Track[]>;onChange:Props['onChange']}) {
  const id=useId(),dialog=useRef<HTMLDialogElement>(null),[query,setQuery]=useState(''),[selected,setSelected]=useState<string[]>([]),[picking,setPicking]=useState(false),[pickerQuery,setPickerQuery]=useState(''),[folder,setFolder]=useState(''),[picked,setPicked]=useState<string[]>([]),[working,setWorking]=useState(false),[error,setError]=useState('');
  const [savedPlaylists,setSavedPlaylists]=useState<Playlist[]>([]);
  const [neteasePlaylists,setNeteasePlaylists]=useState<NeteasePlaylist[]>([]);
  const [neteaseTrackIds,setNeteaseTrackIds]=useState<Record<string,string[]>>({});
  const [importedTracks,setImportedTracks]=useState<Record<string,Track>>({});
  const [loadingPlaylist,setLoadingPlaylist]=useState(false);
  const [pickerHint,setPickerHint]=useState('');
  const [pickerError,setPickerError]=useState('');
  const playlistLoadSeq=useRef(0);
  const playlistLoadAbort=useRef<AbortController|null>(null);

  const key=`${kind}_ids` as const,opposite=kind==='positive'?'negative':'positive',title=kind==='positive'?tr('更像这几首', "More like these"):tr('避开这几首', "Avoid these"),oppositeTitle=kind==='positive'?tr('避开这几首', "Avoid these"):tr('更像这几首', "More like these"),ids=payload.criteria[key];
  const allTracksMap=new Map<string,Track>();
  for(const track of tracks)allTracksMap.set(track.id,track);
  for(const track of Object.values(importedTracks)){
    if(!allTracksMap.has(track.id))allTracksMap.set(track.id,track);
  }
  const allTracks=[...allTracksMap.values()];
  const lookup=allTracksMap;
  const showBatchTools = ids.length >= 3;
  const rows=ids.map(trackId=>lookup.get(trackId)).filter((t):t is Track=>!!t).filter(t=>!showBatchTools||(t.title+' '+t.artist).toLowerCase().includes(query.trim().toLowerCase()));
  const folders=payload.library_folders||[];

  let sourceIdSet:Set<string>|null=null;
  if(folder==='__scope__'){
    sourceIdSet=new Set(payload.scope_ids);
  }else if(folder.startsWith('folder:')){
    const fid=folder.slice('folder:'.length);
    sourceIdSet=new Set(folders.find(f=>f.id===fid)?.track_ids||[]);
  }else if(folder.startsWith('saved:')){
    const sid=folder.slice('saved:'.length);
    sourceIdSet=new Set(savedPlaylists.find(pl=>pl.id===sid)?.track_ids||[]);
  }else if(folder.startsWith('netease:')){
    const pid=folder.slice('netease:'.length);
    sourceIdSet=neteaseTrackIds[pid]?new Set(neteaseTrackIds[pid]):new Set<string>();
  }else if(folder){
    sourceIdSet=new Set(folders.find(f=>f.id===folder)?.track_ids||[]);
  }

  const pickerQueryNormalized=pickerQuery.trim().toLowerCase();
  const available=allTracks.filter(t=>!ids.includes(t.id)&&(!sourceIdSet||sourceIdSet.has(t.id))&&(!pickerQueryNormalized||(t.title+' '+t.artist).toLowerCase().includes(pickerQueryNormalized)));
  const atRefLimit=ids.length+picked.length>=MAX_REFS;

  useEffect(()=>{const el=dialog.current;if(!el)return;if(picking&&!el.open)el.showModal();else if(!picking&&el.open)el.close();},[picking]);
  useEffect(()=>{
    if(!picking){
      playlistLoadAbort.current?.abort();
      playlistLoadAbort.current=null;
      setLoadingPlaylist(false);
      return;
    }
    const controller=new AbortController();
    void api<Playlist[]>('/playlists',undefined,undefined,controller.signal)
      .then(list=>{if(!controller.signal.aborted)setSavedPlaylists(Array.isArray(list)?list:[]);})
      .catch(()=>{});
    if(connected!==false){
      void musicApi.playlists(controller.signal)
        .then(res=>{if(!controller.signal.aborted)setNeteasePlaylists(Array.isArray(res?.playlists)?res.playlists:[]);})
        .catch(()=>{});
    }else{
      setNeteasePlaylists([]);
    }
    return()=>controller.abort();
  },[picking,connected]);

  async function handleFolderChange(nextFolder:string){
    setFolder(nextFolder);
    setPickerError('');
    setPickerHint('');
    playlistLoadAbort.current?.abort();
    playlistLoadAbort.current=null;
    if(!nextFolder.startsWith('netease:')){
      setLoadingPlaylist(false);
      return;
    }
    const plId=nextFolder.slice('netease:'.length);
    if(neteaseTrackIds[plId]){
      setLoadingPlaylist(false);
      return;
    }
    const seq=++playlistLoadSeq.current;
    const controller=new AbortController();
    playlistLoadAbort.current=controller;
    setLoadingPlaylist(true);
    try{
      const result=await musicApi.importPlaylist(plId);
      if(controller.signal.aborted||seq!==playlistLoadSeq.current)return;
      const importedIds=result.tracks.map(t=>t.id);
      setImportedTracks(prev=>{
        const next={...prev};
        for(const track of result.tracks)next[track.id]=track;
        return next;
      });
      setNeteaseTrackIds(prev=>({...prev,[plId]:importedIds}));
      await onRefreshTracks?.();
    }catch(e){
      if(!controller.signal.aborted&&seq===playlistLoadSeq.current){
        setPickerError(friendly(e instanceof Error?e.message:tr('读取网易云歌单曲目失败，请重试。', "Couldn’t load NetEase playlist tracks. Try again.")));
      }
    }finally{
      if(seq===playlistLoadSeq.current){
        setLoadingPlaylist(false);
      }
    }
  }

  function handleSelectAllAvailable(){
    if(!available.length||loadingPlaylist)return;
    const availableSet=new Set(available.map(t=>t.id));
    if(available.every(t=>picked.includes(t.id))){
      setPicked(prev=>prev.filter(trackId=>!availableSet.has(trackId)));
      setPickerHint('');
      return;
    }
    const toAdd=available.filter(t=>!picked.includes(t.id)).map(t=>t.id);
    const capacity=Math.max(0,MAX_REFS-ids.length-picked.length);
    if(capacity<=0){
      setPickerHint((isEnglish ? `Limit reached · ${MAX_REFS} references per side` : `参考曲每侧最多 ${MAX_REFS} 首，已达上限`));
      return;
    }
    if(toAdd.length>capacity){
      setPicked(prev=>[...prev,...toAdd.slice(0,capacity)]);
      setPickerHint((isEnglish ? `Limit of ${MAX_REFS} per side. Selected the first ${trackCount(capacity)}.` : `参考曲每侧最多 ${MAX_REFS} 首，已为你选中前 ${capacity} 首`));
      return;
    }
    setPicked(prev=>[...prev,...toAdd]);
    setPickerHint('');
  }

  function handleToggleTrack(trackId:string){
    setPickerHint('');
    setPicked(values=>{
      if(values.includes(trackId)){
        return values.filter(value=>value!==trackId);
      }
      if(ids.length+values.length>=MAX_REFS){
        setPickerHint((isEnglish ? `Limit reached · ${MAX_REFS} references per side` : `参考曲每侧最多 ${MAX_REFS} 首，已达上限`));
        return values;
      }
      return [...values,trackId];
    });
  }
  async function mutate(remove:string[],add:string[]=[],swap=false){setWorking(true);setError('');try{await onChange(prev=>{const other=`${opposite}_ids` as const,removed=new Set(remove),added=new Set(add);return {criteria:{...prev.criteria,[key]:[...new Set([...prev.criteria[key].filter(value=>!removed.has(value)),...add])],[other]:[...new Set([...prev.criteria[other].filter(value=>!added.has(value)),...(swap?remove:[])])]},[`${kind}_weights`]:Object.fromEntries(Object.entries(prev[`${kind}_weights`]).filter(([value])=>!removed.has(value))),[`${opposite}_weights`]:Object.fromEntries(Object.entries(prev[`${opposite}_weights`]).filter(([value])=>!added.has(value)))};},(isEnglish ? `Change ${title}` : `调整${title}`));setSelected([]);return true;}catch(e){setError(friendly((e as Error).message));return false;}finally{setWorking(false);}}
  const blocked=busy||working;
  const strengthKey = `${kind}_ref_strength` as const;
  const strengthLabel = kind === 'positive' ? tr('参考度', "Similarity") : tr('排斥度', "Avoidance");
  return <div className="reference-group-row">
    <details className="reference-folder" aria-label={title} data-reference-group={kind}>
    <summary><span>{title}</span><span>{ids.length}</span></summary>
    <div className="reference-folder-body">
      <div className="reference-toolbar">
        {showBatchTools && <input aria-label={(isEnglish ? `Search ${title}` : `搜索${title}`)} placeholder={tr("搜索", "Search")} value={query} onChange={e=>setQuery(e.target.value)}/>}
        <Button variant="secondary" disabled={blocked} onClick={()=>{setPicked([]);setPickerQuery('');setFolder('');setPickerHint('');setPickerError('');setPicking(true);}}><Plus size={15}/>{tr("添加", "Add")}</Button>
        {showBatchTools && <>
          <Button variant="ghost" disabled={blocked||!rows.length} onClick={()=>setSelected(rows.every(t=>selected.includes(t.id))?[]:rows.map(t=>t.id))}>{tr("全选", "Select all")}</Button>
          <Button variant="ghost" disabled={blocked||!selected.length} onClick={()=>void mutate(selected)}>{tr("移除所选", "Remove selected")}</Button>
          <Button variant="ghost" disabled={blocked||!ids.length} onClick={()=>void mutate(ids)}>{tr("清空", "Clear")}</Button>
        </>}
      </div>
      <div className="reference-track-list">
        {rows.map(track=><div className="reference-track" key={track.id} data-reference-id={track.id}>
          {showBatchTools && <input type="checkbox" aria-label={(isEnglish ? `Select “${track.title}” in ${title}` : `选择${title}《${track.title}》`)} checked={selected.includes(track.id)} disabled={blocked} onChange={()=>setSelected(values=>values.includes(track.id)?values.filter(value=>value!==track.id):[...values,track.id])}/>}
          <button className="compact-track-play" aria-description={tr("播放", "Play")} onClick={()=>void playTrack(track,{startSeconds:0})}>
            {track.cover?<img src={coverUrl(track)} width={36} height={36} alt=""/>:<Music2 size={20}/>}
            <span><strong>{track.title}</strong><small>{track.artist}</small></span>
          </button>
          <TrackStatusTag track={track}/>
          <Button variant="icon" aria-label={(isEnglish ? `Move “${track.title}” to ${oppositeTitle}` : `移至${oppositeTitle}《${track.title}》`)} disabled={blocked} onClick={()=>void mutate([track.id],[],true)}><ArrowLeftRight size={15}/></Button>
          <Button variant="icon" aria-label={(isEnglish ? `Remove “${track.title}” from references` : `移出《${track.title}》参考`)} disabled={blocked} onClick={()=>void mutate([track.id])}><X size={15}/></Button>
        </div>)}
        {!rows.length&&<p className="muted">{tr("暂无曲目", "No tracks yet")}</p>}
      </div>
      {error&&<p role="alert">{error}</p>}
    </div>
    <dialog ref={dialog} className="library-dialog reference-picker" aria-labelledby={`${id}-picker`} onClose={()=>setPicking(false)}>
      <header className="reference-picker-head">
        <h2 id={`${id}-picker`}>{isEnglish ? `Add to “${title}”` : `添加${title}`}</h2>
        <Button variant="icon" className="reference-picker-close" aria-label={(isEnglish ? `Close Add to ${title}` : `关闭添加${title}`)} onClick={()=>setPicking(false)}><X size={16} aria-hidden="true"/></Button>
      </header>
      <div className="reference-toolbar">
        <input aria-label={tr("搜索全曲库", "Search entire library")} placeholder={tr("搜索曲库", "Search library")} value={pickerQuery} onChange={e=>setPickerQuery(e.target.value)}/>
        <select aria-label={tr("参考曲文件夹", "Reference folders")} value={folder} onChange={e=>void handleFolderChange(e.target.value)}>
          <option value="">{tr("全部曲库", "Entire library")}</option>
          {payload.scope_ids.length > 0 && (
            <option value="__scope__">{tr("当前已选范围 (", "Current selection (")}{trackCount(payload.scope_ids.length)})</option>
          )}
          {folders.length > 0 && (
            <optgroup label={tr("当前分组", "Current group")}>
              {folders.map(f=><option value={`folder:${f.id}`} key={`folder:${f.id}`}>{f.name} ({f.track_ids.length})</option>)}
            </optgroup>
          )}
          {savedPlaylists.length > 0 && (
            <optgroup label={tr("已存歌单", "Saved playlists")}>
              {savedPlaylists.map(pl=><option value={`saved:${pl.id}`} key={`saved:${pl.id}`}>{pl.name} ({pl.track_ids.length})</option>)}
            </optgroup>
          )}
          {neteasePlaylists.length > 0 && (
            <optgroup label={tr("网易云歌单", "NetEase playlists")}>
              {neteasePlaylists.map(pl=>{
                const count=pl.trackCount??(pl as NeteasePlaylist&{track_count?:number}).track_count??0;
                return <option value={`netease:${pl.id}`} key={`netease:${pl.id}`}>{pl.name} ({trackCount(count)})</option>;
              })}
            </optgroup>
          )}
        </select>
        <Button variant="secondary" disabled={loadingPlaylist||!available.length} onClick={handleSelectAllAvailable}>{tr("全选", "Select all")}</Button>
      </div>
      {pickerError&&<p className="picker-inline-error" role="alert">{pickerError}</p>}
      {!pickerError&&(pickerHint||atRefLimit)&&<p className="muted picker-inline-hint" role="status">{pickerHint||(isEnglish ? `Up to ${MAX_REFS} references per side (${ids.length+picked.length}/${MAX_REFS} selected)` : `参考曲每侧最多 ${MAX_REFS} 首（当前已选 ${ids.length+picked.length}/${MAX_REFS}）`)}</p>}
      <PagedTracks label={title} items={picking&&!loadingPlaylist?available:[]} resetKey={JSON.stringify([picking,folder,pickerQueryNormalized])} compact>
      {(page,index)=><div key={index} className="reference-picker-list">
        {loadingPlaylist&&<p className="muted picker-empty" role="status">{tr("正在读取歌单曲目…", "Loading playlist tracks…")}</p>}
        {page.map(track=>{
          const isChecked=picked.includes(track.id);
          return <PickerTrackRow
            key={track.id}
            track={track}
            checkId={`${id}-pick-${track.id}`}
            checked={isChecked}
            disabled={!isChecked&&atRefLimit}
            rowClassName="reference-picker-row"
            subtitle={track.artist||tr('本地音乐', "Local music")}
            trailing={<TrackStatusTag track={track}/>}
            onToggle={()=>handleToggleTrack(track.id)}
          />;
        })}
        {!loadingPlaylist&&!available.length&&<p className="muted picker-empty">{tr("没有匹配的曲目", "No matching tracks")}</p>}
      </div>}
      </PagedTracks>
      <PickerNowPlayingBar/>
      <footer>
        <Button variant="secondary" onClick={()=>setPicking(false)}>{tr("取消", "Cancel")}</Button>
        <Button variant="primary" disabled={blocked||!picked.length} onClick={()=>void mutate([],picked).then(ok=>{if(ok)setPicking(false);})}>{tr("添加", "Add")} {picked.length||''}</Button>
      </footer>
    </dialog>
    </details>
    <ScreeningRange label={strengthLabel} value={payload.criteria[strengthKey] ?? 1}
      max={2} step={0.1} reset={1} disabled={blocked}
      format={value => `${Math.round(value * 100)}%`} hint={strengthCue}
      onCommit={value => onChange(prev => ({criteria: {...prev.criteria, [strengthKey]: value}}), (isEnglish ? `Adjust ${strengthLabel} for ${title}` : `调整${title}的${strengthLabel}`))}/>
  </div>;
}

export function ConditionBar({payload,tracks,highlight,busy,onChange,bus,onSaved,onOpenRecipes,onScreen,onUseAllAndScreen,onImport,onGoTracks,screening=false,onCalibrate,onSaveCustomTheme,activeThemePreset,onSaveActiveThemeCriteria,onResetActiveThemeCriteria,connected,onRefreshTracks}:Props) {
  const descriptionId=useId(),nameId=useId(),workRef=useRef(false);
  const [description,setDescription]=useState(payload.criteria.description);
  const [name,setName]=useState('');
  const [saving,setSaving]=useState(false);
  const [naming,setNaming]=useState(false);
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  const [showMoreAxes,setShowMoreAxes]=useState(false);
  const [emptyScopeNotice,setEmptyScopeNotice]=useState(false);

  useEffect(()=>setDescription(payload.criteria.description),[payload.criteria.description]);
  useEffect(()=>{if(payload.scope_ids.length>0)setEmptyScopeNotice(false);},[payload.scope_ids.length]);

  const blocked=busy||working||screening||saving;
  const change=async(update:(prev:Payload)=>Partial<Payload>,summary:string)=>{setError('');try{return await onChange(update,summary);}catch(e){setError(friendly((e as Error).message));throw e;}};

  const canonicalAxes = normalizeCanonicalAxes(payload.axes);
  const axisValue = (key: string) => canonicalAxes[key] ?? 0;

  const visibleAxes = tasteAxes.filter(([key]) => showMoreAxes || CORE_AXIS_KEYS.has(key) || axisValue(key) !== 0);
  const hiddenExtraCount = tasteAxes.length - visibleAxes.length;
  const hasAnyExtraToggle = tasteAxes.some(([key]) => !CORE_AXIS_KEYS.has(key) && axisValue(key) === 0);

  async function screen(){
    if(!onScreen||workRef.current||blocked)return;
    if(!payload.scope_ids.length){
      setEmptyScopeNotice(true);
      return;
    }
    workRef.current=true;setWorking(true);setError('');setEmptyScopeNotice(false);
    try{await onScreen(description);}catch(e){setError(friendly((e as Error).message));}finally{workRef.current=false;setWorking(false);}
  }

  async function useAllAndStart(){
    if(!onUseAllAndScreen||workRef.current||blocked)return;
    workRef.current=true;setWorking(true);setError('');setEmptyScopeNotice(false);
    try{await onUseAllAndScreen(description);}catch(e){setError(friendly((e as Error).message));}finally{workRef.current=false;setWorking(false);}
  }

  async function save(){
    if(workRef.current||blocked||!name.trim())return;
    workRef.current=true;setSaving(true);let id='';
    try{
      const recipe={...snapshotCriteria(payload),description,name:name.trim()};
      await bus.execute({type:'criteria.save',actor:'user',tier:'T1',summary:tr('保存听感配方', "Save recipe"),targetKey:'criteria',
        do:async()=>{id=(await api<{id:string}>('/criteria',recipe)).id;},
        undo:async()=>{await deleteIfExists(`/criteria/${id}`);}});
      onSaved(id,recipe.name);
      setName('');setNaming(false);
    }catch{setError(tr('保存失败，请重试', "Couldn’t save. Try again."));}
    finally{workRef.current=false;setSaving(false);}
  }

  async function saveActiveTheme(){
    if(workRef.current||blocked||!activeThemePreset||(!activeThemePreset.has_preset&&!activeThemePreset.is_custom)||!onSaveActiveThemeCriteria)return;
    workRef.current=true;setWorking(true);setError('');
    try{
      if(description!==payload.criteria.description){
        await onChange(prev=>({criteria:{...prev.criteria,description}}),tr('更新筛选描述', "Update description"));
      }
      await onSaveActiveThemeCriteria(activeThemePreset);
    }catch(e){
      setError(friendly((e as Error).message));
    }finally{
      workRef.current=false;setWorking(false);
    }
  }

  async function resetActiveTheme(){
    if(workRef.current||blocked||!activeThemePreset?.has_preset||activeThemePreset.is_custom||!onResetActiveThemeCriteria)return;
    workRef.current=true;setWorking(true);setError('');
    try{
      await onResetActiveThemeCriteria(activeThemePreset);
    }catch(e){
      setError(friendly((e as Error).message));
    }finally{
      workRef.current=false;setWorking(false);
    }
  }

  const activeCriteriaKeys = (['style','vocals','melody','rhythm','mood','energy'] as const).filter(key => !!payload.criteria[key]);
  const layerSummary = formatActiveLayerSummary(payload.criteria, payload.axes);

  return <section className="taste-console" aria-label={tr("筛选条件", "Filters")} data-entity-id="criteria" data-ai-highlight={highlight==='criteria'}>
    <div className="reference-folders">{(['positive','negative'] as const).map(kind=><ReferenceGroup key={kind} kind={kind} payload={payload} tracks={tracks} busy={blocked} connected={connected} onRefreshTracks={onRefreshTracks} onChange={change}/>)}</div>
    <section className="taste-dimensions">
      <header>
        <h2>{tr("筛选条件", "Filters")}</h2>
        <div className="row-actions">
          <Button variant="secondary" disabled={blocked||!payload.criteria.positive_ids.length||!onCalibrate} onClick={()=>{setWorking(true);void onCalibrate?.().catch(e=>setError(friendly((e as Error).message))).finally(()=>setWorking(false));}}>{tr("匹配参考听感", "Match reference tracks")}</Button>
          {activeThemePreset&&(activeThemePreset.has_preset||activeThemePreset.is_custom)&&onSaveActiveThemeCriteria&&<Button variant="primary" data-entity-id="save-active-theme-criteria" disabled={blocked} onClick={()=>void saveActiveTheme()}>{tr("保存到「", "Save to “")}{activeThemePreset.name}{tr("」模板", "” preset")}</Button>}
          {activeThemePreset?.has_preset&&!activeThemePreset.is_custom&&activeThemePreset.has_custom_criteria&&onResetActiveThemeCriteria&&<Button variant="ghost" data-entity-id="reset-active-theme-criteria" disabled={blocked} onClick={()=>void resetActiveTheme()}>{tr("恢复默认条件", "Restore defaults")}</Button>}
          {onSaveCustomTheme&&<Button variant="secondary" disabled={blocked} onClick={onSaveCustomTheme}>{tr("存为自定义主题", "Save as custom theme")}</Button>}
          <Button variant="ghost" disabled={blocked||(!payload.criteria.active_axes?.length&&!Object.values(payload.axes).some(Boolean))} onClick={()=>void change(prev=>({axes:{},criteria:{...prev.criteria,axes:{},active_axes:[]}}),tr('重置筛选条件', "Reset filters")).catch(()=>{})}>{tr("重置", "Reset")}</Button>
        </div>
      </header>
      <div className="taste-axes">{visibleAxes.map(([key,label,left,right])=>{
        const value=axisValue(key);
        return <div className="taste-axis" data-axis={key} data-active={value!==0} key={key}>
          <header>
            <span className="axis-label">{label}</span>
            <span className="axis-readout">{value===0?tr('不限', "Any"):`${value>0?'+':''}${value.toFixed(2)}`}</span>
            <Button variant="icon" className="axis-reset" aria-label={(isEnglish ? `Reset ${label}` : `重置${label}`)} disabled={blocked||value===0} onClick={()=>void change(prev => sliderPatch(prev.criteria, prev.axes, key, 0),tr('重置听感调节', "Reset sound controls")).catch(()=>{})}><RotateCcw size={13}/></Button>
          </header>
          <Slider label={label} value={value} disabled={blocked} onCommit={next=>change(prev => sliderPatch(prev.criteria, prev.axes, key, next),tr('调整听感调节', "Adjust sound"))}/>
          <footer><span>{left}</span><span>{right}</span></footer>
        </div>;
      })}</div>
      {(hasAnyExtraToggle || showMoreAxes) && <button type="button" className="taste-more-toggle" aria-expanded={showMoreAxes} onClick={()=>setShowMoreAxes(open=>!open)}>
        {showMoreAxes ? <><ChevronUp size={14} aria-hidden="true"/>{tr("收起更多维度", "Show less")}</> : <><ChevronDown size={14} aria-hidden="true"/>{tr("更多维度", "More controls")}{hiddenExtraCount > 0 ? ` (${hiddenExtraCount})` : ''}</>}
      </button>}
      <StrictnessControl payload={payload} busy={blocked} onChange={change}/>
    </section>
    <div className="taste-sticky-bar">
      {emptyScopeNotice && !payload.scope_ids.length && <div className="empty-scope-banner" role="status">
        {tracks.length > 0 ? <>
          <span className="empty-scope-banner-copy">{tr("还没有选择要筛选的歌曲", "Select tracks to filter.")}</span>
          <div className="row-actions">
            {onUseAllAndScreen && <Button variant="primary" disabled={blocked} onClick={()=>void useAllAndStart()}>{tr("使用全部曲库 (", "Use entire library (")}{trackCount(tracks.length)}{tr(") 并开始", ") and start")}</Button>}
            {onGoTracks && <Button variant="secondary" onClick={onGoTracks}>{tr("去导入", "Import music")}</Button>}
          </div>
        </> : <>
          <span className="empty-scope-banner-copy">{tr("曲库还是空的，先导入几首歌", "Import a few tracks to get started.")}</span>
          <div className="row-actions">
            {onImport && <Button variant="primary" onClick={onImport}>{tr("导入本地音乐", "Import local music")}</Button>}
            {onGoTracks && <Button variant="secondary" onClick={onGoTracks}>{tr("去曲库连接网易云", "Connect NetEase in Library")}</Button>}
          </div>
        </>}
      </div>}
      <form className="taste-description" onSubmit={event=>{event.preventDefault();void screen();}}>
        <div className="recipe-tools">
          <label htmlFor={descriptionId}>{tr("筛选描述", "Description")}</label>
          <button type="button" onClick={onOpenRecipes} disabled={blocked}>{tr("已存配方", "Saved recipes")}</button>
        </div>
        <div className="taste-sticky-row">
          <input id={descriptionId} className="taste-sticky-input" value={presetDescription(description)} maxLength={1500} disabled={working||screening} onChange={e=>setDescription(e.target.value)} placeholder={tr("说说想听什么感觉，例如：安静舒缓、偏人声、适合夜晚", "Try “soft vocals and a relaxed beat for a quiet evening”")}/>
          <div className="taste-sticky-actions">
            <Button variant="secondary" aria-expanded={naming} disabled={blocked} onClick={()=>setNaming(value=>!value)}>{tr("保存配方", "Save recipe")}</Button>
            <Button variant="primary" type="submit" disabled={blocked||!onScreen}>{working||screening?tr('筛选中…', "Filtering…"):tr('开始筛选', "Start filtering")}</Button>
          </div>
        </div>
        <p className="layer-status-readout" data-layer-mode={layerSummary.mode}>{layerSummary.text}</p>
        {activeCriteriaKeys.length > 0 && <div className="active-criteria" role="group" aria-label={tr("已应用的听感条件", "Active sound filters")}>{activeCriteriaKeys.map(key=><span key={key} data-criterion={key}>{criterionLabel(payload.criteria[key])}<Button variant="icon" aria-label={(isEnglish ? `Remove filter · ${criterionLabel(payload.criteria[key])}` : `移除条件：${payload.criteria[key]}`)} disabled={blocked} onClick={()=>void change(prev=>({criteria:{...prev.criteria,[key]:''}}),tr('移除听感条件', "Remove sound filter")).catch(()=>{})}><X size={13}/></Button></span>)}</div>}
      </form>
      {naming&&<form className="save-feeling" onSubmit={event=>{event.preventDefault();void save();}}>
        <label htmlFor={nameId}>{tr("配方名称", "Recipe name")}</label>
        <input id={nameId} autoFocus value={name} maxLength={100} onChange={e=>setName(e.target.value)}/>
        <Button variant="ghost" disabled={blocked} onClick={()=>setNaming(false)}>{tr("取消", "Cancel")}</Button>
        <Button variant="primary" type="submit" disabled={blocked||!name.trim()}>{saving?tr('保存中…', "Saving…"):tr('保存', "Save")}</Button>
        <small>{tr("保留参考曲和筛选条件，可在「已存配方」中用于其他歌曲。", "Keep these references and filters in Saved recipes to reuse them on other tracks.")}</small>
      </form>}
      {error&&<p role="alert">{error}</p>}
    </div>
  </section>;
}
