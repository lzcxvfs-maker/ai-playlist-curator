import {tr} from '../../core/i18n';
import {useEffect, useId, useRef, useState} from 'react';
import {
  ArrowRight,
  Ban,
  Music2,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  friendly,
  type CompactTrack,
  type DailyRecommendationsResponse,
} from '../../core/api';
import {coverUrl, useAudioPlayer} from '../../core/audioPlayer';
import type {ThemePreset} from '../../core/themes';
import {Button} from '../primitives/Button';
import {
  DailyFallbackStates,
  DailyStatusBanners,
  isDailyItemUnavailable,
  NeteaseLogoIcon,
  playDailyItemOrToggle,
  playDailyPrimaryOrToggle,
  resolveDailyViewModel,
  type DailyJobProgress,
} from './dailyShared';
import './themes-stage2.css';

export type {DailyJobProgress};

const HOVER_CLOSE_DELAY_MS = 180;

export type HeroDailyPopoverProps = {
  theme: ThemePreset;
  data: DailyRecommendationsResponse | null;
  loading: boolean;
  syncing: boolean;
  analyzing: boolean;
  verifyingAccount?: boolean;
  verifyError?: boolean;
  jobProgress: DailyJobProgress | null;
  onSync: (force: boolean) => void;
  onAnalyze: () => void;
  onPlayQueue: (queue: CompactTrack[], startTrackId?: string) => void;
  onOpenThemeSong: (theme: ThemePreset) => void;
  onOpenSettings: () => void;
  onOpenDailyPage: () => void;
  onVerifyAccount?: () => void;
};

