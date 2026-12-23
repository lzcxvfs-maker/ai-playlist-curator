import {presetDescription} from '../core/criteriaLabels';
import {isEnglish, tr} from '../core/i18n';
import {FavoriteButton, Favorites} from '../components/Favorites';
import {useContext,useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type JSX} from 'react';
import {Check,Cloud,Download,Music2,MoreHorizontal,Plus,Trash2,X,Folder,FolderInput,Pencil,ChevronDown,ChevronRight} from 'lucide-react';
import {api,computeEffectiveCutoff,musicApi,friendly,formatMinutes,type LibraryFolder,type Payload,type Track,type Scores,type Scored,type Job,type Standard,type Playlist,type SearchSong,type NeteasePlaylist} from '../core/api';
import {coverUrl,playTrack} from '../core/audioPlayer';
import type {CommandBus} from '../core/commandBus';
import {formatActiveLayerSummary} from '../core/layerSummary';
import {AgentNoteGlyph} from '../components/chat/AgentNoteIndicator';
import {ConditionBar,TrackStatusTag} from '../components/workspace/ConditionBar';
import {PickerNowPlayingBar,PickerTrackRow} from '../components/workspace/PickerPreviewControls';
import {TrackList,classifyTier} from '../components/workspace/TrackList';
import {PagedTracks,TrackPager,useTrackPage,TRACK_PAGE_SIZE} from '../components/workspace/TrackPager';
import {Button} from '../components/primitives/Button';
import {StateRegion} from '../components/primitives/StateRegion';
import {ConfirmDialog} from '../components/primitives/ConfirmDialog';
import {SegmentedControl} from '../components/primitives/SegmentedControl';
import {PlaylistPreviewList} from '../components/workspace/PlaylistPreviewList';
import {QuickSaveDialog} from '../components/workspace/QuickSaveDialog';
import {ThemeDirectSwitch,ThemeSwitcher} from './ThemeSwitcher';
import {getThemePreset,useAtmosphere,type ThemeId, type ThemePreset} from '../core/themes';
import '../components/workspace/workspace-v2.css';

import {TAB_LABELS, type WorkspaceTab as StudioTab} from '../core/navigation';
export type {StudioTab};
export type SavedTarget={kind:'playlist'|'recipe';id?:string};
export type StudioViewProps={
  savedTarget?:SavedTarget;
  onRecipeSaved:(id:string,name:string)=>void;
  onOpenRecipes:()=>void;
  onOpenPlaylists:()=>void;
  request?:'save'|'reuse'|'favorites';
  onRequestHandled:()=>void;
  analysisPending?:boolean;
  resultSort?:'score'|'title';
  onResultSortChange?:(sort:'score'|'title')=>void;
  onCalibrate?:()=>Promise<void>;
  imported:Record<string,string[]>;
  onImported:(key:string,ids:string[])=>void;
  savedRevision:number;
  canUndo:boolean;
  canRedo:boolean;
  onUndo:()=>void;
  onRedo:()=>void;
  takeover:boolean;
  onResume:()=>void;
  onKeep:()=>void;
  onAddToLibrary:(tracks:Track[],options?:{folderId?:string;folderName?:string;folderKind?:LibraryFolder['kind'];addToScope?:boolean})=>Promise<unknown>;
  onUpdateFolders:(folders:LibraryFolder[],loose:string[],scope?:string[])=>Promise<unknown>;
  onUpdateLibraryView:(view:'folders'|'flat')=>Promise<unknown>;
  onRemoveFolder:(folderId:string)=>Promise<unknown>;
  onRemoveTracksFromSession:(ids:string[])=>Promise<unknown>;
  onClearSessionLibrary:()=>Promise<unknown>;
  onScreen:(description:string)=>Promise<void>;
  onUseAllAndScreen:(description:string)=>Promise<void>;
  screening?:boolean;
  hasPendingAnalysis?:boolean;
  tab:StudioTab;
  onTabChange:(tab:StudioTab)=>void;
  payload:Payload;
  tracks:Track[];
  scores:Scores|null;
  loading:boolean;
  error:string;
  highlight:string;
  adjusting:boolean;
  job:Job|null;
  resultView:'all'|'accepted'|'selected';
  connected:boolean|null|'error';
  onShowAll:()=>void;
  onChange:(update:(prev:Payload)=>Partial<Payload>,summary:string)=>Promise<unknown>;
  onSave:(mode:'local'|'cloud')=>void;
  onLocalSaved?:(playlist:Playlist)=>void;
  onReference:(id:string,kind:'positive'|'negative'|'none')=>void;
  onCutoff:(count:number,scores:Scores|null)=>void;
  onRetry:()=>void;
  onImport:()=>void;
  onOverride:(id:string,state:'pinned'|'excluded'|'none')=>void;
  onMatch:(id:string)=>void;
  onAnalyze:()=>void;
  onCancel:()=>void;
  onSelectStandard:(s:Standard)=>void;
  onSelectPlaylist:(p:Playlist)=>void;
  onPublishPlaylist:(p:Playlist)=>void;
  onOpenSettings:()=>void;
  onNotice:(message:string)=>void;
  onSelectBand?:(themeId:ThemeId)=>void;
  onToggleAutoAtmosphere?:(enabled:boolean)=>void;
  onApplyThemePreset?:(theme:ThemePreset)=>void;
  templateDirectMode?:boolean;
  templateDirectBusy?:boolean;
  onToggleTemplateDirectMode?:(next:boolean)=>void;
  onApplyThemeAndScreen?:(theme:ThemePreset,useAllLibrary?:boolean)=>Promise<void>;
  onOpenThemeSong?:(theme:ThemePreset)=>void;
  onOpenCreateTheme?:()=>void;
  onOpenEditTheme?:(theme:ThemePreset)=>void;
  onDeleteTheme?:(theme:ThemePreset)=>void;
  onSaveActiveThemeCriteria?:(theme:ThemePreset)=>Promise<unknown>;
  onResetThemeCriteria?:(theme:ThemePreset,options?:{applyToSession?:boolean})=>Promise<unknown>;
  onRefreshTracks?:()=>Promise<Track[]>;
  bus:CommandBus;
};

function FolderCheckbox({folder,selected,disabled,onToggle}:{folder:LibraryFolder;selected:Set<string>;disabled:boolean;onToggle:(checked:boolean)=>void}) {
  const ref = useRef<HTMLInputElement>(null);
  const total = folder.track_ids.length;
  const count = folder.track_ids.filter(id => selected.has(id)).length;
  const allSelected = total > 0 && count === total;
  const someSelected = count > 0 && !allSelected;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = someSelected;
  }, [someSelected]);
  return <label>
    <input
      ref={ref}
      type="checkbox"
      aria-label={(isEnglish ? `Select folder “${folder.name}”` : `选择文件夹《${folder.name}》`)}
      disabled={disabled || !total}
      checked={allSelected}
      onChange={event => onToggle(event.target.checked)}
    />
    <Folder size={16} aria-hidden="true"/>
    <span>{folder.name} <small>· {count > 0 && !allSelected ? `${count}/${total}` : total}</small></span>
  </label>;
}

function SavedRows<T extends {id:string;name:string}>({items,label,target,children}:{
  items:T[];label:string;target?:SavedTarget;children:(item:T)=>JSX.Element;
}) {
  const [query,setQuery]=useState('');
  const matches=items.filter(item=>item.name.toLowerCase().includes(query.trim().toLowerCase()));
  const page=useTrackPage(matches,'');
  const {setRequested}=page;
  // Reveal the saved item before StudioView focuses it, including after a search.
  useLayoutEffect(()=>{
    if(!target)return;
    const index=items.findIndex(item=>item.id===target.id);
    setQuery('');
    setRequested(index<0?0:Math.floor(index/TRACK_PAGE_SIZE));
  },[target,items,setRequested]);
  return <>
    {items.length>TRACK_PAGE_SIZE&&<input type="search" aria-label={tr('搜索', "Search ")+label} placeholder={tr('搜索', "Search ")+label}
      value={query} onChange={event=>{setQuery(event.target.value);setRequested(0);}}/>}
    <TrackPager label={label} page={page} unit={tr("项", "items")}/>
    {page.items.map(children)}
    {!matches.length&&query&&<p role="status">{tr("没有匹配的", "No matching ")}{label}</p>}
  </>;
}

