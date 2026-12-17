import {MarkdownText} from './MarkdownText';
import {ChatResultList, type ChatResultData} from './ChatResults';
import {AXIS_LABELS, normalizeCanonicalAxes} from '../../core/layerSummary';
import {useEffect,useState} from 'react';
import {BookmarkCheck,SlidersHorizontal,Sparkles,Undo2} from 'lucide-react';
import {friendly,formatMinutes,type Account,type AgentAction,type AppliedPreset,type EntityLink,type ConfirmationCard} from '../../core/api';
import {entityLabel, openPageLabel, type Page} from '../../core/navigation';
import {useQrLogin} from '../useQrLogin';
import {Button} from '../primitives/Button';

export function EntityText({text,entities,onLocate,suppressIds}:{text:string;entities:EntityLink[];onLocate:(id:string)=>void;suppressIds?:Set<string>}) {
  const visible=suppressIds?.size?entities.filter(entity=>!suppressIds.has(entity.entity_id)):entities;
  const extra=visible.filter(entity=>entity.label&&entity.entity_id&&!text.includes(entity.label));
  return <><MarkdownText text={text} entities={visible} onLocate={onLocate}/>{extra.length>0&&<div className="entity-links">{extra.map(entity=><button className="entity-link" key={entity.entity_id} data-locate-entity={entity.entity_id} onClick={()=>onLocate(entity.entity_id)}>{entityLabel(entity)}</button>)}</div>}</>;
}

export type InlineActionCardsProps = {
  actions: AgentAction[];
  reuse?: AppliedPreset & {adjusted:boolean};
  batchId?: string;
  scopeCount?: number;
  resultCount?: number;
  results?: ChatResultData;
  currentAnalysis?: boolean;
  analysisStatus?: string;
  analysisPending?: boolean;
  busy: boolean;
  canUndo: boolean;
  onUndo?: () => void;
  onJumpTab?: (tab: Page) => void;
  onScreen?: () => void;
  onQuickSave?: () => void;
};

