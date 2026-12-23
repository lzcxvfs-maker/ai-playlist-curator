import {isEnglish, tr} from '../../core/i18n';
import {quotedTitle, trackCount} from './workspaceText';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Music2,Play,Pause,ThumbsUp,ThumbsDown,Ban,ChevronDown,Pin,Undo2,LogOut,MoreHorizontal,Eye} from 'lucide-react';
import {FavoriteButton} from '../Favorites';
import {computeEffectiveCutoff,friendly,type Track,type Scores,type Payload,type Scored,type TrackTier} from '../../core/api';
import {coverUrl,playTrack,playTrackAt,togglePlayback,useAudioPlayer} from '../../core/audioPlayer';
import {resolveWaveform} from '../../core/waveform';
import {useFlip} from '../../core/flip';
import {Button} from '../primitives/Button';
import {CutoffLine} from './CutoffLine';
import {TRACK_PAGE_SIZE,TrackPager,useTrackPage} from './TrackPager';

type Props={
  screened?:boolean;
  scanning?:boolean;
  hasFeeling?:boolean;
  positiveRefs?:Track[];
  canUndo?:boolean;
  onUndo?:()=>void;
  onRelaxTaste?:()=>void;
  onRemove?:(id:string)=>void;
  tracks:Track[];
  allTracks:Track[];
  scores:Scores|null;
  payload:Payload;
  highlight:string;
  sort:'score'|'title';
  busy:boolean;
  onOverride:(id:string,state:'pinned'|'excluded'|'none')=>void;
  onReference(id:string,kind:'positive'|'negative'|'none'):void;
  onCutoff:(count:number,scores:Scores|null)=>void;
  onPreviewCutoff?:(count:number|null)=>void;
  hideCutoff?:boolean;
};

function ReasonDisplay({text}:{text:string}) {
  if (!text.includes('《') && !(isEnglish && text.includes('“'))) return <>{text}</>;
  const parts = text.split(isEnglish ? /(《[^》]+》|“[^”]+”)/g : /(《[^》]+》)/g);
  return <>
    {parts.map((part, idx) => {
      if (part.length > 2 && ((part.startsWith('《') && part.endsWith('》')) || (isEnglish && part.startsWith('“') && part.endsWith('”')))) {
        return <span className="reason-title-ref" key={idx}>{tr("《", "“")}<span className="reason-title-inner">{part.slice(1, -1)}</span>{tr("》", "”")}</span>;
      }
      return <span key={idx}>{part}</span>;
    })}
  </>;
}

const STEM_META = [
  ['vocals', tr('人声', "Vocals"), 'stem-fill-vocals'],
  ['drums', tr('鼓点', "Drums"), 'stem-fill-drums'],
  ['bass', tr('低音', "Bass"), 'stem-fill-bass'],
  ['other', tr('伴奏', "Backing"), 'stem-fill-other'],
] as const;

const TIER_LABELS: Record<TrackTier, string> = {
  recommended: tr('推荐入选', "Recommended"),
  borderline: tr('边缘待选', "Borderline"),
  excluded: tr('暂不推荐', "Not recommended"),
};

export function classifyTier(
  score: number,
  cutoffScore: number,
  overrideState: 'pinned' | 'excluded' | 'none',
  borderlineMargin = 5,
): TrackTier {
  if (overrideState === 'pinned') return 'recommended';
  if (overrideState === 'excluded') return 'excluded';
  if (score >= cutoffScore + borderlineMargin) return 'recommended';
  if (score >= cutoffScore - borderlineMargin) return 'borderline';
  return 'excluded';
}

function resolveTrackTier(
  result: Scored,
  overrideState: 'pinned' | 'excluded' | 'none',
  cutoffScore: number,
  borderlineMargin = 5,
  liveCutoff?: number,
): TrackTier {
  if (overrideState === 'pinned') return 'recommended';
  if (overrideState === 'excluded') return 'excluded';
  if (liveCutoff !== undefined) {
    return classifyTier(result.score, liveCutoff, overrideState, borderlineMargin);
  }
  if (result.tier === 'recommended' || result.tier === 'borderline' || result.tier === 'excluded') {
    return result.tier;
  }
  return classifyTier(result.score, cutoffScore, overrideState, borderlineMargin);
}

