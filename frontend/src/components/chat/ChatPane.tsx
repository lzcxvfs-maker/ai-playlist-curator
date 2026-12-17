import {useEffect,useRef,type ReactNode} from 'react';
import {Check,CloudDownload,FileAudio,Library,Undo2} from 'lucide-react';
import type {AgentAction,Message,NeteasePlaylist,PlanStep,Track} from '../../core/api';
import {TAB_LABELS, navigationPage, openPageLabel, type Page} from '../../core/navigation';
import {presetReuse} from '../../core/actionReceipt';
import {Composer} from '../../layout/WelcomeStage';
import {Button} from '../primitives/Button';
import {StateRegion} from '../primitives/StateRegion';
import {ActionInlineCards,EntityText,InlineConfirmationCard,type ConfirmationProps} from './ChatCards';
import {PlaylistPreviewList} from '../workspace/PlaylistPreviewList';
import {ChatResultList, type ChatResultData} from './ChatResults';
import {AgentNoteGlyph,type AgentNoteState} from './AgentNoteIndicator';
import {MarkdownText} from './MarkdownText';
import './chat-v2.css';

type Props={
  messages:Message[];
  pending:Message|null;
  busy:boolean;
  error:string;
  takeover:boolean;
  retryStep?:boolean;
  suggestions?:string[];
  canUndo:boolean;
  canUndoBatch:(id:string)=>boolean;
  onUndo:()=>void;
  onUndoBatch:(id:string)=>void;
  onLocate:(id:string)=>void;
  onResume:()=>void;
  onKeep:()=>void;
  onRetry:()=>void;
  confirmation:(message:Message)=>Omit<ConfirmationProps,'card'>;
  composer:Parameters<typeof Composer>[0];
  inputId?:string;
  noteState:AgentNoteState;
  modelName?:string;
  onNoteClick:()=>void;
  compact?:boolean;
  resultOwner?:string;
  onJumpTab?:(tab:Page)=>void;
  onImportPlaylist?:(playlist:NeteasePlaylist)=>Promise<void>;
  tracks?:Track[];
  onRefreshTracks?:()=>Promise<Track[]>;
  totalTracks?:number;
  scopeCount?:number;
  resultCount?:number;
  analysisBatch?:string;
  results?:ChatResultData;
  analysisStatus?:string;
  analysisPending?:boolean;
  showProgress?:boolean;
  connected?:boolean|null|'error';
  onStartLocalLibrary?:()=>void;
  onOpenNeteaseImport?:()=>void;
  onQuickScreen?:()=>void;
  onQuickSave?:()=>void;
  onOpenSaved?:(kind:'playlist'|'recipe',actionId?:string)=>void;
  sopScopeCard?:ReactNode;
};

function UserMessage({message}:{message:Message}) {
  return <>
    {message.content&&<p>{message.content}</p>}
    {!!message.images?.length&&<div className="message-images">{message.images.map((src,index)=><img key={src+index} src={src} alt={`你发送的图片 ${index+1}`} loading="lazy"/>)}</div>}
  </>;
}

const STEP_STATUS_TEXT: Record<PlanStep['status'], string> = {
  pending: '等待中',
  running: '进行中',
  completed: '已应用',
  paused: '已暂停',
  awaiting_confirmation: '待确认',
  failed: '未完成',
  cancelled: '已停止',
};

const SHORT_STEP_LABELS: Record<string, string> = {
  select_scope: '选定范围',
  import_netease: '导入曲目',
  import_netease_likes: '导入喜欢',
  import_netease_playlist: '导入歌单',
  list_netease_playlists: '读取歌单',
  search_netease: '搜索单曲',
  adjust_axes: '调整听感',
  update_criteria: '设定听感',
  set_references: '设定参考',
  set_theme: '切换氛围',
  save_custom_theme: '保存自定义主题',
  set_theme_song: '设定主题曲',
  sync_daily_recommendations: '同步每日推荐',
  start_analysis: '开始筛选',
  set_cutoff: '调整入选线',
  update_results_selection: '调整入选',
  prepare_playlist: '准备歌单',
  play_track: '试听歌曲',
  explain_matches: '查看依据',
  inspect_cover: '查看封面',
  load_standard: '应用配方',
  save_standard: '保存配方',
  save_local_playlist: '保存本地歌单',
  open_playlist: '打开歌单',
  navigate: '切换页面',
};

function cleanDetail(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/[；;]\s*(?:等待界面执行|已完成|未完成)\s*$/g, '')
    .trim();
}