export function ActionInlineCards({
  actions,
  reuse,
  scopeCount,
  resultCount,
  results,
  currentAnalysis,
  analysisStatus,
  analysisPending,
  busy,
  canUndo,
  onUndo,
  onJumpTab,
  onScreen,
  onQuickSave,
}: InlineActionCardsProps) {
  const succeeded = actions.filter(a => a.status === 'completed');
  if (!succeeded.length) return null;

  const scopeActions = succeeded.filter(a =>
    ['select_scope', 'import_netease', 'import_netease_likes', 'import_netease_playlist'].includes(a.type),
  );
  const tasteActions = succeeded.filter(a =>
    ['adjust_axes', 'update_criteria', 'set_references', 'load_standard'].includes(a.type) && !(reuse && a.type === 'load_standard'),
  );
  const resultActions = succeeded.filter(a =>
    ['start_analysis', 'set_cutoff', 'update_results_selection'].includes(a.type),
  );

  if (!reuse && !scopeActions.length && !tasteActions.length && !resultActions.length) return null;

  // Scope card metadata
  const lastScope = scopeActions.at(-1);
  const importedNames = [...new Set(scopeActions.map(a => a.data?.folder_name)
    .filter((name): name is string => typeof name === 'string' && !!name))];
  const scopeArgs = lastScope?.arguments || {};
  const hasScopeFilter = Boolean(
    (Array.isArray(scopeArgs.ids) && scopeArgs.ids.length > 0) ||
    (typeof scopeArgs.sample_count === 'number' && scopeArgs.sample_count >= 1) ||
    (typeof scopeArgs.keyword === 'string' && scopeArgs.keyword.trim().length > 0) ||
    scopeArgs.source === 'local' ||
    scopeArgs.source === 'netease' ||
    (typeof scopeArgs.folder === 'string' && scopeArgs.folder.trim().length > 0) ||
    Boolean(scopeArgs.analyzed_only || scopeArgs.favorites_only),
  );
  const isCleared = lastScope?.type === 'select_scope' && (
    scopeArgs.mode === 'clear' ||
    (scopeArgs.mode === 'replace' && !hasScopeFilter)
  );
  const scopeCountFromAction = (() => {
    if (isCleared) return 0;
    if (typeof lastScope?.data?.after_count === 'number') return lastScope.data.after_count;
    const detailText = String(lastScope?.detail || lastScope?.summary || '');
    const totalMatch = detailText.match(/(?:当前范围|范围[：:]?)\s*(\d+)\s*首/);
    if (totalMatch) return Number(totalMatch[1]);
    const isIncremental = lastScope?.type === 'select_scope' && (scopeArgs.mode === 'add' || scopeArgs.mode === 'remove');
    if (!isIncremental && lastScope?.type === 'select_scope') {
      if (Array.isArray(scopeArgs.ids) && scopeArgs.ids.length) return scopeArgs.ids.length;
    }
    if (!isIncremental && typeof lastScope?.data?.count === 'number') return lastScope.data.count;
    if (!isIncremental) {
      const match = detailText.match(/(\d+)\s*首/);
      if (match) return Number(match[1]);
    }
    return scopeCount;
  })();

  // A full update replaces the controls. Later fine-tuning only changes named keys.
  const axisDeltaMap = new Map<string, {key: string; label: string; value: number}>();
  for (const act of tasteActions) {
    const full = act.type === 'update_criteria' && act.arguments?.axes;
    if (full) axisDeltaMap.clear();
    const axes = full || (act.type === 'adjust_axes' ? act.arguments : undefined);
    for (const [key, value] of Object.entries(normalizeCanonicalAxes(axes))) {
      if (full && Math.abs(value) < .05) continue;
      axisDeltaMap.set(key, {key, label: AXIS_LABELS[key] || key, value});
    }
  }
  const axisDeltas = [...axisDeltaMap.values()];
  const criteriaNotes: string[] = [];
  for (const act of tasteActions) {
    if (act.type === 'update_criteria' && act.arguments) {
      for (const field of ['mood', 'energy', 'rhythm', 'vocals', 'style'] as const) {
        const val = act.arguments[field];
        if (typeof val === 'string' && val.trim()) criteriaNotes.push(val.trim());
      }
      if (!criteriaNotes.length && typeof act.arguments.description === 'string' && act.arguments.description.trim()) {
        criteriaNotes.push(act.arguments.description.trim().slice(0, 28));
      }
    } else if (act.type === 'set_references' && act.arguments) {
      const pos = Array.isArray(act.arguments.positive_ids) ? act.arguments.positive_ids.length : 0;
      const neg = Array.isArray(act.arguments.negative_ids) ? act.arguments.negative_ids.length : 0;
      if (pos) criteriaNotes.push(`更像 ${pos} 首`);
      if (neg) criteriaNotes.push(`避开 ${neg} 首`);
    } else if (act.type === 'load_standard') {
      criteriaNotes.push('已应用听感配方');
    }
  }

  // Result card metadata
  const lastCutoff = [...resultActions].reverse().find(a => a.type === 'set_cutoff');
  const hasAnalysis = actions.some(a => a.type === 'start_analysis' && (a.status === 'completed' || a.status === 'running'));
  let resultLabel = '结果选择已调整';
  if (currentAnalysis && results) {
    resultLabel = `当前入选 ${results.tracks.length} 首`;
  } else if (currentAnalysis && (analysisPending || analysisStatus || resultCount === undefined)) {
    resultLabel = analysisStatus || '分析已提交，等待结果';
  } else if (typeof lastCutoff?.arguments.count === 'number') {
    resultLabel = `入选线 · 保留 ${lastCutoff.arguments.count} 首`;
  } else if (typeof lastCutoff?.arguments.score === 'number') {
    resultLabel = `入选线 · 最低 ${lastCutoff.arguments.score} 分`;
  } else if (hasAnalysis) {
    resultLabel = currentAnalysis ? '正在更新结果…' : '筛选记录';
  }

  const tasteControls = <div className="inline-card-actions">
    {!hasAnalysis && !analysisPending && onScreen && (
      reuse && scopeCount === 0
        ? <Button variant="primary" disabled={busy} onClick={() => onJumpTab?.('scope')}>选择歌曲</Button>
        : <Button variant="primary" disabled={busy} onClick={onScreen}><Sparkles size={13} aria-hidden="true"/>开始筛选</Button>
    )}
    <Button variant="secondary" onClick={() => onJumpTab?.('taste')}>{reuse ? '自定义条件' : openPageLabel('taste')}</Button>
    {canUndo && onUndo && (
      <Button variant="ghost" disabled={busy} onClick={onUndo}><Undo2 size={13} aria-hidden="true"/>撤销</Button>
    )}
  </div>;
  const setup = <>
      {scopeActions.length > 0 && (
        <div className="inline-action-card" data-inline-card="scope">
          <div className="inline-card-info">
            <strong>{isCleared ? '范围 · 已清空' : typeof scopeCountFromAction === 'number' ? `范围 · ${scopeCountFromAction} 首` : '范围已更新'}</strong>
            {importedNames.length > 0 && <span className="inline-card-note">已导入 {importedNames.join('、')}</span>}
          </div>
          <div className="inline-card-actions">
            <Button variant="secondary" onClick={() => onJumpTab?.('scope')}>{openPageLabel('scope')}</Button>
          </div>
        </div>
      )}

      {tasteActions.length > 0 && (
        <div className="inline-action-card" data-inline-card="taste">
          <div className="inline-card-info">
            <span className="inline-card-kicker"><SlidersHorizontal size={13} aria-hidden="true"/>筛选条件已调整</span>
            {axisDeltas.length > 0 && (
              <div className="inline-delta-chips">
                {axisDeltas.map(item => (
                  <span className="inline-delta-chip" key={item.key}>
                    {item.label} {item.value >= 0 ? `+${item.value.toFixed(2)}` : item.value.toFixed(2)}
                  </span>
                ))}
              </div>
            )}
            {criteriaNotes.length > 0 && (
              <span className="inline-card-note">{criteriaNotes.slice(0, 3).join(' · ')}</span>
            )}
          </div>
          {!reuse && tasteControls}
        </div>
      )}
  </>;
  return (
    <div className="inline-action-cards">
      {reuse && (
        <section className="recipe-reuse-notice" aria-label="模板复用记录">
          <div role="status" aria-atomic="true">
            <strong><BookmarkCheck size={19} aria-hidden="true"/>
              <span>{reuse.adjusted ? '本次基于' : '本次直接复用了'}{reuse.kind === 'recipe' ? '模板配方' : '主题模板'}《{reuse.name}》{reuse.adjusted ? '做了调整' : ''}</span>
            </strong>
            {reuse.summary && <p>{reuse.adjusted ? '原配方' : '匹配条件'} · {reuse.summary}</p>}
          </div>
          <p>想自定义？直接告诉我想改什么，或点「自定义条件」手动调整。</p>
          {tasteControls}
        </section>
      )}
      {hasAnalysis && (scopeActions.length > 0 || tasteActions.length > 0)
        ? <details className="chat-result-setup"><summary>范围与筛选条件</summary>{setup}</details>
        : setup}
      {resultActions.length > 0 && (
        <div className="inline-action-card" data-inline-card="results">
          <div className="inline-card-info">
            <strong>{resultLabel}</strong>
          </div>
          <div className="inline-card-actions">
            <Button variant="secondary" onClick={() => onJumpTab?.('results')}>{analysisPending && currentAnalysis ? '查看分析进度' : openPageLabel('results')}</Button>
            {onQuickSave && !!results?.tracks.length && (
              <Button variant="primary" disabled={busy} onClick={onQuickSave}>保存为歌单</Button>
            )}
          </div>
          {!!results?.tracks.length && <ChatResultList {...results}/>}
        </div>
      )}
    </div>
  );
}

