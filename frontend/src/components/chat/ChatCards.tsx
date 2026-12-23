import {criterionLabel, presetDescription} from '../../core/criteriaLabels';
import {tr} from '../../core/i18n';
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
    const totalMatch = detailText.match(/(?:当前范围|范围[：:]?)\s*(\d+)\s*首/)
      ?? detailText.match(/(?:current selection|selection|scope)\s*[:·]?\s*(\d+)\b/i);
    if (totalMatch) return Number(totalMatch[1]);
    const isIncremental = lastScope?.type === 'select_scope' && (scopeArgs.mode === 'add' || scopeArgs.mode === 'remove');
    if (!isIncremental && lastScope?.type === 'select_scope') {
      if (Array.isArray(scopeArgs.ids) && scopeArgs.ids.length) return scopeArgs.ids.length;
    }
    if (!isIncremental && typeof lastScope?.data?.count === 'number') return lastScope.data.count;
    if (!isIncremental) {
      const match = detailText.match(/(\d+)\s*(?:首|tracks?\b)/i);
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
        if (typeof val === 'string' && val.trim()) criteriaNotes.push(criterionLabel(val.trim()));
      }
      if (!criteriaNotes.length && typeof act.arguments.description === 'string' && act.arguments.description.trim()) {
        criteriaNotes.push(presetDescription(act.arguments.description.trim()).slice(0, 28));
      }
    } else if (act.type === 'set_references' && act.arguments) {
      const pos = Array.isArray(act.arguments.positive_ids) ? act.arguments.positive_ids.length : 0;
      const neg = Array.isArray(act.arguments.negative_ids) ? act.arguments.negative_ids.length : 0;
      if (pos) criteriaNotes.push(tr(`更像 ${pos} 首`, `More like these · ${pos}`));
      if (neg) criteriaNotes.push(tr(`避开 ${neg} 首`, `Avoid these · ${neg}`));
    } else if (act.type === 'load_standard') {
      criteriaNotes.push(tr('已应用听感配方', 'Recipe applied'));
    }
  }

  // Result card metadata
  const lastCutoff = [...resultActions].reverse().find(a => a.type === 'set_cutoff');
  const hasAnalysis = actions.some(a => a.type === 'start_analysis' && (a.status === 'completed' || a.status === 'running'));
  let resultLabel = tr('结果选择已调整', 'Selection updated');
  if (currentAnalysis && results) {
    resultLabel = tr(`当前入选 ${results.tracks.length} 首`, `Selected · ${results.tracks.length}`);
  } else if (currentAnalysis && (analysisPending || analysisStatus || resultCount === undefined)) {
    resultLabel = analysisStatus || tr('分析已提交，等待结果', 'Analysis queued. Waiting for results…');
  } else if (typeof lastCutoff?.arguments.count === 'number') {
    resultLabel = tr(`入选线 · 保留 ${lastCutoff.arguments.count} 首`, `Cutoff · Top ${lastCutoff.arguments.count}`);
  } else if (typeof lastCutoff?.arguments.score === 'number') {
    resultLabel = tr(`入选线 · 最低 ${lastCutoff.arguments.score} 分`, `Cutoff · Minimum score ${lastCutoff.arguments.score}`);
  } else if (hasAnalysis) {
    resultLabel = currentAnalysis ? tr('正在更新结果…', 'Updating results…') : tr('筛选记录', 'Filter history');
  }

  const tasteControls = <div className="inline-card-actions">
    {!hasAnalysis && !analysisPending && onScreen && (
      reuse && scopeCount === 0
        ? <Button variant="primary" disabled={busy} onClick={() => onJumpTab?.('scope')}>{tr('选择歌曲', 'Select tracks')}</Button>
        : <Button variant="primary" disabled={busy} onClick={onScreen}><Sparkles size={13} aria-hidden="true"/>{tr('开始筛选', 'Filter tracks')}</Button>
    )}
    <Button variant="secondary" onClick={() => onJumpTab?.('taste')}>{reuse ? tr('自定义条件', 'Customize filters') : openPageLabel('taste')}</Button>
    {canUndo && onUndo && (
      <Button variant="ghost" disabled={busy} onClick={onUndo}><Undo2 size={13} aria-hidden="true"/>{tr('撤销', 'Undo')}</Button>
    )}
  </div>;
  const setup = <>
      {scopeActions.length > 0 && (
        <div className="inline-action-card" data-inline-card="scope">
          <div className="inline-card-info">
            <strong>{isCleared ? tr('范围 · 已清空', 'Selection cleared') : typeof scopeCountFromAction === 'number' ? tr(`范围 · ${scopeCountFromAction} 首`, `Selection · ${scopeCountFromAction}`) : tr('范围已更新', 'Selection updated')}</strong>
            {importedNames.length > 0 && <span className="inline-card-note">{tr(`已导入 ${importedNames.join('、')}`, `Imported ${importedNames.join(', ')}`)}</span>}
          </div>
          <div className="inline-card-actions">
            <Button variant="secondary" onClick={() => onJumpTab?.('scope')}>{openPageLabel('scope')}</Button>
          </div>
        </div>
      )}

      {tasteActions.length > 0 && (
        <div className="inline-action-card" data-inline-card="taste">
          <div className="inline-card-info">
            <span className="inline-card-kicker"><SlidersHorizontal size={13} aria-hidden="true"/>{tr('筛选条件已调整', 'Filters updated')}</span>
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
        <section className="recipe-reuse-notice" aria-label={tr('模板复用记录', 'Template history')}>
          <div role="status" aria-atomic="true">
            <strong><BookmarkCheck size={19} aria-hidden="true"/>
              <span>{tr(
                `${reuse.adjusted ? '本次基于' : '本次直接复用了'}${reuse.kind === 'recipe' ? '模板配方' : '主题模板'}《${reuse.name}》${reuse.adjusted ? '做了调整' : ''}`,
                `${reuse.adjusted ? 'Adjusted' : 'Reused'} the ${reuse.kind === 'recipe' ? 'recipe' : 'theme'} “${reuse.name}”`,
              )}</span>
            </strong>
            {reuse.summary && <p>{reuse.adjusted ? tr('原配方', 'Original recipe') : tr('匹配条件', 'Filters')} · {reuse.summary}</p>}
          </div>
          <p>{tr('想自定义？直接告诉我想改什么，或点「自定义条件」手动调整。', 'Tell me what to change or select “Customize filters” to adjust them yourself.')}</p>
          {tasteControls}
        </section>
      )}
      {hasAnalysis && (scopeActions.length > 0 || tasteActions.length > 0)
        ? <details className="chat-result-setup"><summary>{tr('范围与筛选条件', 'Selection and filters')}</summary>{setup}</details>
        : setup}
      {resultActions.length > 0 && (
        <div className="inline-action-card" data-inline-card="results">
          <div className="inline-card-info">
            <strong>{resultLabel}</strong>
          </div>
          <div className="inline-card-actions">
            <Button variant="secondary" onClick={() => onJumpTab?.('results')}>{analysisPending && currentAnalysis ? tr('查看分析进度', 'View progress') : openPageLabel('results')}</Button>
            {onQuickSave && !!results?.tracks.length && (
              <Button variant="primary" disabled={busy} onClick={onQuickSave}>{tr('保存为歌单', 'Save as playlist')}</Button>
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
  const qrLogin=useQrLogin({active:!card.resolved,onConnected:async account=>{setNote(tr('已连接网易云。', 'Connected to NetEase Cloud Music.'));onConnected(account);await onResolve();},authorize:onLoginAction});
  const {qr}=qrLogin;
  const stop=qrLogin.stop;
  async function show(){setError('');setNote('');await qrLogin.start();}
  useEffect(()=>{if(qrLogin.code===802)setNote(tr('已扫码，请在手机上确认连接。', 'Code scanned. Confirm on your phone.'));else if(qrLogin.code===800)setNote(tr('二维码已过期，请重新显示。', 'This QR code has expired. Refresh it to continue.'));else if(qr)setNote(tr('用网易云音乐扫一扫，再在手机上确认。', 'Scan with NetEase Cloud Music and confirm on your phone.'));},[qrLogin.code,qr]);
  const act=(mode:'local'|'cloud')=>{setError('');setLoading(true);Promise.resolve(onPublish(mode)).catch(e=>setError(friendly((e as Error).message))).finally(()=>setLoading(false));};
  const localOnly = card.kind === 'publish_playlist' && card.local_saved_id && !card.resolved;
  const title = localOnly ? tr('本地歌单已保存', 'Playlist saved locally') : friendly(card.title);
  return <section className="inline-confirmation" data-confirmation-kind={card.kind} data-resolved={!!card.resolved} aria-label={title}>
    <h3>{title}</h3>{!localOnly && <p>{friendly(card.summary)}</p>}
    {card.kind==='netease_login'?card.resolved?<><p role="status">{tr('已连接网易云', 'Connected to NetEase Cloud Music')}</p><Button disabled={disabled} onClick={()=>onRetry(card.retry_message||tr('看看我的网易云歌单', 'Show my NetEase Cloud Music playlists'))}>{tr('继续刚才的要求', 'Continue')}</Button></>:<>
      {qr?.qrimg&&<img className="chat-qr" src={qr.qrimg} alt={tr('网易云登录二维码', 'NetEase Cloud Music sign-in QR code')}/>}{note&&<p role="status">{note}</p>}
      <Button disabled={disabled||loading||qrLogin.loading} onClick={()=>void show()}>{loading||qrLogin.loading?tr('正在准备…', 'Preparing…'):qr||error?tr('刷新二维码', 'Refresh QR code'):tr('显示登录二维码', 'Show QR code')}</Button>{qr&&<Button onClick={()=>{stop();setNote(tr('已停止等待扫码。', 'Stopped waiting for a scan.'));}}>{tr('取消扫码', 'Cancel scan')}</Button>}<Button onClick={()=>{stop();onSettings();}}>{tr('去设置用其他方式连接', 'Other sign-in options')}</Button>
    </>:card.kind==='publish_playlist'?card.resolved?<p role="status">{tr('已发布到网易云', 'Published to NetEase Cloud Music')}</p>:<>
      <p>{tr('《', '“')}{card.playlist_name || tr('我的新歌单', 'My new playlist')}{tr('》', '”')}</p>
      {card.local_saved_id
        ? <p role="status">{tr('已保存到本机「已存歌单」，尚未发布到网易云。', 'Saved to “Saved playlists” on this device. You haven’t published it to NetEase Cloud Music yet.')}</p>
        : <><p>{tr(`当前入选 ${count} 首 · 约 ${formatMinutes(seconds)} 分钟`, `${count} selected · about ${formatMinutes(seconds)} min`)}</p>{!count&&<p>{tr('先挑好要留下的歌，再保存。', 'Select tracks to keep before saving.')}</p>}</>}
      <div className="confirmation-actions">
        {!card.local_saved_id && <Button variant="secondary" disabled={disabled||loading||!count} onClick={()=>act('local')}>{tr('直接存到本地', 'Save locally')}</Button>}
        <Button variant="cloud-write" disabled={disabled||loading||(!card.local_saved_id&&!count)} onClick={()=>act('cloud')}>{tr('核对并授权发布', 'Review and publish')}</Button>
      </div>
    </>:card.resolved?<p role="status">{tr('已完成删除', 'Deleted')}</p>:<><p>{tr('《', '“')}{(card.resource_name||tr('这项内容', 'this item'))}{tr('》', '”')}</p><Button disabled={disabled||!card.resource_id||!card.resource_type} onClick={onDelete}>{tr('确认本地删除', 'Delete locally')}</Button></>}
    {qrLogin.error&&<p role="alert">{qrLogin.error}</p>}{error&&<p role="alert">{error}</p>}
  </section>;
}