function executionSummary(message: Message): {text: string; allDone: boolean} {
  const steps = message.plan_steps || [];
  const actions = message.actions || [];
  const parts: string[] = [];
  if (actions.length) {
    for (let i = 0; i < actions.length; i++) {
      const a = actions[i];
      const short = SHORT_STEP_LABELS[a.type] || steps[i]?.label || a.summary || a.label || '操作记录';
      if (!parts.includes(short)) parts.push(short);
    }
  } else if (steps.length) {
    for (const s of steps) {
      const short = SHORT_STEP_LABELS[s.action_type] || s.label;
      if (!parts.includes(short)) parts.push(short);
    }
  }
  const text = parts.length ? parts.slice(0, 3).join(' → ') + (parts.length > 3 ? ` 等 ${parts.length} 步` : '') : '本轮说明';
  const allDone = (steps.length > 0 || actions.length > 0)
    && steps.every(s => s.status === 'completed') && actions.every(a => a.status === 'completed');
  return {text, allDone};
}

function stepStatusText(type: string, status: PlanStep['status'], receipt?: string) {
  if (type === 'start_analysis' && status === 'completed') return receipt ? '已完成' : '已提交';
  return STEP_STATUS_TEXT[status] || '等待中';
}

function actionLabel(action: AgentAction, step?: PlanStep): string {
  const page = action.type === 'navigate' && navigationPage(action.arguments?.page);
  if(step?.receipt)return step.receipt;
  if (page) return openPageLabel(page);
  const detail = cleanDetail(action.detail || action.summary || action.label);
  return detail || step?.label || SHORT_STEP_LABELS[action.type] || '操作记录';
}

function hasTasteInlineCard(actions?: AgentAction[]): boolean {
  return !!actions?.some(a => a.status === 'completed' && ['adjust_axes', 'update_criteria', 'set_references', 'load_standard'].includes(a.type));
}

function suppressedEntityIds(actions?: AgentAction[]): Set<string> | undefined {
  if (!actions?.length) return undefined;
  const suppressed = new Set<string>();
  const active = actions.filter(a => a.status === 'completed');
  const hasScope = active.some(a => ['select_scope', 'import_netease', 'import_netease_likes', 'import_netease_playlist'].includes(a.type));
  const hasTaste = active.some(a => ['adjust_axes', 'update_criteria', 'set_references', 'load_standard'].includes(a.type));
  const hasResults = active.some(a => ['start_analysis', 'set_cutoff', 'update_results_selection'].includes(a.type));
  if (hasScope) {
    suppressed.add('workspace');
    suppressed.add('scope');
  }
  if (hasTaste) suppressed.add('taste');
  if (active.some(a => a.type === 'save_local_playlist')) suppressed.add('playlist-actions');
  if (hasTaste || hasScope || hasResults || active.some(a => ['set_theme', 'save_custom_theme', 'set_theme_song', 'save_standard'].includes(a.type))) {
    suppressed.add('criteria');
  }
  if (hasResults) {
    suppressed.add('results');
    suppressed.add('cutoff');
    suppressed.add('playlist-actions');
  }
  return suppressed.size ? suppressed : undefined;
}