function TrackMiniWave({
  track,
  isCurrent,
  currentTime,
  totalDuration,
  onSeekPlay,
}: {
  track: Track;
  isCurrent: boolean;
  currentTime: number;
  totalDuration: number;
  onSeekPlay: (targetSeconds: number) => void;
}) {
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const total = totalDuration || track.duration || 0;
  const {bins, isPlaceholder} = resolveWaveform(track, 160);
  const progressRatio = isCurrent && total > 0 ? Math.max(0, Math.min(1, currentTime / total)) : null;

  return (
    <button
      type="button"
      className={`track-row-wave${isCurrent ? ' is-current' : ''}`}
      data-waveform-bins={bins.length}
      data-waveform-source={isPlaceholder ? 'placeholder' : 'analysis'}
      title={tr("点击波形任意位置试听", "Click anywhere on the waveform to preview")}
      aria-label={(isEnglish ? `Click the waveform to preview “${track.title}”` : `点击波形任意位置试听《${track.title}》`)}
      onPointerMove={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0) {
          setHoverRatio(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)));
        }
      }}
      onPointerLeave={() => setHoverRatio(null)}
      onClick={event => {
        event.stopPropagation();
        if (event.detail === 0) {
          onSeekPlay(0);
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) : 0;
        onSeekPlay(total > 0 ? ratio * total : 0);
      }}
    >
      <svg className="track-mini-wave" viewBox="0 0 160 22" preserveAspectRatio="none" aria-hidden="true">
        {bins.map((value, idx) => {
          const frac = idx / 160;
          const elapsed = progressRatio !== null && progressRatio > 0 && frac <= progressRatio;
          const amp = Math.max(0.08, Math.min(1, value)) * 9.5;
          return (
            <line
              key={idx}
              x1={idx + 0.5}
              x2={idx + 0.5}
              y1={11 - amp}
              y2={11 + amp}
              className={elapsed ? 'is-elapsed' : undefined}
            />
          );
        })}
      </svg>
      {progressRatio !== null && progressRatio > 0 && (
        <span className="track-wave-playhead" style={{left: `${(progressRatio * 100).toFixed(2)}%`}} aria-hidden="true"/>
      )}
      {hoverRatio !== null && (
        <span className="track-wave-hover" style={{left: `${(hoverRatio * 100).toFixed(2)}%`}} aria-hidden="true"/>
      )}
    </button>
  );
}

