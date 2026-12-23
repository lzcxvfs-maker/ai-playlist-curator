import {presetDescription} from '../../core/criteriaLabels';
import {isEnglish, tr} from '../../core/i18n';
import {quotedTitle, trackCount} from './workspaceText';
import {useEffect, useId, useMemo, useRef, useState, type CSSProperties} from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ThumbsUp,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  X,
} from 'lucide-react';
import {friendly, type Payload, type Track} from '../../core/api';
import {coverUrl, playTrack, togglePlayback, useAudioPlayer} from '../../core/audioPlayer';
import {formatActiveLayerSummary, normalizeCanonicalAxes, sliderPatch, tasteAxes} from '../../core/layerSummary';
import {Button} from '../primitives/Button';
import {PagedTracks} from './TrackPager';
import {StrictnessControl} from './ConditionBar';

type Props = {
  payload: Payload;
  tracks: Track[];
  busy: boolean;
  screening: boolean;
  onChange: (update: (prev: Payload) => Partial<Payload>, summary: string) => Promise<unknown>;
  onReference: (id: string, kind: 'positive' | 'negative' | 'none') => void;
  onCalibrate?: () => Promise<void>;
  onReselectScope: () => void;
  onStartAnalysis: (description: string) => Promise<void>;
};

function AdvancedSlider({
  value,
  label,
  disabled,
  onCommit,
}: {
  value: number;
  label: string;
  disabled: boolean;
  onCommit: (next: number) => Promise<unknown>;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const latest = useRef(value);
  const sent = useRef(value);
  useEffect(() => {
    setDraft(value);
    latest.current = value;
    sent.current = value;
  }, [value]);
  const commit = () => {
    const next = latest.current;
    if (next !== value && next !== sent.current) {
      sent.current = next;
      void onCommit(next).catch(() => {
        sent.current = value;
      });
    }
  };
  const pos = (draft + 1) * 50;
  const fillStyle = {
    '--fill-start': `${Math.min(50, pos)}%`,
    '--fill-end': `${Math.max(50, pos)}%`,
  } as CSSProperties;
  return (
    <>
      <label className="sr-only" htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={-1}
        max={1}
        step="0.05"
        value={draft}
        data-active={draft !== 0}
        style={fillStyle}
        disabled={disabled}
        onChange={e => {
          const raw = Number(e.target.value);
          const snapped = Math.abs(raw) < 0.025 ? 0 : raw;
          latest.current = snapped;
          setDraft(snapped);
        }}
        onDoubleClick={() => {
          if (!disabled && draft !== 0) {
            latest.current = 0;
            setDraft(0);
            commit();
          }
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
    </>
  );
}

export function SopReferenceStage({
  payload,
  tracks,
  busy,
  screening,
  onChange,
  onReference,
  onCalibrate,
  onReselectScope,
  onStartAnalysis,
}: Props) {
  const searchId = useId();
  const descId = useId();
  const player = useAudioPlayer();

  const [query, setQuery] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [description, setDescription] = useState(payload.criteria.description);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  useEffect(() => setDescription(payload.criteria.description), [payload.criteria.description]);

  const trackMap = useMemo(() => new Map(tracks.map(t => [t.id, t])), [tracks]);
  const scopeTracks = useMemo(
    () => payload.scope_ids.map(id => trackMap.get(id)).filter((t): t is Track => !!t),
    [payload.scope_ids, trackMap],
  );

  const positiveSet = useMemo(() => new Set(payload.criteria.positive_ids), [payload.criteria.positive_ids]);
  const negativeSet = useMemo(() => new Set(payload.criteria.negative_ids), [payload.criteria.negative_ids]);

  const filteredTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? scopeTracks.filter(t => (t.title + ' ' + t.artist).toLowerCase().includes(q))
      : scopeTracks;
    // Bubble tagged reference tracks slightly for quick overview while keeping stable order
    return list;
  }, [scopeTracks, query]);

  const canonicalAxes = normalizeCanonicalAxes(payload.axes);
  const axisValue = (key: string) => canonicalAxes[key] ?? 0;

  const blocked = busy || screening || starting;
  const layerSummary = useMemo(
    () => formatActiveLayerSummary(payload.criteria, payload.axes),
    [payload.criteria, payload.axes],
  );

  async function handleStart(event?: React.FormEvent) {
    event?.preventDefault();
    if (blocked) return;
    setStarting(true);
    setError('');
    try {
      await onStartAnalysis(description);
    } catch (e) {
      setError(friendly((e as Error).message) || tr('暂时无法开始分析，请检查范围和条件。', "Check your selection and filters before starting analysis."));
    } finally {
      setStarting(false);
    }
  }

  return (
    <section className="sop-reference-stage" data-sop-step="2" aria-label={tr("步骤 2 / 4 · 描述筛选条件", "Step 2 of 4 · Describe your filters")}>
      <header className="sop-ref-header">
        <div className="sop-ref-heading">
          <span className="sop-step-pill">{tr("步骤 2 / 4", "Step 2 of 4")}</span>
          <h1>{isEnglish ? `Describe your filters (${trackCount(scopeTracks.length)} selected)` : `描述筛选条件（当前范围 ${scopeTracks.length} 首）`}</h1>
        </div>
        <Button variant="secondary" disabled={blocked} onClick={onReselectScope}>
          <ArrowLeft size={14} aria-hidden="true"/>{tr("重新选范围", "Change selection")}
        </Button>
      </header>

      <div className="sop-ref-search">
        <Search size={15} className="sop-ref-search-icon" aria-hidden="true"/>
        <label className="sr-only" htmlFor={searchId}>{tr("筛选当前范围歌曲", "Filter selected tracks")}</label>
        <input
          id={searchId}
          value={query}
          maxLength={100}
          placeholder={tr("在已确认范围内搜索歌名或歌手，点选参考曲…", "Search selected tracks by title or artist to add references…")}
          onChange={e => setQuery(e.target.value)}
        />
        {query && (
          <Button variant="icon" aria-label={tr("清空搜索", "Clear search")} onClick={() => setQuery('')}>
            <X size={14} aria-hidden="true"/>
          </Button>
        )}
      </div>

      {(positiveSet.size > 0 || negativeSet.size > 0) && (
        <div className="sop-ref-pills" aria-label={tr("已选参考曲", "Selected references")}>
          {payload.criteria.positive_ids.map(id => {
            const t = trackMap.get(id);
            if (!t) return null;
            return (
              <span className="sop-ref-pill is-positive" key={`p-${id}`}>
                <ThumbsUp size={12} aria-hidden="true"/>
                <span>{tr("更像", "More like ")}{quotedTitle(t.title)}</span>
                <button type="button" aria-label={(isEnglish ? `Remove reference “${t.title}”` : `取消参考《${t.title}》`)} onClick={() => onReference(id, 'none')}>
                  <X size={12} aria-hidden="true"/>
                </button>
              </span>
            );
          })}
          {payload.criteria.negative_ids.map(id => {
            const t = trackMap.get(id);
            if (!t) return null;
            return (
              <span className="sop-ref-pill is-negative" key={`n-${id}`}>
                <ThumbsDown size={12} aria-hidden="true"/>
                <span>{tr("避开", "Avoid ")}{quotedTitle(t.title)}</span>
                <button type="button" aria-label={(isEnglish ? `Stop avoiding “${t.title}”` : `取消避开《${t.title}》`)} onClick={() => onReference(id, 'none')}>
                  <X size={12} aria-hidden="true"/>
                </button>
              </span>
            );
          })}
        </div>
      )}

      <PagedTracks label={tr("选择参考曲", "Choose reference tracks")} items={filteredTracks} resetKey={query}>
        {page => <div className="sop-ref-list" role="list" aria-label={tr("已确认范围歌曲列表", "Confirmed selection")}>
        {page.length ? page.map(track => {
          const isPositive = positiveSet.has(track.id);
          const isNegative = negativeSet.has(track.id);
          const isPlaying = player.track?.id === track.id && player.playing;
          const cover = coverUrl(track);
          const monogram = track.title.trim().slice(0, 1);
          return (
            <div
              className={`sop-ref-row${isPlaying ? ' is-playing' : ''}`}
              key={track.id}
              role="listitem"
              data-sop-ref-track={track.id}
            >
              <button
                type="button"
                className="sop-ref-play"
                aria-label={isEnglish ? `${isPlaying ? 'Pause' : 'Preview'} “${track.title}”` : `${isPlaying ? '暂停' : '试听'}《${track.title}》`}
                onClick={() => void (player.track?.id === track.id ? togglePlayback() : playTrack(track, {startSeconds: 0}))}
              >
                {cover ? (
                  <img src={cover} alt="" width={38} height={38} loading="lazy"/>
                ) : (
                  <span className="track-cover-monogram" aria-hidden="true">{monogram || <Music2 size={16}/>}</span>
                )}
                <span className="sop-song-play-badge" aria-hidden="true">
                  {isPlaying ? <Pause size={13}/> : <Play size={13}/>}
                </span>
              </button>
              <div className="sop-ref-copy">
                <strong>{track.title}</strong>
                <small>{track.artist || tr('本地音乐', "Local music")}</small>
              </div>
              <div className="sop-ref-actions">
                <button
                  type="button"
                  className="sop-ref-btn is-positive"
                  aria-pressed={isPositive}
                  disabled={blocked}
                  onClick={() => onReference(track.id, isPositive ? 'none' : 'positive')}
                >
                  <ThumbsUp size={13} aria-hidden="true"/>
                  <span>{tr("更像这首", "More like this")}</span>
                </button>
                <button
                  type="button"
                  className="sop-ref-btn is-negative"
                  aria-pressed={isNegative}
                  disabled={blocked}
                  onClick={() => onReference(track.id, isNegative ? 'none' : 'negative')}
                >
                  <ThumbsDown size={13} aria-hidden="true"/>
                  <span>{tr("避开这首", "Avoid this")}</span>
                </button>
              </div>
            </div>
          );
        }) : (
          <p className="sop-muted sop-ref-empty">{tr("没有匹配当前搜索词的曲目", "No matches for your search")}</p>
        )}
        </div>}
      </PagedTracks>

      {/* Collapsed Advanced 9-Dimension Drawer (default collapsed) */}
      <div className="sop-advanced-drawer" data-open={advancedOpen}>
        <button
          type="button"
          className="sop-advanced-toggle"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen(v => !v)}
        >
          <SlidersHorizontal size={14} aria-hidden="true"/>
          <span>{tr("展开高级条件（9 维细调）", "Advanced filters · 9 sliders")}</span>
          {advancedOpen ? <ChevronDown size={15} aria-hidden="true"/> : <ChevronRight size={15} aria-hidden="true"/>}
        </button>

        {advancedOpen && (
          <div className="sop-advanced-body">
            <div className="sop-advanced-head">
              <span>{tr("声音维度微调（双击滑块归零）", "Fine-tune sound (double-click a slider to reset)")}</span>
              <div className="row-actions">
                {onCalibrate && (
                  <Button
                    variant="secondary"
                    disabled={blocked || !payload.criteria.positive_ids.length}
                    onClick={() => void onCalibrate().catch(e => setError(friendly((e as Error).message)))}
                  >
                    {tr("匹配参考声音", "Match references")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  disabled={blocked || (!payload.criteria.active_axes?.length && !Object.values(payload.axes).some(Boolean))}
                  onClick={() => void onChange(prev => ({
                    axes: {},
                    criteria: {...prev.criteria, axes: {}, active_axes: []},
                  }), tr('重置 9 维细调', "Reset all nine sliders")).catch(() => {})}
                >
                  {tr("重置", "Reset")}
                </Button>
              </div>
            </div>

            <div className="taste-axes sop-axes-grid">
              {tasteAxes.map(([key, label, left, right]) => {
                const val = axisValue(key);
                return (
                  <div className="taste-axis" data-axis={key} data-active={val !== 0} key={key}>
                    <header>
                      <span className="axis-label">{label}</span>
                      <span className="axis-readout">{val === 0 ? tr('不限', "Any") : `${val > 0 ? '+' : ''}${val.toFixed(2)}`}</span>
                      <Button
                        variant="icon"
                        className="axis-reset"
                        aria-label={(isEnglish ? `Reset ${label}` : `重置${label}`)}
                        disabled={blocked || val === 0}
                        onClick={() => void onChange(prev => sliderPatch(prev.criteria, prev.axes, key, 0), (isEnglish ? `Reset ${label}` : `重置${label}`)).catch(() => {})}
                      >
                        <RotateCcw size={13}/>
                      </Button>
                    </header>
                    <AdvancedSlider
                      label={label}
                      value={val}
                      disabled={blocked}
                      onCommit={next => onChange(prev => sliderPatch(prev.criteria, prev.axes, key, next), (isEnglish ? `Fine-tune ${label}` : `微调${label}`))}
                    />
                    <footer><span>{left}</span><span>{right}</span></footer>
                  </div>
                );
              })}
            </div>

            <StrictnessControl payload={payload} busy={blocked} onChange={onChange}/>
          </div>
        )}
      </div>

      {/* Sticky Bottom Bar */}
      <form className="sop-ref-sticky" onSubmit={e => void handleStart(e)}>
        <div className="sop-ref-summary-row">
          <div className="sop-ref-desc-wrap">
            <label className="sr-only" htmlFor={descId}>{tr("筛选条件描述", "Filter description")}</label>
            <input
              id={descId}
              value={presetDescription(description)}
              maxLength={1500}
              disabled={blocked}
              placeholder={tr("在右侧聊你想听的感觉，或直接在此写一句描述（如：适合深夜写代码的安静纯音乐）", "Chat on the right or describe a sound here, like quiet instrumentals for late-night coding.")}
              onChange={e => setDescription(e.target.value)}
            />
          </div>
          <div className="sop-ref-sticky-meta">
            <span className="sop-ref-count-text">
              {tr("更像", "More like")} {trackCount(positiveSet.size)} · {tr("避开", "Avoid")} {trackCount(negativeSet.size)}
            </span>
            <Button variant="primary" type="submit" disabled={blocked || !scopeTracks.length}>
              <Sparkles size={15} aria-hidden="true"/>
              {starting || screening ? tr('准备分析…', "Preparing analysis…") : tr('确认条件，开始分析', "Confirm and analyze")}
            </Button>
          </div>
        </div>
        <p className="layer-status-readout" data-layer-mode={layerSummary.mode}>{layerSummary.text}</p>
        {error && <p className="sop-error" role="alert">{error}</p>}
      </form>
    </section>
  );
}
