import {LanguageSwitch} from './LanguageSwitch';
import {isDraftName, isEnglish, locale, tr} from '../core/i18n';
import {useCallback,useEffect,useId,useMemo,useRef,useState} from 'react';
import {withReceipts, stepReceipt, restoreSteps, finishAnalysis, type Receipt} from '../core/actionReceipt';
import type {SettingsCategoryId} from '../components/settings/SettingsPage';
import {api,analysisApi,ApiError,countCutoffPatch,cutoffFromStrictness,strictnessFromCutoff,dailyApi,deleteIfExists,localTodayKey,modelApi,musicApi,sessionApi,themeApi,friendly,snapshotCriteria,type AgentAction,type CompactTrack,type DailyRecommendationsResponse,type NeteasePlaylist,type LibraryFolder,type PlanStep,type ConfirmationCard,type Session,type Payload,type Message,type Track,type Scores,type Account,type Standard,type Playlist,type Job} from '../core/api';
import {CommandBus,bindUndoKeys,type CommandActor} from '../core/commandBus';
import {AppSidebar} from './AppSidebar';
import {HeroLanding} from './HeroLanding';
import {AtmosphereLayer} from './AtmosphereLayer';
import {SurfaceCanvas} from './SurfaceCanvas';
import {BackgroundQueueProvider} from './BackgroundQueue';
import {getTheme,setTheme,toggleQuickTheme,subscribeThemeStorage,type Theme} from '../core/theme';
import {clearCustomAtmosphere,forgetDeletedTheme,getAtmosphereState,getThemePreset,loadThemes,normalizeThemeId,recordSavedTheme,refreshThemes,setBandState,setCustomAtmosphere,useAtmosphere,type ThemeId,type ThemePreset} from '../core/themes';
import {StudioView,type StudioTab,type SavedTarget} from './StudioView';
import {isWorkspaceTab, navigationPage, openPageLabel, TAB_LABELS, type Page} from '../core/navigation';
import {AnalyzingStage} from './AnalyzingStage';
import {DrawersHost,type Drawer} from './DrawersHost';
import {SetupFlow} from './SetupFlow';
import {CustomThemeDialog} from '../components/themes/CustomThemeDialog';
import {ThemeSongDialog} from '../components/themes/ThemeSongDialog';
import type {DailyJobProgress} from '../components/themes/HeroDailyPopover';
import {DailyRecsPage} from '../components/themes/DailyRecsPage';
import {ConnectionAlertDialog,type AgentNoteState} from '../components/chat/AgentNoteIndicator';
import {SopScopeCard,type SopScopeConfirmInput} from '../components/chat/SopScopeCard';
import {SopReferenceStage} from '../components/workspace/SopReferenceStage';
import {Button} from '../components/primitives/Button';
import {StateRegion} from '../components/primitives/StateRegion';
import {ToastRegion,type Notice,type NoticeAction} from '../components/primitives/ToastRegion';
import {ConfirmDialog} from '../components/primitives/ConfirmDialog';
import {FloatingPlayerBar} from '../components/player/FloatingPlayerBar';
import {PlayerHero} from '../components/player/PlayerHero';
import {Redo2,Undo2} from 'lucide-react';
import {canResumeCurrentTrack,playTrack,playTrackAt,pausePlayback,resumePlayback,togglePlayback,seek,setVolume,setMuted,toggleMute,closePlayer,getPlayerState,stopPlayerForTrack,syncPlayerTracks,setDailyPlaybackQueue,setDailyQueueLocked,clearDailyPlaybackQueue,removeTrackFromDailyQueue,useAudioPlayer,type QueueSource} from '../core/audioPlayer';
import {ChatPane} from '../components/chat/ChatPane';
import {needsAudioAnalysis,isRestrictedTrack} from '../core/trackEligibility';
import {normalizeCanonicalAxes as canonicalAxes, criteriaActionPatch, hasUnresolvedAxes, requireResolvedAxes} from '../core/layerSummary';
import {Favorites, useFavoriteStore} from '../components/Favorites';
import {PublishDialog} from '../components/workspace/PublishDialog';
import {matchesOpenedPlaylist,openPlaylistPatch,selectedTrackIds} from '../core/openedPlaylist';
import {shouldStartFreshHeroConversation} from '../core/heroSessionIsolation';

type Action=AgentAction;
type Reply={read_only?:boolean;blocked?:boolean;thinking?:string;playlists?:NeteasePlaylist[];uploaded_images?:string[];reply:string;actions:Action[];suggestions:string[];plan_steps?:PlanStep[];confirmation_card?:ConfirmationCard|null;entities?:Message['entities']};
const message=(role:'user'|'assistant',content:string,suggestions:string[]=[],batch_id?:string):Message=>({id:crypto.randomUUID(),role,content:content.slice(0,4000),created:Date.now()/1000,suggestions:suggestions.slice(0,6),batch_id});
const hasActiveFeeling=(payload:Payload)=>payload.criteria.positive_ids.length>0||payload.criteria.negative_ids.length>0||[payload.criteria.model_prompt||'',payload.criteria.description,payload.criteria.style,payload.criteria.mood,payload.criteria.energy,payload.criteria.rhythm,payload.criteria.vocals,payload.criteria.melody].some(value=>value.trim())||Object.values(payload.axes).some(Boolean);
const scoringKey=(p:Payload)=>JSON.stringify([p.scope_ids,p.criteria,p.overrides,p.axes,p.positive_weights,p.negative_weights,p.cutoff_score,p.cutoff_count]);
const LAST_BAND_STORAGE_KEY='tuneseek-last-band';
const THEME_DIRECT_MODE_STORAGE_KEY='tuneseek-theme-direct-mode';
function readLastBand():string|null{try{return localStorage.getItem(LAST_BAND_STORAGE_KEY);}catch{return null;}}
function writeLastBand(themeId:ThemeId):void{try{localStorage.setItem(LAST_BAND_STORAGE_KEY,themeId);}catch{/* Storage is optional. */}}
function readThemeDirectMode():boolean{try{return localStorage.getItem(THEME_DIRECT_MODE_STORAGE_KEY)==='1';}catch{return false;}}
function writeThemeDirectMode(enabled:boolean):void{try{localStorage.setItem(THEME_DIRECT_MODE_STORAGE_KEY,enabled?'1':'0');}catch{/* Storage is optional. */}}
function deriveAccountKey(account:Account|null|undefined):string{
  if(!account?.connected)return '';
  if(account.uid!==undefined&&account.uid!==null&&String(account.uid).trim()!==''){
    return `uid:${String(account.uid).trim()}`;
  }
  const nick=(account.nickname||'').trim();
  const avatar=(account.avatar||'').trim();
  if(nick||avatar)return `profile:${nick}|${avatar}`;
  return 'connected';
}
function accountIdentitySignature(account:Account|null|undefined):string{
  if(!account?.connected)return 'disconnected';
  if(account.uid!==undefined&&account.uid!==null&&String(account.uid).trim()!==''){
    return JSON.stringify([true,String(account.uid).trim()]);
  }
  const nick=(account.nickname||'').trim();
  return JSON.stringify([true,null,nick]);
}
function isPlayableQueueTrack(track:Track):boolean{return !track.error&&(track.source!=='local'||track.playable);}
const clearedScopeSessions = new Set<string>();
function randomSampleIds(ids: string[], count: number): string[] {
  const unique = [...new Set(ids)];
  if (unique.length <= count) return unique;
  const copy = [...unique];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}
let cachedModel:{state:'connected'|'local'|'disconnected';name:string}|null=null;
type Surface = 'hero' | 'chat' | 'workspace' | 'daily';
const isDailySurface = (value: Surface): boolean => value === 'hero' || value === 'daily';
type SessionView = {surface: Surface; tab: StudioTab; split: boolean};
type SopMode = 'idle' | 'scope' | 'reference';
type HeroPromptLaunch = {sessionId: string; text: string; images: string[]; keepBand: boolean};
type SessionBandCoord = {
  seq: number;
  latestTarget: {themeId: ThemeId; autoAtmosphere: boolean; seq: number};
  pendingPatch: {theme_id?: ThemeId; auto_atmosphere?: boolean; seq: number} | null;
  patchPromise: Promise<void> | null;
  applyInFlight: boolean;
};
type BandPatchCallbacks = {
  onUpdated?: (updated: Session, isLatest: boolean) => void;
  onConflict?: (latest: Session, isLatest: boolean) => void;
};
const sessionWriteChains = new Map<string, Promise<unknown>>();
const sessionLatestVersion = new Map<string, number>();
const sessionBandCoords = new Map<string, SessionBandCoord>();
const sessionBandCallbacks = new Map<string, BandPatchCallbacks>();
const deletedSessionIds = new Set<string>();

function getBandCoord(sessionId: string): SessionBandCoord {
  let coord = sessionBandCoords.get(sessionId);
  if (!coord) {
    coord = {
      seq: 0,
      latestTarget: {themeId: 'default', autoAtmosphere: false, seq: 0},
      pendingPatch: null,
      patchPromise: null,
      applyInFlight: false,
    };
    sessionBandCoords.set(sessionId, coord);
  }
  return coord;
}

function recordSessionVersion(session: Session): void {
  const prev = sessionLatestVersion.get(session.id) ?? 0;
  if (session.payload.version >= prev) {
    sessionLatestVersion.set(session.id, session.payload.version);
  }
}

function runSessionWrite<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
  const prev = sessionWriteChains.get(sessionId) ?? Promise.resolve();
  const next = prev.then(work, work);
  const tail = next.catch(() => {});
  sessionWriteChains.set(sessionId, tail);
  void tail.finally(() => {
    if (sessionWriteChains.get(sessionId) === tail) {
      sessionWriteChains.delete(sessionId);
    }
  });
  return next;
}

function flushSessionBandPatch(sessionId: string): Promise<void> {
  const coord = getBandCoord(sessionId);
  if (coord.patchPromise) return coord.patchPromise;
  const run = (async () => {
    while (coord.pendingPatch) {
      if (deletedSessionIds.has(sessionId)) {
        coord.pendingPatch = null;
        break;
      }
      const nextPatch = coord.pendingPatch;
      coord.pendingPatch = null;
      const body: Record<string, unknown> = {};
      if (nextPatch.theme_id !== undefined) body.theme_id = nextPatch.theme_id;
      if (nextPatch.auto_atmosphere !== undefined) body.auto_atmosphere = nextPatch.auto_atmosphere;
      if (!Object.keys(body).length) continue;
      try {
        await runSessionWrite(sessionId, async () => {
          if (deletedSessionIds.has(sessionId)) return;
          const expectedVersion = sessionLatestVersion.get(sessionId);
          const patchBody = expectedVersion !== undefined
            ? {...body, expected_version: expectedVersion}
            : body;
          try {
            const updated = await sessionApi.patch(sessionId, patchBody);
            recordSessionVersion(updated);
            const isLatest = nextPatch.seq === coord.seq && !coord.pendingPatch;
            sessionBandCallbacks.get(sessionId)?.onUpdated?.(updated, isLatest);
          } catch (err) {
            if (err instanceof ApiError && err.status === 409 && !deletedSessionIds.has(sessionId)) {
              const latest = await sessionApi.get(sessionId);
              if (!deletedSessionIds.has(sessionId)) {
                recordSessionVersion(latest);
                const isLatest = nextPatch.seq === coord.seq && !coord.pendingPatch;
                sessionBandCallbacks.get(sessionId)?.onConflict?.(latest, isLatest);
              }
            }
          }
        });
      } catch {
        // Skin stays active locally even if background session patch fails.
      }
    }
  })().finally(() => {
    coord.patchPromise = null;
    if (coord.pendingPatch && !deletedSessionIds.has(sessionId)) {
      void flushSessionBandPatch(sessionId);
    }
  });
  coord.patchPromise = run;
  return run;
}

function enqueueSessionBandPatch(
  sessionId: string,
  patch: {theme_id?: ThemeId; auto_atmosphere?: boolean},
  seq: number,
  callbacks?: BandPatchCallbacks,
): void {
  if (deletedSessionIds.has(sessionId)) return;
  if (callbacks) sessionBandCallbacks.set(sessionId, callbacks);
  const coord = getBandCoord(sessionId);
  const prev = coord.pendingPatch;
  coord.pendingPatch = prev
    ? {
      theme_id: patch.theme_id !== undefined ? patch.theme_id : prev.theme_id,
      auto_atmosphere: patch.auto_atmosphere !== undefined ? patch.auto_atmosphere : prev.auto_atmosphere,
      seq,
    }
    : {...patch, seq};
  void flushSessionBandPatch(sessionId);
}

async function waitForSessionBandPatchIdle(sessionId: string): Promise<void> {
  const coord = getBandCoord(sessionId);
  while (coord.patchPromise || coord.pendingPatch) {
    const activePromise = coord.patchPromise ?? flushSessionBandPatch(sessionId);
    await activePromise;
  }
  const activeWrite = sessionWriteChains.get(sessionId);
  if (activeWrite) await activeWrite.catch(() => {});
}

const splitAvailable = () => matchMedia('(min-width: 760px)').matches;

function initialView(_session: Session, fromHistory: boolean, hasHeroLaunch = false): SessionView {
  return fromHistory || hasHeroLaunch
    ? {surface: 'chat', tab: 'scope', split: false}
    : {surface: 'hero', tab: 'scope', split: false};
}