export function ChatPane(props:Props) {
  const end=useRef<HTMLDivElement>(null);
  const nearBottom=useRef(true);
  // Only the active job and subsequent edits can own the live selection.
  const origin=props.analysisBatch ? props.messages.findIndex(m=>m.batch_id===props.analysisBatch) : -1;
  const latestEdit=props.messages.slice(origin+1).filter(m=>m.plan_steps?.some(step=>
    step.status==='completed' && ['set_cutoff','update_results_selection'].includes(step.action_type)
  )).at(-1);
  const owner=props.resultOwner || (props.analysisBatch && (latestEdit?.batch_id || props.analysisBatch));
  const resultBatch=owner && props.messages.some(m=>m.role==='assistant'&&m.batch_id===owner) ? owner : undefined;
  useEffect(()=>{
    if(nearBottom.current && props.results?.tracks.length) end.current?.scrollIntoView({block:'nearest'});
  },[props.results?.tracks.length,resultBatch]);
  useEffect(()=>{
    end.current?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  },[props.messages.length,props.busy,props.takeover]);

  return <>
    <div className={`chat-history v2-chat${props.compact?' chat-compact':''}`} role="region" aria-label="对话内容" tabIndex={0}
      onScroll={({currentTarget:el})=>{nearBottom.current=el.scrollHeight-el.clientHeight-el.scrollTop<96;}}>
      {!props.messages.length&&!props.results&&!props.busy&&!props.pending&&!props.sopScopeCard&&(
        <div className="chat-empty">
          <div className="chat-starter-card" data-starter-card="true">
            <div className="chat-starter-head">
              <AgentNoteGlyph state={props.noteState}/>
              <div>
                <h2>一起选歌</h2>
                <p>可以直接提问、告诉我想听什么，或自己选择歌曲。</p>
              </div>
            </div>
            <div className="chat-starter-actions">
              {(props.totalTracks ?? 0) > 0 && props.onStartLocalLibrary && (
                <Button variant="primary" onClick={props.onStartLocalLibrary}>
                  <Library size={15} aria-hidden="true"/>用本机曲库开始 ({props.totalTracks} 首)
                </Button>
              )}
              <Button variant={(props.totalTracks ?? 0) > 0 ? 'secondary' : 'primary'} onClick={props.composer.onImport}>
                <FileAudio size={15} aria-hidden="true"/>导入本地音乐
              </Button>
              {props.onOpenNeteaseImport && (
                <Button variant="secondary" onClick={props.onOpenNeteaseImport}>
                  <CloudDownload size={15} aria-hidden="true"/>从网易云导入
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {props.messages.map(message=>{
        const steps = message.plan_steps || [];
        // Browser actions arrive pending. The per-step receipt is updated after execution.
        const actionSteps = (message.actions || []).map((action, index) => {
          const step = steps.find(s => s.id === action.id) || steps[index];
          return step?.action_type === action.type ? step : undefined;
        });
        const actions = (message.actions || []).map((action, index) => {
          const step = actionSteps[index];
          return step ? {...action, status: step.status} : action;
        });
        const msgPlaylists = message.playlists?.length
          ? message.playlists
          : actions.flatMap(a => (a.type === 'list_netease_playlists' && a.status !== 'failed' ? a.playlists || [] : []));
        const hasExecution = !!(actions.length || steps.length || message.thinking?.trim());
        const summary = executionSummary({...message, actions});
        const canUndoThis = !!(message.batch_id && props.canUndoBatch(message.batch_id));
        const reuse = presetReuse(steps);
        const tasteCardHandlesUndo = !!reuse || hasTasteInlineCard(actions);
        const repeatsNotice = reuse && steps.some(s => s.applied_preset && message.content === s.receipt + '。');

        return <article className={`message chat-message ${message.role}`} data-message-id={message.id} key={message.id}>
          <span className="sr-only">{message.role==='user'?'你':'TuneSeek'}</span>
          {message.role==='user'
            ? <UserMessage message={props.pending?.id===message.id&&!message.images?.length?props.pending:message}/>
            : <>
              <div className="assistant-message-top">
                <AgentNoteGlyph state="connected"/>
                {hasExecution && (
                  <details className="agent-execution">
                    <summary className="execution-summary">
                      <span className="execution-summary-text">{summary.text}</span>
                      {summary.allDone && <Check size={13} className="execution-done-icon" aria-hidden="true"/>}
                    </summary>
                    {actions.length > 0 ? (
                      <div className="agent-action-list plan-checklist">
                        {actions.map((action, index) => {
                          const step = actionSteps[index];
                          const page = navigationPage(action.type === 'navigate' ? action.arguments?.page : action.jump_tab);
                          const status: PlanStep['status'] = step?.status || (action.status === 'completed' ? 'completed' : action.status === 'failed' ? 'failed' : 'pending');
                          return (
                            <div className="agent-action-row" key={action.id || index} data-step-status={status}>
                              <span className="agent-action-label">{actionLabel(action, step)}</span>
                              <span className="agent-action-status">{stepStatusText(action.type, status, step?.receipt)}</span>
                              {page && (
                                <Button
                                  variant="ghost"
                                  className="action-jump-btn"
                                  aria-label={`跳转到${TAB_LABELS[page]}`}
                                  onClick={()=>props.onJumpTab?.(page)}
                                >
                                  {openPageLabel(page)}
                                </Button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : steps.length > 0 ? (
                      <div className="agent-action-list plan-checklist">
                        {steps.map(step => (
                          <div className="agent-action-row" key={step.id} data-step-status={step.status}>
                            <span className="agent-action-label">{step.receipt || step.label}</span>
                            <span className="agent-action-status">{stepStatusText(step.action_type, step.status, step.receipt)}</span>
                            <Button
                              variant="ghost"
                              className="action-jump-btn"
                              aria-label={step.jump_tab ? `跳转到${TAB_LABELS[step.jump_tab]}` : `定位${step.label}`}
                              onClick={()=>step.jump_tab ? props.onJumpTab?.(step.jump_tab) : props.onLocate(step.target_key)}
                            >
                              {step.jump_tab ? openPageLabel(step.jump_tab) : '查看'}
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : message.thinking ? (
                      <MarkdownText text={message.thinking}/>
                    ) : null}
                  </details>
                )}
              </div>

              {!repeatsNotice && <EntityText
                text={message.content}
                entities={message.entities||[]}
                onLocate={props.onLocate}
                suppressIds={suppressedEntityIds(actions)}
              />}

              {actions.length > 0 && (
                <ActionInlineCards
                  actions={actions}
                  reuse={reuse}
                  batchId={message.batch_id}
                  scopeCount={props.scopeCount}
                  resultCount={props.resultCount}
                  currentAnalysis={!!resultBatch&&resultBatch===message.batch_id}
                  results={resultBatch&&resultBatch===message.batch_id ? props.results : undefined}
                  analysisStatus={props.analysisStatus}
                  analysisPending={props.analysisPending}
                  busy={props.busy}
                  canUndo={canUndoThis}
                  onUndo={message.batch_id ? () => props.onUndoBatch(message.batch_id!) : undefined}
                  onJumpTab={props.onJumpTab}
                  onScreen={props.onQuickScreen}
                  onQuickSave={props.onQuickSave}
                />
              )}

              {props.onOpenSaved && actions.map((action,index)=>{
                if(action.status!=='completed')return null;
                const kind=action.type==='save_standard'?'recipe':action.type==='save_local_playlist'?'playlist':null;
                if(!kind)return null;
                return <Button key={action.id||index} variant="secondary" onClick={()=>props.onOpenSaved?.(kind,action.id)}>
                  {kind==='recipe'?'查看已存配方':'查看已存歌单'}
                </Button>;
              })}

              {!!msgPlaylists.length&&(
                <PlaylistPreviewList
                  variant="chat"
                  playlists={msgPlaylists}
                  onImport={props.onImportPlaylist}
                  tracks={props.tracks}
                  onRefreshTracks={props.onRefreshTracks}
                  collapsedSummary={!!props.sopScopeCard}
                />
              )}
              {message.confirmation_card&&<InlineConfirmationCard card={message.confirmation_card} {...props.confirmation(message)}/>}
              {canUndoThis && !tasteCardHandlesUndo && (
                <Button className="undo-round" disabled={props.busy} onClick={()=>props.onUndoBatch(message.batch_id!)}>
                  <Undo2 size={14} aria-hidden="true"/>撤销本轮
                </Button>
              )}
            </>}
        </article>;
      })}

      {!resultBatch&&props.results&&<section className="inline-action-card" data-inline-card="manual-results" aria-label="工作台筛选结果">
        <div className="inline-card-info"><strong>工作台入选 {props.results.tracks.length} 首</strong></div>
        <div className="inline-card-actions">
          <Button variant="secondary" onClick={()=>props.onJumpTab?.('results')}>查看筛选结果</Button>
          {!!props.results.tracks.length&&props.onQuickSave&&<Button variant="primary" disabled={props.busy} onClick={props.onQuickSave}>保存为歌单</Button>}
        </div>
        {!!props.results.tracks.length&&<ChatResultList {...props.results}/>}
      </section>}
      {props.pending&&!props.messages.some(message=>message.id===props.pending!.id)&&<article className="message user"><UserMessage message={props.pending}/></article>}
      {props.busy&&<article className="message assistant pending-assistant" data-pending-assistant="true" role="status"><div className="assistant-message-top"><AgentNoteGlyph state="thinking"/><span>正在思考…</span></div></article>}
      {props.sopScopeCard}
      {props.error&&<StateRegion state="error" message={props.error} onRetry={props.onRetry}/>}
      <div ref={end}/>
    </div>

    <div className="chat-compose v2-chat-compose">
      {props.showProgress&&<div className="chat-analysis-status">
        <span role="status">{props.analysisStatus}</span>
        <Button variant="secondary" onClick={()=>props.onJumpTab?.('results')}>查看进度</Button>
      </div>}
      {props.takeover && (
        <div className="takeover-card takeover-bar" role="status">
          <span className="takeover-copy">{props.retryStep?'有一步没完成，之前完成的操作会保留。':'你接管了操作，助手已暂停'}</span>
          <div className="takeover-actions">
            <Button variant="secondary" disabled={props.busy} onClick={props.onResume}>{props.retryStep?'从这一步重试':'让它继续'}</Button>
            <Button variant="ghost" disabled={props.busy} onClick={props.onKeep}>放弃剩余步骤</Button>
          </div>
        </div>
      )}
      <Composer
        {...props.composer}
        busy={props.composer.busy}
        inputId={props.inputId}
        noteState={props.noteState}
        modelName={props.modelName}
        onNoteClick={props.onNoteClick}
      />
    </div>
  </>;
}