export function StudioView(p:StudioViewProps):JSX.Element {
  const activeTab: 'library' | 'taste' | 'results' | 'saved' = p.tab === 'scope' ? 'library' : p.tab;
  const [reuseRequest,setReuseRequest]=useState({favoritesOnly:false});
  const [cloudLists,setCloudLists]=useState<NeteasePlaylist[]>([]);
  const [standards,setStandards]=useState<Standard[]>([]);
  const [playlists,setPlaylists]=useState<Playlist[]>([]);
  const [working,setWorking]=useState(false);
  const [fetching,setFetching]=useState(false);
  const [error,setError]=useState('');
  const [reload,setReload]=useState(0);
  const [localSort,setLocalSort]=useState<'score'|'title'>('score');
  const sort=p.resultSort??localSort;
  const setSort=(next:'score'|'title')=>{setLocalSort(next);p.onResultSortChange?.(next);};
  const [confirmation,setConfirmation]=useState<{kind:'criteria'|'playlists';id:string;name:string}|null>(null);
  const [savedMenuId,setSavedMenuId]=useState<string|null>(null);
  const savedList=useRef<HTMLDivElement>(null);
  // Switches back to this view must wait for the current list, even on the first paint.
  const savedRequest=useMemo(()=>activeTab==='saved'?{reload,revision:p.savedRevision}:null,[activeTab,reload,p.savedRevision]);
  const [savedResponse,setSavedResponse]=useState<typeof savedRequest>(null);
  const loadedSaved=!!savedRequest&&savedRequest===savedResponse;
  const lastJump=useRef<SavedTarget|undefined>(undefined);
  const [quickSaveOpen,setQuickSaveOpen]=useState(false);
  const [emptySaveNotice,setEmptySaveNotice]=useState(false);
  const [cloudQuery,setCloudQuery]=useState('');
  const [songs,setSongs]=useState<SearchSong[]|null>(null);
  const [previewCutoff,setPreviewCutoff]=useState<number|null>(null);
  const [dismissedJobId,setDismissedJobId]=useState<string|null>(null);
  const handlePreviewCutoff=useCallback((next:number|null)=>setPreviewCutoff(next),[]);
  const scopeKey=p.payload.scope_ids.join(',');
  const prevScopeKey=useRef(scopeKey);
  useEffect(()=>{setPreviewCutoff(null);},[p.scores,p.resultView]);
  useEffect(()=>{
    if(prevScopeKey.current!==scopeKey){
      prevScopeKey.current=scopeKey;
      if(p.job&&p.job.status==='cancelled')setDismissedJobId(p.job.id);
    }
  },[scopeKey,p.job]);

  useEffect(()=>{
    if(!savedMenuId)return;
    const onPointerDown=(event:PointerEvent)=>{
      if(!(event.target as HTMLElement).closest('.row-more-wrap'))setSavedMenuId(null);
    };
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape')setSavedMenuId(null);
    };
    window.addEventListener('pointerdown',onPointerDown);
    window.addEventListener('keydown',onKeyDown);
    return()=>{
      window.removeEventListener('pointerdown',onPointerDown);
      window.removeEventListener('keydown',onKeyDown);
    };
  },[savedMenuId]);

  useEffect(()=>{
    const controller=new AbortController();
    setError('');
    if(savedRequest){
      setFetching(true);
      void Promise.all([
        api<Standard[]>('/criteria',undefined,undefined,controller.signal),
        api<Playlist[]>('/playlists',undefined,undefined,controller.signal),
      ]).then(([s,l])=>{
        if(!controller.signal.aborted){
          setStandards(s.filter(item=>(item as Standard&{source?:string}).source!=='playlist'&&(item.payload as typeof item.payload&{source?:string}).source!=='playlist'));
          setPlaylists(l);
          setSavedResponse(savedRequest);
        }
      }).catch(()=>{
        if(!controller.signal.aborted)setError(tr('读取失败，请重试', "Couldn’t load. Try again."));
      }).finally(()=>{
        if(!controller.signal.aborted)setFetching(false);
      });
    }
    if(activeTab==='library'&&p.connected===true){
      setFetching(true);
      void musicApi.playlists(controller.signal).then(result=>{
        if(!controller.signal.aborted)setCloudLists(result.playlists);
      }).catch(()=>{
        if(!controller.signal.aborted)setError(tr('读取歌单失败', "Couldn’t load playlists"));
      }).finally(()=>{
        if(!controller.signal.aborted)setFetching(false);
      });
    }
    return()=>controller.abort();
  },[activeTab,p.connected,reload,savedRequest]);

  function revealSaved(target:SavedTarget){
    const group=savedList.current?.querySelector<HTMLElement>(`[data-saved-kind="${target.kind}"]`);
    if(!group)return;
    const item=target.id?group.querySelector<HTMLElement>(`[data-saved-id="${CSS.escape(target.id)}"]`):null;
    const anchor=item||group;
    anchor.focus({preventScroll:true});
    // scrollIntoView also scrolls the overflow-hidden app shell in split view.
    const pane=anchor.closest<HTMLElement>('.stage-canvas');
    if(pane){
      const offset=anchor.getBoundingClientRect().top-pane.getBoundingClientRect().top;
      const inset=item?Math.max(20,(pane.clientHeight-anchor.offsetHeight)/2):20;
      pane.scrollTop=!item&&target.kind==='playlist'?0:pane.scrollTop+offset-inset;
    }
    if(target.id&&!item)p.onNotice(tr('这条记录已不在列表中，可能已撤销或删除。', "This item may have been deleted or undone."));
  }
  useEffect(()=>{
    const target=p.savedTarget;
    if(!target||activeTab!=='saved'||!loadedSaved||fetching||lastJump.current===target)return;
    const frame=requestAnimationFrame(()=>{lastJump.current=target;revealSaved(target);});
    return()=>cancelAnimationFrame(frame);
  },[activeTab,p.savedTarget,loadedSaved,fetching]);

  async function run(work:()=>Promise<unknown>){
    if(working)return;
    setWorking(true);setError('');
    try{await work();}catch(e){setError(friendly((e as Error).message));}finally{setWorking(false);}
  }

  const libraryIds=new Set([...(p.payload.library_folders||[]).flatMap(folder=>folder.track_ids),...(p.payload.loose_track_ids||[])]);
  const validImported=Object.fromEntries(Object.entries(p.imported).filter(([,ids])=>ids.length&&ids.every(id=>libraryIds.has(id))));
  const scopeSet = new Set(p.payload.scope_ids);

  async function importPlaylist(playlist:NeteasePlaylist){
    let ids=validImported[String(playlist.id)]||[];
    if(!ids.length){
      const response=await p.bus.execute({
        type:'import.cloud',actor:'user',tier:'T2',targetKey:'library',
        summary:(isEnglish ? `Import “${playlist.name}”` : `导入《${playlist.name}》`),
        do:()=>musicApi.importPlaylist(playlist.id),
      });
      if('result' in response&&response.result){
        ids=response.result.tracks.map(t=>t.id);
        await p.onAddToLibrary(response.result.tracks,{folderId:`netease:${playlist.id}`,folderName:playlist.name,folderKind:'playlist',addToScope:true});
        p.onImported(String(playlist.id),ids);
        return;
      }
    }
    if(ids.length){
      await p.onChange(prev=>({scope_ids:[...new Set([...prev.scope_ids,...ids])]}),tr('导入歌单到曲目', "Import playlist tracks"));
    }
  }

  const lookup=new Map(p.tracks.map(t=>[t.id,t]));
  const restricted=new Set(p.scores?.restricted.map(r=>r.track_id));
  const scored=new Map(p.scores?.results.map(r=>[r.track_id,r]));
  const ranks=new Map(p.scores?.results.map((r,i)=>[r.track_id,i]));
  const list=p.payload.scope_ids.map(id=>lookup.get(id)).filter((t):t is Track=>!!t&&!restricted.has(t.id)&&(p.resultView==='all'||(p.resultView==='accepted'?!!scored.get(t.id)?.accepted:!!scored.get(t.id)?.included)));
  list.sort((a,b)=>sort==='title'?a.title.localeCompare(b.title,isEnglish?'en':'zh-CN'):(ranks.get(a.id)??1e9)-(ranks.get(b.id)??1e9));
  const positiveRefs=p.payload.criteria.positive_ids.map(id=>lookup.get(id)).filter((t):t is Track=>!!t&&!restricted.has(t.id));
  const running=!!p.job&&['queued','running'].includes(p.job.status);
  const scanning=running||!!p.screening||!!p.analysisPending;
  const scanDone=p.job?.progress??0;
  const scanTotal=p.job?.total||p.payload.scope_ids.length||1;
  const allScoredResults=p.scores?.results||[];
  const visibleScoredResults=p.resultView==='all'
    ? allScoredResults
    : list.map(t=>scored.get(t.id)).filter((r):r is Scored=>!!r);
  const unscoredCount=p.resultView==='all'?list.filter(t=>!scored.has(t.id)).length:0;
  const fallbackCutoff=p.scores?.cutoff_score??p.payload.cutoff_score;
  const fallbackMargin=p.scores?.borderline_margin??5;
  const livePreviewCutoff=previewCutoff!==null&&p.resultView==='all'
    ? computeEffectiveCutoff(allScoredResults,previewCutoff,fallbackCutoff,fallbackMargin)
    : undefined;
  const candidateIncluded=previewCutoff!==null&&p.resultView==='all'
    ? allScoredResults.filter((r,idx)=>!p.payload.overrides.excluded_ids.includes(r.track_id)&&(idx<previewCutoff||p.payload.overrides.pinned_ids.includes(r.track_id))).length
    : allScoredResults.filter(r=>r.included).length;
  const selected=candidateIncluded;
  const totalDisplayCount=list.length;
  const includedDuration=allScoredResults.filter((r,idx)=>previewCutoff!==null&&p.resultView==='all'
    ? !p.payload.overrides.excluded_ids.includes(r.track_id)&&(idx<previewCutoff||p.payload.overrides.pinned_ids.includes(r.track_id))
    : r.included).reduce((sum,r)=>sum+(lookup.get(r.track_id)?.duration||0),0);
  const hasResults=allScoredResults.length>0;
  const tierCounts=visibleScoredResults.reduce(
        (acc,item)=>{
          const overrideState=p.payload.overrides.excluded_ids.includes(item.track_id)
            ?'excluded'
            :p.payload.overrides.pinned_ids.includes(item.track_id)
              ?'pinned'
              :'none';
          const tier=livePreviewCutoff!==undefined
            ? classifyTier(item.score,livePreviewCutoff,overrideState,fallbackMargin)
            : (overrideState==='pinned'
              ?'recommended'
              :overrideState==='excluded'
                ?'excluded'
                :item.tier||classifyTier(item.score,fallbackCutoff,overrideState,fallbackMargin));
          acc[tier]+=1;
          return acc;
        },
        {recommended:0,borderline:0,excluded:0},
      );
  const hasTierSummary=visibleScoredResults.length>0||(p.resultView==='all'&&unscoredCount>0&&hasResults);
  const showJobBanner=Boolean(
    p.job
    &&['failed','cancelled','interrupted','outdated'].includes(p.job.status)
    &&dismissedJobId!==p.job.id
    &&!(p.job.status==='cancelled'&&!p.hasPendingAnalysis)
  );
  useEffect(()=>{if(selected>0)setEmptySaveNotice(false);},[selected]);
  useEffect(()=>{
    if(p.request==='save'&&activeTab==='results'&&!scanning&&!p.loading){
      p.onRequestHandled();
      if(selected>0)setQuickSaveOpen(true);
      else setEmptySaveNotice(true);
    }else if((p.request==='reuse'||p.request==='favorites')&&activeTab==='library'){
      p.onRequestHandled();
      setReuseRequest({favoritesOnly:p.request==='favorites'});
    }
  },[p.request,activeTab,scanning,p.loading,selected,p.onRequestHandled]);
  const hasFeeling = p.payload.criteria.positive_ids.length>0||p.payload.criteria.negative_ids.length>0||[p.payload.criteria.model_prompt||'',p.payload.criteria.description,p.payload.criteria.style,p.payload.criteria.mood,p.payload.criteria.energy,p.payload.criteria.rhythm,p.payload.criteria.vocals,p.payload.criteria.melody].some(value=>value.trim())||Object.values(p.payload.axes).some(Boolean);
  const layerSummary = formatActiveLayerSummary(p.payload.criteria, p.payload.axes, p.scores?.results[0]?.components);
  const {themes:atmosphereThemes,themeId:atmosphereThemeId}=useAtmosphere();
  const activeThemePreset=getThemePreset(atmosphereThemeId,atmosphereThemes);
  const directTemplateActive=Boolean(p.templateDirectMode&&activeThemePreset.has_preset);

  const steps = [
    {id: 'library' as const, num: 1, label: TAB_LABELS.scope, count: (isEnglish ? `${p.payload.scope_ids.length} tracks` : `${p.payload.scope_ids.length} 首`), done: p.payload.scope_ids.length > 0},
    {id: 'taste' as const, num: 2, label: TAB_LABELS.taste, count: '', done: hasFeeling},
    {id: 'results' as const, num: 3, label: TAB_LABELS.results, count: scanning ? tr('分析中', "Analyzing") : hasResults ? (isEnglish ? `${selected} tracks` : `${selected} 首`) : '', done: !scanning && selected > 0},
  ];

  return <section className="studio-main v2-workspace" aria-label={tr("音乐工作台", "Music workspace")} data-view={activeTab}>
    {activeTab !== 'saved' ? (
      <nav className="workflow-stepper" aria-label={tr("选歌步骤", "Playlist steps")}>
        {steps.map((step, index) => {
          const isCurrent = activeTab === step.id;
          const isSkipped = step.id === 'taste' && directTemplateActive;
          return <span key={step.id} style={{display:'contents'}}>
            {index > 0 && <span className="workflow-step-sep" aria-hidden="true">/</span>}
            <button
              type="button"
              className="workflow-step"
              aria-current={isCurrent ? 'step' : undefined}
              data-done={(step.done || isSkipped) || undefined}
              data-skipped={isSkipped ? 'true' : undefined}
              onClick={() => p.onTabChange(step.id === 'library' ? 'scope' : step.id)}
            >
              <span className="workflow-step-dot" aria-hidden="true">
                {(step.done || isSkipped) && !isCurrent ? <Check size={13}/> : step.num}
              </span>
              <span>{step.label}</span>
              {isSkipped && <span className="workflow-step-skip-tag">{tr("直出时套用", "Quick mode preset")}</span>}
              {step.count && <span className="workflow-step-count">({step.count})</span>}
            </button>
          </span>;
        })}
        {p.onSelectBand && p.onToggleAutoAtmosphere && (
          <div className="workflow-stepper-tools">
            {activeThemePreset.has_preset && p.onToggleTemplateDirectMode && (
              <ThemeDirectSwitch
                themeName={activeThemePreset.name}
                checked={Boolean(p.templateDirectMode)}
                entityId="workspace-theme-direct-toggle"
                onToggle={p.onToggleTemplateDirectMode}
              />
            )}
            <ThemeSwitcher
              placement="workspace"
              onSelectTheme={p.onSelectBand}
              onApplyThemePreset={p.onApplyThemePreset}
              onOpenThemeSong={p.onOpenThemeSong}
              onOpenCreateTheme={p.onOpenCreateTheme}
              onOpenEditTheme={p.onOpenEditTheme}
              onDeleteTheme={p.onDeleteTheme}
              onToggleAutoAtmosphere={p.onToggleAutoAtmosphere}
              onNotice={p.onNotice}
            />
          </div>
        )}
      </nav>
    ) : (
      <header className="v2-view-heading saved-heading">
        <h1>{tr("歌单与配方", "Playlists & recipes")}</h1>
        {loadedSaved&&!fetching&&<nav aria-label={tr("跳到已保存内容", "Jump to saved items")}>
          <button onClick={p.onOpenPlaylists}>{tr("歌单", "Playlist")} {playlists.length}</button>
          <button onClick={p.onOpenRecipes}>{tr("配方", "Recipe")} {standards.length}</button>
        </nav>}
      </header>
    )}

    {p.takeover&&<div className="takeover-card"><span>{tr("你接管了操作，助手已暂停", "You took over. The assistant is paused.")}</span><Button variant="secondary" onClick={p.onResume}>{tr("让它继续", "Resume")}</Button><Button variant="ghost" onClick={p.onKeep}>{tr("放弃剩余步骤", "Cancel remaining steps")}</Button></div>}

    {activeTab==='library'&&<div className="tracks-unified">
      <section className="tracks-import-zone" aria-label={tr("导入音乐来源", "Music sources")}>
        <div className="tracks-import-header">
          <h2>{tr("导入音乐", "Import music")}</h2>
          <div className="row-actions">
            <Button variant="secondary" onClick={p.onImport}>{tr("导入本地音乐", "Import local music")}</Button>
            <Button variant="secondary" onClick={()=>setReuseRequest({favoritesOnly:false})}>{tr("已有曲库", "Existing library")}</Button>
          </div>
        </div>
        <section className="v2-cloud">
          <header>
            <h3>{tr("网易云", "NetEase")}</h3>
            {p.connected===true&&<Button variant="secondary" disabled={working} onClick={()=>void run(async()=>{
              const result=await musicApi.importLikes();
              await p.onAddToLibrary(result.tracks,{folderId:'netease:likes',folderName:tr('我喜欢的音乐', "Liked music"),folderKind:'likes',addToScope:true});
              p.onImported('likes',result.tracks.map(t=>t.id));
            })}>{tr("导入喜欢", "Import likes")}</Button>}
          </header>
          {p.connected===true?<>
            {fetching&&<p role="status">{tr("读取中…", "Loading…")}</p>}
            <PlaylistPreviewList playlists={cloudLists} onImport={importPlaylist} imported={validImported} scopeIds={scopeSet} tracks={p.tracks}/>
          </>:<Button variant="secondary" onClick={p.onOpenSettings}>{tr("连接网易云", "Connect NetEase")}</Button>}
          <details className="cloud-search">
            <summary>{tr("搜索单曲", "Search tracks")}</summary>
            <form onSubmit={event=>{event.preventDefault();void run(async()=>setSongs((await musicApi.search(cloudQuery)).songs));}}>
              <input aria-label={tr("搜索歌曲或歌手", "Search tracks or artists")} value={cloudQuery} onChange={event=>setCloudQuery(event.target.value)} placeholder={tr("歌曲或歌手", "Track or artist")}/>
              <Button variant="secondary" type="submit" disabled={working||!cloudQuery.trim()}>{tr("搜索", "Search")}</Button>
            </form>
            {songs?.map(song=><div className="preview-song" key={song.platform_id}>
              {song.cover&&<img src={song.cover} alt="" width={32} height={32}/>}
              <strong>{song.title}</strong>
              <span>{song.artist}</span>
              <Button variant="secondary" disabled={working} onClick={()=>void run(async()=>{
                const result=await musicApi.importSongs([song.platform_id]);
                await p.onAddToLibrary(result.tracks,{addToScope:true});
              })}>{tr("导入", "Import")}</Button>
            </div>)}
          </details>
        </section>
      </section>

      <ScopeSection p={p} activeThemePreset={activeThemePreset} directTemplateActive={directTemplateActive}/>
      <SessionLibraryOrganizer p={p} reuseRequest={reuseRequest}/>
    </div>}

    {activeTab==='taste'&&<ConditionBar
      payload={p.payload}
      tracks={p.tracks}
      scores={p.scores}
      highlight={p.highlight}
      busy={p.adjusting}
      onChange={p.onChange}
      bus={p.bus}
      onNotice={p.onNotice}
      onOpenRecipes={p.onOpenRecipes}
      onSaved={p.onRecipeSaved}
      onScreen={p.onScreen}
      onUseAllAndScreen={p.onUseAllAndScreen}
      onImport={p.onImport}
      onGoTracks={()=>p.onTabChange('library')}
      screening={p.screening||running}
      hasPendingAnalysis={p.hasPendingAnalysis}
      onCalibrate={p.onCalibrate}
      onSaveCustomTheme={p.onOpenCreateTheme}
      activeThemePreset={activeThemePreset}
      onSaveActiveThemeCriteria={p.onSaveActiveThemeCriteria}
      onResetActiveThemeCriteria={p.onResetThemeCriteria?(theme=>p.onResetThemeCriteria!(theme,{applyToSession:true})):undefined}
      connected={p.connected}
      onRefreshTracks={p.onRefreshTracks}
    />}

    {activeTab==='results'&&<section data-entity-id="workspace">
      <div className="v2-results-toolbar" data-entity-id="playlist-actions">
        <div className="results-summary-group">
          <span className="results-count">{scanning ? (p.analysisPending&&!running?tr('正在更新分析结果…', "Updating results…"):(isEnglish ? `Analyzing full tracks ${scanDone}/${scanTotal}` : `正在全曲逐段分析 ${scanDone}/${scanTotal}`)) : (isEnglish ? `${selected} of ${totalDisplayCount} selected${selected > 0 && includedDuration > 0 ? (isEnglish ? ` · about ${formatMinutes(includedDuration)} min` : ` · 约 ${formatMinutes(includedDuration)} 分钟`) : ''}` : `入选 ${selected} 首 · 共 ${totalDisplayCount} 首${selected > 0 && includedDuration > 0 ? (isEnglish ? ` · about ${formatMinutes(includedDuration)} min` : ` · 约 ${formatMinutes(includedDuration)} 分钟`) : ''}`)}</span>
          {!scanning&&hasTierSummary&&(
            <span className="results-tier-summary" aria-label={tr("三档归类统计", "Match groups")}>
              <span className="results-tier-item" data-tier="recommended">{tr("推荐入选", "Recommended")} {tierCounts.recommended}</span>
              <span className="results-tier-sep" aria-hidden="true">·</span>
              <span className="results-tier-item" data-tier="borderline">{tr("边缘待选", "Borderline")} {tierCounts.borderline}</span>
              <span className="results-tier-sep" aria-hidden="true">·</span>
              <span className="results-tier-item" data-tier="excluded">{tr("暂不推荐", "Not recommended")} {tierCounts.excluded}</span>
              {unscoredCount>0&&<>
                <span className="results-tier-sep" aria-hidden="true">·</span>
                <span className="results-tier-item is-unscored">{tr("未分析", "Not analyzed")} {unscoredCount}</span>
              </>}
            </span>
          )}
        </div>
        <div className="row-actions">
          <Button variant="secondary" onClick={()=>setSort(sort==='score'?'title':'score')}>{sort==='score'?tr('按歌名', "By title"):tr('按契合度', "By match")}</Button>
          {p.onOpenCreateTheme&&<Button variant="secondary" disabled={p.loading||p.adjusting||scanning} onClick={p.onOpenCreateTheme}>{tr("存为主题", "Save as theme")}</Button>}
          <Button variant="primary" disabled={p.loading||p.adjusting||scanning} onClick={()=>{if(!selected){setEmptySaveNotice(true);return;}setEmptySaveNotice(false);setQuickSaveOpen(true);}}>{tr("保存为歌单", "Save as playlist")}</Button>
          <Button variant="cloud-write" disabled={p.loading||p.adjusting||scanning} onClick={()=>{if(!selected){setEmptySaveNotice(true);return;}setEmptySaveNotice(false);p.onSave('cloud');}}><Cloud size={14} className="cloud-write-icon" aria-hidden="true"/>{tr("发布", "Publish")}</Button>
        </div>
      </div>
      {emptySaveNotice&&!selected&&<p className="results-inline-notice" role="status">{tr("当前还没有入选歌曲，拖动入选线或固定要留下的歌", "No tracks selected. Move the cutoff or pin tracks to keep them.")}</p>}
      {!scanning&&hasResults&&<p className="layer-status-readout results-layer-readout" data-layer-mode={layerSummary.mode}>{layerSummary.text}</p>}
      {running&&(()=>{
        const phaseLabel=p.job?.message?friendly(p.job.message):tr('全曲逐段分析中', "Analyzing full tracks");
        return <div className="v2-job v4-job-status" role="status">
          <span className="v4-job-status-text"><AgentNoteGlyph state="thinking"/><span>{phaseLabel}</span><span>{scanDone} / {scanTotal}</span></span>
          <progress aria-label={tr("聆听分析进度", "Analysis progress")} value={scanDone} max={Math.max(1,scanTotal)}/>
          <Button variant="secondary" onClick={p.onCancel}>{tr("停止", "Stop")}</Button>
        </div>;
      })()}
      {showJobBanner&&p.job&&<StateRegion state="error" message={friendly(p.job.message)||tr('分析未完成', "Analysis incomplete")} onRetry={p.onAnalyze} onDismiss={()=>setDismissedJobId(p.job!.id)}/>}
      <StateRegion state={p.error?'error':p.loading?'loading':!list.length&&!positiveRefs.length?'empty':'default'} message={p.error||(p.loading?tr('整理中…', "Organizing…"):!list.length&&!positiveRefs.length?tr('暂无结果', "No results yet"):undefined)} onRetry={p.onRetry}>
        {p.resultView!=='all'&&<Button variant="secondary" onClick={p.onShowAll}>{tr("全部歌曲", "All tracks")}</Button>}
        <TrackList key={p.resultView} tracks={list} allTracks={p.tracks} scores={p.scores} payload={p.payload} highlight={p.highlight} sort={sort} busy={p.adjusting||!!p.screening} hideCutoff={p.resultView!=='all'} onPreviewCutoff={handlePreviewCutoff} screened={hasResults||scanning} scanning={scanning} hasFeeling={hasFeeling} positiveRefs={positiveRefs} canUndo={p.canUndo} onUndo={p.onUndo} onRelaxTaste={()=>p.onTabChange('taste')} onRemove={id=>void run(()=>p.onChange(prev=>({scope_ids:prev.scope_ids.filter(value=>value!==id)}),tr('移出范围', "Remove from selection")))} onOverride={p.onOverride} onReference={p.onReference} onCutoff={p.onCutoff}/>
      </StateRegion>
      {!!p.scores?.restricted.length&&<details className="restricted">
        <summary>{tr("暂不可用", "Unavailable")} {p.scores.restricted.length}</summary>
        <PagedTracks label={tr("暂不可用歌曲", "Unavailable tracks")} items={p.scores.restricted} resetKey={p.job?.id||''}>
          {page=>page.map(track=><div className="restricted-row" key={track.track_id}>
            <strong>{track.title}</strong><p>{friendly(track.message)}</p>
            <Button variant="secondary" disabled={!track.can_match_local} onClick={()=>p.onMatch(track.track_id)}>{tr("匹配本地", "Find local copy")}</Button>
          </div>)}
        </PagedTracks>
      </details>}
    </section>}

    {activeTab==='saved'&&<div className="v2-saved" ref={savedList}>
      {!loadedSaved||fetching?(error?null:<StateRegion state="loading" message={tr("读取中…", "Loading…")}/>):<>
        <section data-saved-kind="playlist" tabIndex={-1} aria-label={tr("成品歌单", "Playlists")}>
          <h2>{tr("成品歌单", "Playlists")}</h2>
          {!playlists.length&&<div className="saved-empty"><p className="muted">{tr("暂无歌单。在筛选结果中选择「保存为歌单」，就能在这里再次打开。", "No playlists yet. Choose Save as playlist in Results to reopen one here.")}</p>
            <Button variant="secondary" onClick={()=>p.onTabChange(hasResults?'results':'library')}>{hasResults?tr('查看筛选结果', "View results"):tr('去选择歌曲', "Select tracks")}</Button></div>}
          <SavedRows label={tr("成品歌单", "Playlists")} items={playlists} target={p.savedTarget?.kind==='playlist'?p.savedTarget:undefined}>{playlist=>{
            const menuOpen=savedMenuId===playlist.id;
            return <article className={`saved-card${menuOpen?' has-open-menu':''}`} key={playlist.id} data-saved-id={playlist.id} tabIndex={-1} aria-label={playlist.name}>
              <div><h3>{playlist.name}</h3><span>{playlist.track_ids.length} {tr("首", "tracks")}</span></div>
              <div className="row-actions">
                <Button variant="secondary" onClick={()=>p.onSelectPlaylist(playlist)}>{tr("打开", "Open")}</Button>
                {playlist.status!=='published'&&<Button variant="cloud-write" onClick={()=>p.onPublishPlaylist(playlist)}><Cloud size={14} className="cloud-write-icon" aria-hidden="true"/>{tr("发布", "Publish")}</Button>}
                <div className="row-more-wrap">
                  <Button variant="icon" className="row-more-trigger" aria-label={(isEnglish ? `More options for “${playlist.name}”` : `《${playlist.name}》更多操作`)} aria-expanded={menuOpen} aria-haspopup="menu" title={tr("更多操作", "More options")} onClick={()=>setSavedMenuId(menuOpen?null:playlist.id)}><MoreHorizontal size={16} aria-hidden="true"/></Button>
                  {menuOpen&&<div className="row-more-menu" role="menu" aria-label={(isEnglish ? `More options for “${playlist.name}”` : `《${playlist.name}》更多操作`)}>
                    <a role="menuitem" href={`/api/playlists/${encodeURIComponent(playlist.id)}/export`} onClick={()=>setSavedMenuId(null)}>
                      <Download size={14} aria-hidden="true"/>
                      <span>{tr("导出", "Export")}</span>
                    </a>
                    <button type="button" role="menuitem" className="is-danger" onClick={()=>{setSavedMenuId(null);setConfirmation({kind:'playlists',id:playlist.id,name:playlist.name});}}>
                      <Trash2 size={14} aria-hidden="true"/>
                      <span>{tr("删除", "Delete")}</span>
                    </button>
                  </div>}
                </div>
              </div>
            </article>;
          }}</SavedRows>
        </section>
        <section data-saved-kind="recipe" tabIndex={-1} aria-label={tr("听感配方", "Recipes")}>
          <h2>{tr("听感配方", "Recipes")}</h2>
          {!standards.length&&<div className="saved-empty"><p className="muted">{tr("暂无配方。在筛选条件中选择「保存配方」，下次可以用同样的条件筛选其他歌曲。", "No recipes yet. Choose Save recipe in Filters to reuse these settings on other tracks.")}</p>
            <Button variant="secondary" onClick={()=>p.onTabChange('taste')}>{tr("去设置条件", "Open filters")}</Button></div>}
          <SavedRows label={tr("听感配方", "Recipes")} items={standards} target={p.savedTarget?.kind==='recipe'?p.savedTarget:undefined}>{standard=><article className="saved-card" key={standard.id} data-saved-id={standard.id} tabIndex={-1} aria-label={standard.name}>
            <div><h3>{standard.name}</h3>
              <span>{presetDescription(standard.payload.description)||tr('筛选条件', "Filters")} {tr("· 正向参考", "· Positive")} {standard.payload.positive_ids.length} {tr("首 · 避开", "· Avoid")} {standard.payload.negative_ids.length} {tr("首", "tracks")}</span></div>
            <div className="row-actions">
              <Button variant="secondary" onClick={()=>p.onSelectStandard(standard)}>{tr("应用", "Apply")}</Button>
              <Button variant="ghost" onClick={()=>setConfirmation({kind:'criteria',id:standard.id,name:standard.name})}>{tr("删除", "Delete")}</Button>
            </div>
          </article>}</SavedRows>
        </section>
      </>}
    </div>}

    {error&&<StateRegion state="error" message={error} onRetry={()=>setReload(n=>n+1)}/>}
    <ConfirmDialog open={!!confirmation} title={tr("删除本地记录？", "Delete local record?")} description={confirmation?.name||''} confirmLabel={tr("删除", "Delete")} variant="danger" onClose={()=>setConfirmation(null)} onConfirm={async()=>{
      if(!confirmation)return;
      const item=confirmation;
      await p.bus.execute({type:'local.delete',actor:'user',tier:'T3',summary:tr('删除本地记录', "Delete local record"),do:()=>api(`/${item.kind}/${encodeURIComponent(item.id)}`,undefined,'DELETE')});
      window.dispatchEvent(new CustomEvent('library-item-deleted',{detail:{resource_type:item.kind==='playlists'?'playlist':'criteria',resource_id:item.id}}));
      setReload(n=>n+1);
    }}/>
    <QuickSaveDialog
      open={quickSaveOpen}
      payload={p.payload}
      tracks={p.tracks}
      scores={p.scores}
      bus={p.bus}
      onClose={()=>setQuickSaveOpen(false)}
      onSaved={saved=>p.onLocalSaved?.(saved)}
    />
  </section>;
}