export function AppShell() {
  const [setupOpen,setSetupOpen]=useState(()=>new URLSearchParams(location.search).get('demo')==='1');
  const [historySession,setHistorySession]=useState<string|null>(null);
  const [openChatNonce,setOpenChatNonce]=useState(0);
  const [heroLaunch,setHeroLaunch]=useState<HeroPromptLaunch|null>(null);
  useEffect(()=>{const controller=new AbortController();void loadThemes(controller.signal);return()=>controller.abort();},[]);
  const [sessions,setSessions]=useState<Session[]>([]),[active,setActive]=useState<Session|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[deletion,setDeletion]=useState<string|null>(null);
  const [templateDirectMode,setTemplateDirectModeState]=useState<boolean>(readThemeDirectMode);
  const setTemplateDirectMode=useCallback((next:boolean)=>{setTemplateDirectModeState(next);writeThemeDirectMode(next);},[]);
  const transition=useRef(false),revision=useRef(0);
  const flushPendingBandRef=useRef<((discardSessionId?:string)=>Promise<void>)|null>(null);
  const acceptSummary=useCallback((value:Session)=>setSessions(items=>[value,...items.filter(s=>s.id!==value.id)].sort((a,b)=>b.updated-a.updated)),[]);
  const remember=(value:Session)=>{closePlayer();recordSessionVersion(value);setActive(value);try{localStorage.setItem('shiyin-current-conversation',value.id);}catch{/* Storage is optional. */}};
  const load=useCallback(async()=>{const version=++revision.current;setLoading(true);setError('');try{let list=await sessionApi.list();if(!list.length)list=[await sessionApi.create(tr('新对话', "New chat"))];let selected=list[0];try{selected=list.find(s=>s.id===localStorage.getItem('shiyin-current-conversation'))||selected;}catch{/* Use the latest conversation. */}if(version!==revision.current)return;setSessions(list);setActive(selected);}catch{if(version===revision.current)setError(tr('暂时没能读取对话，请重试。', "Couldn’t load chats. Try again."));}finally{if(version===revision.current)setLoading(false);}},[]);
  useEffect(()=>{void load();return()=>{revision.current++;};},[load]);
  async function createNewSession(name?:string,ready?:()=>Promise<void>){if(transition.current)return;transition.current=true;setError('');try{await flushPendingBandRef.current?.();const label=typeof name==='string'&&name.trim()?name.trim():tr('新对话', "New chat");const next=await sessionApi.create(label);await ready?.();setHistorySession(null);setHeroLaunch(null);acceptSummary(next);remember(next);}catch{setError(tr('暂时没能新建对话，请重试。', "Couldn’t start a chat. Try again."));if(ready)throw new Error(tr('新建对话未完成', "Chat not created"));}finally{transition.current=false;}}
  async function createFreshHeroSession(text:string,images:string[]):Promise<boolean>{
    if(transition.current)return false;
    transition.current=true;setError('');
    try{
      await flushPendingBandRef.current?.();
      const liveAtmo=getAtmosphereState();
      const next=await sessionApi.create(tr('新对话', "New chat"),{theme_id:liveAtmo.themeId,auto_atmosphere:liveAtmo.autoAtmosphere});
      setHistorySession(null);
      setHeroLaunch({sessionId:next.id,text,images,keepBand:true});
      acceptSummary(next);
      remember(next);
      return true;
    }catch{
      setError(tr('暂时没能新建对话，请重试。', "Couldn’t start a chat. Try again."));
      return false;
    }finally{
      transition.current=false;
    }
  }
  async function switchSession(id:string,ready?:()=>Promise<void>){if(transition.current)return;if(id===active?.id){await ready?.();setHistorySession(id);setOpenChatNonce(n=>n+1);return;}transition.current=true;setError('');try{await flushPendingBandRef.current?.();const next=await sessionApi.get(id);await ready?.();setHeroLaunch(null);setHistorySession(id);remember(next);}catch{setError(tr('暂时没能打开这段对话，请重试。', "Couldn’t open this chat. Try again."));if(ready)throw new Error(tr('无法打开这段对话', "Unable to open chat"));}finally{transition.current=false;}}
  async function deleteSession(id:string){if(transition.current||sessions.length<2)return;transition.current=true;try{if(id===active?.id){await flushPendingBandRef.current?.(id);const next=sessions.find(s=>s.id!==id)!;remember(await sessionApi.get(next.id));}else{await flushPendingBandRef.current?.();}await sessionApi.remove(id);deletedSessionIds.add(id);sessionBandCoords.delete(id);sessionBandCallbacks.delete(id);sessionLatestVersion.delete(id);setSessions(items=>items.filter(s=>s.id!==id));}catch(err){deletedSessionIds.delete(id);throw err;}finally{transition.current=false;}}
  if(loading||!active)return <main id="main">{error&&<LanguageSwitch/>}<StateRegion state={error?'error':'loading'} message={error||tr('正在准备你的音乐空间…', "Preparing your workspace…")} onRetry={()=>void load()}/></main>;
  const activeHeroLaunch=heroLaunch?.sessionId===active.id?heroLaunch:null;
  return <><SessionShell setupOpen={setupOpen} setSetupOpen={setSetupOpen} key={active.id} fromHistory={historySession===active.id} initialHeroLaunch={activeHeroLaunch} onConsumeHeroLaunch={()=>setHeroLaunch(prev=>prev?.sessionId===active.id?null:prev)} onHeroFreshSession={createFreshHeroSession} openChatNonce={openChatNonce} initialSession={active} sessions={sessions} onSessionChange={acceptSummary} onRegisterBandFlush={fn=>{flushPendingBandRef.current=fn;}} onNewSession={createNewSession} onSelectSession={switchSession} onDeleteSession={id=>setDeletion(id)} templateDirectMode={templateDirectMode} onSetTemplateDirectMode={setTemplateDirectMode}/>{error&&<ToastRegion message={error}/>}<ConfirmDialog open={!!deletion} title={tr("删除这段对话？", "Delete this chat?")} description={tr("将移除这段对话和它的选曲记录，曲库与已存歌单仍然保留。", "This removes the chat and its track selection. Your library and saved playlists will stay intact.")} confirmLabel={tr("删除对话", "Delete chat")} variant="danger" onClose={()=>setDeletion(null)} onConfirm={async()=>{if(deletion)await deleteSession(deletion);}}/></>;
}
type SessionShellProps={fromHistory:boolean;initialHeroLaunch:HeroPromptLaunch|null;onConsumeHeroLaunch:()=>void;onHeroFreshSession:(text:string,images:string[])=>Promise<boolean>;openChatNonce:number;setupOpen:boolean;setSetupOpen:(open:boolean)=>void;initialSession:Session;sessions:Session[];onSessionChange:(session:Session)=>void;onRegisterBandFlush:(fn:((discardSessionId?:string)=>Promise<void>)|null)=>void;onNewSession:(name?:string,ready?:()=>Promise<void>)=>Promise<void>|void;onSelectSession:(id:string,ready?:()=>Promise<void>)=>Promise<void>|void;onDeleteSession:(id:string)=>void;templateDirectMode:boolean;onSetTemplateDirectMode:(next:boolean)=>void};
function SessionShell({fromHistory,initialHeroLaunch,onConsumeHeroLaunch,onHeroFreshSession,openChatNonce,setupOpen,setSetupOpen,initialSession,sessions,onSessionChange,onRegisterBandFlush,onNewSession,onSelectSession,onDeleteSession,templateDirectMode,onSetTemplateDirectMode}:SessionShellProps) {
  const fileInputId=useId();
  const [view, setView] = useState(() => initialView(initialSession, fromHistory, !!initialHeroLaunch));
  const [sopMode, setSopMode] = useState<SopMode>(() => initialHeroLaunch ? 'scope' : 'idle');
  const sopModeRef = useRef<SopMode>(sopMode);
  sopModeRef.current = sopMode;
  const viewRefState = useRef(view);
  viewRefState.current = view;
  const collapsedWorkspaceInTurn = useRef(false);
  const [splitSidebarExpanded, setSplitSidebarExpanded] = useState(false);
  const splitSidebarExpandedRef = useRef(splitSidebarExpanded);
  splitSidebarExpandedRef.current = splitSidebarExpanded;
  const [studioRequest,setStudioRequest]=useState<'save'|'reuse'|'favorites'>();
  const clearStudioRequest=useCallback(()=>setStudioRequest(undefined),[]);
  const [playerHeroOpen, setPlayerHeroOpen] = useState(false);
  const {surface, tab: studioTab, split} = view;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (window.innerWidth < 1100) return true;
    try { return localStorage.getItem('tuneseek-sidebar-collapsed') === 'true'; } catch { return false; }
  });
  const sidebarCollapsedRef = useRef(sidebarCollapsed);
  sidebarCollapsedRef.current = sidebarCollapsed;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const lastSavedPlaylistIdRef = useRef('');
  const scrollToScope = () => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('[data-entity-id="scope"]')?.scrollIntoView({
        block: 'start',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    }));
  };
  const setStudioTab = (tab: StudioTab) => {
    setView(previous => ({...previous, tab}));
    if (tab === 'scope') scrollToScope();
  };
  const focusSurface = (next: Surface) => {
    if (next === 'chat' && (viewRefState.current.surface === 'workspace' || viewRefState.current.split)) {
      collapsedWorkspaceInTurn.current = true;
    }
    const updated: SessionView = {...viewRefState.current, surface: next, split: false};
    viewRefState.current = updated;
    setView(updated);
  };
  useEffect(() => {
    if (openChatNonce > 0) setView(previous => ({...previous, surface: 'chat', split: false}));
  }, [openChatNonce]);
  function navigate(tab: StudioTab, alongside = false, focusSelection = tab === 'scope') {
    setSavedTarget(undefined);
    clearStudioRequest();
    setDrawer(null);
    setSopMode('idle');
    sopModeRef.current = 'idle';
    const nextSplit = splitAvailable() && (alongside || viewRefState.current.split);
    if (nextSplit && !viewRefState.current.split) setSplitSidebarExpanded(false);
    const updated: SessionView = {surface: 'workspace', tab, split: nextSplit};
    viewRefState.current = updated;
    setView(updated);
    if (window.innerWidth < 1100) setSidebarCollapsed(true);
    if (focusSelection) scrollToScope();
  }
  function expand() {
    if (!splitAvailable()) {
      focusSurface(surface === 'chat' ? 'workspace' : 'chat');
      return;
    }
    setSplitSidebarExpanded(false);
    setView(previous => ({...previous, surface: 'workspace', split: true}));
  }
  function collapseSidebar(collapsed: boolean) {
    if (split && splitSidebarExpanded && collapsed) {
      setSplitSidebarExpanded(false);
      return;
    }
    setSidebarCollapsed(collapsed);
    if (window.innerWidth >= 1100) {
      try { localStorage.setItem('tuneseek-sidebar-collapsed', String(collapsed)); } catch { /* Optional preference. */ }
    }
  }
  useEffect(() => {
    const narrow = matchMedia('(max-width: 1099px)');
    const singlePane = matchMedia('(max-width: 759px)');
    const resizeSidebar = () => { if (narrow.matches) setSidebarCollapsed(true); };
    const resizeCanvas = () => { if (singlePane.matches) setView(previous => previous.split ? {...previous, split: false} : previous); };
    narrow.addEventListener('change', resizeSidebar);
    singlePane.addEventListener('change', resizeCanvas);
    return () => {
      narrow.removeEventListener('change', resizeSidebar);
      singlePane.removeEventListener('change', resizeCanvas);
    };
  }, []);
  const [theme,updateTheme]=useState(getTheme);
  const atmosphere=useAtmosphere();
  const activeThemePreset=getThemePreset(atmosphere.themeId,atmosphere.themes);
  const directTemplateActive=templateDirectMode&&Boolean(activeThemePreset.has_preset);
  const templateDirectModeRef=useRef(templateDirectMode);
  templateDirectModeRef.current=templateDirectMode;
  const [templateDirectBusy,setTemplateDirectBusy]=useState(false);
  const templateDirectBusyRef=useRef(false);
  const player=useAudioPlayer();
  const alive=useRef(true);
  useEffect(()=>subscribeThemeStorage(updateTheme),[]);
  useEffect(()=>{
    recordSessionVersion(initialSession);
    const coord=getBandCoord(initialSession.id);
    if(initialHeroLaunch?.keepBand){
      coord.latestTarget={themeId:getAtmosphereState().themeId,autoAtmosphere:false,seq:coord.seq};
      setBandState({autoAtmosphere:false});
      return;
    }
    const rawBand=initialSession.payload.theme_id||readLastBand();
    const nextBand=normalizeThemeId(rawBand);
    const nextAuto=Boolean(initialSession.payload.auto_atmosphere);
    coord.latestTarget={themeId:nextBand,autoAtmosphere:nextAuto,seq:coord.seq};
    setBandState({themeId:nextBand,autoAtmosphere:nextAuto,clearCustom:true});
  },[initialSession.id,fromHistory]);
  const [modelState,setModelState]=useState<AgentNoteState>('checking'),[modelName,setModelName]=useState('');
  const [connectionOpen,setConnectionOpen]=useState(false),[connectionChecking,setConnectionChecking]=useState(false),[openModelSettings,setOpenModelSettings]=useState(false);
  const modelRequest=useRef<AbortController|null>(null),modelRevision=useRef(0);
  const [resultView,setResultView]=useState<'all'|'accepted'|'selected'>('all'),viewRef=useRef<'all'|'accepted'|'selected'>('all');
  const [resultSort,setResultSort]=useState<'score'|'title'>('score'),sortRef=useRef<'score'|'title'>('score');
  sortRef.current=resultSort;
  const [adjusting,setAdjusting]=useState(false),[screening,setScreening]=useState(false),screeningRef=useRef(false),screeningFailure=useRef(false);
  const [publishing,setPublishing]=useState<{mode:'local'|'cloud';playlist?:Playlist;name?:string;messageId?:string}|null>(null);
  const [deleting,setDeleting]=useState<Message|null>(null);
  const [customThemeModal,setCustomThemeModal]=useState<{open:boolean;editing:ThemePreset|null}>({open:false,editing:null});
  const [themeSongTarget,setThemeSongTarget]=useState<ThemePreset|null>(null);
  const [deletingTheme,setDeletingTheme]=useState<ThemePreset|null>(null);
  const [dailyData,setDailyData]=useState<DailyRecommendationsResponse|null>(null);
  const dailyDataRef=useRef<DailyRecommendationsResponse|null>(null);
  dailyDataRef.current=dailyData;
  const [dailyViewThemeId,setDailyViewThemeId]=useState<ThemeId>(()=>getAtmosphereState().themeId||'default');
  const dailyViewThemeIdRef=useRef<ThemeId>(dailyViewThemeId);
  const [dailyThemeCounts,setDailyThemeCounts]=useState<{date:string;counts:Record<string,number>}|null>(null);
  const activeDailyThemeId=useCallback(
    ():ThemeId=>viewRefState.current.surface==='daily'?dailyViewThemeIdRef.current:(getAtmosphereState().themeId||'default'),
    [],
  );
  const recordDailyPayload=useCallback((next:DailyRecommendationsResponse)=>{
    dailyDataRef.current=next;
    setDailyData(next);
    const today=localTodayKey();
    const isStale=Boolean(next.is_stale_date||(next.date&&next.date!==today));
    if(isStale){
      setDailyThemeCounts(null);
    }else if(next.theme_counts&&Object.keys(next.theme_counts).length>0){
      setDailyThemeCounts({date:next.date||today,counts:next.theme_counts});
    }
  },[]);
  const [dailyLoading,setDailyLoading]=useState(false);
  const [dailySyncing,setDailySyncing]=useState(false);
  const [dailyAnalyzing,setDailyAnalyzing]=useState(false);
  const [dailyVerifyingAccount,setDailyVerifyingAccount]=useState(false);
  const dailyVerifyingAccountRef=useRef(false);
  const [dailyVerifyError,setDailyVerifyError]=useState(false);
  const dailyVerifyErrorRef=useRef(false);
  const [dailyJobProgress,setDailyJobProgress]=useState<DailyJobProgress|null>(null);
  const [playbackQueueOverride,setPlaybackQueueOverride]=useState<Track[]|null>(null);
  const playbackQueueOverrideRef=useRef<Track[]|null>(null);
  const dailyQueueThemeIdRef=useRef<ThemeId|null>(null);
  const dailyQueueDateRef=useRef<string|null>(null);
  const dailyGetSeqRef=useRef(0);
  const dailySyncSeqRef=useRef(0);
  const dailySyncCompleteSeqRef=useRef(0);
  const dailyGetAbortRef=useRef<AbortController|null>(null);
  const dailyGetThemeIdRef=useRef<ThemeId|null>(null);
  const dailyGetSilentSyncRef=useRef(false);
  const dailyGetAutoSwitchRef=useRef(false);
  const dailyGetPromiseRef=useRef<Promise<DailyRecommendationsResponse|null>|null>(null);
  const silentDailySyncAbortRef=useRef<AbortController|null>(null);
  const silentDailySyncKeyRef=useRef<string|null>(null);
  const silentDailySyncPromiseRef=useRef<Promise<DailyRecommendationsResponse|null>|null>(null);
  const dailySyncAbortRef=useRef<AbortController|null>(null);
  const dailyLoadingCountRef=useRef(0);
  const dailySyncCountRef=useRef(0);
  const manualDailySyncRef=useRef(false);
  const skipNextDisconnectFetchRef=useRef(false);
  const lastKnownDateRef=useRef<string>(localTodayKey());
  const autoSyncedKeysRef=useRef<Set<string>>(new Set());
  const heroFetchStateRef=useRef<{surface:Surface;connected:boolean|null|'error';accountKey:string}|null>(null);
  const passiveRefreshTimerRef=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const jobFinishRetryTimerRef=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const jobFinishGenerationRef=useRef(0);
  const fetchDailyRef=useRef<((targetThemeId?:ThemeId,opts?:{silentAutoSync?:boolean;autoSwitchPlayback?:boolean;isRollover?:boolean})=>Promise<DailyRecommendationsResponse|null>)|null>(null);
  const [bus]=useState(()=>new CommandBus()),[,renderHistory]=useState(0);
  const [session,setSession]=useState<Session|null>(null),current=useRef<Session|null>(null);
  const [tracks,setTracks]=useState<Track[]>([]),[scores,setScores]=useState<Scores|null>(null),[job,setJob]=useState<Job|null>(null);
  const tracksRef=useRef(tracks),scoresRef=useRef(scores),jobRef=useRef<Job|null>(null),queueRef=useRef<Track[]>([]);
  tracksRef.current=tracks;scoresRef.current=scores;jobRef.current=job;
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState(''),[scoreLoading,setScoreLoading]=useState(false),[scoreError,setScoreError]=useState(''),[scoreRevision,rescore]=useState(0);
  const [drawer,setDrawer]=useState<Drawer>(null),[connected,setConnected]=useState<boolean|null|'error'>(null);
  const [settingsSection,setSettingsSection]=useState<SettingsCategoryId>();
  useEffect(()=>{if(drawer!=='settings')setSettingsSection(undefined);},[drawer]);
  const connectedRef=useRef<boolean|null|'error'>(null);
  connectedRef.current=connected;
  const [accountKey,setAccountKey]=useState('');
  const accountKeyRef=useRef('');
  const accountSigRef=useRef<string|null>(null);
  const accountEpochRef=useRef(0);
  const accountVerifySeqRef=useRef(0);
  const accountVerifyAbortRef=useRef<AbortController|null>(null);
  const dailyClearedForDisconnectRef=useRef(false);
  const initialAccountPromiseRef=useRef<Promise<Account|null>|null>(null);
  const [busy,setBusy]=useState(false),[pending,setPending]=useState<Message|null>(null),[chatError,setChatError]=useState(''),retryMessage=useRef({text:'',images:[] as string[],id:''});
  const [imported,setImported]=useState<Record<string,string[]>>({}),[savedRevision,setSavedRevision]=useState(0);
  const [importing,setImporting]=useState(false),[importText,setImportText]=useState(''),[importErrors,setImportErrors]=useState<string[]>([]),[dragging,setDragging]=useState(false);
  const [savedTarget,setSavedTarget]=useState<SavedTarget>();
  // History still links to the collection after a reload. Within the session, track
  // the exact record, including IDs reissued when a save is redone.
  const savedByAction=useRef(new Map<string,string>());
  const [toast,setToast]=useState<Notice>({message:''});
  const dismissToast=useCallback(()=>setToast({message:''}),[]);
  const [highlight,setHighlight]=useState(''),[takeover,setTakeover]=useState(false);
  const fileInput=useRef<HTMLInputElement>(null),chatRequest=useRef<AbortController|null>(null),stopImport=useRef(false);
  const remaining=useRef<{actions:Action[];batchId:string;messageId:string;offset:number;retry?:boolean}|null>(null);
  const glowTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const notify=useCallback((message:string,action?:NoticeAction)=>setToast({message,action}),[]);
  const favorites=useFavoriteStore(notify,bus);
  function openSaved(target:SavedTarget) {
    dismissToast();
    navigate('saved',viewRefState.current.surface==='chat');
    setSavedTarget(target);
  }
  function savedNotice(kind:SavedTarget['kind'],id:string,name:string) {
    const label=kind==='recipe'?tr('配方', "Recipe"):tr('歌单', "Playlist");
    notify((isEnglish ? `Saved ${label} “${name}”` : `已保存${label}《${name}》`),{label:(isEnglish ? `View ${label}` : `查看${label}`),run:()=>openSaved({kind,id})});
  }
  const onModelResult=useCallback((state:'connected'|'local'|'disconnected',model?:string)=>{
    cachedModel={state,name:model||''};modelRevision.current++;modelRequest.current?.abort();setConnectionChecking(false);setModelState(state);setModelName(model||'');
    if(state!=='disconnected')setConnectionOpen(false);
  },[]);
  const checkModel=useCallback(async(retry=false)=>{
    if(!retry&&cachedModel){setModelState(cachedModel.state);setModelName(cachedModel.name);return;}
    modelRequest.current?.abort();const controller=new AbortController();modelRequest.current=controller;const revision=++modelRevision.current;
    setConnectionChecking(true);if(!retry)setModelState('checking');
    try{
      const settings=await modelApi.settings(controller.signal);if(controller.signal.aborted||revision!==modelRevision.current)return;
      setModelName(settings.model);
      if(settings.mode==='local'){cachedModel={state:'local',name:settings.model};setModelState('local');setConnectionOpen(false);return;}
      const result=await modelApi.test(controller.signal);if(controller.signal.aborted||revision!==modelRevision.current)return;
      cachedModel={state:result.ok?'connected':'disconnected',name:settings.model};setModelState(result.ok?'connected':'disconnected');setConnectionOpen(!result.ok);
      if(result.ok&&retry)notify(tr('对话模型已恢复连接', "Chat model reconnected"));
    }catch{if(!controller.signal.aborted&&revision===modelRevision.current){setModelState('disconnected');setConnectionOpen(true);}}
    finally{if(revision===modelRevision.current)setConnectionChecking(false);}
  },[notify]);
  useEffect(()=>{if(!setupOpen)void checkModel();return()=>{modelRequest.current?.abort();modelRevision.current++;};},[setupOpen,checkModel]);
  function finishSetup(){try{localStorage.setItem('shiyin-setup-done','1');}catch{/* Continue even when this browser cannot remember the choice. */}setSetupOpen(false);}
  function openModel(){setConnectionOpen(false);setOpenModelSettings(true);setDrawer('settings');}
  const beginDailyLoading=useCallback(()=>{
    dailyLoadingCountRef.current+=1;
    setDailyLoading(true);
  },[]);
  const endDailyLoading=useCallback(()=>{
    dailyLoadingCountRef.current=Math.max(0,dailyLoadingCountRef.current-1);
    if(alive.current)setDailyLoading(dailyLoadingCountRef.current>0);
  },[]);
  const beginDailySync=useCallback(()=>{
    dailySyncCountRef.current+=1;
    setDailySyncing(true);
  },[]);
  const endDailySync=useCallback(()=>{
    dailySyncCountRef.current=Math.max(0,dailySyncCountRef.current-1);
    if(alive.current)setDailySyncing(dailySyncCountRef.current>0);
  },[]);
  const setDailyAccountLock=useCallback((verifying:boolean,failed=false)=>{
    dailyVerifyingAccountRef.current=verifying;
    setDailyVerifyingAccount(verifying);
    dailyVerifyErrorRef.current=failed;
    setDailyVerifyError(failed);
    setDailyQueueLocked(verifying);
  },[]);
  const setDailyQueueState=useCallback((resolved:Track[]|null,opts?:{bindIfCurrentInQueue?:boolean;themeId?:ThemeId;date?:string|null})=>{
    const next=resolved&&resolved.length?resolved:null;
    playbackQueueOverrideRef.current=next;
    setPlaybackQueueOverride(next);
    if(next){
      dailyQueueThemeIdRef.current=opts?.themeId??dailyDataRef.current?.theme_id??activeDailyThemeId();
      dailyQueueDateRef.current=opts?.date??dailyDataRef.current?.date??localTodayKey();
      setDailyPlaybackQueue(next,opts);
    }else{
      dailyQueueThemeIdRef.current=null;
      dailyQueueDateRef.current=null;
      clearDailyPlaybackQueue();
    }
  },[activeDailyThemeId]);
  const clearDailyStateOnAccountSwitch=useCallback((clearSilentMarks=false)=>{
    accountEpochRef.current+=1;
    dailyGetSeqRef.current+=1;
    dailySyncSeqRef.current+=1;
    dailySyncCompleteSeqRef.current+=1;
    dailyGetAbortRef.current?.abort();
    dailyGetAbortRef.current=null;
    dailyGetThemeIdRef.current=null;
    dailyGetSilentSyncRef.current=false;
    dailyGetAutoSwitchRef.current=false;
    dailyGetPromiseRef.current=null;
    silentDailySyncAbortRef.current?.abort();
    silentDailySyncAbortRef.current=null;
    silentDailySyncKeyRef.current=null;
    silentDailySyncPromiseRef.current=null;
    dailySyncAbortRef.current?.abort();
    dailySyncAbortRef.current=null;
    if(jobFinishRetryTimerRef.current){
      clearTimeout(jobFinishRetryTimerRef.current);
      jobFinishRetryTimerRef.current=undefined;
    }
    jobFinishGenerationRef.current+=1;
    manualDailySyncRef.current=false;
    if(clearSilentMarks)autoSyncedKeysRef.current.clear();
    dailyDataRef.current=null;
    setDailyData(null);
    setDailyThemeCounts(null);
    setDailyJobProgress(null);
    if(getPlayerState().queueSource==='daily'){
      closePlayer();
    }
    setDailyQueueState(null);
  },[setDailyQueueState]);
  const applyAccountState=useCallback((nextAccount:Account)=>{
    const nextSig=accountIdentitySignature(nextAccount);
    const nextKey=deriveAccountKey(nextAccount);
    const prevSig=accountSigRef.current;
    const changedFromKnown=prevSig!==null&&prevSig!==nextSig;
    const disconnectedWithCache=prevSig===null&&!nextAccount.connected&&Boolean(
      dailyDataRef.current?.netease_logged_in||
      dailyDataRef.current?.has_cached_data||
      dailyDataRef.current?.synced||
      playbackQueueOverrideRef.current||
      getPlayerState().queueSource==='daily'||
      dailyLoadingCountRef.current>0
    );
    accountSigRef.current=nextSig;
    accountKeyRef.current=nextKey;
    setAccountKey(nextKey);
    setConnected(nextAccount.connected);
    if(changedFromKnown||disconnectedWithCache){
      if(!nextAccount.connected){
        dailyClearedForDisconnectRef.current=true;
      }
      clearDailyStateOnAccountSwitch(!nextAccount.connected);
    }
  },[clearDailyStateOnAccountSwitch]);
  const handleConnectedUpdate=useCallback((nextConnected:boolean,nextAccount?:Account,opts?:{passive?:boolean})=>{
    if(opts?.passive&&dailyVerifyingAccountRef.current){
      const resolved=nextConnected?nextAccount:{connected:false};
      if(resolved){
        const nextSig=accountIdentitySignature(resolved);
        const switched=accountSigRef.current!==null&&accountSigRef.current!==nextSig;
        if(!resolved.connected||switched){
          applyAccountState(resolved);
        }
      }
      return;
    }
    accountVerifyAbortRef.current?.abort();
    accountVerifyAbortRef.current=null;
    const verifySeq=++accountVerifySeqRef.current;
    if(!nextConnected){
      applyAccountState({connected:false});
      setDailyAccountLock(false,false);
      return;
    }
    if(nextAccount){
      applyAccountState(nextAccount);
      setDailyAccountLock(false,false);
      return;
    }
    if(accountSigRef.current==='disconnected'){
      clearDailyStateOnAccountSwitch(false);
    }
    setConnected(true);
    setDailyAccountLock(false,false);
    void musicApi.account().then(acct=>{
      if(alive.current&&verifySeq===accountVerifySeqRef.current)applyAccountState(acct);
    }).catch(()=>{});
  },[applyAccountState,clearDailyStateOnAccountSwitch,setDailyAccountLock]);
  const accept=useCallback((s:Session)=>{if(!alive.current)return;recordSessionVersion(s);const normalized={...s,payload:{...s.payload,library_folders:s.payload.library_folders||[],loose_track_ids:s.payload.loose_track_ids||[],library_view:s.payload.library_view||'folders' as const}};current.current=normalized;setSession(normalized);onSessionChange(normalized);},[onSessionChange]);
  const refreshTracks=useCallback(async(signal?:AbortSignal)=>{
    const list=await api<Track[]>('/tracks',undefined,undefined,signal);
    if(alive.current&&!signal?.aborted){
      tracksRef.current=list;
      setTracks(list);
      syncPlayerTracks(list);
      if(playbackQueueOverrideRef.current){
        const byId=new Map(list.map(item=>[item.id,item]));
        const nextOverride=playbackQueueOverrideRef.current
          .map(item=>byId.get(item.id))
          .filter((item):item is Track=>!!item&&isPlayableQueueTrack(item));
        const changed=nextOverride.length!==playbackQueueOverrideRef.current.length||nextOverride.some((item,i)=>item!==playbackQueueOverrideRef.current![i]);
        if(changed)setDailyQueueState(nextOverride.length?nextOverride:null,{themeId:dailyQueueThemeIdRef.current??undefined,date:dailyQueueDateRef.current??undefined});
      }
    }
    return list;
  },[setDailyQueueState]);
  useEffect(()=>{const prepared=(event:Event)=>{const track=(event as CustomEvent<Track>).detail;setTracks(previous=>{const next=previous.map(item=>item.id===track.id?track:item);syncPlayerTracks(next);return next;});};window.addEventListener('track-prepared',prepared);return()=>window.removeEventListener('track-prepared',prepared);},[]);
  const load=useCallback(async()=>{setLoading(true);setLoadError('');try{let [s]=await Promise.all([Promise.resolve(initialSession),refreshTracks()]);if(!alive.current)return;accept(s);if(s.payload.messages.some(m=>m.plan_steps?.some(step=>['pending','running','paused'].includes(step.status)))){await bus.execute({type:'conversation.restore',actor:'user',tier:'T0',summary:tr('恢复上次的整理', "Restore last session"),do:()=>rawPatch(latest=>({messages:latest.payload.messages.map(m=>restoreSteps(m,latest.payload.last_job_id))}))});}}catch{if(alive.current)setLoadError(tr('暂时没能读取上次的整理。', "Couldn’t load your last session."));}finally{if(alive.current)setLoading(false);}},[accept,refreshTracks,bus,initialSession.id]);
  useEffect(()=>{
    void load();
    const controller=new AbortController();
    const probeSeq=++accountVerifySeqRef.current;
    const probe=musicApi.account(controller.signal).then(a=>{
      if(!alive.current||controller.signal.aborted||probeSeq!==accountVerifySeqRef.current)return null;
      applyAccountState(a);
      setDailyAccountLock(false,false);
      return a;
    }).catch(err=>{
      const aborted=controller.signal.aborted||(err instanceof Error&&err.name==='AbortError');
      if(!aborted&&alive.current&&probeSeq===accountVerifySeqRef.current){
        const isAuth401=err instanceof ApiError&&err.status===401;
        setConnected('error');
        clearDailyStateOnAccountSwitch(isAuth401);
        setDailyAccountLock(isDailySurface(viewRefState.current.surface),true);
      }
      return null;
    });
    initialAccountPromiseRef.current=probe;
    return()=>{controller.abort();};
  },[load,applyAccountState,clearDailyStateOnAccountSwitch,setDailyAccountLock]);
  useEffect(()=>bus.subscribe(types=>{
    renderHistory(n=>n+1);
    if(types.has('playlist.save')||types.has('criteria.save'))setSavedRevision(n=>n+1);
  }),[bus]);
  async function changeHistory(redo=false) {
    const summary=await (redo?bus.redo():bus.undo());
    if(summary)notify(`${redo?tr('已恢复', "Redone"):tr('已撤销', "Undone")} · ${summary}`);
    return summary;
  }
  useEffect(()=>bindUndoKeys(bus,notify),[bus,notify]);
  useEffect(()=>{bus.onTakeover=()=>{setTakeover(true);notify(tr('你接管了操作，助手已暂停', "You took over. The assistant is paused."));};bus.onExecuted=c=>{if(c.actor==='ai'&&c.targetKey){setHighlight(c.targetKey);clearTimeout(glowTimer.current);glowTimer.current=setTimeout(()=>setHighlight(''),1200);}};return ()=>{bus.onTakeover=undefined;bus.onExecuted=undefined;};},[bus,notify]);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;chatRequest.current?.abort();dailyGetAbortRef.current?.abort();silentDailySyncAbortRef.current?.abort();dailySyncAbortRef.current?.abort();accountVerifyAbortRef.current?.abort();setDailyQueueLocked(false);stopImport.current=true;bus.activeAiBatch=null;clearTimeout(glowTimer.current);if(passiveRefreshTimerRef.current){clearTimeout(passiveRefreshTimerRef.current);passiveRefreshTimerRef.current=undefined;}if(jobFinishRetryTimerRef.current){clearTimeout(jobFinishRetryTimerRef.current);jobFinishRetryTimerRef.current=undefined;}jobFinishGenerationRef.current+=1;};},[bus]);

  const resolveCompactTrack=useCallback((compact:CompactTrack):Track=>{
    const full=tracksRef.current.find(t=>t.id===compact.id);
    if(full)return full;
    return {
      id:compact.id,
      title:compact.title,
      artist:compact.artist||'',
      album:compact.album||'',
      source:compact.source||'netease',
      platform_id:compact.platform_id??null,
      duration:compact.duration||0,
      cover:compact.cover||null,
      analysis:null,
      error:compact.error??null,
      playable:Boolean(compact.playable),
    };
  },[]);

  const playDailyQueue=useCallback(async(rawQueue:CompactTrack[],startTrackId?:string)=>{
    if(dailyVerifyingAccountRef.current)return;
    const today=localTodayKey();
    if(dailyDataRef.current&&(dailyDataRef.current.is_stale_date||(dailyDataRef.current.date&&dailyDataRef.current.date!==today))){
      setDailyQueueState(null);
      notify(tr('日推已跨天，请刷新获取今日推荐。', "Refresh to get today’s Daily Picks."));
      return;
    }
    const resolved=rawQueue.map(resolveCompactTrack).filter(isPlayableQueueTrack);
    const activeThemeId=dailyDataRef.current?.theme_id??activeDailyThemeId();
    const queueDate=dailyDataRef.current?.date||today;
    if(startTrackId){
      const target=resolved.find(t=>t.id===startTrackId);
      if(!target){
        const existing=tracksRef.current.find(t=>t.id===startTrackId);
        const detail=existing?.error?friendly(existing.error):'';
        notify(detail?(isEnglish ? `Track unavailable · ${detail}` : `这首歌暂不可播：${detail}`):tr('这首歌暂不可播，已为你保留当前播放状态。', "This track is unavailable. Playback is unchanged."));
        return;
      }
      const curPlayer=getPlayerState();
      if(curPlayer.track?.id===target.id){
        setDailyQueueState(resolved,{bindIfCurrentInQueue:true,themeId:activeThemeId,date:queueDate});
        if(!curPlayer.playing&&!curPlayer.loading){
          if(canResumeCurrentTrack()){
            await resumePlayback();
              if(getPlayerState().error){
                await playTrack(target,{startSeconds:0,queueSource:'daily'});
              }
          }else{
            await playTrack(target,{startSeconds:0,queueSource:'daily'});
          }
        }
        return;
      }
      setDailyQueueState(resolved,{themeId:activeThemeId,date:queueDate});
      await playTrack(target,{startSeconds:0,queueSource:'daily'});
      return;
    }
    if(!resolved.length){
      setDailyQueueState(null);
      notify(tr('当前没有可播放的每日推荐曲目。', "No playable tracks in Daily Picks."));
      return;
    }
    const first=resolved[0];
    const curPlayer=getPlayerState();
    if(curPlayer.track?.id===first.id){
      setDailyQueueState(resolved,{bindIfCurrentInQueue:true,themeId:activeThemeId,date:queueDate});
      if(!curPlayer.playing&&!curPlayer.loading){
        if(canResumeCurrentTrack()){
          void resumePlayback().then(()=>{
            if(getPlayerState().error){
              void playTrack(first,{startSeconds:0,queueSource:'daily'});
            }
          });
        }else{
          void playTrack(first,{startSeconds:0,queueSource:'daily'});
        }
      }
      return;
    }
    setDailyQueueState(resolved,{themeId:activeThemeId,date:queueDate});
    void playTrack(first,{startSeconds:0,queueSource:'daily'});
  },[notify,resolveCompactTrack,setDailyQueueState,activeDailyThemeId]);

  const syncDailyQueueFromResponse=useCallback((
    data:DailyRecommendationsResponse,
    opts:{autoSwitchPlayback?:boolean;allowQueueUpdate?:boolean}={},
  )=>{
    if(dailyVerifyingAccountRef.current)return;
    const activeId=activeDailyThemeId();
    if(data.theme_id!==activeId)return;
    const today=localTodayKey();
    const isStale=Boolean(data.is_stale_date||(data.date&&data.date!==today));
    const curPlayer=getPlayerState();
    if(isStale){
      if(curPlayer.queueSource==='daily'||playbackQueueOverrideRef.current!==null){
        setDailyQueueState(null);
      }
      return;
    }
    const queueDate=data.date||today;
    const resolved=data.playback_queue.map(resolveCompactTrack).filter(isPlayableQueueTrack);
    if(opts.autoSwitchPlayback&&(curPlayer.playing||curPlayer.loading)){
      if(resolved.length>0){
        const first=resolved[0];
        if(curPlayer.track?.id===first.id){
          setDailyQueueState(resolved,{bindIfCurrentInQueue:true,themeId:data.theme_id,date:queueDate});
        }else{
          setDailyQueueState(resolved,{themeId:data.theme_id,date:queueDate});
          void playTrack(first,{startSeconds:0,queueSource:'daily'});
        }
      }else{
        setDailyQueueState(null);
      }
      return;
    }
    if(opts.allowQueueUpdate&&curPlayer.queueSource==='daily'&&dailyQueueThemeIdRef.current===data.theme_id){
      setDailyQueueState(resolved.length?resolved:null,{themeId:data.theme_id,date:queueDate});
    }
  },[resolveCompactTrack,setDailyQueueState,activeDailyThemeId]);

  const runSilentAutoSync=useCallback((
    serverToday:string,
    syncAccountKey:string,
    requestedThemeId:ThemeId,
    accountEpochAtStart:number,
    getSeqAtStart:number,
  ):Promise<DailyRecommendationsResponse|null>=>{
    const syncKey=`${serverToday}:${syncAccountKey}`;
    if(autoSyncedKeysRef.current.has(syncKey)||manualDailySyncRef.current){
      return Promise.resolve(null);
    }
    if(silentDailySyncKeyRef.current===syncKey&&silentDailySyncPromiseRef.current){
      return silentDailySyncPromiseRef.current;
    }
    silentDailySyncAbortRef.current?.abort();
    const syncController=new AbortController();
    silentDailySyncAbortRef.current=syncController;
    silentDailySyncKeyRef.current=syncKey;
    const syncPromise=(async():Promise<DailyRecommendationsResponse|null>=>{
      beginDailySync();
      try{
        const synced=await dailyApi.sync({
          force:false,
          auto_analyze:true,
          passive:true,
          theme_id:requestedThemeId,
          include_counts:true,
        },syncController.signal);
        if(!alive.current||syncController.signal.aborted||accountEpochAtStart!==accountEpochRef.current||manualDailySyncRef.current){
          return null;
        }
        if(synced.netease_logged_in===false){
          if(connectedRef.current!==false)skipNextDisconnectFetchRef.current=true;
          applyAccountState({connected:false});
          clearDailyStateOnAccountSwitch(true);
          const curThemeId=activeDailyThemeId();
          if(synced.theme_id===curThemeId){
            recordDailyPayload(synced);
          }else if(isDailySurface(viewRefState.current.surface)){
            void fetchDailyRef.current?.(curThemeId,{silentAutoSync:false});
          }
          return null;
        }
        const syncFailed=synced.sync_ok===false||synced.refresh_succeeded===false||Boolean(synced.error);
        const syncMarkDate=(synced.is_stale_date||(synced.date&&synced.today&&synced.date!==synced.today))
          ?(synced.date||synced.today||serverToday)
          :(synced.today||synced.date||serverToday);
        if(synced.netease_logged_in){
          autoSyncedKeysRef.current.add(`${syncMarkDate}:${syncAccountKey}`);
        }
        lastKnownDateRef.current=synced.today||localTodayKey();
        if(!syncFailed&&(synced.has_cached_data??synced.synced)){
          void refreshTracks().catch(()=>{});
        }
        const currentActiveId=activeDailyThemeId();
        const stillSameScene=currentActiveId===requestedThemeId&&getSeqAtStart===dailyGetSeqRef.current;
        if(stillSameScene){
          recordDailyPayload(synced);
        }else{
          const today=localTodayKey();
          const syncedIsStale=Boolean(synced.is_stale_date||(synced.date&&synced.date!==today));
          if(!syncedIsStale&&synced.theme_counts&&Object.keys(synced.theme_counts).length>0){
            setDailyThemeCounts({date:synced.date||today,counts:synced.theme_counts});
          }
          if(isDailySurface(viewRefState.current.surface)){
            void (async()=>{
              if(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current&&dailyGetPromiseRef.current){
                await dailyGetPromiseRef.current.catch(()=>null);
              }
              if(
                alive.current&&
                accountEpochAtStart===accountEpochRef.current&&
                isDailySurface(viewRefState.current.surface)&&
                !manualDailySyncRef.current&&
                !(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current)
              ){
                await fetchDailyRef.current?.(activeDailyThemeId(),{silentAutoSync:false});
              }
            })();
          }
        }
        return synced;
      }catch(err){
        if(!(err instanceof Error&&err.name==='AbortError')&&syncKey){
          autoSyncedKeysRef.current.add(syncKey);
        }
        return null;
      }finally{
        if(silentDailySyncAbortRef.current===syncController){
          silentDailySyncAbortRef.current=null;
          silentDailySyncKeyRef.current=null;
          silentDailySyncPromiseRef.current=null;
        }
        endDailySync();
      }
    })();
    silentDailySyncPromiseRef.current=syncPromise;
    return syncPromise;
  },[activeDailyThemeId,applyAccountState,beginDailySync,clearDailyStateOnAccountSwitch,endDailySync,recordDailyPayload,refreshTracks]);

  const fetchDaily=useCallback(async(
    targetThemeId?:ThemeId,
    opts:{silentAutoSync?:boolean;autoSwitchPlayback?:boolean;isRollover?:boolean}={},
  ):Promise<DailyRecommendationsResponse|null>=>{
    const activeId=targetThemeId||activeDailyThemeId();
    dailyGetAbortRef.current?.abort();
    const controller=new AbortController();
    dailyGetAbortRef.current=controller;
    dailyGetThemeIdRef.current=activeId;
    dailyGetSilentSyncRef.current=Boolean(opts.silentAutoSync);
    dailyGetAutoSwitchRef.current=Boolean(opts.autoSwitchPlayback);
    const getSeq=++dailyGetSeqRef.current;
    const syncEpochAtStart=dailySyncCompleteSeqRef.current;
    const accountEpochAtStart=accountEpochRef.current;
    const isFreshGet=()=>
      alive.current&&
      !controller.signal.aborted&&
      getSeq===dailyGetSeqRef.current&&
      syncEpochAtStart===dailySyncCompleteSeqRef.current&&
      accountEpochAtStart===accountEpochRef.current&&
      activeDailyThemeId()===activeId;

    const runPromise=(async()=>{
      beginDailyLoading();
      try{
        let data=await dailyApi.get(activeId,true,undefined,controller.signal);
        if(!isFreshGet())return null;
        const serverToday=data.today||data.date||localTodayKey();
        lastKnownDateRef.current=data.today||localTodayKey();
        recordDailyPayload(data);

        const hasCached=Boolean(data.has_cached_data??data.synced);
        if(opts.silentAutoSync&&!hasCached&&data.netease_logged_in&&!manualDailySyncRef.current){
          let syncAccountKey=accountKeyRef.current;
          if(!syncAccountKey){
            try{
              const acct=(connectedRef.current===null&&initialAccountPromiseRef.current)
                ?await initialAccountPromiseRef.current
                :await musicApi.account(controller.signal);
              if(!isFreshGet())return null;
              if(acct?.connected){
                applyAccountState(acct);
                syncAccountKey=deriveAccountKey(acct);
              }else if(accountKeyRef.current){
                syncAccountKey=accountKeyRef.current;
              }
            }catch{
              // Account lookup failure leaves silent sync unmarked.
            }
          }
          if(syncAccountKey){
            const synced=await runSilentAutoSync(serverToday,syncAccountKey,activeId,accountEpochAtStart,getSeq);
            if(!isFreshGet()||!synced||synced.theme_id!==activeId)return null;
            data=synced;
          }
        }

        if(!isFreshGet())return null;
        if(isDailySurface(viewRefState.current.surface)||getPlayerState().queueSource==='daily'){
          syncDailyQueueFromResponse(data,{
            autoSwitchPlayback:opts.autoSwitchPlayback,
          });
        }
        return data;
      }catch(err){
        const isAborted=controller.signal.aborted||(err instanceof Error&&err.name==='AbortError');
        if(!isAborted&&alive.current&&accountEpochAtStart===accountEpochRef.current){
          const today=localTodayKey();
          const curDaily=dailyDataRef.current;
          if(curDaily&&(curDaily.is_stale_date||(curDaily.date&&curDaily.date!==today))){
            if(playbackQueueOverrideRef.current!==null||getPlayerState().queueSource==='daily'){
              setDailyQueueState(null);
            }
            setDailyThemeCounts(null);
            setDailyData(prev=>prev&&(prev.is_stale_date||(prev.date&&prev.date!==today))?{...prev,is_stale_date:true,items:[],playback_queue:[]}:prev);
            if(opts.isRollover){
              notify(tr('日推已跨天，刷新失败，请点击刷新获取今日推荐。', "Refresh failed. Try again to get today’s picks."));
            }
          }
        }
        return null;
      }finally{
        if(dailyGetAbortRef.current===controller){
          dailyGetAbortRef.current=null;
          dailyGetThemeIdRef.current=null;
          dailyGetSilentSyncRef.current=false;
          dailyGetAutoSwitchRef.current=false;
          dailyGetPromiseRef.current=null;
        }
        endDailyLoading();
      }
    })();
    dailyGetPromiseRef.current=runPromise;
    return runPromise;
  },[activeDailyThemeId,applyAccountState,beginDailyLoading,endDailyLoading,notify,recordDailyPayload,runSilentAutoSync,setDailyQueueState,syncDailyQueueFromResponse]);
  fetchDailyRef.current=fetchDaily;

  const handleDailySync=useCallback(async(force=true)=>{
    if(manualDailySyncRef.current)return;
    const activeId=activeDailyThemeId();
    const getSeqAtStart=dailyGetSeqRef.current;
    dailyGetAbortRef.current?.abort();
    silentDailySyncAbortRef.current?.abort();
    silentDailySyncAbortRef.current=null;
    silentDailySyncKeyRef.current=null;
    silentDailySyncPromiseRef.current=null;
    dailySyncAbortRef.current?.abort();
    const controller=new AbortController();
    dailySyncAbortRef.current=controller;
    const syncSeq=++dailySyncSeqRef.current;
    const startVerifySeq=accountVerifySeqRef.current;
    const accountEpochAtStart=accountEpochRef.current;
    let correctiveSceneRefresh=false;
    manualDailySyncRef.current=true;
    beginDailySync();
    try{
      const data=await dailyApi.sync({
        force,
        auto_analyze:true,
        passive:false,
        theme_id:activeId,
        include_counts:true,
      },controller.signal);
      if(!alive.current||controller.signal.aborted||syncSeq!==dailySyncSeqRef.current||accountEpochAtStart!==accountEpochRef.current)return;
      if(data.netease_logged_in===false){
        if(connectedRef.current!==false)skipNextDisconnectFetchRef.current=true;
        applyAccountState({connected:false});
        clearDailyStateOnAccountSwitch(true);
        if(startVerifySeq===accountVerifySeqRef.current){
          accountVerifyAbortRef.current?.abort();
          accountVerifyAbortRef.current=null;
          accountVerifySeqRef.current+=1;
          setDailyAccountLock(false,false);
        }
        const curThemeId=activeDailyThemeId();
        if(data.theme_id===curThemeId){
          recordDailyPayload(data);
        }else if(isDailySurface(viewRefState.current.surface)){
          void fetchDaily(curThemeId,{silentAutoSync:false});
        }
        notify(friendly(data.error||tr('请先在设置中连接网易云后再同步每日推荐', "Connect NetEase in Settings to sync Daily Picks.")));
        return;
      }
      if(
        activeDailyThemeId()===activeId||
        dailyGetSeqRef.current===getSeqAtStart||
        !(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current)
      ){
        dailySyncCompleteSeqRef.current+=1;
        dailyGetSeqRef.current+=1;
        if(dailyGetAbortRef.current&&!dailyGetAutoSwitchRef.current){
          dailyGetAbortRef.current.abort();
        }
      }
      lastKnownDateRef.current=data.today||localTodayKey();
      const failed=data.sync_ok===false||data.refresh_succeeded===false||Boolean(data.error);
      const hasCached=Boolean(data.has_cached_data??data.synced);
      const serverMarkDate=(data.is_stale_date||(data.date&&data.today&&data.date!==data.today))
        ?(data.date||data.today||localTodayKey())
        :(data.today||data.date||localTodayKey());
      const activeSyncKey=accountKeyRef.current?`${serverMarkDate}:${accountKeyRef.current}`:'';
      if(!failed&&data.netease_logged_in&&activeSyncKey){
        autoSyncedKeysRef.current.add(activeSyncKey);
      }
      if(!failed&&(data.sync_ok===true||data.netease_logged_in)){
        if(startVerifySeq===accountVerifySeqRef.current){
          accountVerifyAbortRef.current?.abort();
          accountVerifyAbortRef.current=null;
          accountVerifySeqRef.current+=1;
          setDailyAccountLock(false,false);
        }
      }
      if(activeDailyThemeId()===activeId){
        recordDailyPayload(data);
        if(!failed)syncDailyQueueFromResponse(data,{allowQueueUpdate:true});
      }else{
        const today=localTodayKey();
        const isStale=Boolean(data.is_stale_date||(data.date&&data.date!==today));
        if(!isStale&&data.theme_counts&&Object.keys(data.theme_counts).length>0){
          setDailyThemeCounts({date:data.date||today,counts:data.theme_counts});
        }
        correctiveSceneRefresh=isDailySurface(viewRefState.current.surface);
      }
      if(failed){
        if(!data.netease_logged_in){
          notify(friendly(data.error||tr('请先在设置中连接网易云后再同步每日推荐', "Connect NetEase in Settings to sync Daily Picks.")));
        }else if(hasCached){
          const baseErr=data.error?friendly(data.error):tr('刷新今日每日推荐失败', "Couldn’t refresh Daily Picks.");
          notify((isEnglish ? `${baseErr}. Kept ${data.daily_total} cached picks.` : `${baseErr}，已保留上次缓存的 ${data.daily_total} 首日推。`));
        }else{
          notify(friendly(data.error||tr('同步今日每日推荐失败，请稍后重试。', "Couldn’t sync Daily Picks. Try again shortly.")));
        }
      }else{
        void refreshTracks().catch(()=>{});
        notify((isEnglish ? `Synced ${data.daily_total} tracks for today` : `已同步今日每日推荐（共 ${data.daily_total} 首）`));
      }
    }catch(e){
      if(e instanceof Error&&e.name==='AbortError')return;
      if(alive.current)notify(friendly(e instanceof Error?e.message:tr('同步今日每日推荐失败，请稍后重试。', "Couldn’t sync Daily Picks. Try again shortly.")));
    }finally{
      if(dailySyncAbortRef.current===controller)dailySyncAbortRef.current=null;
      const isLatestManualSync=syncSeq===dailySyncSeqRef.current;
      if(isLatestManualSync)manualDailySyncRef.current=false;
      endDailySync();
      if(correctiveSceneRefresh&&alive.current&&isLatestManualSync&&accountEpochAtStart===accountEpochRef.current&&isDailySurface(viewRefState.current.surface)){
        void (async()=>{
          if(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current&&dailyGetPromiseRef.current){
            await dailyGetPromiseRef.current.catch(()=>null);
          }
          if(
            alive.current&&
            syncSeq===dailySyncSeqRef.current&&
            accountEpochAtStart===accountEpochRef.current&&
            isDailySurface(viewRefState.current.surface)&&
            !manualDailySyncRef.current&&
            !(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current)
          ){
            await fetchDaily(activeDailyThemeId(),{silentAutoSync:false});
          }
        })();
      }
    }
  },[activeDailyThemeId,applyAccountState,beginDailySync,clearDailyStateOnAccountSwitch,endDailySync,fetchDaily,notify,recordDailyPayload,refreshTracks,setDailyAccountLock,syncDailyQueueFromResponse]);

  const schedulePassiveDailyRefresh=useCallback(()=>{
    if(passiveRefreshTimerRef.current)return;
    passiveRefreshTimerRef.current=setTimeout(()=>{
      passiveRefreshTimerRef.current=undefined;
      if(!alive.current||!isDailySurface(viewRefState.current.surface)||manualDailySyncRef.current)return;
      const needsRefresh=(d:DailyRecommendationsResponse|null)=>Boolean(
        d&&!d.analyzing_job_id&&(
          (d.unanalyzed_count||0)>0||
          d.playback_mode==='pending'||
          Boolean(d.evidence_incomplete)||
          (d.missing_reference_ids?.length||0)>0||
          Boolean(d.pending_text_embedding)
        ),
      );
      if(!needsRefresh(dailyDataRef.current))return;
      void (async()=>{
        try{await refreshTracks();}
        catch{/* Track refresh error must not block Hero daily refresh. */}
        finally{
          if(alive.current&&isDailySurface(viewRefState.current.surface)&&!manualDailySyncRef.current){
            if(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current&&dailyGetPromiseRef.current){
              await dailyGetPromiseRef.current.catch(()=>null);
              if(!alive.current||!isDailySurface(viewRefState.current.surface)||manualDailySyncRef.current)return;
              if(!needsRefresh(dailyDataRef.current))return;
              if(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current)return;
            }
            await fetchDaily(activeDailyThemeId());
          }
        }
      })();
    },600);
  },[activeDailyThemeId,fetchDaily,refreshTracks]);

  useEffect(()=>{
    const refresh=()=>{
      void refreshTracks().then(()=>rescore(value=>value+1)).catch(()=>{});
      if(isDailySurface(viewRefState.current.surface)){
        const cur=dailyDataRef.current;
        if(cur&&!cur.analyzing_job_id&&((cur.unanalyzed_count||0)>0||cur.playback_mode==='pending'||cur.evidence_incomplete||(cur.missing_reference_ids?.length||0)>0||cur.pending_text_embedding)){
          schedulePassiveDailyRefresh();
        }
      }
    };
    window.addEventListener('background-analysis-progress',refresh);
    return()=>window.removeEventListener('background-analysis-progress',refresh);
  },[refreshTracks,schedulePassiveDailyRefresh]);

  const verifyHeroAccount=useCallback(async(opts:{triggerFetchIfMissing?:boolean}={})=>{
    if(!alive.current||!isDailySurface(viewRefState.current.surface))return;
    const prevConnectedAtStart=connectedRef.current;
    const prevKeyAtStart=accountKeyRef.current;
    const wasVerifyError=dailyVerifyErrorRef.current;
    const verifySeq=++accountVerifySeqRef.current;
    accountVerifyAbortRef.current?.abort();
    const controller=new AbortController();
    accountVerifyAbortRef.current=controller;
    setDailyAccountLock(true,wasVerifyError);
    try{
      const acct=await musicApi.account(controller.signal);
      if(!alive.current||controller.signal.aborted||verifySeq!==accountVerifySeqRef.current)return;
      if(accountVerifyAbortRef.current===controller)accountVerifyAbortRef.current=null;
      applyAccountState(acct);
      setDailyAccountLock(false,false);
      if(acct.connected){
        const nextKey=deriveAccountKey(acct);
        const willTriggerEffect=prevConnectedAtStart!==true||prevKeyAtStart!==nextKey;
        if((opts.triggerFetchIfMissing||dailyLoadingCountRef.current===0)&&!willTriggerEffect&&!dailyDataRef.current){
          void fetchDaily(activeDailyThemeId(),{silentAutoSync:true});
        }else if(!willTriggerEffect&&dailyDataRef.current){
          syncDailyQueueFromResponse(dailyDataRef.current);
        }
      }
    }catch(err){
      const aborted=controller.signal.aborted||(err instanceof Error&&err.name==='AbortError');
      if(aborted||!alive.current||verifySeq!==accountVerifySeqRef.current)return;
      if(accountVerifyAbortRef.current===controller)accountVerifyAbortRef.current=null;
      setConnected('error');
      clearDailyStateOnAccountSwitch(err instanceof ApiError&&err.status===401);
      setDailyAccountLock(true,true);
    }
  },[activeDailyThemeId,applyAccountState,clearDailyStateOnAccountSwitch,fetchDaily,setDailyAccountLock,syncDailyQueueFromResponse]);

  const handleDailyAnalyze=useCallback(async()=>{
    if(dailyAnalyzing)return;
    const activeId=activeDailyThemeId();
    setDailyAnalyzing(true);
    try{
      const today=localTodayKey();
      const curDaily=dailyDataRef.current;
      const locallyStale=Boolean(curDaily?.is_stale_date||(curDaily?.date&&curDaily.date!==today));
      if(locallyStale){
        lastKnownDateRef.current=today;
        await handleDailySync(false);
        return;
      }
      const res=await dailyApi.analyze({theme_id:activeId});
      if(!alive.current)return;
      if(res.stale_date){
        lastKnownDateRef.current=res.today||today;
        notify(friendly(res.message||tr('日期已跨天，正在为你同步今日每日推荐…', "Syncing the new day’s picks…")));
        await handleDailySync(false);
        return;
      }
      if(res.message)notify(friendly(res.message));
      await fetchDaily(activeDailyThemeId());
    }catch(e){
      if(alive.current)notify(friendly(e instanceof Error?e.message:tr('启动每日推荐分析失败，请重试。', "Couldn’t analyze Daily Picks. Try again.")));
    }finally{
      if(alive.current)setDailyAnalyzing(false);
    }
  },[activeDailyThemeId,dailyAnalyzing,fetchDaily,handleDailySync,notify]);

  useEffect(()=>{
    const prev=heroFetchStateRef.current;
    heroFetchStateRef.current={surface,connected,accountKey};
    if(!isDailySurface(surface))return;

    const targetThemeId=activeDailyThemeId();
    if(dailyQueueDateRef.current&&dailyQueueDateRef.current!==localTodayKey()){
      setDailyQueueState(null);
      setDailyThemeCounts(null);
    }
    if(!prev){
      void fetchDaily(targetThemeId,{silentAutoSync:true});
      return;
    }

    if(!isDailySurface(prev.surface)){
      void verifyHeroAccount({triggerFetchIfMissing:false});
      void fetchDaily(targetThemeId,{silentAutoSync:true});
      return;
    }

    if(prev.surface!==surface){
      const today=localTodayKey();
      const cur=dailyDataRef.current;
      const staleOrMismatch=!cur||cur.theme_id!==targetThemeId||Boolean(cur.is_stale_date)||(Boolean(cur.date)&&cur.date!==today);
      if(
        staleOrMismatch&&
        dailyGetAbortRef.current&&
        dailyGetPromiseRef.current&&
        dailyGetThemeIdRef.current===targetThemeId&&
        (surface!=='daily'||dailyGetSilentSyncRef.current)
      ){
        return;
      }
      if(staleOrMismatch){
        void fetchDaily(targetThemeId,{
          silentAutoSync:surface==='daily',
        });
      }
      return;
    }

    const keyChanged=prev.accountKey!==accountKey;
    const connectedChanged=prev.connected!==connected;
    if(!keyChanged&&!connectedChanged)return;

    if(prev.connected===null){
      if(connected==='error'){
        if(dailyDataRef.current||playbackQueueOverrideRef.current||getPlayerState().queueSource==='daily'){
          clearDailyStateOnAccountSwitch(false);
        }
        if(!dailyVerifyErrorRef.current){
          setDailyAccountLock(true,true);
        }
        return;
      }
      if(connected===false){
        if(skipNextDisconnectFetchRef.current){
          skipNextDisconnectFetchRef.current=false;
          return;
        }
        if(dailyClearedForDisconnectRef.current){
          dailyClearedForDisconnectRef.current=false;
          void fetchDaily(targetThemeId,{silentAutoSync:true});
        }
        return;
      }
      if(dailyDataRef.current&&!dailyDataRef.current.netease_logged_in){
        void fetchDaily(targetThemeId,{silentAutoSync:true});
      }else if(!dailyDataRef.current&&dailyLoadingCountRef.current===0){
        void fetchDaily(targetThemeId,{silentAutoSync:true});
      }
      return;
    }

    dailyClearedForDisconnectRef.current=false;
    if(connected===false&&skipNextDisconnectFetchRef.current){
      skipNextDisconnectFetchRef.current=false;
      return;
    }
    if(connected==='error'){
      if(dailyDataRef.current||playbackQueueOverrideRef.current||getPlayerState().queueSource==='daily'){
        clearDailyStateOnAccountSwitch(false);
      }
      if(!dailyVerifyErrorRef.current){
        setDailyAccountLock(true,true);
      }
      return;
    }
    void fetchDaily(targetThemeId,{silentAutoSync:true});
  },[surface,connected,accountKey,activeDailyThemeId,clearDailyStateOnAccountSwitch,fetchDaily,setDailyAccountLock,setDailyQueueState,verifyHeroAccount]);

  const onDailySurface=isDailySurface(surface);
  useEffect(()=>{
    if(!onDailySurface)return;
    let midnightTimer:ReturnType<typeof setTimeout>|undefined;
    const checkRollover=(probeAccount=false)=>{
      if(probeAccount){
        void verifyHeroAccount({triggerFetchIfMissing:false});
      }
      const today=localTodayKey();
      const curDaily=dailyDataRef.current;
      const queueStale=Boolean(dailyQueueDateRef.current&&dailyQueueDateRef.current!==today);
      const rolled=lastKnownDateRef.current!==today||Boolean(curDaily?.is_stale_date)||Boolean(curDaily?.date&&curDaily.date!==today)||queueStale;
      if(rolled){
        lastKnownDateRef.current=today;
        if(playbackQueueOverrideRef.current!==null||getPlayerState().queueSource==='daily'){
          setDailyQueueState(null);
        }
        setDailyThemeCounts(prev=>(prev&&prev.date===today?prev:null));
        void fetchDaily(activeDailyThemeId(),{silentAutoSync:true,isRollover:true});
      }
    };
    const scheduleMidnight=()=>{
      if(midnightTimer)clearTimeout(midnightTimer);
      const now=new Date();
      const nextMidnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1,0,0,2);
      const delay=Math.max(1000,nextMidnight.getTime()-now.getTime());
      midnightTimer=setTimeout(()=>{
        if(!alive.current)return;
        checkRollover(false);
        scheduleMidnight();
      },delay);
    };
    const onVisibility=()=>{if(document.visibilityState==='visible')checkRollover(true);};
    const onFocus=()=>{checkRollover(true);};
    scheduleMidnight();
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('focus',onFocus);
    return()=>{
      if(midnightTimer)clearTimeout(midnightTimer);
      document.removeEventListener('visibilitychange',onVisibility);
      window.removeEventListener('focus',onFocus);
      if(jobFinishRetryTimerRef.current){
        clearTimeout(jobFinishRetryTimerRef.current);
        jobFinishRetryTimerRef.current=undefined;
      }
      jobFinishGenerationRef.current+=1;
      const hadPendingVerify=Boolean(accountVerifyAbortRef.current);
      if(hadPendingVerify){
        accountVerifyAbortRef.current?.abort();
        accountVerifyAbortRef.current=null;
        accountVerifySeqRef.current+=1;
      }
      if(dailyVerifyingAccountRef.current&&(getPlayerState().queueSource==='daily'||playbackQueueOverrideRef.current!==null)){
        setDailyQueueState(null);
      }
      setDailyAccountLock(false,false);
    };
  },[onDailySurface,activeDailyThemeId,fetchDaily,verifyHeroAccount,setDailyAccountLock,setDailyQueueState]);

  const needsPassiveDailySse=Boolean(
    onDailySurface&&
    dailyData&&
    !dailyData.analyzing_job_id&&
    (
      (dailyData.unanalyzed_count||0)>0||
      dailyData.playback_mode==='pending'||
      Boolean(dailyData.evidence_incomplete)||
      (dailyData.missing_reference_ids?.length||0)>0||
      Boolean(dailyData.pending_text_embedding)
    ),
  );
  useEffect(()=>{
    if(!needsPassiveDailySse)return;
    let disposed=false;
    let didInitialCheck=false;
    let lastBgCompleted:number|null=null;
    let lastBgStatus:string|null=null;
    const stream=new EventSource(`/api/events?lang=${locale}`);
    const triggerInitialCheck=()=>{
      if(disposed||!alive.current||didInitialCheck)return;
      didInitialCheck=true;
      schedulePassiveDailyRefresh();
    };
    stream.addEventListener('connected',triggerInitialCheck);
    stream.onopen=triggerInitialCheck;
    const onTrackAnalyzed=()=>{
      if(disposed||!alive.current)return;
      schedulePassiveDailyRefresh();
    };
    const onBgProgress=(event:Event)=>{
      if(disposed||!alive.current)return;
      try{
        const payload=JSON.parse((event as MessageEvent).data) as {completed?:number;total?:number;status?:string};
        const completed=typeof payload.completed==='number'?payload.completed:null;
        const status=typeof payload.status==='string'?payload.status:null;
        const progressed=completed!==null&&(lastBgCompleted===null?completed>0:completed!==lastBgCompleted);
        const becameIdle=status==='idle'&&lastBgStatus!==null&&lastBgStatus!=='idle';
        if(completed!==null)lastBgCompleted=completed;
        if(status!==null)lastBgStatus=status;
        if(progressed||becameIdle||status==='idle'){
          schedulePassiveDailyRefresh();
        }
      }catch{
        schedulePassiveDailyRefresh();
      }
    };
    stream.addEventListener('track_analyzed',onTrackAnalyzed);
    stream.addEventListener('bg_progress',onBgProgress);
    stream.addEventListener('background_progress',onBgProgress);
    return()=>{
      disposed=true;
      stream.close();
      if(passiveRefreshTimerRef.current){
        clearTimeout(passiveRefreshTimerRef.current);
        passiveRefreshTimerRef.current=undefined;
      }
    };
  },[needsPassiveDailySse,schedulePassiveDailyRefresh]);

  useEffect(()=>{
    const jobId=dailyData?.analyzing_job_id;
    if(!jobId){setDailyJobProgress(null);return;}
    const accountEpochAtStart=accountEpochRef.current;
    if(jobFinishRetryTimerRef.current){
      clearTimeout(jobFinishRetryTimerRef.current);
      jobFinishRetryTimerRef.current=undefined;
    }
    jobFinishGenerationRef.current+=1;
    const terminalStates=new Set(['completed','failed','cancelled','interrupted','outdated']);
    let disposed=false,finished=false,stream:EventSource|null=null,poll:ReturnType<typeof setInterval>|undefined,throttle:ReturnType<typeof setTimeout>|undefined;
    const controller=new AbortController();
    const close=()=>{stream?.close();stream=null;if(poll)clearInterval(poll);poll=undefined;};
    const scheduleRefresh=()=>{
      if(disposed||throttle)return;
      throttle=setTimeout(()=>{
        throttle=undefined;
        if(disposed||!alive.current)return;
        void (async()=>{
          try{await refreshTracks();}
          catch{/* Track refresh error must not block Hero daily refresh. */}
          finally{
            if(!disposed&&alive.current){
              if(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current&&dailyGetPromiseRef.current){
                await dailyGetPromiseRef.current.catch(()=>null);
              }
              if(!disposed&&alive.current&&!(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current)){
                await fetchDaily(activeDailyThemeId());
              }
            }
          }
        })();
      },600);
    };
    const finish=()=>{
      if(finished||disposed||!alive.current)return;
      finished=true;
      close();
      if(throttle){clearTimeout(throttle);throttle=undefined;}
      const finishGen=++jobFinishGenerationRef.current;
      setDailyJobProgress(null);
      setDailyData(prev=>(prev&&prev.analyzing_job_id===jobId?{...prev,analyzing_job_id:null}:prev));
      const canRefresh=()=>
        alive.current&&
        finishGen===jobFinishGenerationRef.current&&
        accountEpochAtStart===accountEpochRef.current&&
        isDailySurface(viewRefState.current.surface)&&
        !manualDailySyncRef.current;
      const runRefresh=async():Promise<DailyRecommendationsResponse|null|'yielded'>=>{
        if(!canRefresh())return 'yielded';
        if(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current&&dailyGetPromiseRef.current){
          await dailyGetPromiseRef.current.catch(()=>null);
        }
        if(!canRefresh()||(dailyGetAbortRef.current&&dailyGetAutoSwitchRef.current))return 'yielded';
        return fetchDaily(activeDailyThemeId());
      };
      void (async()=>{
        try{
          await refreshTracks();
        }catch{
          // Track refresh failure must never leave Hero stuck in analyzing state.
        }finally{
          const refreshed=await runRefresh();
          if(refreshed===null&&canRefresh()){
            jobFinishRetryTimerRef.current=setTimeout(()=>{
              jobFinishRetryTimerRef.current=undefined;
              void runRefresh();
            },1200);
          }
        }
      })();
    };
    const pollJob=async()=>{
      if(disposed||!alive.current)return;
      try{
        const j=await api<Job>(`/jobs/${encodeURIComponent(jobId)}`,undefined,undefined,controller.signal);
        if(disposed||!alive.current)return;
        setDailyJobProgress({jobId,progress:j.progress,total:j.total,message:j.message});
        if(terminalStates.has(j.status))finish();
      }catch{/* ignore poll error */}
    };
    const start=async()=>{
      try{
        const initial=await api<Job>(`/jobs/${encodeURIComponent(jobId)}`,undefined,undefined,controller.signal);
        if(disposed||!alive.current)return;
        if(terminalStates.has(initial.status)){finish();return;}
        setDailyJobProgress({jobId,progress:initial.progress,total:initial.total,message:initial.message});
        stream=new EventSource(`/api/events?lang=${locale}&job_id=${encodeURIComponent(jobId)}`);
        stream.addEventListener('job_snapshot',event=>{
          if(disposed||!alive.current)return;
          const v=JSON.parse((event as MessageEvent).data);
          setDailyJobProgress({jobId,progress:v.progress??0,total:v.total??0,message:v.message||''});
          if(terminalStates.has(v.status))finish();
        });
        stream.addEventListener('job_progress',event=>{
          if(disposed||!alive.current)return;
          const v=JSON.parse((event as MessageEvent).data);
          setDailyJobProgress(prev=>({jobId,progress:v.progress??prev?.progress??0,total:v.total??prev?.total??0,message:v.message||prev?.message||''}));
        });
        stream.addEventListener('track_analyzed',scheduleRefresh);
        for(const name of ['job_completed','job_failed','job_cancelled','job_interrupted','job_outdated']){
          stream.addEventListener(name,finish);
        }
        stream.onerror=()=>{
          if(disposed||!alive.current)return;
          stream?.close();stream=null;
          if(!poll)poll=setInterval(()=>void pollJob(),2500);
        };
      }catch{
        if(!disposed&&alive.current&&!poll)poll=setInterval(()=>void pollJob(),2500);
      }
    };
    void start();
    return()=>{
      disposed=true;
      controller.abort();
      close();
      if(throttle)clearTimeout(throttle);
      if(!finished&&jobFinishRetryTimerRef.current){
        clearTimeout(jobFinishRetryTimerRef.current);
        jobFinishRetryTimerRef.current=undefined;
      }
    };
  },[dailyData?.analyzing_job_id,activeDailyThemeId,fetchDaily,refreshTracks]);

  useEffect(()=>{
    if(!player.track&&playbackQueueOverrideRef.current){
      setDailyQueueState(null);
    }
  },[player.track,setDailyQueueState]);

  useEffect(()=>{
    const onEnded=(event:Event)=>{
      if(getPlayerState().queueSource!=='daily'||dailyVerifyingAccountRef.current)return;
      if(dailyQueueDateRef.current&&dailyQueueDateRef.current!==localTodayKey()){
        setDailyQueueState(null);
        return;
      }
      const endedId=(event as CustomEvent<{trackId?:string}>).detail?.trackId;
      const overrideQueue=playbackQueueOverrideRef.current;
      if(!endedId||!overrideQueue||!overrideQueue.length)return;
      const idx=overrideQueue.findIndex(t=>t.id===endedId);
      const remainingQueue=idx>=0?overrideQueue.slice(idx+1):overrideQueue;
      const nextTrack=remainingQueue.find(item=>{
        const latest=tracksRef.current.find(t=>t.id===item.id)||item;
        return isPlayableQueueTrack(latest);
      });
      if(nextTrack){
        void playTrack(nextTrack,{startSeconds:0,queueSource:'daily'});
      }
    };
    const onSkipped=(event:Event)=>{
      const detail=(event as CustomEvent<{skipped?:Track;next?:Track}>).detail;
      if(detail?.skipped?.title){
        notify((isEnglish ? `Skipped “${detail.skipped.title}” because it’s unavailable` : `《${detail.skipped.title}》暂不可播，已自动跳到下一首`));
      }
    };
    const onExhausted=(event:Event)=>{
      const detail=(event as CustomEvent<{message?:string}>).detail;
      if(detail?.message)notify(detail.message);
    };
    window.addEventListener('player-track-ended',onEnded);
    window.addEventListener('player-daily-skipped',onSkipped);
    window.addEventListener('player-daily-exhausted',onExhausted);
    return()=>{
      window.removeEventListener('player-track-ended',onEnded);
      window.removeEventListener('player-daily-skipped',onSkipped);
      window.removeEventListener('player-daily-exhausted',onExhausted);
    };
  },[notify,setDailyQueueState]);
  async function rawPatch(patchOrFactory:Partial<Payload>|((latest:Session)=>Partial<Payload>)) {
    if(!alive.current)throw new Error(tr('对话已切换', "Switched chats"));
    const s=current.current;if(!s)throw new Error(tr('还没准备好', "Not ready yet"));
    const sid=s.id;
    return runSessionWrite(sid,async()=>{
      if(!alive.current||current.current?.id!==sid)throw new Error(tr('对话已切换', "Switched chats"));
      const latest=current.current;
      const usedVersion=latest.payload.version;
      const patch=typeof patchOrFactory==='function'?patchOrFactory(latest):patchOrFactory;
      const next=await api<Session>(`/sessions/${sid}`,{...patch,expected_version:usedVersion},'PATCH');
      recordSessionVersion(next);
      accept(next);
    });
  }
  async function change(input:(payload:Payload)=>Partial<Payload>,summary:string,targetKey:string,actor:CommandActor='user',batchId?:string,afterApply?:()=>Promise<void>) {
    let previous:Partial<Payload>={};
    const result=await bus.executeStep({type:'session.patch',actor,tier:'T1',summary,targetKey,batchId,
      do:async()=>{let oldIds=new Set<string>();await rawPatch(latest=>{const p=latest.payload;const patch=input(p);
        if(patch.scope_ids!==undefined){
          const scope=new Set(patch.scope_ids);
          if(!scope.size)clearedScopeSessions.add(latest.id);
          patch.overrides={pinned_ids:(patch.overrides||p.overrides).pinned_ids.filter(id=>scope.has(id)),excluded_ids:(patch.overrides||p.overrides).excluded_ids.filter(id=>scope.has(id))};
          if(!scope.size&&p.scope_ids.length){patch.cutoff_count=null;patch.last_job_id='';}
        }
        if(scoringKey({...p,...patch})!==scoringKey(p)){
          if(p.opened_playlist_id && patch.opened_playlist_id===undefined)patch.opened_playlist_id='';
          // A manual rerank must never replace the list under an old Agent reply.
          const editsSelection=targetKey==='selection'||targetKey==='cutoff'||targetKey.startsWith('override:');
          const manualEdit=actor==='user'&&Boolean(p.last_job_id||p.result_owner==='manual')&&!patch.scope_ids;
          patch.result_owner??=editsSelection ? batchId||'manual' : patch.opened_playlist_id||manualEdit ? 'manual' : 'setup';
        }
        previous=Object.fromEntries(Object.keys(patch).map(key=>[key,p[key as keyof Payload]]));oldIds=new Set([...p.scope_ids,...p.criteria.positive_ids,...p.criteria.negative_ids]);return patch;});const next=current.current!.payload;const added=[...new Set([...next.scope_ids,...next.criteria.positive_ids,...next.criteria.negative_ids])].filter(id=>!oldIds.has(id));if(added.length)void analysisApi.enqueue(added).catch(()=>{});try{await afterApply?.();}catch(error){await rawPatch(previous);throw error;}},undo:()=>rawPatch(previous)});
    if('paused' in result)throw new Error('AI_PAUSED');
    return result;
  }
  const fingerprint=session?session.id+scoringKey(session.payload):'';
  const heroLaunchConsumed=useRef(false);
  useEffect(()=>{
    if(!initialHeroLaunch||loading||!session||heroLaunchConsumed.current)return;
    heroLaunchConsumed.current=true;
    onConsumeHeroLaunch();
    void send(initialHeroLaunch.text,initialHeroLaunch.images);
  },[initialHeroLaunch,loading,session?.id]);
  useEffect(()=>{if(!session||screening)return;if(screeningFailure.current){screeningFailure.current=false;return;}const controller=new AbortController();setScoreLoading(true);setScoreError('');
    void api<Scores>(`/sessions/${session.id}/rescore`,{},'POST',controller.signal).then(s=>{if(!controller.signal.aborted&&current.current&&current.current.id+scoringKey(current.current.payload)===fingerprint){scoresRef.current=s;setScores(s);}}).catch(()=>{if(!controller.signal.aborted)setScoreError(tr('暂时没能整理歌曲，请重试。', "Couldn’t organize tracks. Try again."));}).finally(()=>{if(!controller.signal.aborted)setScoreLoading(false);});return ()=>controller.abort();
  },[fingerprint,scoreRevision,screening]);
  const completedJobs=useRef(new Set<string>());
  const [renderedJob,setRenderedJob]=useState<string>();
  useEffect(()=>{
    const id=session?.payload.last_job_id;if(!id){setJob(null);return;}
    const terminalStates=new Set(['completed','failed','cancelled','interrupted','outdated']);
    let disposed=false,stream:EventSource|null=null,poll:ReturnType<typeof setInterval>|undefined,throttle:ReturnType<typeof setTimeout>|undefined;
    let refreshGeneration=0,refreshController:AbortController|null=null,polling=false;
    const controller=new AbortController();
    const live=()=>!disposed&&alive.current&&current.current?.payload.last_job_id===id;
    const close=()=>{stream?.close();stream=null;if(poll)clearInterval(poll);poll=undefined;};
    const refreshScores=async(completed=false)=>{
      const generation=++refreshGeneration;refreshController?.abort();const request=new AbortController();refreshController=request;
      try{await refreshTracks(request.signal);if(!live()||request.signal.aborted||generation!==refreshGeneration)return;
        const key=scoringKey(current.current!.payload);let result=await api<Scores>(`/sessions/${current.current!.id}/rescore`,{},'POST',request.signal);
        if(!live()||request.signal.aborted||generation!==refreshGeneration||key!==scoringKey(current.current!.payload))return;
        if(completed&&(hasActiveFeeling(current.current!.payload)||normalizeThemeId(current.current!.payload.theme_id)!=='default'))result=await applyAutoCutoff(result);
        if(live()&&!request.signal.aborted&&generation===refreshGeneration){
          scoresRef.current=result;setScores(result);setScoreError('');
          return true;
        }
      }catch(error){if(live()&&!request.signal.aborted)setScoreError(error instanceof Error?error.message:tr('暂时没能更新聆听结果。', "Couldn’t update the results."));}
    };
    const acceptJob=async(value:Job,liveCompletion=false)=>{
      if(!live())return;setJob(value);
      if(terminalStates.has(value.status)){
        close();if(throttle)clearTimeout(throttle);throttle=undefined;
        const completed=liveCompletion&&value.status==='completed'&&!completedJobs.current.has(id);
        if(completed)completedJobs.current.add(id);
        const refreshed=await refreshScores(completed);
        if(!live())return;
        if(value.status==='completed')setRenderedJob(id);
        if(current.current?.payload.messages.some(m=>m.plan_steps?.some(s=>s.job_id===id&&s.status==='running'))){
          const included=refreshed?selectedTrackIds(current.current.payload,scoresRef.current).length:undefined;
          await recordMessages(messages=>messages.map(m=>finishAnalysis(m,value,included)));
        }
        const currentView=viewRefState.current;
        if(liveCompletion&&(currentView.surface!=='workspace'||currentView.tab!=='results')){
          const label=value.status==='completed'?(refreshed?tr('音频分析已完成', "Audio analysis complete"):tr('分析已完成，结果尚未更新', "Analysis complete. Results haven’t updated yet.")):
            value.status==='cancelled'?tr('已停止本次分析', "Analysis stopped"):tr('本次分析未完成', "Analysis incomplete");
          notify(label,{label:tr('查看结果', "View results"),run:()=>navigate('results',viewRefState.current.surface==='chat')});
        }
      }
    };
    const pollJob=async()=>{if(!live()||polling)return;polling=true;try{const value=await api<Job>(`/jobs/${id}`,undefined,undefined,controller.signal);await acceptJob(value,true);}catch{if(live())setScoreError(tr('聆听进度暂时中断，正在重试。', "Progress interrupted. Retrying…"));}finally{polling=false;}};
    const begin=async()=>{
      try{const initial=await api<Job>(`/jobs/${id}`,undefined,undefined,controller.signal);await acceptJob(initial);if(!live()||terminalStates.has(initial.status))return;
        stream=new EventSource(`/api/events?lang=${locale}&job_id=${encodeURIComponent(id)}`);
        stream.addEventListener('job_snapshot',event=>{if(!live())return;const value=JSON.parse((event as MessageEvent).data);void acceptJob({...initial,...value,id},true);});
        stream.addEventListener('job_progress',event=>{if(live()){const value=JSON.parse((event as MessageEvent).data);setJob(old=>({...initial,...old,...value,id}));}});
        for(const name of ['job_completed','job_failed','job_cancelled','job_interrupted','job_outdated'])stream.addEventListener(name,()=>{
          close();void api<Job>(`/jobs/${id}`,undefined,undefined,controller.signal).then(value=>acceptJob(value,true)).catch(()=>{
            if(live()){setScoreError(tr('暂时没能读取聆听结果，正在重试。', "Couldn’t read results. Retrying…"));poll=setInterval(()=>void pollJob(),2500);}
          });
        });
        const scheduleRefresh=()=>{if(!live()||throttle)return;throttle=setTimeout(()=>{throttle=undefined;void refreshScores();},500);};
        stream.addEventListener('track_analyzed',scheduleRefresh);
        stream.onerror=()=>{if(!live())return;stream?.close();stream=null;if(!poll){notify(tr('进度连接中断，正在继续检查聆听进度。', "Connection lost. Checking progress…"));poll=setInterval(()=>void pollJob(),2500);}};
      }catch{if(live()){setScoreError(tr('聆听进度暂时中断，正在重试。', "Progress interrupted. Retrying…"));poll=setInterval(()=>void pollJob(),2500);}}
    };
    void begin();return()=>{disposed=true;controller.abort();refreshController?.abort();close();if(throttle)clearTimeout(throttle);};
  },[session?.payload.last_job_id,notify,refreshTracks]);



  function openPage(page: Page, alongside = true) {
    if (page === 'settings') {
      setOpenModelSettings(false);
      setDrawer('settings');
      return;
    }
    setDrawer(null);
    if (page === 'home') focusSurface('hero');
    else if (page === 'daily') openDailyPage();
    else {
      navigate(page, alongside);
      if (page === 'library') requestAnimationFrame(() => requestAnimationFrame(() => {
        const library = document.querySelector<HTMLDetailsElement>('details[data-entity-id="library"]');
        if (library) {
          library.open = true;
          library.scrollIntoView({block: 'start'});
        }
      }));
    }
  }
  function locate(entity:string,scroll=true,expand=false){
    const key=entity.startsWith('track:')?'override:'+entity.slice(6):entity==='workspace'?'scope':entity;
    setHighlight(key);clearTimeout(glowTimer.current);glowTimer.current=setTimeout(()=>setHighlight(''),1200);
    if(!scroll)return;
    if(entity==='player'){setDrawer(null);document.querySelector('[data-entity-id="player"]')?.scrollIntoView({block:'nearest'});return;}
    const page = navigationPage(entity);
    if(page){openPage(page,surface==='chat'||split);return;}
    if(entity.startsWith('track:')||entity==='cutoff'){viewRef.current='all';setResultView('all');}
    if(entity==='cutoff'){sortRef.current='score';setResultSort('score');}
    navigate(entity==='workspace'?'scope':entity==='criteria'?'taste':'results',surface==='chat'||split);
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const entities=Array.from(document.querySelectorAll<HTMLElement>('[data-entity-id]'));
      const target=entities.find(el=>el.dataset.entityId===entity) ??
        (entity.startsWith('track:') ? entities.find(el=>el.dataset.entityId==='ref:'+entity.slice(6)) : undefined);
      // Only a direct jump to a specific reference should expand the results group.
      const references=target?.closest<HTMLDetailsElement>('details.pinned-ref-group');
      if(references)references.open=true;
      if(expand)target?.querySelector<HTMLElement>('.track-row[aria-expanded="false"]')?.click();
      target?.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    }));
  }
  async function recordMessages(update:(messages:Message[])=>Message[]){
    await bus.execute({type:'conversation.record',actor:'user',tier:'T0',summary:tr('保留这次对话', "Keep this chat"),do:()=>rawPatch(latest=>({messages:update(latest.payload.messages).slice(-200)}))});
  }
  async function updateMessage(id:string,patch:Partial<Message>){await recordMessages(messages=>messages.map(m=>m.id===id?{...m,...patch}:m));}
  async function stepStatus(id:string,index:number,status:PlanStep['status'],info:Receipt={}){
    await recordMessages(messages=>messages.map(m=>m.id===id?stepReceipt(m,index,status,info):m));
  }
  async function changeView(view:'all'|'accepted'|'selected',actor:CommandActor='user',batchId?:string){let old=viewRef.current;await bus.executeStep({type:'results.view',actor,tier:'T1',batchId,targetKey:'selection',summary:tr('调整查看的歌曲', "Change visible tracks"),do:()=>{old=viewRef.current;viewRef.current=view;setResultView(view);},undo:()=>{viewRef.current=old;setResultView(old);}});}
  async function changeSort(nextSort:'score'|'title',actor:CommandActor='user',batchId?:string){let old=sortRef.current;await bus.executeStep({type:'results.sort',actor,tier:'T1',batchId,targetKey:'selection',summary:nextSort==='title'?tr('按歌名排序', "Sort by title"):tr('按契合度排序', "Sort by match"),do:()=>{old=sortRef.current;sortRef.current=nextSort;setResultSort(nextSort);},undo:()=>{sortRef.current=old;setResultSort(old);}});}
  const MUTATING_SPLIT_ACTIONS=new Set(['select_scope','adjust_axes','calibrate_axes','reset_axes','update_criteria','set_references','start_analysis','cancel_analysis','set_cutoff','update_results_selection','match_local_track','load_standard','import_netease','import_netease_likes','import_netease_playlist','organize_folders']);
  const READONLY_ACTIONS=new Set(['list_netease_playlists','search_library','search_netease','explain_matches','inspect_cover']);
  const tabForAction=(action:Action):StudioTab=>{
    if(isWorkspaceTab(action.jump_tab))return action.jump_tab;
    const target=actionTarget(action);
    if(target==='scope')return 'scope';
    if(target==='library')return 'library';
    if(target==='criteria'||target==='theme')return 'taste';
    if(target==='saved')return 'saved';
    return 'results';
  };
  const actionTarget=(a:Action)=>a.type==='set_favorite'?'favorite:'+a.arguments.track_id:a.type==='navigate'?(navigationPage(a.arguments?.page)||'workspace'):['select_scope','open_playlist','import_netease','import_netease_likes','import_netease_playlist','organize_folders','sync_daily_recommendations'].includes(a.type)?'scope':a.type==='set_cutoff'?'cutoff':['start_analysis','cancel_analysis'].includes(a.type)?'analysis':['prepare_playlist','save_local_playlist','export_playlist'].includes(a.type)?'playlist-actions':['play_track','control_player'].includes(a.type)?'player':['update_results_selection','match_local_track'].includes(a.type)?'selection':['set_theme','save_custom_theme','set_theme_song'].includes(a.type)?'theme':['control_ui','manage_session'].includes(a.type)?'workspace':'criteria';
  async function applyActions(actions:Action[],batchId:string,messageId:string,offset=0) {
    if(bus.activeAiBatch?.id!==batchId)bus.beginAiBatch(batchId,[...new Set(actions.map(actionTarget)),...(actions.some(a=>['scope','criteria','selection','analysis'].includes(actionTarget(a)))?['cutoff']:[]),...tracksRef.current.map(track=>'override:'+track.id)]);
    for(let index=0;index<actions.length;index++){
      if(!alive.current)return;
      if(chatRequest.current?.signal.aborted){await pauseRemaining(actions,index,batchId,messageId,offset,'cancelled');bus.endAiBatch(batchId);remaining.current=null;return;}
      if(bus.activeAiBatch?.pausedByUserTakeover){await pauseRemaining(actions,index,batchId,messageId,offset,'paused');return;}
      const action=actions[index],a=Object.fromEntries(Object.entries(action.arguments||{}).filter(([,v])=>v!==null));
      const info:Receipt={};
      if(action.status==='failed'){
        await stepStatus(messageId,offset+index,'failed',{receipt:action.error||tr('这一步没有完成', "Step incomplete")});
        await pauseRemaining(actions,index+1,batchId,messageId,offset,'cancelled');
        bus.endAiBatch(batchId);remaining.current=null;return;
      }
      if(READONLY_ACTIONS.has(action.type))continue;
      await stepStatus(messageId,offset+index,'running');
      if(chatRequest.current?.signal.aborted){await pauseRemaining(actions,index,batchId,messageId,offset,'cancelled');bus.endAiBatch(batchId);remaining.current=null;return;}
      if(bus.activeAiBatch?.pausedByUserTakeover){await pauseRemaining(actions,index,batchId,messageId,offset,'paused');return;}
      let performed=false;
      try{
        if(['save_local_playlist','prepare_playlist'].includes(action.type)){
          const active=current.current!.payload;
          if(active.last_job_id&&(active.last_job_id!==jobRef.current?.id||['queued','running'].includes(jobRef.current.status)))
            throw new Error(tr('正在分析，结果出来后再保存', "Wait for analysis to finish before saving."));
          const fresh=await api<Scores>(`/sessions/${current.current!.id}/rescore`,{},'POST');
          if(scoringKey(current.current!.payload)!==scoringKey(active))throw new Error(tr('筛选条件已变化，请重新核对', "Filters have changed. Check them again."));
          scoresRef.current=fresh;setScores(fresh);
        }
        if(['import_netease','import_netease_likes','import_netease_playlist'].includes(action.type)&&Array.isArray(action.data?.track_ids)){
          const importedIds=new Set<string>(action.data.track_ids);const all=await refreshTracks();
          await addToSessionLibrary(all.filter(t=>importedIds.has(t.id)),{folderId:action.data?.folder_id,folderName:action.data?.folder_name,folderKind:action.data?.folder_kind,addToScope:a.scope_mode!=='library'&&a.scope_mode!=='replace'},'ai',batchId);
          const source=action.data.folder_name;
          info.receipt=source?(isEnglish ? `Imported ${importedIds.size} tracks from “${source}”` : `已从「${source}」导入 ${importedIds.size} 首`):(isEnglish ? `Imported ${importedIds.size} tracks` : `已导入 ${importedIds.size} 首`);
          if(a.scope_mode==='replace')await change(()=>({scope_ids:[...importedIds]}),tr('更新筛选曲目', "Update selection"),'scope','ai',batchId);
        }else if(action.type==='select_scope'){
          const all=await refreshTracks();
          const allMap=new Map(all.map(t=>[t.id,t]));
          const explicitIds:string[]=Array.isArray(a.ids)?[...new Set(a.ids.map(String))]:[];
          const keyword=String(a.keyword||'').trim();
          const sourceFilter=a.source==='local'||a.source==='netease'?a.source:null;
          const folderFilter=String(a.folder||'').trim();
          const analyzedOnly=Boolean(a.analyzed_only);
          const sampleN=typeof a.sample_count==='number'&&a.sample_count>=1?Math.min(500,Math.round(a.sample_count)):null;
          const isExplicitClear=a.mode==='clear'||(a.mode==='replace'&&explicitIds.length===0&&!keyword&&!sourceFilter&&!folderFilter&&!analyzedOnly&&!sampleN);
          if(isExplicitClear){
            if(current.current)clearedScopeSessions.add(current.current.id);
            setScores(null);
            await change(()=>({scope_ids:[],overrides:{pinned_ids:[],excluded_ids:[]},cutoff_count:null,last_job_id:''}),tr('清空工作台的歌曲', "Clear workspace tracks"),'scope','ai',batchId);
          }else{
            let candidates:string[]=explicitIds.length?explicitIds:all.map(t=>t.id);
            if(sourceFilter)candidates=candidates.filter(id=>allMap.get(id)?.source===sourceFilter);
            if(folderFilter){
              const fq=folderFilter.toLocaleLowerCase();
              const matchedFolderIds=new Set<string>();
              for(const f of current.current?.payload.library_folders||[]){
                if(f.id===folderFilter||f.name.toLocaleLowerCase().includes(fq))f.track_ids.forEach(tid=>matchedFolderIds.add(tid));
              }
              candidates=candidates.filter(id=>matchedFolderIds.has(id));
            }
            if(analyzedOnly)candidates=candidates.filter(id=>Boolean(allMap.get(id)?.analysis));
            if(keyword){
              const kw=keyword.toLocaleLowerCase();
              candidates=candidates.filter(id=>{
                const t=allMap.get(id);
                return t?(t.title+' '+(t.artist||'')+' '+(t.album||'')).toLocaleLowerCase().includes(kw):false;
              });
            }
            await change(prev=>{
              if(a.mode==='add'){
                const existing=new Set(prev.scope_ids);
                const fresh=candidates.filter(id=>!existing.has(id));
                const picked=sampleN&&fresh.length>sampleN?randomSampleIds(fresh,sampleN):fresh;
                return {scope_ids:[...new Set([...prev.scope_ids,...picked])]};
              }
              if(a.mode==='remove'){
                const removeSet=new Set(candidates);
                return {scope_ids:prev.scope_ids.filter(id=>!removeSet.has(id))};
              }
              const picked=sampleN&&candidates.length>sampleN?randomSampleIds(candidates,sampleN):candidates;
              return {scope_ids:[...new Set(picked)]};
            },tr('调整要挑的歌', "Change selection"),'scope','ai',batchId);
          }
          info.receipt=(isEnglish ? `${current.current!.payload.scope_ids.length} tracks selected` : `当前范围共 ${current.current!.payload.scope_ids.length} 首`);
        }else if(action.type==='set_references'){
          await change(prev=>{
            let pos=[...prev.criteria.positive_ids],neg=[...prev.criteria.negative_ids];
            if(a.clear_positive)pos=[];
            if(a.clear_negative)neg=[];
            const hasPos=Array.isArray(a.positive_ids),hasNeg=Array.isArray(a.negative_ids);
            if(hasPos&&hasNeg){
              pos=[...new Set<string>(a.positive_ids)];
              neg=[...new Set<string>(a.negative_ids)];
            }else if(hasPos){
              pos=[...new Set<string>(a.positive_ids)];
              neg=neg.filter(id=>!pos.includes(id));
            }else if(hasNeg){
              neg=[...new Set<string>(a.negative_ids)];
              pos=pos.filter(id=>!neg.includes(id));
            }
            if(Array.isArray(a.remove_positive_ids)){const rm=new Set<string>(a.remove_positive_ids);pos=pos.filter(id=>!rm.has(id));}
            if(Array.isArray(a.remove_negative_ids)){const rm=new Set<string>(a.remove_negative_ids);neg=neg.filter(id=>!rm.has(id));}
            if(Array.isArray(a.add_positive_ids)){const addP=[...new Set<string>(a.add_positive_ids)];pos=[...new Set([...pos,...addP])];neg=neg.filter(id=>!addP.includes(id));}
            if(Array.isArray(a.add_negative_ids)){const addN=[...new Set<string>(a.add_negative_ids)];neg=[...new Set([...neg,...addN])];pos=pos.filter(id=>!addN.includes(id));}
            if(Array.isArray(a.swap_ids)){
              for(const tid of a.swap_ids as string[]){
                if(pos.includes(tid)){pos=pos.filter(id=>id!==tid);if(!neg.includes(tid))neg.push(tid);}
                else if(neg.includes(tid)){neg=neg.filter(id=>id!==tid);if(!pos.includes(tid))pos.push(tid);}
              }
            }
            return {criteria:{...prev.criteria,positive_ids:pos,negative_ids:neg}};
          },tr('调整参考曲', "Edit references"),'criteria','ai',batchId);
          const {positive_ids,negative_ids}=current.current!.payload.criteria;
          info.receipt=(isEnglish ? `${positive_ids.length} positive and ${negative_ids.length} negative references` : `正向参考 ${positive_ids.length} 首，负向参考 ${negative_ids.length} 首`);
        }else if(action.type==='set_favorite'){
          const id=String(a.track_id),liked=Boolean(a.liked);
          await favorites.setLiked(id,liked,batchId);
          info.receipt=liked?tr('已加入本机喜欢', "Added to local favorites"):tr('已取消本机喜欢', "Removed from local favorites");
        }else if(action.type==='update_criteria')await change(prev=>{
          return {...criteriaActionPatch(prev.criteria,a),...(typeof a.strictness==='number'?{cutoff_score:cutoffFromStrictness(a.strictness),cutoff_count:null}:{})};
        },tr('调整筛选条件', "Adjust filters"),'criteria','ai',batchId);
        else if(action.type==='adjust_axes')await change(prev=>{
          const nextAxes={...canonicalAxes(prev.axes),...canonicalAxes(a)};
          return criteriaActionPatch(prev.criteria,{axes:nextAxes});
        },tr('微调喜欢的感觉', "Refine the sound"),'criteria','ai',batchId);
        else if(action.type==='calibrate_axes'){
          const id=current.current!.id,prevAxes={...current.current!.payload.axes},prevActive=[...(current.current!.payload.criteria.active_axes||[])],prevMode=current.current!.payload.criteria.filter_mode;
          await bus.executeStep({type:'axes.calibrate',actor:'ai',tier:'T1',batchId,targetKey:'criteria',summary:tr('按参考曲校准听感', "Calibrate from references"),
            do:async()=>{await runSessionWrite(id,async()=>{await api(`/sessions/${id}/calibrate-axes`,{overwrite_touched:Boolean(a.overwrite_touched)});const updated=await sessionApi.get(id);recordSessionVersion(updated);accept(updated);});},
            undo:()=>rawPatch(latest=>({axes:prevAxes,criteria:{...latest.payload.criteria,active_axes:prevActive,filter_mode:prevMode}}))});
          notify(tr('已按正向参考曲校准 9 维听感滑块', "Calibrated all nine sliders using positive references"));
        }else if(action.type==='reset_axes'){
          await change(prev=>({axes:{},criteria:{...prev.criteria,axes:{},active_axes:[]}}),tr('重置 9 维听感滑块', "Reset all nine sliders"),'criteria','ai',batchId);
          notify(tr('已重置全部听感滑块', "Reset all sound sliders"));
        }else if(action.type==='cancel_analysis'){
          const targetJobId=jobRef.current&&['queued','running'].includes(jobRef.current.status)?jobRef.current.id:undefined;
          if(targetJobId){
            await bus.executeStep({type:'analysis.cancel',actor:'ai',tier:'T2',batchId,targetKey:'analysis',summary:tr('停止聆听分析', "Stop analysis"),do:async()=>{await api(`/jobs/${encodeURIComponent(targetJobId)}/cancel`,{});}});
            info.receipt=tr('已请求停止分析，当前歌曲结束后生效', "Analysis will stop after the current track.");
            notify(tr('当前歌曲完成后会停止，已完成的内容仍保留。', "Stopping after this track. Completed work will be kept."));
          }else throw new Error(tr('当前没有正在运行的分析任务。', "No analysis in progress."));
        }else if(action.type==='set_cutoff'){
          // A count-only request locks N even before scores exist. The visual
          // drag additionally supplies the displayed rows for its score boundary.
          await change(prev=>'score' in a
            ? {criteria:{...prev.criteria,strictness:strictnessFromCutoff(a.score)},cutoff_score:a.score,cutoff_count:null}
            : {cutoff_count:a.count}, 'score' in a?tr('调整入选分数线', "Adjust the cutoff"):tr('调整保留首数', "Change track count"),'cutoff','ai',batchId);
          info.receipt='score' in a?(isEnglish ? `Cutoff set to ${a.score}` : `入选线已调至 ${a.score}`):(isEnglish ? `Keeping the top ${a.count} tracks` : `已设为保留前 ${a.count} 首`);
        }else if(action.type==='open_standard'){
          const recipe=await api<Standard>(`/criteria/${a.criteria_id||a.id}`);
          openSaved({kind:'recipe',id:recipe.id});
          info.receipt=(isEnglish ? `Opened recipe “${recipe.name}”` : `已打开配方《${recipe.name}》`);
        }else if(action.type==='load_standard'){
          const {name,payload}=await api<Standard>(`/criteria/${a.criteria_id||a.id}`);
          const cutoff=cutoffFromStrictness(payload.strictness??50);
          await change(()=>({criteria:payload,cutoff_score:cutoff,cutoff_count:null,axes:payload.axes||{},
            positive_weights:payload.positive_weights||{},negative_weights:payload.negative_weights||{}}),
            (isEnglish ? `Apply recipe “${name}”` : `套用配方《${name}》`),'criteria','ai',batchId);
          const feeling=payload.description?.trim()||[payload.vocals,payload.style,payload.mood,payload.energy,payload.rhythm,payload.melody].filter(Boolean).join(' · ');
          const summary=[feeling?.length>64?feeling.slice(0,64)+'…':feeling,(isEnglish ? `Cutoff · ${cutoff}` : `入选线 ${cutoff} 分`)].filter(Boolean).join(' · ');
          info.applied_preset={kind:'recipe',name,summary};
          info.receipt=(isEnglish ? `Applied recipe “${name}”` : `已套用配方《${name}》`);
        }else if(action.type==='open_playlist'){
          const list=await api<Playlist>(`/playlists/${a.playlist_id||a.id}`);
          openSaved({kind:'playlist',id:list.id});info.receipt=(isEnglish ? `Opened local playlist “${list.name}”` : `已打开本地歌单《${list.name}》`);
        }else if(action.type==='start_analysis')await analyze('ai',batchId,false,{messageId,index:offset+index});
        else if(action.type==='play_track'){
          const track=tracksRef.current.find(t=>t.id===a.track_id)||(await refreshTracks()).find(t=>t.id===a.track_id);if(!track)throw new Error(tr('歌曲已移除', "Track removed"));const row=scoresRef.current?.results.find(r=>r.track_id===track.id);
          const startAt=typeof a.start_seconds==='number'&&Number.isFinite(a.start_seconds)&&a.start_seconds>0?a.start_seconds:0;
          await bus.executeStep({type:'track.play',actor:'ai',tier:'T0',batchId,targetKey:'player',summary:tr('试听这首歌', "Preview track"),do:()=>startAt>0?playTrackAt(track,startAt,{plainReason:row?.plain_reason}):playTrack(track,{startSeconds:0,plainReason:row?.plain_reason})});
          const state=getPlayerState();
          if(state.error||state.track?.id!==track.id||!state.playing)throw new Error(state.error||tr('未能开始播放', "Couldn’t start playback"));
          info.receipt=(isEnglish ? `Playing “${track.title}”` : `正在播放《${track.title}》`);
        }else if(action.type==='control_player'){
          const act=String(a.action||'');
          const previous=getPlayerState();
          if(['resume','pause','toggle','seek'].includes(act)&&!previous.track)throw new Error(tr('当前没有正在播放的歌曲', "Nothing is playing"));
          await bus.executeStep({type:'player.control',actor:'ai',tier:'T0',batchId,targetKey:'player',summary:tr('控制音乐播放', "Playback controls"),do:async()=>{
            if(act==='play'){
              if(a.track_id){
                const track=tracksRef.current.find(t=>t.id===a.track_id)||(await refreshTracks()).find(t=>t.id===a.track_id);
                if(!track)throw new Error(tr('歌曲已移除', "Track removed"));
                const row=scoresRef.current?.results.find(r=>r.track_id===track.id);
                const startAt=typeof a.seconds==='number'&&a.seconds>0?a.seconds:0;
                if(startAt>0)await playTrackAt(track,startAt,{plainReason:row?.plain_reason});
                else await playTrack(track,{startSeconds:0,plainReason:row?.plain_reason});
              }else if(getPlayerState().track){
                await resumePlayback();
              }else if(queueRef.current.length){
                const first=queueRef.current[0];
                const row=scoresRef.current?.results.find(r=>r.track_id===first.id);
                await playTrack(first,{startSeconds:0,plainReason:row?.plain_reason});
              }else throw new Error(tr('还没有可播放的歌曲。', "No playable tracks yet."));
            }else if(act==='pause')pausePlayback();
            else if(act==='resume')await resumePlayback();
            else if(act==='toggle')await togglePlayback();
            else if(act==='next'||act==='prev'){
              const next=stepTrack(act==='next'?1:-1);
              if(!next)throw new Error(tr('当前没有可切换的歌曲', "No other tracks available"));
              await next;
            }
            else if(act==='seek')seek(Number(a.seconds??0));
            else if(act==='set_volume'){const raw=Number(a.volume??85);setVolume(raw>0&&raw<1?raw:raw/100);}
            else if(act==='mute')setMuted(true);
            else if(act==='unmute')setMuted(false);
            else if(act==='toggle_mute')toggleMute();
            else if(act==='open_hero'){
              if(getPlayerState().track)setPlayerHeroOpen(true);
              else if(queueRef.current.length){
                const first=queueRef.current[0];
                const row=scoresRef.current?.results.find(r=>r.track_id===first.id);
                await playTrack(first,{startSeconds:0,plainReason:row?.plain_reason});
                if(!getPlayerState().playing)throw new Error(getPlayerState().error||tr('播放没有开始', "Playback hasn’t started"));
                setPlayerHeroOpen(true);
              }else throw new Error(tr('先播放一首歌就能打开沉浸播放页。', "Play a track to open Now Playing."));
            }else if(act==='close_hero')setPlayerHeroOpen(false);
            else if(act==='close'){setPlayerHeroOpen(false);closePlayer();}
          }});
          const state=getPlayerState();
          if(['play','next','prev','resume'].includes(act)||(act==='toggle'&&!previous.playing)){
            if(state.error||!state.playing||(a.track_id&&state.track?.id!==a.track_id))throw new Error(state.error||tr('播放没有开始', "Playback hasn’t started"));
            info.receipt=(isEnglish ? `Playing “${state.track?.title}”` : `正在播放《${state.track?.title}》`);
          }else if(act==='pause'||(act==='toggle'&&previous.playing)){
            if(state.playing)throw new Error(tr('未能暂停播放', "Couldn’t pause playback"));
            info.receipt=tr('已暂停播放', "Playback paused");
          }else if(act==='seek'&&Math.abs(state.currentTime-Math.min(Number(a.seconds),state.duration))>1)throw new Error(tr('还不能跳到指定时间', "Seeking unavailable"));
        }else if(action.type==='update_results_selection'){
          const ids:string[]=a.ids||[];
          if(a.mode&&a.mode!=='keep'){
            await change(prev=>{let pinned=[...prev.overrides.pinned_ids],excluded=[...prev.overrides.excluded_ids];
              if(a.mode==='clear_overrides'){
                if(ids.length){const rm=new Set(ids);pinned=pinned.filter(id=>!rm.has(id));excluded=excluded.filter(id=>!rm.has(id));}
                else {pinned=[];excluded=[];}
              }else if(a.mode==='replace'||a.mode==='all'||a.mode==='accepted'){const chosen=a.mode==='replace'?ids:(scoresRef.current?.results.filter(r=>a.mode==='all'||r.included).map(r=>r.track_id)||[]);pinned=chosen;excluded=(scoresRef.current?.results.map(r=>r.track_id)||[]).filter(id=>!chosen.includes(id));}
              else if(a.mode==='add'){pinned=[...new Set([...pinned,...ids])];excluded=excluded.filter(id=>!ids.includes(id));}
              else if(a.mode==='remove'){excluded=[...new Set([...excluded,...ids])];pinned=pinned.filter(id=>!ids.includes(id));}
              return {overrides:{pinned_ids:pinned,excluded_ids:excluded}};
            },tr('调整留下的歌', "Change selected tracks"),'selection','ai',batchId);
          }
          if(a.sort==='score'||a.sort==='title')await changeSort(a.sort,'ai',batchId);
          if(a.view)await changeView(a.view,'ai',batchId);
          if(a.expand_id)locate('track:'+a.expand_id,true,true);
        }else if(action.type==='match_local_track'){
          await matchLocal(String(a.track_id),'ai',batchId);
        }else if(action.type==='save_local_playlist'){
          const p=current.current!.payload;
          const ids=selectedTrackIds(p,scoresRef.current);
          if(!ids.length)throw new Error(tr('还没有入选的歌曲可以保存', "No tracks selected to save"));
          const targetName=String(a.name||tr('我的精选歌单', "My picks")).trim()||tr('我的精选歌单', "My picks");
          let savedId='';
          const outcome=await bus.execute({type:'playlist.save',actor:'ai',tier:'T1',batchId,targetKey:'playlist-actions',summary:(isEnglish ? `Save local playlist “${targetName}”` : `保存本地歌单《${targetName}》`),
            do:async()=>{
              savedId=(await api<{id:string}>('/playlists',{name:targetName,criteria:snapshotCriteria(p),track_ids:ids})).id;
              if(!savedId)throw new Error(tr('未收到歌单保存结果', "No response when saving the playlist"));
              lastSavedPlaylistIdRef.current=savedId;
              if(action.id)savedByAction.current.set(action.id,savedId);
            },
            undo:async()=>{
              await deleteIfExists(`/playlists/${savedId}`);
              await deleteIfExists(`/criteria/${savedId}`);
              if(action.id)savedByAction.current.delete(action.id);
              if(lastSavedPlaylistIdRef.current===savedId)lastSavedPlaylistIdRef.current='';
            }});
          if('paused' in outcome)throw new Error('AI_PAUSED');
          if(!('result' in outcome))throw new Error(tr('歌单未保存', "Playlist not saved"));
          info.saved_id=savedId;info.receipt=(isEnglish ? `Saved “${targetName}” locally with ${ids.length} tracks` : `已在本机保存《${targetName}》，共 ${ids.length} 首`);
          savedNotice('playlist',savedId,targetName);
        }else if(action.type==='export_playlist'){
          let targetId=String(a.playlist_id||'').trim()||lastSavedPlaylistIdRef.current;
          if(!targetId){
            const list=await api<Playlist[]>('/playlists');
            if(list.length)targetId=list[0].id;
          }
          if(!targetId){
            throw new Error(tr('还没有已保存的本地歌单，请先保存为本地歌单后再导出。', "Save a local playlist before exporting."));
          }else{
            await bus.executeStep({type:'playlist.export',actor:'ai',tier:'T0',batchId,targetKey:'playlist-actions',summary:tr('导出歌单文件', "Export playlist file"),do:()=>{
              const anchor=document.createElement('a');
              anchor.href=`/api/playlists/${encodeURIComponent(targetId)}/export`;
              anchor.download='';
              anchor.style.display='none';
              document.body.appendChild(anchor);
              anchor.click();
              anchor.remove();
            }});
            notify(tr('已开始导出 M3U8 歌单文件', "Exporting M3U8 playlist"));
          }
        }else if(action.type==='prepare_playlist'){
          if(!current.current||!selectedTrackIds(current.current.payload,scoresRef.current).length)
            throw new Error(tr('还没有可发布的入选歌曲', "No selected tracks to publish"));
          const card:ConfirmationCard={kind:'publish_playlist',title:tr('准备保存歌单', "Prepare to save"),summary:tr('核对歌单名称与曲目后，由你本人点击保存或创建到网易云。', "Review the name and tracks, then save locally or create a playlist on NetEase."),playlist_name:a.name};await updateMessage(messageId,{confirmation_card:card});
        }else if(['publish_playlist','delete_confirm','netease_login'].includes(action.type)){
          await bus.execute({type:action.type,actor:'ai',tier:'T3',batchId,summary:tr('等待你本人确认', "Waiting for your confirmation"),do:()=>{throw new Error(tr('请本人确认', "Please confirm"));}});
          await stepStatus(messageId,offset+index,'awaiting_confirmation');continue;
        }else if(action.type==='navigate'){
          const askedToOpenScope=/(?:打开|展开|切到|切换|前往|进入|跳到|跳转|看看|查看|浏览|显示|展示|带我去|在哪里|没看到|工作台|范围|曲库|曲目|选择歌曲|选歌页|分栏|界面|页面|自己选|手动选)/.test(retryMessage.current.text);
          const userMsgCount=(current.current?.payload.messages.filter(m=>m.role==='user').length)||0;
          const isStrayStep1ScopeNav=(a.page==='scope'||a.page==='library')&&sopModeRef.current==='scope'&&!(current.current?.payload.scope_ids.length)&&userMsgCount<=1&&actions.length===1&&!askedToOpenScope;
          const page = navigationPage(a.page);
          if(!isStrayStep1ScopeNav && page){
            info.receipt=isEnglish ? `Opened ${TAB_LABELS[page]}` : '已'+openPageLabel(page);
            await bus.executeStep({type:'navigation',actor:'ai',tier:'T0',batchId,summary:openPageLabel(page),do:()=>openPage(page)});
          }
        }else if(action.type==='set_theme'){
          const rawThemeId=a.theme_id?String(a.theme_id):'';
          if(rawThemeId&&!getAtmosphereState().themes.some(t=>t.id===rawThemeId)){
            await refreshThemes();
          }
          const previousAtmo=getAtmosphereState();
          const prevBand=previousAtmo.themeId;
          const prevAuto=previousAtmo.autoAtmosphere;
          const prevAppearance=getTheme();
          const nextBand=rawThemeId?normalizeThemeId(rawThemeId):prevBand;
          const nextAuto=typeof a.auto_atmosphere==='boolean'?a.auto_atmosphere:prevAuto;
          const nextAppearance=(a.appearance==='dark'||a.appearance==='light'||a.appearance==='system')?(a.appearance as Theme):null;
          const clearCustom=Boolean(a.clear_custom_atmosphere)||(Boolean(a.theme_id)&&nextBand!==prevBand);
          const preset=getThemePreset(nextBand);
          const labels:string[]=[];
          if(a.theme_id)labels.push((isEnglish ? `“${preset.name}” theme` : `「${preset.name}」主题`));
          if(nextAppearance)labels.push({dark:tr('深色模式', "Dark mode"),light:tr('浅色模式', "Light mode"),system:tr('跟随系统外观', "System appearance")}[nextAppearance]);
          if(typeof a.auto_atmosphere==='boolean')labels.push(nextAuto?tr('开启自动氛围', "Enable automatic ambiance"):tr('关闭自动氛围', "Disable automatic ambiance"));
          if(a.clear_custom_atmosphere)labels.push(tr('恢复内置氛围', "Restore default ambiance"));
          const summaryText=labels.join(tr('、', ', '))||tr('界面外观', "Appearance");
          const targetSid=current.current!.id;
          const coord=getBandCoord(targetSid);
          const mutatesBand=Boolean(a.theme_id)||typeof a.auto_atmosphere==='boolean';
          let pendingEntrySeq:number|null=mutatesBand?++coord.seq:null;
          const execResult=await bus.executeStep({
            type:'theme.set',actor:'ai',tier:'T1',batchId,targetKey:'theme',summary:(isEnglish ? `Change ${summaryText}` : `调整${summaryText}`),
            do:async()=>{
              if(!alive.current||current.current?.id!==targetSid)return;
              if(nextAppearance){setTheme(nextAppearance);updateTheme(nextAppearance);}
              if(a.clear_custom_atmosphere)clearCustomAtmosphere();
              if(mutatesBand){
                const runSeq=pendingEntrySeq??++coord.seq;
                pendingEntrySeq=null;
                if(coord.pendingPatch&&coord.pendingPatch.seq<runSeq){
                  coord.pendingPatch=null;
                }
                await waitForSessionBandPatchIdle(targetSid);
                if(!alive.current||current.current?.id!==targetSid)return;
                coord.applyInFlight=true;
                let updated:Awaited<ReturnType<typeof sessionApi.applyTheme>>;
                try{
                  updated=await sessionApi.applyTheme(targetSid,{theme_id:nextBand,auto_atmosphere:nextAuto,force:false});
                }finally{
                  coord.applyInFlight=false;
                }
                recordSessionVersion(updated);
                if(deletedSessionIds.has(targetSid))return;
                const isMountedSameSession=alive.current&&current.current?.id===targetSid;
                if(runSeq===coord.seq){
                  coord.latestTarget={themeId:nextBand,autoAtmosphere:nextAuto,seq:runSeq};
                  if(isMountedSameSession){
                    if(viewRefState.current.surface==='hero'&&nextBand!==getAtmosphereState().themeId&&(playbackQueueOverrideRef.current||getPlayerState().queueSource==='daily')){
                      setDailyQueueState(null);
                    }
                    accept(updated);
                    writeLastBand(nextBand);
                    setBandState({themeId:nextBand,autoAtmosphere:nextAuto,clearCustom});
                    if(viewRefState.current.surface==='hero')void fetchDaily(nextBand,{silentAutoSync:false});
                  }else{
                    onSessionChange(updated);
                  }
                }else if(coord.latestTarget.seq>runSeq){
                  const latestTarget=coord.latestTarget;
                  const correctedRecord:Session={...updated,payload:{...updated.payload,theme_id:latestTarget.themeId,auto_atmosphere:latestTarget.autoAtmosphere}};
                  if(isMountedSameSession)accept(correctedRecord);
                  else onSessionChange(correctedRecord);
                  if(updated.payload.theme_id!==latestTarget.themeId||Boolean(updated.payload.auto_atmosphere)!==latestTarget.autoAtmosphere){
                    enqueueSessionBandPatch(targetSid,{theme_id:latestTarget.themeId,auto_atmosphere:latestTarget.autoAtmosphere},coord.seq);
                  }
                }else if(isMountedSameSession){
                  accept(updated);
                }else{
                  onSessionChange(updated);
                }
              }
            },
            undo:async()=>{
              if(!alive.current||current.current?.id!==targetSid)return;
              if(nextAppearance){setTheme(prevAppearance);updateTheme(prevAppearance);}
              if(mutatesBand){
                const undoSeq=++coord.seq;
                if(coord.pendingPatch&&coord.pendingPatch.seq<undoSeq){
                  coord.pendingPatch=null;
                }
                await waitForSessionBandPatchIdle(targetSid);
                if(!alive.current||current.current?.id!==targetSid)return;
                const safePrev=normalizeThemeId(prevBand);
                coord.applyInFlight=true;
                let restored:Awaited<ReturnType<typeof sessionApi.applyTheme>>;
                try{
                  restored=await sessionApi.applyTheme(targetSid,{theme_id:safePrev,auto_atmosphere:prevAuto,force:false});
                }finally{
                  coord.applyInFlight=false;
                }
                recordSessionVersion(restored);
                if(!alive.current||current.current?.id!==targetSid)return;
                if(undoSeq===coord.seq){
                  if(viewRefState.current.surface==='hero'&&safePrev!==getAtmosphereState().themeId&&(playbackQueueOverrideRef.current||getPlayerState().queueSource==='daily')){
                    setDailyQueueState(null);
                  }
                  coord.latestTarget={themeId:safePrev,autoAtmosphere:prevAuto,seq:undoSeq};
                  accept(restored);
                  writeLastBand(safePrev);
                  setBandState({themeId:safePrev,autoAtmosphere:prevAuto,clearCustom:true});
                  if(viewRefState.current.surface==='hero')void fetchDaily(safePrev,{silentAutoSync:false});
                }
              }
            },
          });
          if(!('paused' in execResult)){
            info.receipt=(isEnglish ? `Updated ${summaryText}` : `已调整${summaryText}`);
            notify(a.reason?(isEnglish ? `Updated ${summaryText} · ${friendly(String(a.reason))}` : `已调整${summaryText}：${friendly(String(a.reason))}`):(isEnglish ? `Updated ${summaryText}` : `已调整${summaryText}`));
          }
        }else if(action.type==='save_custom_theme'){
          await refreshThemes();
          if(viewRefState.current.surface==='hero')void fetchDaily(getAtmosphereState().themeId);
          notify(friendly(String(action.data?.message||(isEnglish ? `Saved custom theme “${a.name||''}”` : `已保存自定义主题「${a.name||''}」`))));
        }else if(action.type==='set_theme_song'){
          await refreshThemes();
          void fetchDaily(getAtmosphereState().themeId);
          notify(friendly(String(action.data?.message||tr('已更新主题曲', "Theme song updated"))));
        }else if(action.type==='sync_daily_recommendations'){
          const syncFailed=action.data?.sync_ok===false||action.data?.refresh_succeeded===false||Boolean(action.data?.error);
          const hasCached=Boolean(action.data?.has_cached_data??action.data?.synced);
          if(!syncFailed||hasCached){
            await refreshTracks().catch(()=>{});
          }
          const syncedThemeId=String(action.data?.theme_id||getAtmosphereState().themeId||'default');
          await fetchDaily(syncedThemeId);
          const rawQueue=Array.isArray(action.data?.playback_queue)?(action.data.playback_queue as CompactTrack[]):[];
          if(action.data?.play===true&&rawQueue.length>0&&(!syncFailed||hasCached)){
            await playDailyQueue(rawQueue,rawQueue[0].id);
            if(!getPlayerState().playing||getPlayerState().queueSource!=='daily')throw new Error(tr('每日推荐暂时无法播放', "Daily Picks unavailable"));
          }
          if(syncFailed){
            const fallbackMsg=action.data?.error
              ?(hasCached?(isEnglish ? `Refresh failed (${String(action.data.error)}). Kept your previous Daily Picks.` : `刷新失败（${String(action.data.error)}），已保留上次缓存的每日推荐`):String(action.data.error))
              :tr('刷新今日每日推荐失败，请稍后重试', "Couldn’t refresh Daily Picks. Try again shortly.");
            throw new Error(friendly(String(action.data?.message||fallbackMsg)));
          }else{
            notify(friendly(String(action.data?.message||tr('已同步今日每日推荐', "Daily Picks synced"))));
          }
        }else if(action.type==='control_ui'){
          const act=String(a.action||'');
          const atmo=getAtmosphereState();
          const target=atmo.themes.find(t=>t.id===(a.theme_id||atmo.themeId));
          if(act==='undo'||act==='redo'){
            const summary=await changeHistory(act==='redo');
            if(!summary)throw new Error(act==='redo'?tr('没有可恢复的操作', "Nothing to redo"):tr('没有可撤销的操作', "Nothing to undo"));
            info.receipt=(act==='redo'?tr('已恢复', "Redone"):tr('已撤销', "Undone"))+' '+summary;
          }else if(act==='apply_theme_preset'){
            if(!target||(!target.has_preset&&!target.is_custom))throw new Error(tr('这个主题还没有筛选模板', "This theme has no filter preset"));
            if(!await applyThemePreset(target,{silent:true,batchId}))throw new Error(tr('未能套用模板', "Couldn’t apply preset"));
            info.receipt=(isEnglish ? `Applied filters from “${target.name}”` : `已套用「${target.name}」的筛选条件`);
            info.applied_preset={kind:'theme',name:target.name};
          }else await bus.executeStep({type:'ui.control',actor:'ai',tier:'T0',batchId,targetKey:'workspace',summary:tr('调整界面与面板', "Adjust layout"),do:async()=>{
            if(act==='split_workspace'){setDrawer(null);setSopMode('idle');sopModeRef.current='idle';if(!viewRefState.current.split)expand();}
            else if(act==='collapse_workspace'){setDrawer(null);focusSurface('chat');}
            else if(act==='go_home'){setDrawer(null);focusSurface('hero');}
            else if(act==='open_sidebar'){if(viewRefState.current.split)setSplitSidebarExpanded(true);collapseSidebar(false);}
            else if(act==='close_sidebar'){collapseSidebar(true);}
            else if(act==='toggle_sidebar'){
              if(viewRefState.current.split&&!sidebarCollapsedRef.current){setSplitSidebarExpanded(prev=>!prev);}
              else collapseSidebar(!sidebarCollapsedRef.current);
            }else if(act==='reselect_scope'){setDrawer(null);reselectSopScope();}
            else if(act==='open_local_import'){composer.onImport();}
            else if(act==='open_reuse_library'||act==='open_favorites'){navigate('library',true);setStudioRequest(act==='open_favorites'?'favorites':'reuse');}
            else if(act==='open_settings'){
              const labels={appearance:tr('视觉与主题', "Appearance & themes"),netease:tr('网易云账号', "NetEase account"),model:tr('对话模型', "Chat model"),engine:tr('音频与分析', "Audio & analysis"),desktop:tr('桌面与引导', "Desktop & guide")};
              const section:SettingsCategoryId=a.section||'appearance';
              setSettingsSection(section);setOpenModelSettings(section==='model');setDrawer('settings');
              info.receipt=(isEnglish ? `Opened “${labels[section]}”` : `已打开「${labels[section]}」`);
            }else if(act==='open_recipes'){openSaved({kind:'recipe'});info.receipt=tr('已打开已存配方', "Opened saved recipes");}
            else if(act==='open_theme_editor'){
              if(a.theme_id&&!target?.is_custom)throw new Error(tr('只能编辑自定义主题', "Only custom themes can be edited"));
              setCustomThemeModal({open:true,editing:a.theme_id&&target?target:null});info.receipt=tr('已打开主题编辑器', "Opened theme editor");
            }else if(act==='open_theme_song'){
              if(!target)throw new Error(tr('没有找到该主题', "Theme not found"));
              setThemeSongTarget(target);info.receipt=(isEnglish ? `Opened theme song settings for “${target.name}”` : `已打开「${target.name}」的主题曲设置`);
            }else if(act==='open_save_dialog'){
              navigate('results',true);setStudioRequest('save');info.receipt=tr('已打开保存歌单窗口', "Opened Save playlist");
            }else if(act==='replay_setup'){
              setDrawer(null);setConnectionOpen(false);setOpenModelSettings(false);setSetupOpen(true);info.receipt=tr('已打开新手引导', "Opened the guide");
            }
            else if(act==='toggle_background_analysis'){
              const curSettings=await analysisApi.settings();
              const nextEnabled=typeof a.enabled==='boolean'?a.enabled:!curSettings.auto_analyze_enabled;
              await analysisApi.saveSettings({auto_analyze_enabled:nextEnabled});
              if(!nextEnabled){await analysisApi.pause();}
              else{
                await analysisApi.resume();
                const scopeIds=current.current?.payload.scope_ids||[];
                if(scopeIds.length)void analysisApi.enqueue(scopeIds).catch(()=>{});
              }
              window.dispatchEvent(new Event('analysis-settings-changed'));
              notify(nextEnabled?tr('已开启自动预分析', "Background analysis enabled"):tr('已关闭自动预分析', "Background analysis disabled"));
            }
          }});
        }else if(action.type==='manage_session'){
          const act=String(a.action||'');
          const ready=()=>rawPatch(latest=>({messages:latest.payload.messages.map(m=>
            m.id!==messageId?m:stepReceipt(m,offset+index,'completed',{receipt:act==='create'?tr('已新建对话', "Chat created"):tr('已切换对话', "Chat switched")}))}));
          if(act==='create'){
            await bus.executeStep({type:'session.create',actor:'ai',tier:'T0',batchId,targetKey:'workspace',summary:tr('新建对话', "Start a chat"),do:()=>onNewSession(String(a.name||tr('新对话', "New chat")),ready)});
            bus.endAiBatch(batchId);remaining.current=null;setTakeover(false);
            return;
          }else if(act==='rename'){
            const targetId=String(a.session_id||current.current!.id);
            const nextName=String(a.name||'').trim().slice(0,100);
            if(nextName){
              const prevName=current.current?.id===targetId?current.current.name:(sessionsRef.current.find(s=>s.id===targetId)?.name||'');
              await bus.executeStep({type:'session.rename',actor:'ai',tier:'T1',batchId,targetKey:'workspace',summary:(isEnglish ? `Rename chat to “${nextName}”` : `重命名对话为《${nextName}》`),
                do:async()=>{
                  await runSessionWrite(targetId,async()=>{
                    const expected=sessionLatestVersion.get(targetId);
                    const updated=await sessionApi.patch(targetId,expected!==undefined?{name:nextName,expected_version:expected}:{name:nextName});
                    recordSessionVersion(updated);
                    if(alive.current&&current.current?.id===targetId)accept(updated);else onSessionChange(updated);
                  });
                },
                undo:async()=>{
                  if(prevName){
                    await runSessionWrite(targetId,async()=>{
                      const expected=sessionLatestVersion.get(targetId);
                      const restored=await sessionApi.patch(targetId,expected!==undefined?{name:prevName,expected_version:expected}:{name:prevName});
                      recordSessionVersion(restored);
                      if(alive.current&&current.current?.id===targetId)accept(restored);else onSessionChange(restored);
                    });
                  }
                }});
              notify((isEnglish ? `Renamed chat to “${nextName}”` : `已将对话重命名为《${nextName}》`));
            }
          }else if(act==='switch'){
            const list=sessionsRef.current.length?sessionsRef.current:await sessionApi.list();
            const q=String(a.name||'').trim().toLocaleLowerCase();
            const target=a.session_id?list.find(s=>s.id===a.session_id):(list.find(s=>s.name.toLocaleLowerCase()===q)||list.find(s=>q&&s.name.toLocaleLowerCase().includes(q)));
            if(!target)throw new Error(tr('未找到目标对话', "Chat not found"));
            await bus.executeStep({type:'session.switch',actor:'ai',tier:'T0',batchId,targetKey:'workspace',summary:(isEnglish ? `Switch to “${target.name}”` : `切换到《${target.name}》`),do:()=>onSelectSession(target.id,ready)});
            bus.endAiBatch(batchId);remaining.current=null;setTakeover(false);
            return;
          }
        }else if(action.type==='organize_folders'){
          const act=String(a.action||'');
          if(act==='set_view'&&(a.view==='folders'||a.view==='flat')){
            await change(()=>({library_view:a.view}),tr('切换曲库视图', "Change library view"),'library','ai',batchId);
          }else if(act==='create'&&String(a.name||'').trim()){
            const fname=String(a.name).trim().slice(0,100);
            const tids:string[]=Array.isArray(a.track_ids)?[...new Set<string>(a.track_ids)]:[];
            await change(prev=>({
              library_folders:[{id:crypto.randomUUID(),name:fname,kind:'custom' as const,track_ids:tids},...(prev.library_folders||[])],
              loose_track_ids:(prev.loose_track_ids||[]).filter(id=>!tids.includes(id)),
            }),(isEnglish ? `Create folder “${fname}”` : `新建文件夹《${fname}》`),'scope','ai',batchId);
          }else if(act==='rename'&&String(a.new_name||'').trim()){
            const nextName=String(a.new_name).trim().slice(0,100);
            const fid=String(a.folder_id||'').trim();
            const oldQ=String(a.name||'').trim().toLocaleLowerCase();
            await change(prev=>({
              library_folders:(prev.library_folders||[]).map(f=>(fid&&f.id===fid)||(oldQ&&f.name.toLocaleLowerCase()===oldQ)?{...f,name:nextName}:f),
            }),(isEnglish ? `Rename folder to “${nextName}”` : `重命名文件夹为《${nextName}》`),'scope','ai',batchId);
          }else if(act==='move_tracks'&&Array.isArray(a.track_ids)&&a.track_ids.length){
            const moving=[...new Set<string>(a.track_ids)];
            const movingSet=new Set(moving);
            const fid=String(a.folder_id||'').trim();
            const fname=String(a.name||'').trim().slice(0,100);
            await change(prev=>{
              let next=(prev.library_folders||[]).map(f=>({...f,track_ids:f.track_ids.filter(id=>!movingSet.has(id))}));
              const matched=next.find(f=>(fid&&f.id===fid)||(fname&&f.name.toLocaleLowerCase()===fname.toLocaleLowerCase()));
              if(matched)next=next.map(f=>f.id===matched.id?{...f,track_ids:[...new Set([...f.track_ids,...moving])]}:f);
              else if(fname)next=[{id:crypto.randomUUID(),name:fname,kind:'custom' as const,track_ids:moving},...next];
              return {library_folders:next,loose_track_ids:(prev.loose_track_ids||[]).filter(id=>!movingSet.has(id))};
            },tr('整理歌曲文件夹', "Organize music folders"),'scope','ai',batchId);
          }
        }else if(action.type==='save_standard'){
          const snapshot=snapshotCriteria(current.current!.payload);
          const recipe={...snapshot,name:String(a.name||'').trim()||snapshot.name};
          let id='';
          const outcome=await bus.execute({type:'criteria.save',actor:'ai',tier:'T1',batchId,targetKey:'criteria',summary:tr('保存听感配方', "Save recipe"),
            do:async()=>{
              id=(await api<{id:string}>('/criteria',recipe)).id;
              if(!id)throw new Error(tr('未收到配方保存结果', "No response when saving the recipe"));
              if(action.id)savedByAction.current.set(action.id,id);
            },
            undo:async()=>{
              await deleteIfExists(`/criteria/${id}`);
              if(action.id)savedByAction.current.delete(action.id);
            }});
          if('paused' in outcome)throw new Error('AI_PAUSED');
          if(!('result' in outcome))throw new Error(tr('配方未保存', "Recipe not saved"));
          info.saved_id=id;info.receipt=(isEnglish ? `Saved recipe “${recipe.name}”` : `已保存配方《${recipe.name}》`);
          savedNotice('recipe',id,recipe.name);
        }else if(!['list_netease_playlists','search_library','search_netease','explain_matches','inspect_cover','import_netease','import_netease_likes','import_netease_playlist'].includes(action.type))throw new Error(tr('暂时无法完成这一步', "Unable to finish this step"));
        performed=true;
        if(action.type!=='start_analysis'){
          if(!info.receipt&&action.type!=='prepare_playlist'){
            info.receipt=['update_criteria','adjust_axes','reset_axes','calibrate_axes'].includes(action.type)?tr('已更新筛选条件', "Filters updated"):
              action.type==='update_results_selection'?tr('已调整筛选结果', "Results updated"):
              action.type==='sync_daily_recommendations'?tr('已同步今日推荐', "Today’s picks synced"):
              action.type==='control_player'?tr('已调整播放器', "Player updated"):
              action.type==='set_theme_song'?tr('已更新主题曲', "Theme song updated"):
              action.type==='save_custom_theme'?(isEnglish ? `Saved theme “${a.name}”` : `已保存主题「${a.name}」`):
              action.type==='export_playlist'?tr('已开始导出歌单', "Exporting playlist"):tr('已完成', "Done");
          }
          await stepStatus(messageId,offset+index,'completed',info);
          if(info.applied_preset&&info.receipt)notify(info.receipt,{label:tr('自定义条件', "Custom filters"),run:()=>locate('criteria')});
        }
        if(bus.activeAiBatch?.pausedByUserTakeover){await pauseRemaining(actions,index+1,batchId,messageId,offset,'paused');return;}
        const isSopStep1ScopeAction=sopModeRef.current==='scope'&&['select_scope','import_netease','import_netease_likes','import_netease_playlist'].includes(action.type)&&!actions.some(item=>item.type==='navigate'||(item.type==='control_ui'&&item.arguments?.action==='split_workspace'));
        const isSopStep1ToStep2=sopModeRef.current==='scope'&&['adjust_axes','update_criteria','set_references','calibrate_axes','load_standard'].includes(action.type)&&(current.current?.payload.scope_ids.length||0)>0;
        if(action.type==='navigate'){
          locate(actionTarget(action),false);
        }else if(isSopStep1ScopeAction){
          // Stay in pure centered single-column Step 1 dialogue while syncing SopScopeCard.
          locate('workspace',false);
        }else if(isSopStep1ToStep2){
          setSopMode('reference');
          sopModeRef.current='reference';
          if(splitAvailable()){
            setSplitSidebarExpanded(false);
            const updatedView:SessionView={surface:'workspace',tab:'taste',split:true};
            viewRefState.current=updatedView;
            setView(updatedView);
          }
          locate('criteria',false);
        }else if(!READONLY_ACTIONS.has(action.type)&&MUTATING_SPLIT_ACTIONS.has(action.type)){
          const targetTab=tabForAction(action);
          if(viewRefState.current.surface==='chat'&&!viewRefState.current.split&&!collapsedWorkspaceInTurn.current&&splitAvailable()){
            navigate(targetTab,true);
          }else if(isWorkspaceTab(action.jump_tab)){
            if(action.type==='set_cutoff' && sopModeRef.current==='reference') navigate('results',viewRefState.current.split);
            else setStudioTab(action.jump_tab);
          }
          locate(actionTarget(action)==='scope'?'workspace':actionTarget(action),false);
        }else if(!READONLY_ACTIONS.has(action.type)&&!['control_ui','manage_session','control_player','set_theme','save_custom_theme','set_theme_song','sync_daily_recommendations','save_local_playlist','export_playlist','open_standard','open_playlist','save_standard','play_track'].includes(action.type)){
          if(isWorkspaceTab(action.jump_tab))setStudioTab(action.jump_tab);
          locate(actionTarget(action)==='scope'?'workspace':actionTarget(action),false);
        }
      }catch(error){
        if((error as Error).message==='AI_PAUSED'){await pauseRemaining(actions,index,batchId,messageId,offset,'paused');return;}
        if(performed){
          bus.endAiBatch(batchId);remaining.current=null;setTakeover(false);
          notify(tr('操作已执行，回执未能写入。请先核对页面状态，避免重复操作。', "The action ran but couldn’t be logged. Check the result before trying again."));
          return;
        }
        const receipt=error instanceof Error?friendly(error.message).slice(0,180):tr('这一步没有完成', "Step incomplete");
        await stepStatus(messageId,offset+index,'failed',{receipt});
        await pauseRemaining(actions,index+1,batchId,messageId,offset,'paused');
        remaining.current={actions:actions.slice(index),batchId,messageId,offset:offset+index,retry:true};
        setTakeover(true);return;
      }
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    }
    bus.endAiBatch(batchId);remaining.current=null;setTakeover(false);
  }
  async function pauseRemaining(actions:Action[],index:number,batchId:string,messageId:string,offset:number,status:PlanStep['status']){
    remaining.current={actions:actions.slice(index),batchId,messageId,offset:offset+index};
    await recordMessages(messages=>messages.map(m=>m.id===messageId?withReceipts(m,(m.plan_steps||[]).map((step,i)=>
      i>=offset+index&&i<offset+actions.length&&step.status!=='failed'?{...step,status}:step)):m));
  }
  async function send(text:string,images:string[]=[],retry=false):Promise<boolean> {
    if(busy||!current.current)return false;
    collapsedWorkspaceInTurn.current=false;
    if(takeover){
      const rest=remaining.current;
      if(rest){
        await pauseRemaining(rest.actions,0,rest.batchId,rest.messageId,rest.offset,'cancelled');
        bus.endAiBatch(rest.batchId);
      }
      remaining.current=null;
      setTakeover(false);
    }
    if(surface==='hero'){
      focusSurface('chat');
    }
    setBusy(true);setChatError('');const existing=retry?current.current.payload.messages.find(item=>item.id===retryMessage.current.id):undefined;const user=existing||message('user',text);retryMessage.current={text,images,id:user.id};setPending({...user,images});
    const controller=new AbortController();chatRequest.current=controller;const batchId=crypto.randomUUID();
    try{
      const before=current.current.payload;const original=current.current;if(!before.messages.some(m=>m.role==='user')&&isDraftName(original.name)){const nextName=(text.trim()||tr('图片里的音乐', "Music from an image")).slice(0,28);await runSessionWrite(original.id,async()=>{if(!alive.current||current.current?.id!==original.id)return;const usedVersion=current.current.payload.version;const named=await sessionApi.patch(original.id,{name:nextName,expected_version:usedVersion});recordSessionVersion(named);accept(named);});}if(!alive.current)return true;await recordMessages(messages=>messages.some(item=>item.id===user.id)?messages:[...messages,user]);
      const p=current.current!.payload;
      const playerSnapshot=getPlayerState();
      const liveAtmo=getAtmosphereState();
      const reply=await api<Reply>('/agent/chat',{message:text,images,session_id:current.current!.id,context:{scope:p.scope_ids,selected:scores?.results.filter(r=>r.included).map(r=>r.track_id)||[],result_order:scores?.results.map(r=>r.track_id)||[],criteria:snapshotCriteria(p),job_id:p.last_job_id,result_view:resultView,result_sort:sortRef.current,cutoff_count:p.cutoff_count,axes:p.axes,theme_id:liveAtmo.themeId,appearance:getTheme(),auto_atmosphere:liveAtmo.autoAtmosphere,playing_track_id:playerSnapshot.track?.id||'',player_playing:playerSnapshot.playing,stage:job&&['queued','running'].includes(job.status)?'analyzing':scores?.results.length?'results':p.stage,route:drawer==='settings'?'settings':surface==='hero'?'home':surface==='daily'?'daily':studioTab,surface:surface==='hero'||surface==='daily'?'chat':surface,split,mode:'studio'},history:before.messages.slice(-20).map(({role,content})=>({role,content}))},'POST',controller.signal).catch(error=>{
        if(!controller.signal.aborted&&error instanceof ApiError&&error.isConnectionError){modelRevision.current++;modelRequest.current?.abort();setConnectionChecking(false);setModelState('disconnected');setConnectionOpen(true);}throw error;
      });
      if(controller.signal.aborted||!alive.current)return true;
      if(modelState==='disconnected')void checkModel();
      const pendingActions=reply.actions.some(a=>!READONLY_ACTIONS.has(a.type)&&a.status!=='failed');
      if(!reply.read_only){
        if(!p.scope_ids.length&&!split&&surface!=='workspace'&&
            reply.actions.some(a=>['list_netease_playlists','select_scope','import_netease','import_netease_likes','import_netease_playlist','update_criteria'].includes(a.type))&&
            !reply.actions.some(a=>a.type==='navigate'||a.type==='control_ui')){
          setSopMode('scope');sopModeRef.current='scope';
        }
        if(images.length&&atmosphere.autoAtmosphere)void setCustomAtmosphere(images[0],'vision');
        if(pendingActions&&p.stage!=='workspace')await rawPatch({stage:'workspace'});
      }
      const feedback=pendingActions?tr('正在处理…', "Working…"):reply.reply;
      const assistant:Message={...message('assistant',feedback,(reply.suggestions||[]).map(friendly),batchId),plan_steps:reply.plan_steps||reply.actions.map((a,i)=>({id:a.id||String(i),label:tr('整理你想要的歌曲', "Choose tracks you like"),action_type:a.type,target_key:actionTarget(a),status:'pending'})),confirmation_card:reply.confirmation_card?.kind==='publish_playlist'?null:reply.confirmation_card,entities:reply.entities||[],thinking:reply.thinking,actions:reply.actions,playlists:reply.playlists};
      await recordMessages(messages=>[...messages.map(m=>m.id===user.id?{...m,images:reply.uploaded_images||[]}:m),assistant]);setPending(null);
      if(reply.confirmation_card)await bus.execute({type:reply.confirmation_card.kind,actor:'ai',tier:'T3',batchId,summary:tr('等待你本人确认', "Waiting for your confirmation"),do:()=>{throw new Error(tr('请本人确认', "Please confirm"));}});
      if(pendingActions)await applyActions(reply.actions,batchId,assistant.id);
    }catch{if(!controller.signal.aborted)setChatError(tr('这次回复没能完成，已经记录的内容仍保留。', "The reply was interrupted. Existing changes are saved."));bus.endAiBatch(batchId);}
    finally{if(alive.current){setBusy(false);setPending(null);}if(chatRequest.current===controller)chatRequest.current=null;}
    return true;
  }
  function cancelChat(){chatRequest.current?.abort();notify(tr('已停止等待，已完成的调整仍保留。', "Stopped waiting. Earlier changes are saved."));}
  async function importFiles(files:File[]) {
    if(!files.length||importing||!current.current)return;
    setImporting(true);stopImport.current=false;setImportErrors([]);let success=0;const errors:string[]=[];const imported:Track[]=[];
    try {
      await bus.execute({type:'import.local',actor:'user',tier:'T2',summary:tr('添加本地音乐', "Add local music"),targetKey:'scope',do:async()=>{
        for(let index=0;index<files.length;index++){
          if(stopImport.current)break;
          setImportText((isEnglish ? `Adding ${index+1} of ${files.length} tracks. Large files may take longer.` : `正在添加 ${index+1} / ${files.length} 首，较大的音乐文件可能需要稍等`));
          const form=new FormData();form.append('files',files[index]);
          try{const data=await api<{tracks:Track[];errors:{filename:string;message:string}[]}>('/import/local',form);imported.push(...data.tracks);success+=data.tracks.length;errors.push(...data.errors.map(e=>(isEnglish ? `${e.filename} couldn’t be read. Check the audio file.` : `${e.filename}：无法读取，请检查是否为完整的音乐文件。`)));}
          catch{errors.push((isEnglish ? `Couldn’t add ${files[index].name}. Try again later.` : `${files[index].name}：添加未完成，请稍后重试。`));}
          setImportText((isEnglish ? `Added ${success} tracks · ${errors.length} failed` : `已添加 ${success} 首 · ${errors.length} 首未完成`));setImportErrors([...errors]);
        }
      }});
      if(imported.length&&alive.current){await addToSessionLibrary(imported,{folderName:tr('本地导入', "Local import"),folderKind:'local'});void analysisApi.enqueue(imported.map(track=>track.id)).catch(()=>{});}
      setImportText((isEnglish ? `${stopImport.current?tr('已停止，', "Stopped. "):''}Added ${success} tracks · ${errors.length} failed` : `${stopImport.current?tr('已停止，', "Stopped. "):''}已添加 ${success} 首 · ${errors.length} 首未完成`));notify((isEnglish ? `Added ${success} tracks${errors.length?(isEnglish ? ` · ${errors.length} failed` : `，${errors.length} 首未完成`):''}` : `已添加 ${success} 首${errors.length?(isEnglish ? ` · ${errors.length} failed` : `，${errors.length} 首未完成`):''}`));
    }catch{setImportText(tr('音乐已保留，请重新读取曲库后继续。', "Your music is safe. Reload the library to continue."));}finally{setImporting(false);}
  }
  const importFilesRef=useRef(importFiles);importFilesRef.current=importFiles;
  useEffect(()=>{let depth=0;const isFile=(e:DragEvent)=>e.dataTransfer?.types.includes('Files');
    const enter=(e:DragEvent)=>{if(isFile(e)){e.preventDefault();depth++;setDrawer(null);setDragging(true);}},over=(e:DragEvent)=>{if(isFile(e))e.preventDefault();},leave=(e:DragEvent)=>{if(isFile(e)&&--depth<=0)setDragging(false);},drop=(e:DragEvent)=>{if(isFile(e)){e.preventDefault();depth=0;setDragging(false);void importFilesRef.current(Array.from(e.dataTransfer!.files));}};
    window.addEventListener('dragenter',enter);window.addEventListener('dragover',over);window.addEventListener('dragleave',leave);window.addEventListener('drop',drop);
    return ()=>{window.removeEventListener('dragenter',enter);window.removeEventListener('dragover',over);window.removeEventListener('dragleave',leave);window.removeEventListener('drop',drop);};
  },[]);
  async function override(id:string,state:'pinned'|'excluded'|'none'){await change(prev=>{const next={pinned_ids:prev.overrides.pinned_ids.filter(i=>i!==id),excluded_ids:prev.overrides.excluded_ids.filter(i=>i!==id)};if(state==='pinned')next.pinned_ids.push(id);if(state==='excluded')next.excluded_ids.push(id);return {overrides:next};},state==='none'?tr('恢复自动选择', "Restore automatic selection"):state==='pinned'?tr('留下这首歌', "Keep this track"):tr('不选这首歌', "Exclude this track"),`override:${id}`);}
  async function matchLocal(id:string,actor:CommandActor='user',batchId?:string){const list=tracksRef.current;const source=list.find(t=>t.id===id),norm=(s:string)=>s.replace(/\s/g,'').toLocaleLowerCase();const match=list.find(t=>t.source==='local'&&t.playable&&source&&norm(t.title)===norm(source.title));if(match){await change(p=>({scope_ids:[...new Set(p.scope_ids.map(t=>t===id?match.id:t))]}),tr('换成本地同名歌曲', "Replace with a local copy"),'scope',actor,batchId);notify((isEnglish ? `Replaced with local track “${match.title}”` : `已换为本地的《${match.title}》`));}else if(actor==='ai'){throw new Error(tr('暂未在本机曲库找到同名本地音频。', "No local track with the same title found."));}}
  const flushAllPendingBandPatches=useCallback(async(discardSessionId?:string)=>{
    if(discardSessionId){
      const discardCoord=sessionBandCoords.get(discardSessionId);
      if(discardCoord)discardCoord.pendingPatch=null;
    }
    for(const [sid,coord] of sessionBandCoords.entries()){
      if(sid===discardSessionId)continue;
      while(coord.patchPromise||coord.pendingPatch){
        const activePromise=coord.patchPromise??flushSessionBandPatch(sid);
        await activePromise;
      }
    }
  },[]);

  useEffect(()=>{
    const callbacks:BandPatchCallbacks={
      onUpdated:(updated,isLatest)=>{
        if(alive.current&&current.current?.id===updated.id){
          if(isLatest){
            accept(updated);
          }else if(current.current&&updated.payload.version===current.current.payload.version+1){
            current.current={
              ...current.current,
              payload:{...current.current.payload,version:updated.payload.version},
            };
          }
        }else{
          onSessionChange(updated);
        }
      },
      onConflict:(latest,isLatest)=>{
        if(alive.current&&current.current?.id===latest.id){
          if(isLatest){
            const syncedBand=normalizeThemeId(latest.payload.theme_id);
            const syncedAuto=Boolean(latest.payload.auto_atmosphere);
            const prevBand=getAtmosphereState().themeId;
            const coord=getBandCoord(latest.id);
            coord.latestTarget={themeId:syncedBand,autoAtmosphere:syncedAuto,seq:coord.seq};
            accept(latest);
            writeLastBand(syncedBand);
            setBandState({themeId:syncedBand,autoAtmosphere:syncedAuto,...(syncedBand!==prevBand?{clearCustom:true}:{})});
            if(viewRefState.current.surface==='hero'&&syncedBand!==prevBand){
              void fetchDaily(syncedBand,{silentAutoSync:false});
            }
            notify(tr('当前对话已在别处更新，已同步最新状态；如需调整主题请再选一次。', "This chat changed elsewhere. Synced changes. Select the theme again to adjust it."));
          }else{
            accept(latest);
            notify(tr('当前对话已在别处更新，已为你同步最新版本。', "Synced this chat with changes made elsewhere."));
          }
        }else{
          onSessionChange(latest);
        }
      },
    };
    sessionBandCallbacks.set(initialSession.id,callbacks);
    return()=>{
      if(sessionBandCallbacks.get(initialSession.id)===callbacks){
        sessionBandCallbacks.delete(initialSession.id);
      }
    };
  },[initialSession.id,accept,fetchDaily,notify,onSessionChange]);

  useEffect(()=>{
    onRegisterBandFlush(flushAllPendingBandPatches);
    return()=>onRegisterBandFlush(null);
  },[onRegisterBandFlush,flushAllPendingBandPatches]);

  useEffect(()=>{
    const syncQueueForTheme=(activeThemeId:ThemeId)=>{
      const atmo=getAtmosphereState();
      const playingThemeMissing=Boolean(
        dailyQueueThemeIdRef.current&&
        atmo.loaded&&
        !atmo.themes.some(t=>t.id===dailyQueueThemeIdRef.current),
      );
      if(
        (viewRefState.current.surface!=='daily'||playingThemeMissing)&&
        (playbackQueueOverrideRef.current!==null||getPlayerState().queueSource==='daily')&&
        dailyQueueThemeIdRef.current!==activeThemeId
      ){
        setDailyQueueState(null);
      }
      if(dailyDataRef.current&&dailyDataRef.current.theme_id!==activeThemeId&&!isDailySurface(viewRefState.current.surface)){
        dailyDataRef.current=null;
        setDailyData(null);
      }
    };
    const handleBandChange=(event:Event)=>{
      const detail=(event as CustomEvent<{themeId?:ThemeId}>).detail;
      const nextThemeId=detail?.themeId??getAtmosphereState().themeId;
      syncQueueForTheme(nextThemeId);
      const atmo=getAtmosphereState();
      const sid=current.current?.id;
      const coord=sid?getBandCoord(sid):null;
      if(
        nextThemeId==='default'&&
        atmo.loaded&&
        coord&&
        coord.latestTarget.themeId!=='default'&&
        !atmo.themes.some(t=>t.id===coord.latestTarget.themeId)
      ){
        const mutSeq=++coord.seq;
        coord.latestTarget={themeId:'default',autoAtmosphere:atmo.autoAtmosphere,seq:mutSeq};
        writeLastBand('default');
        if(
          current.current&&
          current.current.payload.theme_id&&
          current.current.payload.theme_id!=='default'&&
          !atmo.themes.some(t=>t.id===current.current!.payload.theme_id)
        ){
          enqueueSessionBandPatch(current.current.id,{theme_id:'default'},mutSeq);
        }
      }
    };
    syncQueueForTheme(getAtmosphereState().themeId);
    window.addEventListener('tuneseek-band-change',handleBandChange);
    return()=>window.removeEventListener('tuneseek-band-change',handleBandChange);
  },[setDailyQueueState]);

  async function selectBand(nextBand:ThemeId){
    const normalized=normalizeThemeId(nextBand);
    const prevBand=getAtmosphereState().themeId;
    const wasPlayingOnHero=viewRefState.current.surface==='hero'&&(getPlayerState().playing||getPlayerState().loading);
    const activeSession=current.current;
    const coord=activeSession?getBandCoord(activeSession.id):null;
    const mutSeq=coord?++coord.seq:0;
    if(coord)coord.latestTarget={themeId:normalized,autoAtmosphere:false,seq:mutSeq};
    writeLastBand(normalized);
    if(viewRefState.current.surface!=='daily'&&!wasPlayingOnHero&&normalized!==prevBand&&(playbackQueueOverrideRef.current!==null||getPlayerState().queueSource==='daily')){
      setDailyQueueState(null);
    }
    // Theme selection is strictly visual skin only; never merge preset axes/criteria into session.
    setBandState({themeId:normalized,autoAtmosphere:false,clearCustom:true});
    if(activeSession&&coord&&(
      coord.patchPromise!==null||
      coord.pendingPatch!==null||
      coord.applyInFlight||
      sessionWriteChains.has(activeSession.id)||
      activeSession.payload.theme_id!==normalized||
      Boolean(activeSession.payload.auto_atmosphere)
    )){
      enqueueSessionBandPatch(activeSession.id,{theme_id:normalized,auto_atmosphere:false},mutSeq);
    }
    if(viewRefState.current.surface==='hero'){
      void fetchDaily(normalized,{silentAutoSync:false,autoSwitchPlayback:wasPlayingOnHero});
    }
    if(templateDirectModeRef.current&&normalized!==prevBand){
      const nextPreset=getThemePreset(normalized,getAtmosphereState().themes);
      if(nextPreset.has_preset){
        notify((isEnglish ? `Quick mode for “${nextPreset.name}” is on. Choose tracks to skip straight to results.` : `已开启「${nextPreset.name}」模板直出：选完歌曲直接出歌，跳过筛选条件`));
      }
    }
  }
  const openDailyPage=useCallback(()=>{
    const entryThemeId=getAtmosphereState().themeId||'default';
    dailyViewThemeIdRef.current=entryThemeId;
    setDailyViewThemeId(entryThemeId);
    focusSurface('daily');
  },[]);
  const selectDailyScene=useCallback((sceneId:ThemeId)=>{
    const normalized=normalizeThemeId(sceneId);
    if(normalized===dailyViewThemeIdRef.current&&dailyDataRef.current?.theme_id===normalized){
      return;
    }
    dailyViewThemeIdRef.current=normalized;
    setDailyViewThemeId(normalized);
    void fetchDaily(normalized,{silentAutoSync:true});
  },[fetchDaily]);
  async function applyThemePreset(targetTheme:ThemePreset,options?:{silent?:boolean;batchId?:string}):Promise<boolean>{
    const targetSession=current.current;
    if(!targetSession)return false;
    const targetSessionId=targetSession.id;
    const coord=getBandCoord(targetSessionId);
    let pendingEntrySeq:number|null=++coord.seq;
    let captured=false;
    let applied=false;
    let prevBand:ThemeId=getAtmosphereState().themeId;
    let prevAuto=getAtmosphereState().autoAtmosphere;
    let prevSnapshot:Partial<Payload>|null=null;
    try{
      const execResult=await bus.execute({
        type:'theme.apply',
        actor:options?.batchId?'ai':'user',batchId:options?.batchId,
        tier:'T1',
        targetKey:'criteria',
        summary:(isEnglish ? `Apply filters from “${targetTheme.name}”` : `套用「${targetTheme.name}」筛选条件`),
        do:async()=>{
          if(!alive.current||current.current?.id!==targetSessionId)return;
          const runSeq=pendingEntrySeq??++coord.seq;
          pendingEntrySeq=null;
          if(coord.pendingPatch&&coord.pendingPatch.seq<runSeq){
            coord.pendingPatch=null;
          }
          await waitForSessionBandPatchIdle(targetSessionId);
          if(!alive.current||current.current?.id!==targetSessionId)return;
          if(!captured){
            const curPayload=current.current.payload;
            const curAtmo=getAtmosphereState();
            prevBand=curAtmo.themeId;
            prevAuto=curAtmo.autoAtmosphere;
            prevSnapshot={
              theme_id:curPayload.theme_id||'default',
              auto_atmosphere:Boolean(curPayload.auto_atmosphere),
              criteria:{
                ...curPayload.criteria,
                positive_ids:[...curPayload.criteria.positive_ids],
                negative_ids:[...curPayload.criteria.negative_ids],
                active_axes:[...(curPayload.criteria.active_axes||[])],
                axes:{...(curPayload.criteria.axes||{})},
                positive_weights:{...(curPayload.criteria.positive_weights||{})},
                negative_weights:{...(curPayload.criteria.negative_weights||{})},
              },
              axes:{...curPayload.axes},
              cutoff_score:curPayload.cutoff_score,
              cutoff_count:curPayload.cutoff_count,
              overrides:{
                pinned_ids:[...curPayload.overrides.pinned_ids],
                excluded_ids:[...curPayload.overrides.excluded_ids],
              },
              scope_ids:[...curPayload.scope_ids],
              positive_weights:{...curPayload.positive_weights},
              negative_weights:{...curPayload.negative_weights},
            };
            captured=true;
          }
          coord.applyInFlight=true;
          let response:Awaited<ReturnType<typeof sessionApi.applyTheme>>;
          try{
            response=await sessionApi.applyTheme(targetSessionId,{
              theme_id:targetTheme.id,
              force:true,
            });
          }finally{
            coord.applyInFlight=false;
          }
          const {rescore:nextScores,...sessionRecord}=response;
          recordSessionVersion(sessionRecord);
          if(deletedSessionIds.has(targetSessionId))return;
          const isMountedSameSession=alive.current&&current.current?.id===targetSessionId;
          if(runSeq===coord.seq){
            const resolvedThemeId=normalizeThemeId(sessionRecord.payload.theme_id||targetTheme.id);
            const resolvedAuto=Boolean(sessionRecord.payload.auto_atmosphere);
            coord.latestTarget={themeId:resolvedThemeId,autoAtmosphere:resolvedAuto,seq:runSeq};
            if(isMountedSameSession){
              if(viewRefState.current.surface==='hero'&&resolvedThemeId!==getAtmosphereState().themeId&&(playbackQueueOverrideRef.current!==null||getPlayerState().queueSource==='daily')){
                setDailyQueueState(null);
              }
              accept(sessionRecord);
              writeLastBand(resolvedThemeId);
              setBandState({
                themeId:resolvedThemeId,
                autoAtmosphere:resolvedAuto,
                clearCustom:true,
              });
              if(viewRefState.current.surface==='hero'){
                void fetchDaily(resolvedThemeId,{silentAutoSync:false});
              }
            }else{
              onSessionChange(sessionRecord);
            }
          }else if(coord.latestTarget.seq>runSeq){
            const latestTarget=coord.latestTarget;
            const correctedRecord:Session={
              ...sessionRecord,
              payload:{
                ...sessionRecord.payload,
                theme_id:latestTarget.themeId,
                auto_atmosphere:latestTarget.autoAtmosphere,
              },
            };
            if(isMountedSameSession){
              accept(correctedRecord);
            }else{
              onSessionChange(correctedRecord);
            }
            if(
              sessionRecord.payload.theme_id!==latestTarget.themeId||
              Boolean(sessionRecord.payload.auto_atmosphere)!==latestTarget.autoAtmosphere
            ){
              enqueueSessionBandPatch(
                targetSessionId,
                {theme_id:latestTarget.themeId,auto_atmosphere:latestTarget.autoAtmosphere},
                coord.seq,
              );
            }
          }else if(isMountedSameSession){
            accept(sessionRecord);
          }else{
            onSessionChange(sessionRecord);
          }
          if(isMountedSameSession){
            if(nextScores){
              scoresRef.current=nextScores;
              setScores(nextScores);
            }else{
              rescore(n=>n+1);
            }
          }
          applied=true;
        },
        undo:async()=>{
          if(!alive.current||current.current?.id!==targetSessionId||!prevSnapshot)return;
          const undoSeq=++coord.seq;
          if(coord.pendingPatch&&coord.pendingPatch.seq<undoSeq){
            coord.pendingPatch=null;
          }
          await waitForSessionBandPatchIdle(targetSessionId);
          if(!alive.current||current.current?.id!==targetSessionId)return;
          await rawPatch(prevSnapshot);
          if(!alive.current||current.current?.id!==targetSessionId||undoSeq!==coord.seq)return;
          const restoredBand=normalizeThemeId(prevBand);
          if(viewRefState.current.surface==='hero'&&restoredBand!==getAtmosphereState().themeId&&(playbackQueueOverrideRef.current!==null||getPlayerState().queueSource==='daily')){
            setDailyQueueState(null);
          }
          coord.latestTarget={themeId:restoredBand,autoAtmosphere:prevAuto,seq:undoSeq};
          writeLastBand(restoredBand);
          setBandState({themeId:restoredBand,autoAtmosphere:prevAuto,clearCustom:true});
          rescore(n=>n+1);
          if(viewRefState.current.surface==='hero'){
            void fetchDaily(restoredBand,{silentAutoSync:false});
          }
        },
      });
      if('paused' in execResult||!applied)return false;
      if(!options?.silent&&alive.current&&current.current?.id===targetSessionId){
        notify((isEnglish ? `Applied filters and references from “${targetTheme.name}”` : `已套用「${targetTheme.name}」的筛选条件与参考曲`));
      }
      return true;
    }catch(e){
      if(alive.current&&current.current?.id===targetSessionId){
        notify(friendly(e instanceof Error?e.message:tr('套用筛选条件失败，请重试。', "Couldn’t apply filters. Try again.")));
      }
      return false;
    }
  }
  async function applyThemeAndScreen(targetTheme:ThemePreset,useAllLibrary=false){
    if(templateDirectBusyRef.current||screeningRef.current||!current.current)return;
    if(job&&['queued','running'].includes(job.status))return;
    templateDirectBusyRef.current=true;
    setTemplateDirectBusy(true);
    try{
      const applied=await applyThemePreset(targetTheme,{silent:true});
      if(!applied||!alive.current||!current.current)return;
      const desc=String(
        current.current.payload.criteria.description
        ||(typeof targetTheme.criteria?.description==='string'?targetTheme.criteria.description:'')
        ||'',
      );
      if(useAllLibrary){
        await useAllAndScreen(desc);
      }else{
        await screenNow(desc);
      }
    }finally{
      templateDirectBusyRef.current=false;
      if(alive.current)setTemplateDirectBusy(false);
    }
  }
  const handleToggleTemplateDirectMode=useCallback((next:boolean)=>{
    onSetTemplateDirectMode(next);
    templateDirectModeRef.current=next;
    const liveAtmo=getAtmosphereState();
    const target=getThemePreset(liveAtmo.themeId,liveAtmo.themes);
    if(next&&target.has_preset&&viewRefState.current.surface==='workspace'){
      notify((isEnglish ? `Quick mode for “${target.name}” is on. Choose tracks to skip straight to results.` : `已开启「${target.name}」模板直出：选完歌曲直接出歌，跳过筛选条件`));
    }
  },[onSetTemplateDirectMode,notify]);
  async function confirmDeleteTheme(targetTheme:ThemePreset){
    if(!targetTheme.is_custom)return;
    await themeApi.remove(targetTheme.id);
    const wasCurrentBand=getAtmosphereState().themeId===targetTheme.id;
    const wasPlayingOnHero=wasCurrentBand&&viewRefState.current.surface==='hero'&&(getPlayerState().playing||getPlayerState().loading);
    setCustomThemeModal(modal=>modal.editing?.id===targetTheme.id?{open:false,editing:null}:modal);
    const sid=current.current?.id;
    const coord=sid?getBandCoord(sid):null;
    if(wasCurrentBand){
      const mutSeq=coord?++coord.seq:0;
      if(coord)coord.latestTarget={themeId:'default',autoAtmosphere:getAtmosphereState().autoAtmosphere,seq:mutSeq};
      writeLastBand('default');
      if(sid&&coord){
        enqueueSessionBandPatch(sid,{theme_id:'default'},mutSeq);
      }
    }
    if(wasCurrentBand||dailyQueueThemeIdRef.current===targetTheme.id)setDailyQueueState(null);
    forgetDeletedTheme(targetTheme.id);
    if(dailyViewThemeIdRef.current===targetTheme.id){
      dailyViewThemeIdRef.current='default';
      setDailyViewThemeId('default');
    }
    if(isDailySurface(viewRefState.current.surface)){
      const nextDailyTarget=viewRefState.current.surface==='daily'
        ?dailyViewThemeIdRef.current
        :(wasCurrentBand?'default':getAtmosphereState().themeId);
      void fetchDaily(nextDailyTarget,{
        silentAutoSync:false,
        autoSwitchPlayback:wasPlayingOnHero,
      });
    }
    notify((isEnglish ? `Deleted custom theme “${targetTheme.name}”` : `已删除自定义主题「${targetTheme.name}」`));
    await refreshThemes();
  }
  async function saveActiveThemeCriteria(targetTheme:ThemePreset):Promise<ThemePreset|null>{
    const activeSession=current.current;
    if(!activeSession||(!targetTheme.has_preset&&!targetTheme.is_custom))return null;
    await bus.execute({
      type:'theme.criteria.flush',
      actor:'user',
      tier:'T0',
      summary:(isEnglish ? `Sync filters for “${targetTheme.name}”` : `同步「${targetTheme.name}」筛选条件`),
      do:async()=>{await waitForSessionBandPatchIdle(activeSession.id);},
    });
    if(!alive.current||current.current?.id!==activeSession.id)return null;
    const saved=await themeApi.updateCriteria(targetTheme.id,{session_id:activeSession.id});
    recordSavedTheme(saved);
    void refreshThemes();
    if(isDailySurface(viewRefState.current.surface))void fetchDaily(activeDailyThemeId());
    notify((isEnglish ? `Saved filters for “${saved.name}”` : `已保存「${saved.name}」的筛选条件`),{label:tr('管理主题', "Manage themes"),run:()=>{setOpenModelSettings(false);setDrawer('settings');}});
    return saved;
  }
  async function resetThemeCriteria(targetTheme:ThemePreset,options?:{applyToSession?:boolean}):Promise<ThemePreset|null>{
    if(targetTheme.is_custom||!targetTheme.has_preset)return null;
    const saved=await themeApi.updateCriteria(targetTheme.id,{reset:true});
    recordSavedTheme(saved);
    void refreshThemes();
    if(options?.applyToSession&&current.current){
      await applyThemePreset(saved,{silent:true});
    }else if(isDailySurface(viewRefState.current.surface)){
      void fetchDaily(activeDailyThemeId());
    }
    notify((isEnglish ? `Restored default filters for “${saved.name}”` : `已恢复「${saved.name}」的出厂默认筛选条件`));
    return saved;
  }
  async function editThemeCriteria(targetTheme:ThemePreset):Promise<void>{
    if(!targetTheme.has_preset&&!targetTheme.is_custom)return;
    setDrawer(null);
    setOpenModelSettings(false);
    navigate('taste');
    if(targetTheme.has_preset)await applyThemePreset(targetTheme);
    else notify((isEnglish ? `Adjust the filters, then save them to “${targetTheme.name}” for next time.` : `调整好条件后，保存到「${targetTheme.name}」模板即可复用。`));
  }
  async function toggleAutoAtmosphere(enabled:boolean){
    const targetSid=current.current?.id;
    const coord=targetSid?getBandCoord(targetSid):null;
    const mutSeq=coord?++coord.seq:0;
    if(coord)coord.latestTarget={themeId:getAtmosphereState().themeId,autoAtmosphere:enabled,seq:mutSeq};
    setBandState({autoAtmosphere:enabled});
    if(!targetSid)return;
    enqueueSessionBandPatch(targetSid,{auto_atmosphere:enabled},mutSeq);
  }
  async function analyze(actor:CommandActor='user',batchId?:string,propagate=false,receipt?:{messageId:string;index:number}){
    if(!current.current||jobRef.current&&['queued','running'].includes(jobRef.current.status)){
      if(actor==='ai')throw new Error(tr('已有分析任务在进行', "Analysis already in progress"));
      return;
    }
    setSopMode('idle');sopModeRef.current='idle';
    setStudioTab('results');setScoreLoading(true);try{let p=current.current.payload;if(!p.scope_ids.length)throw new Error(tr('请先选择要筛选的歌曲。', "Select tracks to filter first."));
      requireResolvedAxes(p.criteria,p.axes);
      if(!hasActiveFeeling(p)){
        await change(prev=>({criteria:{...prev.criteria,description:tr('自然耐听', "Easy listening")}}),tr('先按自然耐听的条件分析', "Start with easy listening"),'criteria',actor,batchId);p=current.current!.payload;notify(tr('先按自然耐听的条件分析，之后可以随时调整。', "Starting with easy listening. Change it anytime."));
      }
      const started=await bus.execute({type:'analysis',actor,batchId,tier:'T2',summary:tr('分析这些歌', "Analyze these tracks"),targetKey:'analysis',do:async()=>{
        const p=current.current!.payload;
        const created=await api<{id:string}>('/jobs',{track_ids:p.scope_ids,criteria:snapshotCriteria(p),axes:p.axes,theme_id:'default',session_id:current.current!.id});
        await rawPatch(latest=>({last_job_id:created.id,result_owner:batchId||'manual',...(receipt?{
          messages:latest.payload.messages.map(m=>m.id===receipt.messageId?stepReceipt(m,receipt.index,'running',{job_id:created.id}):m)
        }:{})}));
      }});
      if('paused' in started)throw new Error('AI_PAUSED');
    }catch(error){const text=error instanceof Error?error.message:tr('暂时无法开始聆听，请重试。', "Couldn’t start analysis. Try again.");setScoreError(text);if(actor==='ai'||propagate)throw error;}finally{setScoreLoading(false);}}
  function autoCutoffCount(payload:Payload,result:Scores){
    if(!result.results.length||result.counts.included!==0||payload.cutoff_count!==null||
       payload.cutoff_score!==cutoffFromStrictness(50)||result.results[0].score<=0||
       result.results.every(row=>payload.overrides.excluded_ids.includes(row.track_id)))return null;
    return Math.min(5,Math.max(1,Math.ceil(result.results.filter(row=>row.score>0).length/2)));
  }
  async function applyAutoCutoff(result:Scores):Promise<Scores>{
    if(!alive.current||!current.current)return result;
    const count=autoCutoffCount(current.current.payload,result);
    if(count!==null){
      await change(prev=>({cutoff_count:count,result_owner:prev.result_owner}),tr('先保留最接近的歌曲', "Keep the closest matches"),'cutoff');
      if(!alive.current)return result;
      result=await api<Scores>(`/sessions/${current.current!.id}/rescore`,{});
      if(alive.current)notify((isEnglish ? `No close matches. Kept the top ${count} tracks for now. Adjust the count anytime.` : `这批歌和描述稍有距离，已先为你保留最接近的前 ${count} 首，可随时增减。`));
    }
    return result;
  }
  async function screenNow(description:string){
    if(screeningRef.current||!current.current||!current.current.payload.scope_ids.length)return;
    if(job&&['queued','running'].includes(job.status))return;
    const before=current.current.payload;
    if(!before.scope_ids.length){setScoreError(tr('请先选择要筛选的歌曲。', "Select tracks to filter first."));throw new Error(tr('请先选择要筛选的歌曲。', "Select tracks to filter first."));}
    requireResolvedAxes(before.criteria,before.axes);
    screeningRef.current=true;setScreening(true);setScoreLoading(true);setScoreError('');
    try{
      const hasFeeling=before.criteria.positive_ids.length||before.criteria.negative_ids.length||Object.values(before.axes).some(Boolean)||[before.criteria.model_prompt,before.criteria.style,before.criteria.mood,before.criteria.energy,before.criteria.rhythm,before.criteria.vocals,before.criteria.melody].some(Boolean);
      const text=description.trim()||(hasFeeling?'':tr('自然耐听', "Easy listening"));
      const interpreted=text&&text!==before.criteria.description?await musicApi.interpret({...before.criteria,description:text}):null;
      if(!alive.current)return;
      setSopMode('idle');sopModeRef.current='idle';
      setStudioTab('results');
      const latest=await refreshTracks();if(!alive.current)return;
      const selectedIds=new Set([...before.scope_ids,...before.criteria.positive_ids,...before.criteria.negative_ids]);
      let needsAnalysis=latest.some(track=>selectedIds.has(track.id)&&needsAudioAnalysis(track,scoresRef.current));
      await change(prev=>{
        const suggested=canonicalAxes(interpreted?.changed_axes||Object.fromEntries(Object.entries(interpreted?.axes||{}).filter(([,value])=>value!==0)));
        // Keep deliberate manual slider settings; interpretation only fills untouched axes.
        const manual=canonicalAxes(prev.axes);
        const additions=Object.fromEntries(Object.entries(suggested).filter(([key])=>!manual[key]));
        const controls=Object.keys(additions).length?criteriaActionPatch(prev.criteria,{axes:{...manual,...additions}}):{criteria:prev.criteria};
        return {...controls,criteria:{...controls.criteria,...interpreted?.patch,strictness:prev.criteria.strictness,description:interpreted?.patch.description||text},stage:'workspace',cutoff_count:prev.cutoff_count};
      },tr('按描述设定筛选条件', "Set filters from description"),'criteria','user',undefined,async()=>{
        if(!alive.current)return;
        const payload=current.current!.payload;
        if(needsAnalysis)return;
        let result=await api<Scores>(`/sessions/${current.current!.id}/rescore`,{});if(!alive.current)return;
        const ids=new Set([...payload.scope_ids,...payload.criteria.positive_ids,...payload.criteria.negative_ids]);
        needsAnalysis=latest.some(track=>ids.has(track.id)&&needsAudioAnalysis(track,result));
        const count=needsAnalysis?null:autoCutoffCount(payload,result);
        if(count!==null){
          await rawPatch({cutoff_count:count});result=await api<Scores>(`/sessions/${current.current!.id}/rescore`,{});
        }
        if(alive.current){scoresRef.current=result;setScores(result);}
      });
      if(!alive.current)return;
      if(needsAnalysis)await analyze('user',undefined,true);
      else {
        await rawPatch({last_job_id:'',result_owner:'manual'});
        notify(tr('已按筛选条件排好歌单', "Playlist sorted by your filters"));
      }
    }catch(error){const text=error instanceof Error?error.message:tr('这次筛选没能完成，请再试一次。', "Couldn’t finish filtering. Try again.");if(alive.current){screeningFailure.current=true;setScoreError(text);}throw error;}
    finally{screeningRef.current=false;if(alive.current){setScreening(false);setScoreLoading(false);}}
  }
  async function useAllAndScreen(description:string){
    if(!current.current)return;
    const playable=tracksRef.current.filter(t=>!t.error).map(t=>t.id);
    const ids=playable.length?playable:tracksRef.current.map(t=>t.id);
    if(!ids.length)return;
    await change(()=>({scope_ids:ids}),tr('使用全部曲库', "Use entire library"),'scope');
    await screenNow(description);
  }
  async function cancelJob(){if(job)await bus.execute({type:'analysis.cancel',actor:'user',tier:'T2',summary:tr('停止聆听', "Stop listening"),do:async()=>{await api(`/jobs/${job.id}/cancel`,{});notify(tr('当前歌曲完成后会停止，已完成的内容仍保留。', "Stopping after this track. Completed work will be kept."));}});}
  async function adjust(work:()=>Promise<unknown>){setAdjusting(true);try{await work();}finally{setAdjusting(false);}}
  async function reference(id:string,kind:'positive'|'negative'|'none'){await change(prev=>{const criteria={...prev.criteria,positive_ids:prev.criteria.positive_ids.filter(item=>item!==id),negative_ids:prev.criteria.negative_ids.filter(item=>item!==id)};if(kind!=='none')criteria[kind==='positive'?'positive_ids':'negative_ids'].push(id);return {criteria};},kind==='none'?tr('取消参考', "Remove reference"):kind==='positive'?tr('设为正向参考', "Use as positive reference"):tr('设为负向参考', "Use as negative reference"),'criteria');}
  const safe=(work:()=>Promise<unknown>)=>{void work().catch(()=>notify(tr('暂时没能保存调整，请重试。', "Couldn’t save changes. Try again.")));};
  const selectStandard=(s:Standard)=>{setDrawer(null);setStudioTab('taste');safe(async()=>{await change(()=>({criteria:s.payload,cutoff_score:cutoffFromStrictness(s.payload.strictness??50),cutoff_count:null,axes:s.payload.axes||{},positive_weights:s.payload.positive_weights||{},negative_weights:s.payload.negative_weights||{},stage:'workspace'}),tr('使用存过的感觉', "Use saved filters"),'criteria');notify((isEnglish ? `Applied recipe “${s.name}”` : `已应用配方《${s.name}》`));});};
  const selectPlaylist=(p:Playlist)=>{
    setDrawer(null);
    setStudioTab('results');
    safe(async()=>{
      await change(()=>openPlaylistPatch(p),tr('查看已存歌单', "View saved playlists"),'scope');
    });
  };
  async function publishSelection(mode:'local'|'cloud'){
    const active=current.current;
    if(!active)return;
    const p=active.payload;
    if(mode==='cloud'&&p.opened_playlist_id){
      const playlist=await api<Playlist>(`/playlists/${encodeURIComponent(p.opened_playlist_id)}`);
      const latest=current.current;
      if(!alive.current||latest?.id!==active.id)return;
      if(!matchesOpenedPlaylist(latest.payload,playlist)){
        notify(tr('歌单或选曲已变化，请重新打开核对。', "Playlist or selection changed. Reopen to review."));
        return;
      }
      setPublishing({mode,playlist});
      return;
    }
    setPublishing({mode});
  }
  async function addToSessionLibrary(added:Track[],options:{replace?:boolean;folderId?:string;folderName?:string;folderKind?:LibraryFolder['kind'];addToScope?:boolean}={},actor:CommandActor='user',batchId?:string){
    if(!alive.current)return;
    await refreshTracks();if(!alive.current)return;
    const ids=[...new Set(added.map(t=>t.id))],name=options.folderName?.trim().slice(0,100),kind=options.folderKind||'custom',folderId=options.folderId||crypto.randomUUID();
    const includeInScope=options.addToScope!==false;
    await change(p=>{let folders=options.replace?[]:p.library_folders||[],loose=options.replace?[]:p.loose_track_ids||[];
      if(name){const existing=options.folderId?folders.find(f=>f.id===options.folderId):undefined;folders=existing?folders.map(f=>f.id===existing.id?{...f,track_ids:[...new Set([...f.track_ids,...ids])]}:f):[{id:folderId,name,kind,track_ids:ids},...folders];loose=loose.filter(id=>!ids.includes(id));}
      else loose=[...new Set([...loose,...ids])];
      return {library_folders:folders,loose_track_ids:loose,...(includeInScope?{scope_ids:[...new Set([...p.scope_ids,...ids])]}:{}),stage:'workspace'};
    },tr('导入音乐', "Import music"),'library',actor,batchId);
  }
  async function updateSessionFolders(folders:LibraryFolder[],loose:string[],scope?:string[]){
    const base=current.current!.payload,oldFolders=base.library_folders||[],oldLoose=base.loose_track_ids||[],legacy=oldLoose;
    const mergeIds=(now:string[],before:string[],after:string[])=>{const removed=new Set(before.filter(id=>!after.includes(id)));return [...new Set([...now.filter(id=>!removed.has(id)),...after.filter(id=>!before.includes(id))])];};
    await change(p=>{const currentFolders=p.library_folders||[],currentLoose=p.loose_track_ids||[];
      const removed=new Set(oldFolders.filter(before=>!folders.some(folder=>folder.id===before.id)).map(folder=>folder.id));
      const next=currentFolders.filter(folder=>!removed.has(folder.id)).map(now=>{
        const before=oldFolders.find(folder=>folder.id===now.id),after=folders.find(folder=>folder.id===now.id);
        if(!before||!after)return now;
        return {...now,...(after.name!==before.name?{name:after.name}:{}),...(after.kind!==before.kind?{kind:after.kind}:{}),track_ids:mergeIds(now.track_ids,before.track_ids,after.track_ids)};
      });
      next.push(...folders.filter(folder=>!oldFolders.some(before=>before.id===folder.id)&&!next.some(now=>now.id===folder.id)));
      return {library_folders:next,loose_track_ids:mergeIds(currentLoose,legacy,loose),...(scope?{scope_ids:mergeIds(p.scope_ids,base.scope_ids,scope)}:{})};
    },tr('整理本对话文件夹', "Organize chat folders"),'scope');
  }
  async function removeFromSessionLibrary(ids:string[],clear=false){const removed=new Set(ids);await change(p=>({library_folders:clear?[]:(p.library_folders||[]).map(f=>({...f,track_ids:f.track_ids.filter(id=>!removed.has(id))})),loose_track_ids:clear?[]:(p.loose_track_ids||[]).filter(id=>!removed.has(id)),scope_ids:clear?[]:p.scope_ids.filter(id=>!removed.has(id))}),tr('移出本对话曲库', "Remove from this chat’s library"),'scope');}

  async function removeSessionFolder(id:string){await change(p=>({library_folders:(p.library_folders||[]).filter(folder=>folder.id!==id),loose_track_ids:p.loose_track_ids||[]}), tr('移出歌曲文件夹', "Remove from folder"),'scope');}

  async function confirmSopScope(input:SopScopeConfirmInput){
    if(!current.current)return;
    const collectedIds:string[]=[];
    const newFolders:LibraryFolder[]=[];
    const sampleLimit=input.sampleCount&&input.sampleCount>=1?Math.min(500,Math.round(input.sampleCount)):null;

    // Import selected NetEase playlists (passing sample_count when sampling a single playlist)
    const perPlaylistSample=sampleLimit&&input.playlists.length===1&&!input.includeLocal?sampleLimit:undefined;
    for(const pl of input.playlists){
      const res=await musicApi.importPlaylist(pl.id,perPlaylistSample);
      const ids=res.tracks.map(t=>t.id);
      collectedIds.push(...ids);
      newFolders.push({id:`netease:${pl.id}`,name:pl.name,kind:'playlist',track_ids:ids});
      setImported(prev=>({...prev,[String(pl.id)]:ids}));
    }

    if(input.includeLocal){
      const localIds=tracksRef.current.filter(t=>!t.error&&(t.source==='local'||!!t.analysis||t.playable)).map(t=>t.id);
      collectedIds.push(...localIds);
    }

    if(input.extraTrackIds.length)collectedIds.push(...input.extraTrackIds);

    // If user didn't check new sources but session already has scope (e.g. set by Agent), keep existing scope
    let finalIds=collectedIds.length?[...new Set(collectedIds)]:[...current.current.payload.scope_ids];
    if(sampleLimit&&finalIds.length>sampleLimit){
      finalIds=randomSampleIds(finalIds,sampleLimit);
    }
    if(!finalIds.length)throw new Error(tr('请先勾选至少一个歌单或本机曲库', "Select at least one playlist or your local library."));

    await refreshTracks();
    await change(prev=>{
      let folders=[...(prev.library_folders||[])];
      for(const nf of newFolders){
        const exists=folders.find(f=>f.id===nf.id);
        folders=exists?folders.map(f=>f.id===nf.id?{...f,track_ids:[...new Set([...f.track_ids,...nf.track_ids])]}:f):[nf,...folders];
      }
      return {scope_ids:finalIds,library_folders:folders,stage:'workspace'};
    },tr('确认筛选范围', "Confirm selection"),'scope');

    setSopMode('reference');
    sopModeRef.current='reference';
    setSplitSidebarExpanded(false);
    const updatedView:SessionView={surface:'workspace',tab:'taste',split:splitAvailable()};
    viewRefState.current=updatedView;
    setView(updatedView);
    notify((isEnglish ? `Selected ${finalIds.length} tracks. Add references or describe your filters.` : `已确认 ${finalIds.length} 首待筛歌曲，现在可以标记参考曲或描述条件`));
  }

  async function addSingleTrackFromSop(track:Track,mode:'scope'|'reference'){
    if(!current.current)return;
    if(mode==='reference'){
      await change(prev=>({
        criteria:{
          ...prev.criteria,
          positive_ids:[...new Set([...prev.criteria.positive_ids,track.id])],
          negative_ids:prev.criteria.negative_ids.filter(id=>id!==track.id),
        },
      }),(isEnglish ? `Use “${track.title}” as a reference` : `将《${track.title}》设为参考`),'criteria');
      notify((isEnglish ? `Added “${track.title}” as a positive reference` : `已将《${track.title}》设为正向参考`));
    }else{
      await change(prev=>({scope_ids:[...new Set([...prev.scope_ids,track.id])]}),(isEnglish ? `Select “${track.title}”` : `将《${track.title}》加入范围`),'scope');
      notify((isEnglish ? `Added “${track.title}” to the selection` : `已将《${track.title}》加入筛选范围`));
    }
  }

  function reselectSopScope(){
    setSopMode('scope');
    sopModeRef.current='scope';
    focusSurface('chat');
  }

  async function refreshAfterDelete(){await Promise.all([refreshTracks(),favorites.refresh()]);if(current.current){const updated=await api<Session>(`/sessions/${current.current.id}`);recordSessionVersion(updated);accept(updated);}rescore(n=>n+1);if(isDailySurface(viewRefState.current.surface))void fetchDaily(activeDailyThemeId(),{silentAutoSync:false});}
  const handleHeroSend=async(text:string,images:string[]=[])=>{
    if(current.current&&shouldStartFreshHeroConversation(current.current.payload,{
      hasResults:Boolean(scores?.results.length),
      hasTask:Boolean(job||screening||analysisPending),
      hasImportedTracks:Object.values(imported).some(ids=>ids.length>0),
      isEditing:Boolean(customThemeModal.editing||savedTarget||studioRequest||publishing||deleting),
    })){
      return onHeroFreshSession(text,images);
    }
    return send(text,images);
  };
  const composer={draftKey:initialSession.id,busy,onSend:(text:string,images?:string[])=>send(text,images),onImport:()=>{if(importing)notify(tr('正在添加音乐，请等待完成或停止后再添加。', "An import is in progress. Wait for it to finish or stop it first."));else fileInput.current?.click();},onCancel:cancelChat};
  const heroComposer={...composer,onSend:handleHeroSend};
  const suggestions:string[]=[];
  async function resolveCard(id:string,content?:string){await recordMessages(messages=>messages.map(m=>m.id===id?{...m,content:content||m.content,confirmation_card:m.confirmation_card?{...m.confirmation_card,resolved:true}:null,plan_steps:m.plan_steps?.map(step=>step.status==='awaiting_confirmation'?{...step,status:'completed',receipt:content}:step)}:m));}
  useEffect(()=>{
    if(connected!==true||!session)return;
    const unresolved=session.payload.messages.filter(m=>m.confirmation_card?.kind==='netease_login'&&!m.confirmation_card.resolved);
    for(const item of unresolved)safe(()=>resolveCard(item.id,tr('已连接网易云。', "NetEase connected.")));
  },[connected,session?.id]);
  useEffect(()=>{const deleted=(event:Event)=>{const {resource_type,resource_id}=(event as CustomEvent<{resource_type:string;resource_id:string}>).detail;if(resource_type==='track'){stopPlayerForTrack(resource_id);removeTrackFromDailyQueue(resource_id);if(playbackQueueOverrideRef.current?.some(t=>t.id===resource_id)){const filtered=playbackQueueOverrideRef.current.filter(t=>t.id!==resource_id);setDailyQueueState(filtered.length?filtered:null,{themeId:dailyQueueThemeIdRef.current??undefined,date:dailyQueueDateRef.current??undefined});}if(isDailySurface(viewRefState.current.surface))void fetchDaily(activeDailyThemeId(),{silentAutoSync:false});}safe(async()=>{for(const item of current.current?.payload.messages||[]){const card=item.confirmation_card;if(card?.kind==='delete_confirm'&&!card.resolved&&card.resource_type===resource_type&&card.resource_id===resource_id)await resolveCard(item.id);}});};window.addEventListener('library-item-deleted',deleted);return()=>window.removeEventListener('library-item-deleted',deleted);},[activeDailyThemeId,fetchDaily,setDailyQueueState]);

  async function publishCard(m:Message,mode:'local'|'cloud'){
    const card=m.confirmation_card!;
    if(mode==='cloud'){
      const playlist=card.local_saved_id?await api<Playlist>(`/playlists/${card.local_saved_id}`):undefined;
      setPublishing({mode,playlist,name:card.playlist_name,messageId:m.id});
      return;
    }
    if(card.local_saved_id)return;
    const p=current.current!.payload;
    const ids=selectedTrackIds(p,scores);
    if(!ids.length)throw new Error(tr('先选好要收入的歌', "Select tracks to include first."));
    let savedId='';
    const name=card.playlist_name||tr('我的新歌单', "My new playlist");
    const markLocal=(id?:string)=>rawPatch(latest=>({messages:latest.payload.messages.map(item=>
      item.id===m.id&&item.confirmation_card&&!item.confirmation_card.resolved?{
        ...item,content:id?tr('已保存到本机，未发布到网易云。', "Saved locally. Nothing was published to NetEase."):m.content,confirmation_card:{...item.confirmation_card,local_saved_id:id}
      }:item)}));
    await bus.execute({type:'playlist.save',actor:'user',tier:'T1',summary:tr('保存本地歌单', "Save local playlist"),targetKey:'playlist-actions',
      do:async()=>{
        savedId=(await api<{id:string}>('/playlists',{name,criteria:snapshotCriteria(p),track_ids:ids})).id;
        await markLocal(savedId);
      },
      undo:async()=>{
        await deleteIfExists(`/playlists/${savedId}`);await deleteIfExists(`/criteria/${savedId}`);
        await markLocal();
      }});
    lastSavedPlaylistIdRef.current=savedId;savedNotice('playlist',savedId,name);
  }
  function cardStats(){return {count:includedTracks.length,seconds:includedTracks.reduce((sum,t)=>sum+t.duration,0)};}
  async function startLocalLibraryFromChat(){
    const playable=tracksRef.current.filter(t=>!t.error).map(t=>t.id);
    const ids=playable.length?playable:tracksRef.current.map(t=>t.id);
    if(!ids.length){composer.onImport();return;}
    await change(()=>({scope_ids:ids,stage:'workspace'}),tr('使用全部本机曲库', "Use entire local library"),'scope');
    navigate('taste',true);
    notify((isEnglish ? `Selected ${ids.length} local tracks. Adjust filters or start filtering now.` : `已选入本机曲库 ${ids.length} 首，现在可以调整听感或直接筛选`));
  }
  const trackMap=useMemo(()=>new Map(tracks.map(track=>[track.id,track])),[tracks]);
  const includedTracks=useMemo(()=>session?selectedTrackIds(session.payload,scores)
    .map(id=>trackMap.get(id)).filter((t):t is Track=>!!t):[],[trackMap,scores,session?.payload]);
  const totalIncludedCount=includedTracks.length;
  const chatComposer={...composer,heroScope:{count:session?.payload.scope_ids.length||0,open:()=>navigate('scope',true)},showModelNote:true};
  const showSopScopeCard=surface==='chat'&&!split&&sopMode==='scope';
  const sopScopeCardElement=showSopScopeCard&&session?<SopScopeCard
    tracks={tracks}
    scopeIds={session.payload.scope_ids}
    connected={connected}
    busy={busy||adjusting}
    onConfirmScope={confirmSopScope}
    onAddSingleTrack={addSingleTrackFromSop}
    onRefreshTracks={refreshTracks}
    onOpenSettings={()=>setDrawer('settings')}
    onImportLocal={composer.onImport}
  />:null;
  const lastJobId=session?.payload.last_job_id;
  const activeJob=job&&job.id===lastJobId?job:null;
  const analyzingActive=!!activeJob&&['queued','running'].includes(activeJob.status);
  const analysisPending=!!lastJobId&&((!activeJob&&!scoreError)||analyzingActive||(activeJob?.status==='completed'&&(renderedJob!==lastJobId||scoreLoading)&&!scoreError));
  const analysisStatus=analyzingActive&&activeJob?(isEnglish ? `Analyzing · ${activeJob.progress} / ${activeJob.total} tracks` : `正在分析 · ${activeJob.progress} / ${activeJob.total} 首`):
    analysisPending?tr('正在更新分析结果…', "Updating results…"):activeJob?.status==='cancelled'?tr('已停止分析', "Analysis stopped"):
    scoreError?tr('分析结果暂不可用', "Results temporarily unavailable"):lastJobId&&activeJob?.status!=='completed'?tr('未能完成分析', "Couldn’t finish analysis"):undefined;
  const resultOwner=session?.payload.result_owner;
  const chatProps:Parameters<typeof ChatPane>[0]={
    results:scores&&resultOwner!=='setup'&&!screening&&!analysisPending&&!analysisStatus&&!scoreLoading&&!scoreError
      &&(lastJobId||resultOwner||session?.payload.opened_playlist_id||scores.results.length&&session&&hasActiveFeeling(session.payload)&&!hasUnresolvedAxes(session.payload.criteria,session.payload.axes))
      ?{tracks:includedTracks,onPlay:track=>void playQueued(track,'selection')}:undefined,
    retryStep:remaining.current?.retry,
    resultOwner,
    analysisBatch:lastJobId?session?.payload.messages.find(m=>m.plan_steps?.some(s=>s.job_id===lastJobId))?.batch_id:undefined,
    onOpenSaved:(kind,actionId)=>openSaved({kind,id:actionId?savedByAction.current.get(actionId)||session?.payload.messages.flatMap(m=>m.plan_steps||[]).find(s=>s.id===actionId)?.saved_id:undefined}),
    analysisStatus, analysisPending,
    showProgress:analysisPending&&(surface==='chat'||studioTab!=='results'),
    sopScopeCard:sopScopeCardElement,tracks,onRefreshTracks:refreshTracks,onJumpTab:openPage,onImportPlaylist:async(playlist)=>{const data=await musicApi.importPlaylist(playlist.id);await addToSessionLibrary(data.tracks,{folderId:`netease:${playlist.id}`,folderName:playlist.name,folderKind:'playlist',addToScope:true});},noteState:modelState,modelName,onNoteClick:()=>{if(modelState==='disconnected')setConnectionOpen(true);else openModel();},messages:session?.payload.messages||[],pending,busy,error:chatError,takeover,suggestions,canUndo:bus.canUndo,canUndoBatch:id=>bus.history.some(h=>h.actor==='ai'&&h.batchId===id&&!h.undone),onUndo:()=>safe(()=>changeHistory()),onUndoBatch:id=>safe(async()=>{const last=bus.history.filter(h=>h.actor==='ai'&&!h.undone).at(-1);if(last?.batchId===id)await bus.undoLastAiBatch();else await bus.undoBatch(id);notify(tr('已撤销这轮调整，你自己的修改仍保留。', "Undid this round of changes. Your edits are intact."));}),onLocate:locate,onResume:()=>safe(async()=>{const rest=remaining.current;if(!rest)return;const controller=new AbortController();chatRequest.current=controller;setBusy(true);setTakeover(false);bus.resumeAiBatch(rest.batchId);try{await applyActions(rest.actions,rest.batchId,rest.messageId,rest.offset);}finally{setBusy(false);if(chatRequest.current===controller)chatRequest.current=null;}}),onKeep:()=>safe(async()=>{const rest=remaining.current;if(rest){await pauseRemaining(rest.actions,0,rest.batchId,rest.messageId,rest.offset,'cancelled');bus.endAiBatch(rest.batchId);}remaining.current=null;setTakeover(false);notify(tr('已保留你的调整，可以继续告诉我想法。', "Kept your edits. Tell me what you’d like to change next."));}),onRetry:()=>void send(retryMessage.current.text,retryMessage.current.images,true),composer:chatComposer,totalTracks:tracks.length,scopeCount:session?.payload.scope_ids.length||0,resultCount:totalIncludedCount,connected,onStartLocalLibrary:()=>safe(startLocalLibraryFromChat),onOpenNeteaseImport:()=>{if(connected===true)navigate('library',true);else setDrawer('settings');},onQuickScreen:()=>safe(async()=>{if(!current.current)return;navigate('results',true);if(current.current.payload.scope_ids.length)await screenNow(current.current.payload.criteria.description);else await useAllAndScreen(current.current.payload.criteria.description);}),onQuickSave:()=>{navigate('results',true);setStudioRequest('save');},confirmation:m=>({...cardStats(),disabled:busy,onResolve:()=>resolveCard(m.id),onRetry:text=>void send(text),onSettings:()=>setDrawer('settings'),onPublish:mode=>publishCard(m,mode),onDelete:()=>setDeleting(m),onConnected:(account?:Account)=>handleConnectedUpdate(true,account),onLoginAction:async <T,>(work:()=>Promise<T>)=>{const result=await bus.execute({type:'account.connect',actor:'user',tier:'T3',summary:tr('连接网易云账号', "Connect NetEase account"),do:work});if(!('result' in result))throw new Error(tr('请本人确认', "Please confirm"));return result.result as T;}})};
  const ranked=(scores?.results||[]).map(row=>trackMap.get(row.track_id));
  const scoped=(session?.payload.scope_ids||[]).map(id=>trackMap.get(id));
  const workspaceQueue=[...new Map([...ranked,...scoped,...tracks].filter((track):track is Track=>!!track&&!isRestrictedTrack(track,scores)).map(track=>[track.id,track])).values()];
  const queueExpiredToday=Boolean(dailyQueueDateRef.current&&dailyQueueDateRef.current!==localTodayKey());
  const activeDailyQueue=player.queueSource==='daily'&&!queueExpiredToday&&playbackQueueOverride&&playbackQueueOverride.length>0?playbackQueueOverride:null;
  const playingId=(player.candidate||player.track)?.id;
  const inSelection=player.queueSource==='selection'&&includedTracks.some(t=>t.id===playingId);
  const queue=activeDailyQueue||(inSelection?includedTracks:workspaceQueue);
  queueRef.current=queue;
  const hasPendingAnalysis=!!session&&[...session.payload.scope_ids,...session.payload.criteria.positive_ids,...session.payload.criteria.negative_ids].some(id=>{const track=trackMap.get(id);return track&&needsAudioAnalysis(track,scores);});
  const dailyStepBlocked=Boolean(dailyVerifyingAccount&&(activeDailyQueue||player.queueSource==='daily'));
  function playQueued(track:Track,queueSource:QueueSource='default'){if(queueSource==='daily'&&dailyVerifyingAccountRef.current)return;if(queueSource==='daily'&&dailyQueueDateRef.current&&dailyQueueDateRef.current!==localTodayKey()){setDailyQueueState(null);return;}const row=scores?.results.find(result=>result.track_id===track.id);return playTrack(track,{startSeconds:0,plainReason:row?.plain_reason,queueSource});}
  function stepTrack(direction:-1|1){if(!queue.length)return;const isDaily=Boolean(activeDailyQueue||getPlayerState().queueSource==='daily');if(isDaily&&dailyVerifyingAccountRef.current)return;if(isDaily&&dailyQueueDateRef.current&&dailyQueueDateRef.current!==localTodayKey()){setDailyQueueState(null);return;}const index=queue.findIndex(track=>track.id===(getPlayerState().candidate||getPlayerState().track)?.id);return playQueued(queue[index<0?0:(index+direction+queue.length)%queue.length],activeDailyQueue?'daily':inSelection?'selection':'default');}
  useEffect(()=>{if(!player.track&&playerHeroOpen)setPlayerHeroOpen(false);},[player.track,playerHeroOpen]);
  if(setupOpen)return <><SetupFlow bus={bus} connected={connected} onConnected={handleConnectedUpdate} onModelResult={onModelResult} onComplete={finishSetup}/><ToastRegion {...toast} dismiss={dismissToast}/></>;
  const payload = session?.payload || initialSession.payload;
  const listening=!!(job&&['queued','running'].includes(job.status))||player.playing||busy;
  const navigation = {
    sessions,
    currentSessionId: initialSession.id,
    onSelectSession: (id: string) => {
      if (id === initialSession.id) {
        focusSurface('chat');
        if (window.innerWidth < 1100) setSidebarCollapsed(true);
      } else onSelectSession(id);
    },
    onDeleteSession,
    theme,
    onToggleTheme: () => updateTheme(toggleQuickTheme()),
    onSelectBand: (nextBand: ThemeId) => void selectBand(nextBand),
    onToggleAutoAtmosphere: (enabled: boolean) => void toggleAutoAtmosphere(enabled),
    onNotice: notify,
    onSettings: () => { setOpenModelSettings(false); setDrawer('settings'); },
    onNavigate: (tab: StudioTab) => tab==='saved' ? openSaved({kind:'playlist'}) : navigate(tab === 'library' ? 'scope' : tab, false, tab === 'scope'),
    onOpenRecipes: () => openSaved({kind:'recipe'}),
  };
  const counts = {
    library: payload.scope_ids.length,
    scope: payload.scope_ids.length,
    results: totalIncludedCount,
  };
  const stepDone = {
    library: payload.scope_ids.length > 0,
    taste: hasActiveFeeling(payload),
    results: totalIncludedCount > 0,
  };
  const undoControls = <>
    <button type="button" aria-label={tr("撤销", "Undo")} title={tr("撤销", "Undo")} disabled={!bus.canUndo} onClick={() => safe(() => changeHistory())}><Undo2 size={16}/></button>
    <button type="button" aria-label={tr("重做", "Redo")} title={tr("重做", "Redo")} disabled={!bus.canRedo} onClick={() => safe(() => changeHistory(true))}><Redo2 size={16}/></button>
  </>;
  const compactRail = split && !sidebarCollapsed && !splitSidebarExpanded;
  const heroWorkspaceTab: 'library' | 'taste' | 'results' = tracks.length === 0
    ? 'library'
    : scores?.results.length && hasActiveFeeling(payload)
      ? 'results'
      : directTemplateActive
        ? 'library'
        : 'taste';
  const calibrateAxes = async () => {
    const id = current.current!.id;
    const previous = {...current.current!.payload.axes};
    const prevActive = [...(current.current!.payload.criteria.active_axes || [])];
    const prevMode = current.current!.payload.criteria.filter_mode;
    await bus.execute({type: 'axes.calibrate', actor: 'user', tier: 'T1', targetKey: 'criteria', summary: tr('匹配参考听感', "Match reference tracks"), do: async () => { await runSessionWrite(id, async () => { await api(`/sessions/${id}/calibrate-axes`, {overwrite_touched: false}); const updated = await sessionApi.get(id); recordSessionVersion(updated); accept(updated); }); }, undo: () => rawPatch(latest => ({axes: previous, criteria: {...latest.payload.criteria, active_axes: prevActive, filter_mode: prevMode}}))});
  };
  const workspace = session && <div className="stage-canvas" id={`view-${studioTab === 'scope' ? 'library' : studioTab}`} role="tabpanel">
    {analyzingActive && studioTab==='results' ? (
      <AnalyzingStage job={job} totalFallback={payload.scope_ids.length} onCancel={() => safe(cancelJob)}/>
    ) : sopMode === 'reference' ? (
      <SopReferenceStage
        payload={session.payload}
        tracks={tracks}
        busy={adjusting || busy}
        screening={screening}
        onChange={(update, summary) => adjust(() => change(update, summary, 'criteria'))}
        onReference={(id, kind) => safe(() => adjust(() => reference(id, kind)))}
        onCalibrate={calibrateAxes}
        onReselectScope={reselectSopScope}
        onStartAnalysis={screenNow}
      />
    ) : (
      <StudioView savedTarget={savedTarget} onOpenPlaylists={()=>openSaved({kind:'playlist'})} onRecipeSaved={(id,name)=>savedNotice('recipe',id,name)} onOpenRecipes={navigation.onOpenRecipes}
        request={studioRequest} onRequestHandled={clearStudioRequest} analysisPending={analysisPending} resultSort={resultSort} onResultSortChange={next=>{sortRef.current=next;setResultSort(next);}} onCalibrate={calibrateAxes} imported={imported} onImported={(key,ids)=>setImported(value=>({...value,[key]:ids}))} savedRevision={savedRevision} canUndo={bus.canUndo} canRedo={bus.canRedo} onUndo={()=>safe(()=>changeHistory())} onRedo={()=>safe(()=>changeHistory(true))} takeover={takeover} onResume={chatProps.onResume} onKeep={chatProps.onKeep} tab={studioTab} onTabChange={setStudioTab} payload={session.payload} tracks={tracks} scores={scores} loading={scoreLoading} error={scoreError} highlight={highlight} adjusting={adjusting} job={job} resultView={resultView} connected={connected} onShowAll={()=>safe(()=>changeView('all'))} onChange={(update,summary)=>adjust(()=>change(update,summary,'criteria'))} onSave={mode=>safe(()=>publishSelection(mode))} onLocalSaved={saved=>{savedNotice('playlist',saved.id,saved.name);lastSavedPlaylistIdRef.current=saved.id;}} onReference={(id,kind)=>safe(()=>adjust(()=>reference(id,kind)))} onCutoff={(count,displayedScores)=>safe(()=>adjust(()=>change(prev=>countCutoffPatch(prev,count,displayedScores),tr('调整入选首数', "Set track count"),'cutoff')))} onRetry={()=>rescore(n=>n+1)} onImport={composer.onImport} onOverride={(id,state)=>safe(()=>adjust(()=>override(id,state)))} onMatch={id=>safe(()=>matchLocal(id))} onAnalyze={()=>void analyze()} onCancel={()=>safe(cancelJob)} onScreen={screenNow} onUseAllAndScreen={useAllAndScreen} screening={screening} hasPendingAnalysis={hasPendingAnalysis} onAddToLibrary={addToSessionLibrary} onUpdateFolders={updateSessionFolders} onUpdateLibraryView={view=>change(()=>({library_view:view}),tr('切换曲库视图', "Change library view"),'library')} onRemoveFolder={removeSessionFolder} onRemoveTracksFromSession={ids=>removeFromSessionLibrary(ids)} onClearSessionLibrary={()=>removeFromSessionLibrary([],true)} onSelectStandard={selectStandard} onSelectPlaylist={selectPlaylist} onPublishPlaylist={playlist=>setPublishing({mode:'cloud',playlist})} onOpenSettings={()=>setDrawer('settings')} onNotice={notify} onSelectBand={nextBand=>void selectBand(nextBand)} onToggleAutoAtmosphere={enabled=>void toggleAutoAtmosphere(enabled)} onApplyThemePreset={target=>void applyThemePreset(target)} templateDirectMode={templateDirectMode} templateDirectBusy={templateDirectBusy} onToggleTemplateDirectMode={handleToggleTemplateDirectMode} onApplyThemeAndScreen={applyThemeAndScreen} onOpenThemeSong={target=>setThemeSongTarget(target)} onOpenCreateTheme={()=>setCustomThemeModal({open:true,editing:null})} onOpenEditTheme={target=>setCustomThemeModal({open:true,editing:target})} onDeleteTheme={target=>setDeletingTheme(target)} onSaveActiveThemeCriteria={saveActiveThemeCriteria} onResetThemeCriteria={resetThemeCriteria} onRefreshTracks={refreshTracks} bus={bus}/>
    )}
  </div>;
  return <Favorites.Provider value={favorites}><BackgroundQueueProvider>
    <div className="surface-frame"><main id="main" className="surface-shell" data-surface={loading || loadError ? undefined : surface}>
      <AtmosphereLayer surface={surface}/>
      <label className="sr-only" htmlFor={fileInputId}>{tr("选择本地音乐", "Choose local music")}</label><input id={fileInputId} ref={fileInput} className="sr-only" type="file" accept=".mp3,.wav,.flac,.m4a" multiple tabIndex={-1} aria-label={tr("选择本地音乐", "Choose local music")} onChange={e=>{void importFiles(Array.from(e.target.files||[]));e.target.value='';}}/>
      {loading || loadError ? <StateRegion state={loadError ? 'error' : 'loading'} message={loadError || tr('正在读取…', "Loading…")} onRetry={() => void load()}/> :
        surface === 'hero' ? <HeroLanding {...navigation} composer={heroComposer} scopeCount={counts.scope} listening={listening} fieldPaused={playerHeroOpen}
          workspaceTab={heroWorkspaceTab} dailyData={dailyData} dailyThemeCounts={dailyThemeCounts} dailyLoading={dailyLoading} dailySyncing={dailySyncing} dailyAnalyzing={dailyAnalyzing} dailyVerifyingAccount={dailyVerifyingAccount} dailyVerifyError={dailyVerifyError} dailyJobProgress={dailyJobProgress} onDailySync={force=>void handleDailySync(force)} onDailyAnalyze={()=>void handleDailyAnalyze()} onPlayDailyQueue={playDailyQueue} onOpenThemeSong={target=>setThemeSongTarget(target)} onOpenDailyPage={openDailyPage} onVerifyAccount={()=>void verifyHeroAccount({triggerFetchIfMissing:true})} templateDirectMode={templateDirectMode} onToggleTemplateDirectMode={handleToggleTemplateDirectMode}/> :
        surface === 'daily' ? <DailyRecsPage
          themes={atmosphere.themes}
          activeSceneId={dailyViewThemeId}
          data={dailyData}
          themeCounts={dailyThemeCounts}
          loading={dailyLoading}
          syncing={dailySyncing}
          analyzing={dailyAnalyzing}
          verifyingAccount={dailyVerifyingAccount}
          verifyError={dailyVerifyError}
          jobProgress={dailyJobProgress}
          theme={theme}
          onToggleTheme={() => updateTheme(toggleQuickTheme())}
          onOpenSettings={() => { setOpenModelSettings(false); setDrawer('settings'); }}
          onBack={() => focusSurface('hero')}
          onChat={() => focusSurface('chat')}
          onSelectScene={selectDailyScene}
          onSync={force => void handleDailySync(force)}
          onAnalyze={() => void handleDailyAnalyze()}
          onPlayQueue={playDailyQueue}
          onOpenThemeSong={target => setThemeSongTarget(target)}
          onVerifyAccount={() => void verifyHeroAccount({triggerFetchIfMissing:true})}
        /> : <>
          <AppSidebar {...navigation} collapsed={sidebarCollapsed} compactRail={compactRail} onExpandRail={() => setSplitSidebarExpanded(true)} onCollapse={collapseSidebar} onHome={() => focusSurface('hero')} listening={listening}
            onNewSession={() => onNewSession()} activeTab={surface === 'workspace' ? studioTab : null} recipeSelected={savedTarget?.kind==='recipe'} counts={counts} stepDone={stepDone} connected={connected}/>
          <SurfaceCanvas surface={surface} split={split} workspace={workspace} dialogue={<ChatPane {...chatProps} compact={split}/>}
            undoControls={undoControls} onFocus={focusSurface} onExpand={expand}/>
        </>}
    </main>

    {importText&&<div className="import-status"><StateRegion state={importing?'loading':importErrors.length?'partial':'default'} message={importText} details={importErrors.length?<ul>{importErrors.map((e,i)=><li key={i}>{e}</li>)}</ul>:undefined}>{importing?<Button onClick={()=>{stopImport.current=true;notify(tr('当前文件处理完毕后停止。', "Stopping after this file."));}}>{tr("停止添加", "Stop import")}</Button>:<Button onClick={()=>setImportText('')}>{tr("收起", "Collapse")}</Button>}</StateRegion></div>}
    </div>{!playerHeroOpen&&<FloatingPlayerBar queue={queue} disableStep={dailyStepBlocked} onStep={stepTrack} onOpenHero={()=>setPlayerHeroOpen(true)}/>}
    {playerHeroOpen&&player.track&&<PlayerHero
      queue={queue}
      disableStep={dailyStepBlocked}
      onStep={stepTrack}
      onSelectTrack={track=>playQueued(track,activeDailyQueue?'daily':'default')}
      onClose={()=>setPlayerHeroOpen(false)}
      isPositive={payload.criteria.positive_ids.includes(player.track.id)}
      isNegative={payload.criteria.negative_ids.includes(player.track.id)}
      overrideState={payload.overrides.excluded_ids.includes(player.track.id)?'excluded':payload.overrides.pinned_ids.includes(player.track.id)?'pinned':'none'}
      curationBusy={adjusting}
      onReference={(id,kind)=>safe(()=>adjust(()=>reference(id,kind)))}
      onOverride={(id,state)=>safe(()=>adjust(()=>override(id,state)))}
    />}
    {dragging&&<div className="drop-overlay">{tr("松开即可导入本地音乐", "Drop to import local music")}</div>}
    <DrawersHost section={settingsSection} modelState={modelState} openModelSettings={openModelSettings} onModelStateChange={onModelResult} onReplaySetup={()=>{setDrawer(null);setConnectionOpen(false);setOpenModelSettings(false);setSetupOpen(true);}} drawer={drawer} onClose={()=>{setDrawer(null);setOpenModelSettings(false);}} onConnected={handleConnectedUpdate} onThemeChange={next=>{setTheme(next);updateTheme(next);}} onSelectBand={nextBand=>void selectBand(nextBand)} onApplyThemePreset={target=>void applyThemePreset(target)} onOpenThemeSong={target=>setThemeSongTarget(target)} onOpenCreateTheme={()=>setCustomThemeModal({open:true,editing:null})} onOpenEditTheme={target=>setCustomThemeModal({open:true,editing:target})} onDeleteTheme={target=>setDeletingTheme(target)} onEditThemeCriteria={target=>void editThemeCriteria(target)} onResetThemeCriteria={target=>resetThemeCriteria(target)} onToggleAutoAtmosphere={enabled=>void toggleAutoAtmosphere(enabled)} bus={bus}/>
    <CustomThemeDialog
      open={customThemeModal.open}
      editingTheme={customThemeModal.editing}
      onDelete={setDeletingTheme}
      sessionId={session?.id}
      sessionPayload={session?.payload}
      tracks={tracks}
      onClose={()=>setCustomThemeModal({open:false,editing:null})}
      onSaved={(saved,imageChanged,activate)=>{
        if(imageChanged&&saved.id===getAtmosphereState().themeId)clearCustomAtmosphere();
        if(isDailySurface(viewRefState.current.surface))void fetchDaily(activeDailyThemeId());
        if(activate)void selectBand(saved.id);
        const using=activate||saved.id===getAtmosphereState().themeId;
        notify(activate?(isEnglish ? `Saved and switched to “${saved.name}”` : `已保存并切换到「${saved.name}」`):(isEnglish ? `${customThemeModal.editing?'Updated':'Saved'} theme “${saved.name}”` : `已${customThemeModal.editing?'更新':'保存'}主题「${saved.name}」`),
          using?undefined:{label:tr('切换主题', "Switch theme"),run:()=>void selectBand(saved.id)});
      }}
    />
    {themeSongTarget&&<ThemeSongDialog
      open={!!themeSongTarget}
      theme={themeSongTarget}
      tracks={tracks}
      onClose={()=>setThemeSongTarget(null)}
      onUpdated={()=>{void fetchDaily(activeDailyThemeId());}}
      onNotice={notify}
    />}
    <ConfirmDialog
      open={!!deletingTheme}
      title={(isEnglish ? `Delete theme “${deletingTheme?.name||''}”?` : `删除主题「${deletingTheme?.name||''}」？`)}
      description={tr("删除后无法恢复；已保存的歌单和曲库歌曲不受影响。", "This can’t be undone. Your saved playlists and library tracks will stay intact.")}
      confirmLabel={tr("确认删除", "Delete")}
      variant="danger"
      onClose={()=>setDeletingTheme(null)}
      onConfirm={async()=>{if(deletingTheme)await confirmDeleteTheme(deletingTheme);}}
    />
    <ConnectionAlertDialog open={connectionOpen} checking={connectionChecking} onClose={()=>setConnectionOpen(false)} onRetry={()=>void checkModel(true)} onOpenSettings={openModel}/>
    <ConfirmDialog open={!!deleting} title={tr("确认本地删除", "Confirm local deletion")} description={(isEnglish ? `Remove the local record for “${deleting?.confirmation_card?.resource_name||tr('这项内容', "this item")}”? The original NetEase playlist and files on your computer will be kept.` : `将移除《${deleting?.confirmation_card?.resource_name||tr('这项内容', "this item")}》的本地记录，不会删除网易云原歌单或你电脑里的原文件。`)} confirmLabel={tr("确认删除", "Delete")} variant="danger" onClose={()=>setDeleting(null)} onConfirm={async()=>{if(!deleting?.confirmation_card)return;const card=deleting.confirmation_card;const path=card.resource_type==='track'?'tracks':card.resource_type==='playlist'?'playlists':'criteria';await bus.execute({type:'local.delete',actor:'user',tier:'T3',summary:tr('确认本地删除', "Confirm local deletion"),targetKey:card.resource_type==='track'?'scope':'library',do:async()=>{if(card.resource_type==='track')stopPlayerForTrack(card.resource_id!);await api(`/${path}/${encodeURIComponent(card.resource_id!)}`,undefined,'DELETE');await refreshAfterDelete();}});await resolveCard(deleting.id);}}/>
    {session&&<PublishDialog open={!!publishing} mode={publishing?.mode} existing={publishing?.playlist} initialName={publishing?.name} connected={connected} onConnectedChange={handleConnectedUpdate} onSaved={saved=>{setSavedRevision(n=>n+1);if(saved.status==='published'&&publishing?.messageId){const id=publishing.messageId;safe(()=>resolveCard(id,(isEnglish ? `Published “${saved.name}” to NetEase.` : `已发布《${saved.name}》到网易云。`)));}}} payload={session.payload} tracks={tracks} scores={scores} bus={bus} onClose={()=>setPublishing(null)} onRefresh={()=>refreshTracks()} onSettings={()=>setDrawer('settings')} onNotice={notify}/>}
    <ToastRegion {...toast} dismiss={dismissToast}/>
  </BackgroundQueueProvider></Favorites.Provider>;
}