export function HeroDailyPopover({
  theme,
  data,
  loading,
  syncing,
  analyzing,
  verifyingAccount = false,
  verifyError = false,
  jobProgress,
  onSync,
  onAnalyze,
  onPlayQueue,
  onOpenThemeSong,
  onOpenSettings,
  onOpenDailyPage,
  onVerifyAccount,
}: HeroDailyPopoverProps) {
  const player = useAudioPlayer();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pointerInsideRef = useRef(false);
  const popoverId = useId();

  const model = resolveDailyViewModel({theme, data, loading, analyzing, jobProgress, verifyError});
  const {
    effectiveData,
    isDefault,
    isAllDailyTheme,
    items,
    playbackQueueIds,
    playbackMode,
    dailyTotal,
    synced,
    hasList,
    showPrimaryPlay,
  } = model;

  const cancelCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = undefined;
    }
  };

  const scheduleClose = () => {
    cancelCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = undefined;
      setOpen(false);
    }, HOVER_CLOSE_DELAY_MS);
  };

  useEffect(() => {
    return () => cancelCloseTimer();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        cancelCloseTimer();
        pointerInsideRef.current = false;
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        cancelCloseTimer();
        pointerInsideRef.current = false;
        const focusInside = wrapRef.current?.contains(document.activeElement);
        setOpen(false);
        if (focusInside) triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const showMatchBadge = Boolean(
    effectiveData &&
    synced &&
    !isAllDailyTheme &&
    (effectiveData.matched_count ?? 0) > 0,
  );
  const matchBadgeCount = effectiveData?.matched_count ?? 0;

  const headingTitle = isDefault ? tr('今日每日推荐', 'Daily Picks') : tr(`今日 · ${theme.name}`, `Today · ${theme.name}`);
  const compactStat = synced && dailyTotal > 0
    ? (playbackMode === 'daily_all' || isAllDailyTheme
      ? tr(`${dailyTotal} 首`, `${dailyTotal} ${dailyTotal === 1 ? 'track' : 'tracks'}`)
      : playbackMode === 'pending'
        ? tr('依据准备中', 'Preparing matches')
        : tr(`命中 ${effectiveData?.matched_count ?? 0} / ${dailyTotal}`, `Matched ${effectiveData?.matched_count ?? 0} / ${dailyTotal}`))
    : (effectiveData?.date || '');

  function handleEnterDailyPage() {
    cancelCloseTimer();
    pointerInsideRef.current = false;
    setOpen(false);
    onOpenDailyPage();
  }

  return (
    <div
      ref={wrapRef}
      className="hero-daily-wrap"
      data-open={open ? 'true' : undefined}
      data-daily-theme-id={theme.id}
      data-playback-mode={effectiveData ? playbackMode : 'loading'}
      data-verifying-account={verifyingAccount ? 'true' : undefined}
      onMouseEnter={() => {
        pointerInsideRef.current = true;
        cancelCloseTimer();
        setOpen(true);
      }}
      onMouseLeave={() => {
        pointerInsideRef.current = false;
        scheduleClose();
      }}
      onFocus={() => {
        cancelCloseTimer();
        setOpen(true);
      }}
      onBlur={event => {
        const nextFocus = event.relatedTarget as Node | null;
        if (nextFocus && !wrapRef.current?.contains(nextFocus)) {
          cancelCloseTimer();
          setOpen(false);
        } else if (!nextFocus && !pointerInsideRef.current) {
          scheduleClose();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="hero-daily-trigger"
        aria-label={showMatchBadge ? tr(`每日推荐（当前主题命中 ${matchBadgeCount} 首），点击进入独立页`, `Open Daily Picks (${matchBadgeCount} matching this theme)`) : tr('每日推荐，点击进入独立页', 'Open Daily Picks')}
        aria-describedby={open ? popoverId : undefined}
        onClick={handleEnterDailyPage}
      >
        <NeteaseLogoIcon size={16} className="hero-daily-logo"/>
        <span className="hero-daily-trigger-label">{tr('每日推荐', 'Daily Picks')}</span>
        {showMatchBadge && (
          <span className="hero-daily-trigger-badge" aria-hidden="true">
            {matchBadgeCount}
          </span>
        )}
      </button>

      {open && (
        <section
          id={popoverId}
          className="hero-daily-popover"
          aria-label={tr(`${headingTitle}快捷预览`, `Preview ${headingTitle}`)}
        >
          <header className="hero-daily-popover-head">
            <div className="hero-daily-popover-title">
              <strong>{headingTitle}</strong>
              {compactStat && <span className="hero-daily-meta">{compactStat}</span>}
            </div>
            <div className="hero-daily-popover-actions">
              {showPrimaryPlay && (
                <Button
                  variant="primary"
                  disabled={verifyingAccount}
                  onClick={() => playDailyPrimaryOrToggle({model, player, verifyingAccount, onPlayQueue})}
                >
                  <Play size={12} aria-hidden="true"/>
                  {playbackMode === 'daily_matched' ? tr('播放匹配', 'Play matches') : tr('播放全部', 'Play all')}
                </Button>
              )}
              <Button
                variant="icon"
                disabled={syncing || loading || (verifyingAccount && !verifyError)}
                aria-label={tr('同步今日每日推荐', 'Sync Daily Picks')}
                title={tr('同步或刷新今日每日推荐', 'Sync or refresh Daily Picks')}
                onClick={() => onSync(true)}
              >
                <RefreshCw size={13} className={syncing ? 'hero-daily-spin' : undefined} aria-hidden="true"/>
              </Button>
              <button
                type="button"
                className="hero-daily-page-link"
                onClick={handleEnterDailyPage}
              >
                <span>{tr('进入独立页', 'View all')}</span>
                <ArrowRight size={12} aria-hidden="true"/>
              </button>
            </div>
          </header>

          <DailyStatusBanners
            model={model}
            verifyingAccount={verifyingAccount}
            verifyError={verifyError}
            jobProgress={jobProgress}
            onAnalyze={onAnalyze}
          />

          {hasList ? (
            <div
              className="hero-daily-popover-list"
              data-daily-list={playbackMode === 'daily_matched' ? 'matched' : 'all'}
            >
              {items.map(item => {
                const rowUnavailable = isDailyItemUnavailable(item, playbackQueueIds);
                const isCurrent = !rowUnavailable && player.track?.id === item.track.id;
                const isPlaying = isCurrent && player.playing;
                const cover = coverUrl(item.track);
                const subtext = rowUnavailable
                  ? friendly(item.track.error || tr('受版权或权限限制，暂不可播', 'Unavailable due to licensing or access restrictions'))
                  : (playbackMode === 'daily_matched' ? (item.plain_reason || item.reason) : item.reason);
                return (
                  <button
                    key={item.track_id}
                    type="button"
                    className="hero-daily-row"
                    disabled={rowUnavailable || verifyingAccount}
                    data-daily-track-id={item.track_id}
                    data-playing={isPlaying}
                    data-unavailable={rowUnavailable ? 'true' : undefined}
                    title={rowUnavailable ? subtext : undefined}
                    onClick={() => playDailyItemOrToggle({item, model, player, verifyingAccount, onPlayQueue})}
                  >
                    <span className="hero-daily-cover">
                      {cover ? <img src={cover} alt="" width={34} height={34} loading="lazy"/> : <Music2 size={15} aria-hidden="true"/>}
                      {!rowUnavailable && (
                        <span className="hero-daily-cover-badge" aria-hidden="true">
                          {isPlaying ? <Pause size={13}/> : <Play size={13}/>}
                        </span>
                      )}
                    </span>
                    <span className="hero-daily-copy">
                      <span className="hero-daily-headline">
                        <strong>{item.track.title}</strong>
                        <small>{item.track.artist || tr('本地音乐', 'Local music')}</small>
                      </span>
                      {subtext && <span className="hero-daily-reason">{subtext}</span>}
                    </span>
                    {rowUnavailable ? (
                      <span className="hero-daily-unavailable-tag">
                        <Ban size={11} aria-hidden="true"/>
                        {tr('暂不可播', 'Unavailable')}
                      </span>
                    ) : playbackMode === 'daily_matched' && item.score !== null ? (
                      <span className="hero-daily-score">{tr('契合', 'Match')} {Math.round(item.score)}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <DailyFallbackStates
              theme={theme}
              model={model}
              player={player}
              loading={loading}
              syncing={syncing}
              verifyingAccount={verifyingAccount}
              verifyError={verifyError}
              compact
              onSync={onSync}
              onAnalyze={onAnalyze}
              onPlayQueue={onPlayQueue}
              onOpenThemeSong={onOpenThemeSong}
              onOpenSettings={onOpenSettings}
              onVerifyAccount={onVerifyAccount}
            />
          )}
        </section>
      )}
    </div>
  );
}