function ScopeSection({p,activeThemePreset,directTemplateActive}:{p:StudioViewProps;activeThemePreset:ThemePreset;directTemplateActive:boolean}) {
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState<'all'|'selected'>('all');
  const [error,setError]=useState('');
  const [selection,setSelection]=useState(p.payload.scope_ids);
  const [initialSelection]=useState(()=>new Set(p.payload.scope_ids));
  const [emptyScopeNotice,setEmptyScopeNotice]=useState(false);

  useEffect(()=>setSelection(p.payload.scope_ids),[p.payload.scope_ids]);
  useEffect(()=>{if(selection.length>0)setEmptyScopeNotice(false);},[selection.length]);

  const selected=new Set(selection);
  const folders=p.payload.library_folders||[];
  const matched=p.tracks.filter(t=>(t.title+' '+t.artist).toLowerCase().includes(query.trim().toLowerCase()));
  // Keep initially selected songs first, but never move a checked row to a
  // different page while the user is working through the catalogue.
  const first=matched.length>TRACK_PAGE_SIZE?initialSelection:selected;
  const tracks=filter==='selected'
    ?matched.filter(t=>selected.has(t.id))
    :[...matched.filter(t=>first.has(t.id)),...matched.filter(t=>!first.has(t.id))];
  const cachedCount = p.tracks.filter(t=>selected.has(t.id)&&t.analysis).length;
  const running=!!p.job&&['queued','running'].includes(p.job.status);
  const directRunning=!!p.screening||!!p.templateDirectBusy||running;
  const busy = p.adjusting || directRunning;

  async function set(ids:string[],include:boolean){
    setSelection(previous=>include?[...new Set([...previous,...ids])]:previous.filter(id=>!ids.includes(id)));
    try{
      await p.onChange(prev=>({
        scope_ids:include?[...new Set([...prev.scope_ids,...ids])]:prev.scope_ids.filter(id=>!ids.includes(id)),
      }),tr('调整筛选范围', "Edit selection"));
    }catch(e){
      setSelection(p.payload.scope_ids);
      setError((e as Error).message);
    }
  }

  function handleDirectScreen() {
    if (!selected.size) {
      setEmptyScopeNotice(true);
      return;
    }
    setEmptyScopeNotice(false);
    void p.onScreen(p.payload.criteria.description).catch(e=>setError(friendly((e as Error).message)));
  }

  function handleTemplateDirectScreen() {
    if (!selected.size) {
      setEmptyScopeNotice(true);
      return;
    }
    setEmptyScopeNotice(false);
    if (p.onApplyThemeAndScreen) {
      void p.onApplyThemeAndScreen(activeThemePreset, false).catch(e=>setError(friendly((e as Error).message)));
    }
  }

  return <section className="scope-view" data-entity-id="scope" id="scope-section">
    <div className="scope-toolbar">
      <div className="scope-toolbar-meta">
        <span>{tr("当前范围：已选", "Selected")} {selected.size} {tr("首 · 已缓存", "· Cached")} {cachedCount} {tr("首", "tracks")}</span>
        <SegmentedControl label={tr("范围曲目筛选", "Filter tracks")} value={filter} options={[{value:'all',label:tr('全部', "All")},{value:'selected',label:(isEnglish ? `Selected (${selected.size})` : `已选 (${selected.size})`)}]} onChange={setFilter}/>
      </div>
      <div className="row-actions">
        <Button variant="secondary" disabled={p.adjusting||!matched.length} onClick={()=>void set(matched.map(t=>t.id),true)}>{tr("全选", "Select all")}</Button>
        <Button variant="ghost" disabled={p.adjusting||!selected.size} onClick={()=>void set(p.payload.scope_ids,false)}>{tr("清空", "Clear")}</Button>
      </div>
    </div>
    <input aria-label={tr("搜索范围歌曲", "Search selection")} placeholder={tr("搜索曲库", "Search library")} value={query} onChange={event=>setQuery(event.target.value)}/>
    {folders.length>0&&<div className="scope-folders">
      {folders.map(folder=><FolderCheckbox
        key={folder.id}
        folder={folder}
        selected={selected}
        disabled={p.adjusting}
        onToggle={checked=>void set(folder.track_ids,checked)}
      />)}
    </div>}
    <PagedTracks label={tr("选择歌曲", "Select tracks")} items={tracks} resetKey={filter+query}>
    {page=><div className="scope-tracks">
      {page.length?page.map(track=><div className="scope-track" key={track.id} data-track-id={track.id}>
        <input type="checkbox" aria-label={(isEnglish ? `Select “${track.title}”` : `选择范围《${track.title}》`)} disabled={p.adjusting} checked={selected.has(track.id)} onChange={event=>void set([track.id],event.target.checked)}/>
        <button className="compact-track-play" aria-description={tr("播放", "Play")} onClick={()=>void playTrack(track,{startSeconds:0})}>
          {track.cover?<img src={coverUrl(track)} alt="" width={36} height={36}/>:<Music2 size={20}/>}
          <span><strong>{track.title}</strong><small>{track.artist||tr('本地音乐', "Local music")}</small></span>
        </button>
        <TrackStatusTag track={track}/>
      </div>):<p className="scope-empty muted">{query.trim()?tr('没有匹配的曲目', "No matching tracks"):filter==='selected'?tr('暂无已选歌曲，可切换到「全部」勾选或从上方导入。', "No tracks selected. Switch to All or import music above."):tr('曲库还是空的，先导入本地音乐或连接网易云。', "Your library is empty. Import local music or connect NetEase.")}</p>}
    </div>}
    </PagedTracks>
    {error&&<p role="alert">{error}</p>}
    {emptyScopeNotice && !selected.size && <div className="empty-scope-banner" role="status">
      {p.tracks.length > 0 ? <>
        <span className="empty-scope-banner-copy">{tr("还没有选择要筛选的歌曲", "Select tracks to filter.")}</span>
        <div className="row-actions">
          {directTemplateActive ? (
            <Button variant="primary" disabled={busy} onClick={()=>{setEmptyScopeNotice(false);void p.onApplyThemeAndScreen?.(activeThemePreset,true).catch(e=>setError(friendly((e as Error).message)));}}>{tr("使用全部曲库 (", "Use entire library (")}{p.tracks.length} {tr("首) 按「", "tracks) with “")}{activeThemePreset.name}{tr("」直接出歌", "”")}</Button>
          ) : (
            <Button variant="primary" disabled={busy} onClick={()=>{setEmptyScopeNotice(false);void p.onUseAllAndScreen(p.payload.criteria.description).catch(e=>setError(friendly((e as Error).message)));}}>{tr("使用全部曲库 (", "Use entire library (")}{p.tracks.length} {tr("首) 并开始", "tracks) and start")}</Button>
          )}
          <Button variant="secondary" onClick={p.onImport}>{tr("去导入", "Import music")}</Button>
        </div>
      </> : <>
        <span className="empty-scope-banner-copy">{tr("曲库还是空的，先导入几首歌", "Import a few tracks to get started.")}</span>
        <div className="row-actions">
          <Button variant="primary" onClick={p.onImport}>{tr("导入本地音乐", "Import local music")}</Button>
          <Button variant="secondary" onClick={p.onOpenSettings}>{tr("连接网易云", "Connect NetEase")}</Button>
        </div>
      </>}
    </div>}
    <footer className="scope-footer">
      {directTemplateActive ? <>
        <Button variant="secondary" onClick={()=>p.onTabChange('taste')}>{tr("查看筛选条件", "Review filters")}</Button>
        <Button variant="primary" disabled={busy} onClick={handleTemplateDirectScreen}>{directRunning?(isEnglish ? `Filtering with “${activeThemePreset.name}”…` : `正在按「${activeThemePreset.name}」出歌…`):(isEnglish ? `Use “${activeThemePreset.name}” now` : `按「${activeThemePreset.name}」直接出歌`)}</Button>
      </> : <>
        <Button variant="secondary" disabled={busy} onClick={handleDirectScreen}>{p.screening||running?tr('筛选中…', "Filtering…"):tr('直接筛选', "Filter now")}</Button>
        <Button variant="primary" onClick={()=>p.onTabChange('taste')}>{tr("下一步：筛选条件", "Next · Filters")}</Button>
      </>}
    </footer>
  </section>;
}