export type ConfirmationProps={card:ConfirmationCard;count:number;seconds:number;disabled:boolean;onResolve:()=>Promise<void>;onRetry:(text:string)=>void;onSettings:()=>void;onPublish:(mode:'local'|'cloud')=>Promise<void>|void;onDelete:()=>void;onConnected:(account?:Account)=>void;onLoginAction:<T>(work:()=>Promise<T>)=>Promise<T>};
export function InlineConfirmationCard({card,count,seconds,disabled,onResolve,onRetry,onSettings,onPublish,onDelete,onConnected,onLoginAction}:ConfirmationProps) {
  const [loading,setLoading]=useState(false),[error,setError]=useState(''),[note,setNote]=useState('');
  const qrLogin=useQrLogin({active:!card.resolved,onConnected:async account=>{setNote('已连接网易云。');onConnected(account);await onResolve();},authorize:onLoginAction});
  const {qr}=qrLogin;
  const stop=qrLogin.stop;
  async function show(){setError('');setNote('');await qrLogin.start();}
  useEffect(()=>{if(qrLogin.code===802)setNote('已扫码，请在手机上确认连接。');else if(qrLogin.code===800)setNote('二维码已过期，请重新显示。');else if(qr)setNote('用网易云音乐扫一扫，再在手机上确认。');},[qrLogin.code,qr]);
  const act=(mode:'local'|'cloud')=>{setError('');setLoading(true);Promise.resolve(onPublish(mode)).catch(e=>setError(friendly((e as Error).message))).finally(()=>setLoading(false));};
  const localOnly = card.kind === 'publish_playlist' && card.local_saved_id && !card.resolved;
  const title = localOnly ? '本地歌单已保存' : friendly(card.title);
  return <section className="inline-confirmation" data-confirmation-kind={card.kind} data-resolved={!!card.resolved} aria-label={title}>
    <h3>{title}</h3>{!localOnly && <p>{friendly(card.summary)}</p>}
    {card.kind==='netease_login'?card.resolved?<><p role="status">已连接网易云</p><Button disabled={disabled} onClick={()=>onRetry(card.retry_message||'看看我的网易云歌单')}>继续刚才的要求</Button></>:<>
      {qr?.qrimg&&<img className="chat-qr" src={qr.qrimg} alt="网易云登录二维码"/>}{note&&<p role="status">{note}</p>}
      <Button disabled={disabled||loading||qrLogin.loading} onClick={()=>void show()}>{loading||qrLogin.loading?'正在准备…':qr||error?'刷新二维码':'显示登录二维码'}</Button>{qr&&<Button onClick={()=>{stop();setNote('已停止等待扫码。');}}>取消扫码</Button>}<Button onClick={()=>{stop();onSettings();}}>去设置用其他方式连接</Button>
    </>:card.kind==='publish_playlist'?card.resolved?<p role="status">已发布到网易云</p>:<>
      <p>《{card.playlist_name || '我的新歌单'}》</p>
      {card.local_saved_id
        ? <p role="status">已保存到本机「已存歌单」，尚未发布到网易云。</p>
        : <><p>当前入选 {count} 首 · 约 {formatMinutes(seconds)} 分钟</p>{!count&&<p>先挑好要留下的歌，再保存。</p>}</>}
      <div className="confirmation-actions">
        {!card.local_saved_id && <Button variant="secondary" disabled={disabled||loading||!count} onClick={()=>act('local')}>直接存到本地</Button>}
        <Button variant="cloud-write" disabled={disabled||loading||(!card.local_saved_id&&!count)} onClick={()=>act('cloud')}>核对并授权发布</Button>
      </div>
    </>:card.resolved?<p role="status">已完成删除</p>:<><p>《{(card.resource_name||'这项内容')}》</p><Button disabled={disabled||!card.resource_id||!card.resource_type} onClick={onDelete}>确认本地删除</Button></>}
    {qrLogin.error&&<p role="alert">{qrLogin.error}</p>}{error&&<p role="alert">{error}</p>}
  </section>;
}