function TrackEvidence({
  track,
  result,
}: {
  track: Track;
  result: Scored;
}) {
  const stems = track.analysis?.stems;
  const bpm = track.analysis?.tempo_bpm;
  const components = result.components || {};
  const posCos = typeof components.positive_cosine === 'number' ? components.positive_cosine : null;
  const negCos = typeof components.negative_cosine === 'number' ? components.negative_cosine : null;
  const margin = typeof components.margin === 'number' ? components.margin : null;
  const nearestNegTitle = typeof components.nearest_negative_title === 'string' ? components.nearest_negative_title.trim() : '';
  const nearestPosTitle = typeof components.nearest_positive_title === 'string' ? components.nearest_positive_title.trim() : '';
  const nearestNegCos = typeof components.nearest_negative_cosine === 'number' ? components.nearest_negative_cosine : negCos;
  const nearestPosCos = typeof components.nearest_positive_cosine === 'number' ? components.nearest_positive_cosine : posCos;
  const hasBoundary = posCos !== null || negCos !== null || nearestPosCos !== null || nearestNegCos !== null;
  const hasRefTitles = Boolean((nearestNegTitle && nearestNegCos !== null) || (nearestPosTitle && nearestPosCos !== null));
  let boundaryPct = 50;
  if (margin !== null) {
    boundaryPct = Math.max(8, Math.min(92, 50 + margin * 120));
  } else if (posCos !== null && negCos !== null) {
    boundaryPct = Math.max(8, Math.min(92, 50 + (posCos - negCos) * 120));
  } else if (posCos !== null) {
    boundaryPct = Math.max(12, Math.min(92, posCos * 100));
  }

  const hasAny = !!stems || (typeof bpm === 'number' && bpm > 0) || hasBoundary;
  if (!hasAny) return null;

  return (
    <div className="track-evidence-grid" data-evidence-track={track.id}>
      {stems && (
        <div className="evidence-block">
          <span className="evidence-title">{tr("整曲声部占比", "Vocal and instrument mix")}</span>
          <div className="stem-bars">
            {STEM_META.map(([key, label, cls]) => {
              const raw = typeof stems[key] === 'number' ? Math.max(0, Math.min(1, stems[key])) : 0;
              return (
                <div className="stem-row" key={key}>
                  <span>{label}</span>
                  <span className="stem-track"><span className={`stem-fill ${cls}`} style={{width: `${Math.round(raw * 100)}%`}}/></span>
                  <span>{Math.round(raw * 100)}%</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {typeof bpm === 'number' && bpm > 0 && (
        <div className="evidence-block">
          <span className="evidence-title">{tr("实测速度", "Measured tempo")}</span>
          <span className="evidence-value">{bpm} BPM</span>
          <span className="evidence-title">{track.analysis?.full_track_coverage || result.full_refined ? tr('已完成全曲逐段分析', "Full track analyzed by section") : tr('已完成整曲声学分析', "Full track analyzed")}</span>
        </div>
      )}

      {hasBoundary && (
        <div className="evidence-block">
          <span className="evidence-title">{tr("更像这几首 / 避开这几首", "More like these / Avoid these")}</span>
          <div className="ref-boundary-bar" aria-hidden="true">
            <span className="ref-boundary-mid"/>
            <span className="ref-boundary-dot" style={{left: `${boundaryPct}%`}}/>
          </div>
          <div className={`ref-boundary-labels${hasRefTitles ? ' has-ref-titles' : ''}`}>
            {nearestNegTitle && nearestNegCos !== null ? (
              <span className="ref-boundary-item is-negative" title={(isEnglish ? `Closest negative match · “${nearestNegTitle}” ${nearestNegCos.toFixed(2)}` : `最像避开：《${nearestNegTitle}》 ${nearestNegCos.toFixed(2)}`)}>
                <span className="ref-boundary-prefix">{tr("最像避开：", "Closest negative match · ")}</span>
                <span className="ref-boundary-title">{tr("《", "“")}<span className="ref-boundary-title-text">{nearestNegTitle}</span>{tr("》", "”")}</span>
                <span className="ref-boundary-score"> {nearestNegCos.toFixed(2)}</span>
              </span>
            ) : (
              <span>{negCos !== null ? (isEnglish ? `Avoid ${negCos.toFixed(2)}` : `避开 ${negCos.toFixed(2)}`) : tr('避开参考', "Negative reference")}</span>
            )}
            {nearestPosTitle && nearestPosCos !== null ? (
              <span className="ref-boundary-item is-positive" title={(isEnglish ? `Closest reference · “${nearestPosTitle}” ${nearestPosCos.toFixed(2)}` : `最像参考：《${nearestPosTitle}》 ${nearestPosCos.toFixed(2)}`)}>
                <span className="ref-boundary-prefix">{tr("最像参考：", "Closest reference · ")}</span>
                <span className="ref-boundary-title">{tr("《", "“")}<span className="ref-boundary-title-text">{nearestPosTitle}</span>{tr("》", "”")}</span>
                <span className="ref-boundary-score"> {nearestPosCos.toFixed(2)}</span>
              </span>
            ) : (
              <span>{posCos !== null ? (isEnglish ? `More like ${posCos.toFixed(2)}` : `更像 ${posCos.toFixed(2)}`) : tr('正向参考', "Positive reference")}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function TrackList({tracks,allTracks,scores,payload,highlight,sort,busy,onOverride,onReference,onCutoff,onPreviewCutoff,hideCutoff=false,screened=true,scanning=false,hasFeeling=false,positiveRefs=[],canUndo=false,onUndo,onRelaxTaste,onRemove}:Props) {
  const [expanded,setExpanded]=useState<string|null>(null),[preview,setPreviewState]=useState<number|null>(null);
  const setPreview=(next:number|null)=>{setPreviewState(next);onPreviewCutoff?.(next);};
  useEffect(()=>()=>{onPreviewCutoff?.(null);},[onPreviewCutoff]);
  const [menuTrackId,setMenuTrackId]=useState<string|null>(null);
  const [shown,setShown]=useState({tracks,scores}),[pending,setPending]=useState<{tracks:Track[];scores:Scores|null}|null>(null);
  const hovering=useRef(false),manual=useRef(false);
  const intent=JSON.stringify([payload.scope_ids,payload.criteria,payload.axes,payload.positive_weights,payload.negative_weights,payload.overrides,payload.cutoff_count,payload.cutoff_score,payload.theme_id||'default',sort]);
  const lastIntent=useRef(intent),lastScores=useRef(scores);
  const signature=useMemo(()=>JSON.stringify([tracks.map(t=>[t.id,t.title,t.artist,t.analysis?.model,t.error,t.playable,t.cover]),scores?.results,scores?.restricted,scores?.missing_ids,scores?.missing_reference_ids]),[tracks,scores]);
  useEffect(()=>{if(intent!==lastIntent.current){manual.current=true;lastIntent.current=intent;}const changed=scores!==lastScores.current;lastScores.current=scores;
    if(hovering.current&&!manual.current){setPending({tracks,scores});}else{setShown({tracks,scores});setPending(null);if(changed)manual.current=false;}
  },[signature,intent]);
  useEffect(()=>{
    if(!menuTrackId)return;
    const onPointerDown=(event:PointerEvent)=>{
      if(!(event.target as HTMLElement).closest('.row-more-wrap'))setMenuTrackId(null);
    };
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape')setMenuTrackId(null);
    };
    window.addEventListener('pointerdown',onPointerDown);
    window.addEventListener('keydown',onKeyDown);
    return()=>{
      window.removeEventListener('pointerdown',onPointerDown);
      window.removeEventListener('keydown',onKeyDown);
    };
  },[menuTrackId]);

  const visibleTracks=shown.tracks,visibleScores=shown.scores;
  const player=useAudioPlayer(),scored=new Map(visibleScores?.results.map(r=>[r.track_id,r]));
  const results=visibleScores?.results||[],total=results.length;
  const actual=Math.min(total,payload.cutoff_count??results.filter(r=>r.score>=payload.cutoff_score).length);
  const count=preview??actual;
  const excludedIds=new Set(payload.overrides.excluded_ids),pinnedIds=new Set(payload.overrides.pinned_ids);
  const included=results.filter((r,index)=>preview===null?r.included:!excludedIds.has(r.track_id)&&(index<count||pinnedIds.has(r.track_id)));
  const durations=useMemo(()=>new Map(allTracks.map(t=>[t.id,t.duration||0])),[allTracks]);
  const seconds=included.reduce((sum,r)=>sum+(durations.get(r.track_id)||0),0);
  const showEmptySelection=!scanning&&screened&&total>0&&included.length===0;
  const page=useTrackPage(visibleTracks,sort);
  const ref=useFlip(page.items.map(t=>t.id).join(','));
  const canAdjust=!hideCutoff&&!scanning&&screened&&total>0&&sort==='score';
  const containsCutoff=actual>=page.start&&actual<=page.end;
  const cutoffPage=Math.max(0,Math.floor((actual-1)/TRACK_PAGE_SIZE));
  const target=/^(?:override|track):(.+)$/.exec(highlight)?.[1];
  const targetIndex=target?visibleTracks.findIndex(track=>track.id===target):-1;
  const previousCount=useRef(actual);

  // AppShell scrolls to the entity on the next frame. Mount the correct page
  // before then, including when a score reorder changes the target's rank.
  useLayoutEffect(()=>{
    if(targetIndex>=0)page.setRequested(Math.floor(targetIndex/TRACK_PAGE_SIZE));
    else if(highlight==='cutoff'&&canAdjust)page.setRequested(cutoffPage);
  },[highlight,targetIndex,cutoffPage,canAdjust,sort]);

  function locateCutoff(){
    if(!containsCutoff)page.setRequested(cutoffPage);
    requestAnimationFrame(()=>{
      const line=ref.current?.querySelector<HTMLElement>('.cutoff-line');
      const viewport=line?.closest<HTMLElement>('.stage-canvas');
      if(line&&viewport)viewport.scrollTop+=line.getBoundingClientRect().top-viewport.getBoundingClientRect().top-viewport.clientHeight/2;
    });
  }
  useLayoutEffect(()=>{
    const before=previousCount.current;
    previousCount.current=actual;
    // A +/- step at a page boundary follows the line to the adjacent page.
    if(canAdjust&&!containsCutoff&&Math.abs(actual-before)===1&&before>=page.start&&before<=page.end)locateCutoff();
  },[actual,canAdjust,page.start,page.end]);
  const newResultCount = pending ? Math.max(1,pending.scores?.results.filter(r=>!shown.scores?.results.some(old=>old.track_id===r.track_id&&old.score===r.score)).length||0) : 0;
  const jump=canAdjust?<button type="button" onClick={locateCutoff}>{tr("定位入选线", "Jump to cutoff")}</button>:null;

  async function play(track:Track,result:Scored|undefined) {
    await playTrack(track,{
      startSeconds:0,
      plainReason:result?.plain_reason,
    });
  }

  async function playAtPosition(track:Track,result:Scored|undefined,targetSeconds:number) {
    await playTrackAt(track, Math.max(0, targetSeconds), {
      plainReason: result?.plain_reason,
    });
  }

  return <>
  <TrackPager label={tr("筛选结果", "Results")} page={page}>{jump}</TrackPager>
  <div className="track-list" ref={ref} data-preview-cutoff={preview??undefined} onPointerEnter={event=>{hovering.current=event.pointerType==='mouse';}} onPointerLeave={()=>{hovering.current=false;if(pending){setShown(pending);setPending(null);}}}>
    {positiveRefs.length>0&&<details key={payload.last_job_id} className="pinned-ref-group">
      <summary>
        <ChevronDown size={15} aria-hidden="true"/>
        <span>{tr("参考歌曲", "Reference tracks")}</span>
        <span className="pinned-ref-count">{trackCount(positiveRefs.length)}</span>
      </summary>
      {positiveRefs.map(track=>{
        const isPlaying=player.track?.id===track.id;
        const displayTitle=track.title.trim()||tr('未命名曲目', "Untitled track");
        const monogram=track.title.trim().slice(0,1);
        return <div key={`ref-${track.id}`} className={`track-item is-pinned-ref${isPlaying?' is-playing':''}`} data-pinned-ref="true" data-ref-track-id={track.id} data-entity-id={`ref:${track.id}`} data-ai-highlight={highlight===`override:${track.id}`||highlight===`ref:${track.id}`} data-scored="false" data-included="false" data-override-state="none">
          <div className="studio-track-row" onClick={event=>{if(!(event.target as HTMLElement).closest('button,input,a,[role="menu"]'))void playTrack(track,{startSeconds:0});}}>
            <button className="track-cover-button" type="button" aria-label={`${isPlaying&&player.playing?tr('暂停', 'Pause '):tr('播放', 'Play ')}${quotedTitle(displayTitle)}`} onClick={()=>void (isPlaying?togglePlayback():playTrack(track,{startSeconds:0}))}>
              {track.cover
                ? <img className="cover" src={coverUrl(track)} alt="" loading="lazy"/>
                : <span className="track-cover-monogram" aria-hidden="true">{monogram||<Music2 size={18} aria-hidden="true"/>}</span>}
              <span className="cover-play-icon" aria-hidden="true">{isPlaying&&player.playing?<Pause size={16}/>:<Play size={16}/>}</span>
            </button>
            <span className="track-name">
              <span className="track-headline">
                <strong>{displayTitle}</strong>
                <small>{track.artist||tr('本地音乐', "Local music")}</small>
                <span className="track-override-badge">{tr("正向参考", "Positive reference")}</span>
              </span>
              <span className="track-reason">{tr("用于筛选定调；加入范围后按筛选结果决定是否入选", "Shapes the filters. If included in the selection, its score determines whether it makes the cut.")}</span>
            </span>
            <span className="score is-ref"><span className="score-label">{tr("参考", "Reference")}</span></span>
            <div className="track-row-actions">
              <div className="track-ref-actions is-active">
                <FavoriteButton track={track}/>
                <Button variant="icon" className="reference-positive" aria-label={(isEnglish ? `Remove positive reference “${displayTitle}”` : `取消正向参考《${displayTitle}》`)} aria-pressed={true} title={tr("取消正向参考", "Remove positive reference")} disabled={busy} onClick={()=>onReference(track.id,'none')}><ThumbsUp size={16} aria-hidden="true"/></Button>
              </div>
            </div>
          </div>
        </div>;
      })}
    </details>}
    {pending&&<div className="pending-results" role="status" style={{order:-2}}>{isEnglish ? `${newResultCount} new ${newResultCount === 1 ? 'result' : 'results'}` : `有 ${newResultCount} 首新结果，点此更新排序`} <Button variant="secondary" onClick={()=>{setShown(pending);setPending(null);}}>{tr("更新排序", "Update order")}</Button></div>}
    {showEmptySelection&&<div className="empty-selection-banner" role="status" style={{order:-1}}>
      <span>{tr("没有入选曲目", "No tracks selected")}</span>
      <div className="row-actions">
        {onRelaxTaste&&<Button variant="secondary" onClick={onRelaxTaste}>{tr("放宽听感", "Relax filters")}</Button>}
        {canUndo&&onUndo&&<Button variant="ghost" onClick={onUndo}>{tr("撤销上一步", "Undo last step")}</Button>}
      </div>
    </div>}
    {canAdjust&&containsCutoff&&<CutoffLine offset={page.start} count={count} total={total} includedCount={included.length} seconds={seconds} highlight={highlight==='cutoff'} busy={busy} onChange={next=>onCutoff(next,visibleScores)} onPreview={setPreview}/>}
    {page.items.map((track,pageIndex)=>{
      const index=page.start+pageIndex;
      const result=screened?scored.get(track.id):undefined,state=payload.overrides.excluded_ids.includes(track.id)?'excluded':payload.overrides.pinned_ids.includes(track.id)?'pinned':'none';
      const isPlaying=player.track?.id===track.id;
      const isIncluded=preview===null?result?.included:included.some(r=>r.track_id===track.id);
      const isPositive=payload.criteria.positive_ids.includes(track.id);
      const isNegative=payload.criteria.negative_ids.includes(track.id);
      const toggle=()=>setExpanded(expanded===track.id?null:track.id);
      const menuOpen=menuTrackId===track.id;
      const displayTitle=track.title.trim()||tr('未命名曲目', "Untitled track");
      const monogram=track.title.trim().slice(0,1);
      const cutoffScore=visibleScores?.cutoff_score??payload.cutoff_score;
      const borderlineMargin=visibleScores?.borderline_margin??5;
      const liveCutoff=preview!==null?computeEffectiveCutoff(results,preview,cutoffScore,borderlineMargin):undefined;
      const tier=result?resolveTrackTier(result,state,cutoffScore,borderlineMargin,liveCutoff):undefined;
      const rawReason=result?friendly(result.plain_reason):tr('等待聆听', "Waiting for analysis");
      const reasonText=scanning
        ? tr('正在全曲逐段分析…', "Analyzing each section…")
        : (hasFeeling&&/还没有设定喜欢的感觉|No sound preferences yet/i.test(rawReason)?tr('已按当前听感排序，可以试听后微调', "Sorted by match. Preview and fine-tune the results."):rawReason);
      const normalizedReason=reasonText.trim();
      const extraDetails=result?.plain_details
        ? result.plain_details.map(item=>friendly(item).trim()).filter(item=>item&&item!==normalizedReason)
        : [];
      return <div key={track.id} style={{order:index*2+1}} className={`track-item${screened?'':' unscreened'}${!scanning&&result&&!isIncluded?' below-cutoff':''}${isPlaying?' is-playing':''}${menuOpen?' has-open-menu':''}`} data-row-id={track.id} data-scored={!!result} data-included={!!isIncluded} data-override-state={state} data-tier={tier} data-entity-id={`track:${track.id}`} data-ai-highlight={highlight===`override:${track.id}`||highlight===`track:${track.id}`}>
        <div className={`studio-track-row${screened?'':' unscreened'}`} onClick={event=>{if(!(event.target as HTMLElement).closest('button,input,a,summary,details,[role="menu"],.track-row-wave'))void play(track,result);}}>
          <button className="track-cover-button" type="button" aria-label={`${isPlaying&&player.playing?tr('暂停', 'Pause '):tr('播放', 'Play ')}${quotedTitle(displayTitle)}`} onClick={()=>void (isPlaying?togglePlayback():play(track,result))}>
            {track.cover
              ? <img className="cover" src={coverUrl(track)} alt="" loading="lazy"/>
              : <span className="track-cover-monogram" aria-hidden="true">{monogram||<Music2 size={18} aria-hidden="true"/>}</span>}
            <span className="cover-play-icon" aria-hidden="true">{isPlaying&&player.playing?<Pause size={16}/>:<Play size={16}/>}</span>
          </button>
          <span className="track-name">
            <span className="track-headline">
              <strong>{displayTitle}</strong>
              <small>{track.artist||tr('本地音乐', "Local music")}</small>
              {screened&&!scanning&&tier&&<span className="track-tier-badge" data-tier={tier}>{TIER_LABELS[tier]}</span>}
              {state!=='none'&&<span className={`track-override-badge is-${state}`}>{state==='pinned'?tr('已固定', "Pinned"):tr('已排除', "Excluded")}</span>}
            </span>
            {screened&&<span className="track-reason" title={reasonText}><ReasonDisplay text={reasonText}/></span>}
            {screened&&!scanning&&result&&<TrackMiniWave track={track} isCurrent={isPlaying} currentTime={isPlaying?player.currentTime:0} totalDuration={isPlaying&&player.duration>0?player.duration:track.duration||0} onSeekPlay={sec=>void playAtPosition(track,result,sec)}/>}
          </span>

          {screened&&<span className="score"><span className="score-label">{tr("契合", "Match")}</span><span className="score-value">{!scanning&&result?result.score.toFixed(1):'—'}</span></span>}
          <div className="track-row-actions">
            <FavoriteButton track={track}/>
            <div className={`track-ref-actions${isPositive||isNegative?' is-active':''}`}>
              <Button variant="icon" className="reference-positive" aria-label={isPositive?(isEnglish ? `Remove positive reference “${displayTitle}”` : `取消正向参考《${displayTitle}》`):(isEnglish ? `Set “${displayTitle}” as a positive reference` : `设为正向参考《${displayTitle}》`)} aria-pressed={isPositive} title={isPositive?tr('取消正向参考', "Remove positive reference"):tr('更像这首（正向参考）', "More like this (positive reference)")} disabled={busy} onClick={()=>onReference(track.id,isPositive?'none':'positive')}><ThumbsUp size={16} aria-hidden="true"/></Button>
              <Button variant="icon" className="reference-negative" aria-label={isNegative?(isEnglish ? `Remove negative reference “${displayTitle}”` : `取消负向参考《${displayTitle}》`):(isEnglish ? `Set “${displayTitle}” as a negative reference` : `设为负向参考《${displayTitle}》`)} aria-pressed={isNegative} title={isNegative?tr('取消负向参考', "Remove negative reference"):tr('避开这首（负向参考）', "Avoid this (negative reference)")} disabled={busy} onClick={()=>onReference(track.id,isNegative?'none':'negative')}><ThumbsDown size={15} aria-hidden="true"/></Button>
            </div>
            {screened ? <>
              <Button variant="icon" className={`track-row${expanded===track.id?' is-expanded':''}`} aria-label={expanded===track.id?tr('收起匹配依据', "Hide match details"):tr('匹配依据', "Match details")} aria-expanded={expanded===track.id} aria-controls={`reason-${track.id}`} title={expanded===track.id?tr('收起听感依据', "Hide sound details"):tr('查看听感依据', "Show sound details")} onClick={toggle}><ChevronDown size={16} aria-hidden="true"/></Button>
              <div className="row-more-wrap">
                <Button variant="icon" className="row-more-trigger" aria-label={tr("更多操作", "More options")} aria-expanded={menuOpen} aria-haspopup="menu" title={tr("更多操作", "More options")} onClick={()=>setMenuTrackId(menuOpen?null:track.id)}><MoreHorizontal size={16} aria-hidden="true"/></Button>
                {menuOpen&&<div className="row-more-menu" role="menu" aria-label={(isEnglish ? `More options for “${displayTitle}”` : `《${displayTitle}》更多操作`)}>
                  <button type="button" role="menuitem" disabled={busy} onClick={()=>{setMenuTrackId(null);onOverride(track.id,state==='pinned'?'none':'pinned');}}>
                    <Pin size={14} aria-hidden="true"/>
                    <span>{state==='pinned'?tr('取消固定', "Unpin"):tr('固定入选', "Pin track")}</span>
                  </button>
                  <button type="button" role="menuitem" disabled={busy} onClick={()=>{setMenuTrackId(null);onOverride(track.id,state==='excluded'?'none':'excluded');}}>
                    {state==='excluded'?<Undo2 size={14} aria-hidden="true"/>:<Ban size={14} aria-hidden="true"/>}
                    <span>{state==='excluded'?tr('恢复自动选择', "Restore automatic selection"):tr('不选此曲', "Exclude track")}</span>
                  </button>
                  <button type="button" role="menuitem" onClick={()=>{setMenuTrackId(null);toggle();}}>
                    <Eye size={14} aria-hidden="true"/>
                    <span>{expanded===track.id?tr('收起听感依据', "Hide sound details"):tr('查看听感依据', "Show sound details")}</span>
                  </button>
                  {onRemove&&<button type="button" role="menuitem" disabled={busy} onClick={()=>{setMenuTrackId(null);onRemove(track.id);}}>
                    <LogOut size={14} aria-hidden="true"/>
                    <span>{tr("移出范围", "Remove from selection")}</span>
                  </button>}
                </div>}
              </div>
            </> : <Button variant="icon" aria-label={(isEnglish ? `Remove “${displayTitle}” from source` : `移出《${displayTitle}》`)} title={tr("移出歌源", "Remove from source")} disabled={busy||!onRemove} onClick={()=>onRemove?.(track.id)}><LogOut size={16} aria-hidden="true"/></Button>}
          </div>
        </div>
        {screened&&expanded===track.id&&<div className="track-detail" id={`reason-${track.id}`}>
          {result?<>
            <TrackEvidence
              track={track}
              result={result}
            />
            {extraDetails.length>0&&<ul className="track-detail-notes">{extraDetails.map((detail,i)=><li key={i}>{detail}</li>)}</ul>}
          </>:<p>{tr("点上方「开始筛选」后就能查看匹配说明。", "Select Start filtering above to see why tracks match.")}</p>}
        </div>}
      </div>;
    })}
  </div>
  <TrackPager label={tr("筛选结果", "Results")} page={page} bottom>{jump}</TrackPager>
  </>;
}