function SessionLibraryOrganizer({p,reuseRequest}:{p:StudioViewProps;reuseRequest:{favoritesOnly:boolean}}) {
  const favorites=useContext(Favorites);
  const [favoritesOnly,setFavoritesOnly]=useState(false);
  const id=useId(),dialog=useRef<HTMLDialogElement>(null),busyRef=useRef(false),lastReuse=useRef(reuseRequest);
  const [query,setQuery]=useState(''),[expanded,setExpanded]=useState<string[]>([]),[batch,setBatch]=useState(false),[checked,setChecked]=useState<string[]>([]);
  const [editing,setEditing]=useState<string|null>(null),[name,setName]=useState(''),[clear,setClear]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [modal,setModal]=useState<'reuse'|'move'|null>(null),[reuseQuery,setReuseQuery]=useState(''),[reuseIds,setReuseIds]=useState<string[]>([]),[moving,setMoving]=useState<string[]>([]),[target,setTarget]=useState(''),[newName,setNewName]=useState('');
  const folders=p.payload.library_folders||[],filed=new Set(folders.flatMap(f=>f.track_ids)),libraryIds=[...new Set([...filed,...(p.payload.loose_track_ids||[])])],scope=new Set(libraryIds);
  const loose=[...new Set([...(p.payload.loose_track_ids||[])])].filter(id=>scope.has(id));
  const lookup=new Map(p.tracks.map(t=>[t.id,t])),ids=libraryIds.filter(id=>lookup.has(id)),members=ids.map(id=>lookup.get(id)!);
  const view=p.payload.library_view||'folders',term=query.trim().toLocaleLowerCase(),matches=(t:Track,q=term)=>(t.title+' '+t.artist).toLocaleLowerCase().includes(q);
  const selected=checked.filter(id=>scope.has(id)&&lookup.has(id));
  const reuseTracks=modal==='reuse'?p.tracks.filter(t=>(!favoritesOnly||favorites?.ids.has(t.id))&&matches(t,reuseQuery.trim().toLocaleLowerCase())):[];
  const restrictedIds=new Set(p.scores?.restricted.map(row=>row.track_id));
  const selectableIds=new Set(reuseTracks.filter(t=>!restrictedIds.has(t.id)&&!(/试听片段|仅试听|无播放权|VIP|版权|地区限制|未授权|preview only|preview clip|copyright|regional restriction|not licensed|playback rights|not authorized/i.test(t.error||''))&&(t.source==='netease'||t.playable)).map(t=>t.id));
  const reuseSelection=new Set(reuseIds);
  const allReuseChecked=selectableIds.size>0&&Array.from(selectableIds).every(id=>reuseSelection.has(id));

  useEffect(()=>{const element=dialog.current!;if(modal&&!element.open)element.showModal();else if(!modal&&element.open)element.close();},[modal]);
  useEffect(()=>{if(lastReuse.current!==reuseRequest){lastReuse.current=reuseRequest;openReuse();}},[reuseRequest]);

  async function run(work:()=>Promise<unknown>){if(busyRef.current)return;busyRef.current=true;setBusy(true);setError('');try{await work();}catch{setError(tr('暂时没能保存调整，请重试。', "Couldn’t save changes. Try again."));}finally{busyRef.current=false;setBusy(false);}}
  const blocked=busy||p.adjusting;
  const toggle=(items:string[],value:string)=>items.includes(value)?items.filter(id=>id!==value):[...items,value];
  function openMove(trackIds:string[]){setMoving(trackIds);setTarget(folders[0]?.id||'new');setNewName('');setModal('move');}
  function openReuse(){setFavoritesOnly(reuseRequest.favoritesOnly);setReuseQuery('');setReuseIds([]);setTarget('');setNewName('');setError('');setModal('reuse');}
  async function saveFolder(){const clean=name.trim();if(!clean)return;const next=editing==='new'?[{id:crypto.randomUUID(),name:clean,kind:'custom' as const,track_ids:[]},...folders]:folders.map(f=>f.id===editing?{...f,name:clean}:f);await p.onUpdateFolders(next,loose);setEditing(null);setName('');}
  async function submitModal(){
    if(modal==='reuse'){const folder=folders.find(f=>f.id===target);await p.onAddToLibrary(p.tracks.filter(t=>reuseSelection.has(t.id)),target==='new'?{folderName:newName.trim(),folderKind:'custom',addToScope:true}:folder?{folderId:folder.id,folderName:folder.name,folderKind:folder.kind,addToScope:true}:{addToScope:true});}
    else {const chosen=new Set(moving),folderId=target==='new'?crypto.randomUUID():target;let next=folders.map(f=>({...f,track_ids:f.track_ids.filter(id=>!chosen.has(id))}));if(target==='new')next=[{id:folderId,name:newName.trim(),kind:'custom',track_ids:[]},...next];next=next.map(f=>f.id===folderId?{...f,track_ids:[...new Set([...f.track_ids,...moving])]}:f);await p.onUpdateFolders(next,loose.filter(id=>!chosen.has(id)));setChecked([]);}
    setModal(null);
  }
  function row(track:Track,folderId?:string){
    const checkId=`${id}-check-${folderId||'flat'}-${track.id}`;
    return <div className="library-track session-library-track" key={track.id} data-track-id={track.id} onClick={event=>{if(!(event.target as HTMLElement).closest('button,input,a,label'))void playTrack(track,{startSeconds:0});}}>
      {batch&&<div className="library-check"><input id={checkId} type="checkbox" disabled={blocked} checked={selected.includes(track.id)} onChange={()=>setChecked(items=>toggle(items,track.id))}/><label htmlFor={checkId} className="sr-only">{isEnglish ? `Select “${track.title}”` : `选择《${track.title}》`}</label></div>}
      {track.cover?<img className="cover" src={coverUrl(track)} alt="" loading="lazy"/>:<span className="cover"><Music2 aria-hidden="true"/></span>}
      <button className="library-track-title compact-track-play" aria-description={tr("播放", "Play")} onClick={()=>void playTrack(track,{startSeconds:0})}><span><strong>{track.title}</strong><small>{track.artist||tr('本地音乐', "Local music")}</small></span></button>
      <TrackStatusTag track={track}/>
      <div className="library-track-actions">
        {!folderId&&<Button variant="icon" disabled={blocked} aria-label={(isEnglish ? `Move “${track.title}” to folder` : `归入文件夹：《${track.title}》`)} onClick={()=>openMove([track.id])}><FolderInput size={16} aria-hidden="true"/></Button>}
        <Button variant="icon" disabled={blocked} aria-label={(isEnglish ? `Remove from “${track.title}”` : `移出《${track.title}》`)} onClick={()=>void run(()=>p.onRemoveTracksFromSession([track.id]))}><X size={16} aria-hidden="true"/></Button>
      </div>
    </div>;
  }

  return <>
    <details className="tracks-folder-manage" data-entity-id="library">
      <summary>{tr("整理文件夹 ·", "Organize ·")} {folders.length} {tr("个文件夹 ·", "folders ·")} {members.length} {tr("首", "tracks")}</summary>
      <section className="library-local" aria-label={tr("本地曲库", "Local library")}>
        <div className="source-library-heading">
          <h2>{tr("本对话文件夹 ·", "Chat folders ·")} {members.length}</h2>
          <div className="library-toolbar">
            <SegmentedControl label={tr("歌曲视图", "Track view")} value={view} options={[{value:'folders',label:tr('文件夹', "Folders")},{value:'flat',label:tr('平铺', "List")}]} disabled={blocked} onChange={value=>void run(()=>p.onUpdateLibraryView(value))}/>
            <Button variant="secondary" aria-label={tr("新建文件夹", "New folder")} disabled={blocked||folders.length>=100} onClick={()=>{setEditing('new');setName('');}}><Plus size={15} aria-hidden="true"/>{tr("文件夹", "Folders")}</Button>
            <Button variant="secondary" aria-expanded={batch} aria-controls={`${id}-bulk`} disabled={blocked} onClick={()=>{setBatch(!batch);setChecked([]);}}>{tr("批量管理", "Manage tracks")}</Button>
          </div>
        </div>
        {batch&&<div id={`${id}-bulk`} className="library-bulk-panel" role="group" aria-label={tr("批量管理歌曲", "Manage multiple tracks")}><span role="status">{tr("已选", "Selected")} {selected.length} {tr("首", "tracks")}</span><Button variant="secondary" disabled={blocked||!ids.length} onClick={()=>setChecked(selected.length===ids.length?[]:ids)}>{selected.length===ids.length&&ids.length?tr('取消全选', "Deselect all"):tr('全选', "Select all")}</Button><Button variant="secondary" disabled={blocked||!selected.length} onClick={()=>openMove(selected)}>{tr("移入文件夹", "Move to folder")}</Button><Button variant="secondary" disabled={blocked||!selected.length} onClick={()=>void run(async()=>{await p.onRemoveTracksFromSession(selected);setChecked([]);})}>{tr("删除选中", "Delete selected")}</Button><Button variant="danger" disabled={blocked||!ids.length} onClick={()=>setClear(true)}>{tr("清空全部", "Clear all")}</Button></div>}
        {editing&&<form className="library-folder-editor" onSubmit={event=>{event.preventDefault();void run(saveFolder);}}><div className="field"><label htmlFor={`${id}-folder-name`}>{editing==='new'?tr('文件夹名称', "Folder name"):tr('新的文件夹名称', "New folder name")}</label><input id={`${id}-folder-name`} autoFocus maxLength={100} value={name} onChange={event=>setName(event.target.value)}/></div><div className="row-actions"><Button variant="primary" type="submit" disabled={blocked||!name.trim()}>{tr("保存文件夹", "Save folder")}</Button><Button variant="secondary" disabled={busy} onClick={()=>setEditing(null)}>{tr("取消", "Cancel")}</Button></div></form>}
        {!!members.length&&<div className="field"><label className="sr-only" htmlFor={`${id}-search`}>{tr("搜索曲库", "Search library")}</label><input id={`${id}-search`} placeholder={tr("搜索文件夹曲目", "Search folder tracks")} value={query} maxLength={100} onChange={event=>setQuery(event.target.value)}/></div>}
        {!members.length&&<div className="library-empty"><Music2 aria-hidden="true"/><p>{tr("暂无已归档文件夹曲目", "No tracks in folders")}</p></div>}
        {view==='folders'?<div className="library-folders">{folders.map(folder=>{const all=folder.track_ids.filter(id=>scope.has(id)).map(id=>lookup.get(id)).filter((t):t is Track=>!!t),nameMatch=folder.name.toLocaleLowerCase().includes(term),visible=all.filter(t=>nameMatch||matches(t)),open=!!term||expanded.includes(folder.id);if(term&&!nameMatch&&!visible.length)return null;return <article className="library-folder" key={folder.id} data-folder-id={folder.id}>
          <div className="library-folder-heading"><Button variant="ghost" className="library-folder-toggle" aria-expanded={open} aria-controls={`${id}-folder-${folder.id}`} onClick={()=>setExpanded(items=>toggle(items,folder.id))}>{open?<ChevronDown aria-hidden="true" size={16}/>:<ChevronRight aria-hidden="true" size={16}/>}<Folder aria-hidden="true" size={16}/><span>{folder.name} · {all.length} {tr("首", "tracks")}</span></Button><div className="library-toolbar"><Button variant="icon" disabled={blocked} aria-label={(isEnglish ? `Rename “${folder.name}”` : `重命名《${folder.name}》`)} onClick={()=>{setEditing(folder.id);setName(folder.name);}}><Pencil size={15} aria-hidden="true"/></Button><Button variant="icon" disabled={blocked} aria-label={(isEnglish ? `Remove “${folder.name}” from folder` : `移出此夹：《${folder.name}》`)} onClick={()=>void run(()=>p.onRemoveFolder(folder.id))}><X size={15} aria-hidden="true"/></Button></div></div>
          <div id={`${id}-folder-${folder.id}`} hidden={!open} className="library-folder-content">
            {open&&(visible.length?<PagedTracks label={folder.name} items={visible} resetKey={term}>
              {page=>page.map(t=>row(t,folder.id))}
            </PagedTracks>:<p>{tr("暂无曲目", "No tracks yet")}</p>)}
          </div>
        </article>;})}
          {loose.some(id=>lookup.has(id))&&<section className="library-ungrouped">
            <h3>{tr("未分组", "Unsorted")}</h3>
            <PagedTracks label={tr("未分组歌曲", "Unsorted tracks")} items={loose.map(id=>lookup.get(id)).filter((t):t is Track=>!!t&&matches(t))} resetKey={term}>
              {page=><div className="library-grid">{page.map(t=>row(t))}</div>}
            </PagedTracks>
          </section>}
        </div>:<PagedTracks label={tr("本对话曲库", "Chat library")} items={members.filter(t=>matches(t))} resetKey={term}>
          {page=><div className="library-grid">{page.map(t=>row(t))}</div>}
        </PagedTracks>}
        {!!members.length&&term&&!members.some(t=>matches(t))&&!folders.some(f=>f.name.toLocaleLowerCase().includes(term))&&<p role="status">{tr("无匹配曲目", "No matching tracks")}</p>}
        {error&&<p role="alert">{error}</p>}
      </section>
    </details>
    <ConfirmDialog open={clear} title={tr("清空曲库？", "Clear library?")} description={tr("只从这次筛选移除，不会删除已缓存的音频和分析记录，之后可随时重新引入。", "Only removes tracks from this selection. Cached audio and analysis will remain available for reuse.")} confirmLabel={tr("确认清空", "Clear library")} variant="danger" onClose={()=>setClear(false)} onConfirm={async()=>{await p.onClearSessionLibrary();setChecked([]);setBatch(false);}}/>
    <dialog ref={dialog} className="library-dialog" aria-labelledby={`${id}-dialog-title`} onCancel={event=>{if(busy)event.preventDefault();}} onClose={()=>{setModal(null);setError('');}}>
      <h1 id={`${id}-dialog-title`} className="dialog-title">{modal==='move'?tr('移入文件夹', "Move to folder"):tr('从已存曲库引入', "Add from saved library")}</h1>
      {modal==='move'&&<p>{(isEnglish ? `Move ${moving.length} selected tracks to a folder.` : `将选中的 ${moving.length} 首歌曲整理到一个文件夹。`)}</p>}
      {modal==='reuse'&&<>
        <div className="field"><label htmlFor={`${id}-reuse-search`}>{tr("搜索已存歌曲", "Search saved tracks")}</label><input id={`${id}-reuse-search`} autoFocus value={reuseQuery} disabled={busy} onChange={event=>setReuseQuery(event.target.value)} maxLength={100}/></div>
        <div className="library-toolbar">
          <Button variant="secondary" aria-pressed={favoritesOnly} onClick={()=>setFavoritesOnly(value=>!value)}>
            {favoritesOnly?tr('查看全部', "View all"):tr('只看喜欢', "Favorites only")} · {favorites?.ids.size??0}
          </Button>
          <span>{tr("已选", "Selected")} {reuseIds.length} {tr("首", "tracks")}</span>
          <Button variant="secondary" disabled={busy||!selectableIds.size} onClick={()=>setReuseIds(items=>allReuseChecked
            ?items.filter(id=>!selectableIds.has(id)):[...new Set([...items,...selectableIds])])}>
            {allReuseChecked?tr('取消全选', "Deselect all"):tr('全选', "Select all")}
          </Button>
        </div>
        <PagedTracks label={tr("已有曲库", "Existing library")} items={reuseTracks} resetKey={String(favoritesOnly)+reuseQuery} compact>
          {(page,index)=><div className="library-reuse-list" key={index}>
            {page.map(t=><PickerTrackRow key={t.id} track={t} checkId={`${id}-reuse-${t.id}`} checked={reuseSelection.has(t.id)}
              disabled={busy} rowClassName="library-reuse-row" trailing={<FavoriteButton track={t}/>}
              subtitle={`${t.artist||tr('本地音乐', "Local music")}${t.error?tr(' · 暂不可试听', " · Preview unavailable"):t.analysis?tr(' · 可直接复用', " · Ready to reuse"):''}`}
              onToggle={()=>setReuseIds(items=>toggle(items,t.id))}/>)}
            {!page.length&&<p className="muted picker-empty">{favoritesOnly&&!reuseQuery?tr('还没有喜欢的歌。点歌曲旁的心形，即可在本机收藏。', "Tap the heart next to a track to add it to local favorites."):tr('还没有匹配的已存歌曲。', "No matching saved tracks.")}</p>}
          </div>}
        </PagedTracks>
        <PickerNowPlayingBar/>
      </>}
      <div className="field"><label htmlFor={`${id}-target`}>{tr("目标文件夹", "Destination folder")}</label><select id={`${id}-target`} value={target} disabled={busy} onChange={event=>setTarget(event.target.value)}>{modal==='reuse'&&<option value="">{tr("未分组", "Unsorted")}</option>}{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}{folders.length<100&&<option value="new">{tr("新建文件夹", "New folder")}</option>}</select></div>
      {target==='new'&&<div className="field"><label htmlFor={`${id}-new-name`}>{tr("新文件夹名称", "New folder name")}</label><input id={`${id}-new-name`} value={newName} disabled={busy} onChange={event=>setNewName(event.target.value)} maxLength={100}/></div>}
      {error&&<p role="alert">{error}</p>}
      <footer>
        <Button variant="secondary" disabled={busy} onClick={()=>dialog.current?.close()}>{tr("取消", "Cancel")}</Button>
        <Button variant="primary" disabled={busy||(modal==='reuse'&&!reuseIds.length)||(target==='new'&&!newName.trim())||(modal==='move'&&!target)} onClick={()=>void run(submitModal)}>{busy?tr('正在整理…', "Organizing…"):modal==='move'?tr('确认移入', "Move tracks"):tr('引入并加入曲目', "Import and select")}</Button>
      </footer>
    </dialog>
  </>;
}
