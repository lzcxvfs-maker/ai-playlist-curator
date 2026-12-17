import type {CSSProperties} from 'react';
import {
  Ban,
  Disc3,
  LogIn,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  friendly,
  localTodayKey,
  type CompactTrack,
  type DailyMatchedThemeBadge,
  type DailyPlaybackMode,
  type DailyRecommendationItem,
  type DailyRecommendationsResponse,
} from '../../core/api';
import {coverUrl, getPlayerState, togglePlayback} from '../../core/audioPlayer';
import {isValidAccentRgb, type ThemePreset} from '../../core/themes';
import {Button} from '../primitives/Button';

type PlayerState = ReturnType<typeof getPlayerState>;

export type DailyJobProgress = {
  jobId: string;
  progress: number;
  total: number;
  message: string;
};

export type DailyViewModel = {
  todayKey: string;
  dataMatchesTheme: boolean;
  isStaleDate: boolean;
  effectiveData: DailyRecommendationsResponse | null;
  isDefault: boolean;
  isAllDailyTheme: boolean;
  items: DailyRecommendationItem[];
  playbackQueue: CompactTrack[];
  playbackQueueIds: Set<string>;
  isAnalyzing: boolean;
  unanalyzedCount: number;
  playbackMode: DailyPlaybackMode;
  themeSong: CompactTrack | null;
  themeSongMissing: boolean;
  themeSongUnavailable: boolean;
  themeSongError: string;
  dateLabel: string;
  dailyTotal: number;
  synced: boolean;
  syncFailed: boolean;
  loggedIn: boolean;
  showAnalyzeStrip: boolean;
  needsLoginEmpty: boolean;
  hasList: boolean;
  showPrimaryPlay: boolean;
  showAllDailyEmpty: boolean;
  analyzeIdleMessage: string;
  pendingCopy: string;
  metaSummary: string;
};

export function NeteaseLogoIcon({size = 16, className}: {size?: number; className?: string}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="3 3 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M20.8 6.6c-.4-1.9-3.2-2-4-.3-1.3 2.9 2 7.1 1 10.4-.5 1.6-1.9 2.4-3.5 2.1-2.1-.3-3-2.1-2.7-4 .4-2.9 2.5-4.6 5.3-4.6 4.4 0 7.1 3.4 7 7.4-.2 4.4-3.7 7.1-8.6 7.1-5.6 0-9.4-3.5-9.4-8.8 0-4.2 2.2-7.3 5.6-9"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function themeSwatchProps(
  item: Pick<ThemePreset, 'is_custom' | 'accent_rgb' | 'base_theme_id'>,
): {className: string; style?: CSSProperties} {
  if (item.is_custom && isValidAccentRgb(item.accent_rgb)) {
    return {
      className: 'is-custom-rgb',
      style: {'--swatch-custom-rgb': item.accent_rgb} as CSSProperties,
    };
  }
  return {className: `swatch-${item.base_theme_id}`};
}

export function isDailyItemUnavailable(
  item: DailyRecommendationItem,
  playbackQueueIds: Set<string>,
): boolean {
  const inQueue = playbackQueueIds.has(item.track_id);
  const canPrepareCloud =
    item.track.source !== 'local' &&
    !item.unavailable &&
    !item.track.error &&
    inQueue;
  return Boolean(
    item.unavailable ||
    item.track.error ||
    (item.playable === false && !canPrepareCloud) ||
    !inQueue,
  );
}

export function getItemMatchedThemes(
  item: DailyRecommendationItem,
  data: DailyRecommendationsResponse | null,
): DailyMatchedThemeBadge[] {
  const raw = item.matched_themes ?? data?.matched_themes_by_track?.[item.track_id] ?? [];
  return raw.filter(badge => badge && badge.id && badge.id !== 'default');
}

export function resolveDailyViewModel({
  theme,
  data,
  loading,
  analyzing,
  jobProgress,
  verifyError,
}: {
  verifyError: boolean;
  theme: ThemePreset;
  data: DailyRecommendationsResponse | null;
  loading: boolean;
  analyzing: boolean;
  jobProgress: DailyJobProgress | null;
}): DailyViewModel {
  const todayKey = localTodayKey();
  const dataMatchesTheme = Boolean(data && data.theme_id === theme.id);
  const isStaleDate = Boolean(dataMatchesTheme && data && (data.is_stale_date || (data.date && data.date !== todayKey)));
  const effectiveData = dataMatchesTheme && !isStaleDate ? data : null;
  const isDefault = theme.id === 'default';
  const isAllDailyTheme = isDefault || !theme.has_preset;
  const items = effectiveData?.items || [];
  const playbackQueue = effectiveData?.playback_queue || [];
  const playbackQueueIds = new Set(playbackQueue.map(track => track.id));
  const isAnalyzing = Boolean(analyzing || effectiveData?.analyzing_job_id || jobProgress);
  const unanalyzedCount = effectiveData?.unanalyzed_count || 0;
  const playbackMode = effectiveData ? effectiveData.playback_mode : 'empty';
  const themeSong = effectiveData ? (effectiveData.theme_song || null) : null;
  const themeSongMissing = effectiveData ? effectiveData.theme_song_missing : !theme.theme_song;
  const themeSongUnavailable = Boolean(
    effectiveData?.theme_song_unavailable ||
    (themeSong && themeSong.error) ||
    (themeSong && themeSong.source === 'local' && !themeSong.playable),
  );
  const themeSongError = effectiveData?.theme_song_error || themeSong?.error || '';
  const dateLabel = effectiveData?.date || '';
  const dailyTotal = effectiveData?.daily_total || 0;
  const synced = Boolean(effectiveData?.has_cached_data ?? effectiveData?.synced);
  const syncFailed = Boolean(effectiveData && (effectiveData.sync_ok === false || effectiveData.refresh_succeeded === false || effectiveData.error));
  const loggedIn = Boolean(effectiveData?.netease_logged_in);
  const skippedReason = effectiveData?.auto_analyze_skipped_reason;

  const metaParts: string[] = [];
  if (dateLabel) metaParts.push(dateLabel);
  if (synced && dailyTotal > 0) {
    if (playbackMode === 'daily_all' || isAllDailyTheme) metaParts.push(`共 ${dailyTotal} 首`);
    else if (playbackMode === 'pending') metaParts.push(`共 ${dailyTotal} 首 · ${isAnalyzing?'分析中':'待分析'}`);
    else metaParts.push(`命中 ${effectiveData?.matched_count ?? 0} / ${dailyTotal} 首`);
  }

  const showAnalyzeStrip = Boolean(
    effectiveData && synced && (isAnalyzing || (unanalyzedCount > 0 && playbackMode !== 'pending')),
  );
  const needsLoginEmpty = Boolean(effectiveData && isAllDailyTheme && !synced && !loggedIn && !loading);
  // effectiveData already excludes stale dates and other themes.
  const canShow = Boolean(effectiveData && !verifyError);
  const hasList = canShow && (
    playbackMode === 'daily_all' || (items.length > 0 && (isAllDailyTheme || playbackMode === 'daily_matched'))
  );
  const showPrimaryPlay = canShow && playbackQueue.length > 0 &&
    (playbackMode === 'daily_all' || playbackMode === 'daily_matched');
  const showAllDailyEmpty = Boolean(effectiveData && isAllDailyTheme && items.length === 0 && !needsLoginEmpty);

  const analyzeIdleMessage = skippedReason === 'auto_analyze_disabled'
    ? `今日日推还有 ${unanalyzedCount} 首待分析（已关闭自动预分析，可手动启动）`
    : skippedReason === 'limit_exceeded'
      ? `今日日推还有 ${unanalyzedCount} 首待分析（超出自动预分析上限，可手动启动）`
      : skippedReason === 'concurrency_limit'
        ? `今日日推还有 ${unanalyzedCount} 首待分析（当前分析任务较忙，稍后可手动点击分析）`
        : isAllDailyTheme
          ? `今日日推还有 ${unanalyzedCount} 首尚未完成全曲分析`
          : `还有 ${unanalyzedCount} 首今日日推待分析，完成后自动更新主题分类`;

  const pendingCopy = isAnalyzing
    ? `正在准备「${theme.name}」的听感依据，分析完成后将自动归类今日日推。`
    : (effectiveData?.missing_reference_ids?.length || 0) > 0
      ? `还有 ${effectiveData!.missing_reference_ids!.length} 首主题参考曲待分析。点击「分析今日日推」后才能按主题归类。`
      : analyzeIdleMessage;

  return {
    todayKey,
    dataMatchesTheme,
    isStaleDate,
    effectiveData,
    isDefault,
    isAllDailyTheme,
    items,
    playbackQueue,
    playbackQueueIds,
    isAnalyzing,
    unanalyzedCount,
    playbackMode,
    themeSong,
    themeSongMissing,
    themeSongUnavailable,
    themeSongError,
    dateLabel,
    dailyTotal,
    synced,
    syncFailed,
    loggedIn,
    showAnalyzeStrip,
    needsLoginEmpty,
    hasList,
    showPrimaryPlay,
    showAllDailyEmpty,
    analyzeIdleMessage,
    pendingCopy,
    metaSummary: metaParts.join(' · '),
  };
}

export function playDailyItemOrToggle({
  item,
  model,
  player,
  verifyingAccount,
  onPlayQueue,
}: {
  item: DailyRecommendationItem;
  model: DailyViewModel;
  player: PlayerState;
  verifyingAccount: boolean;
  onPlayQueue: (queue: CompactTrack[], startTrackId?: string) => void;
}) {
  if (verifyingAccount || isDailyItemUnavailable(item, model.playbackQueueIds)) return;
  if (player.track?.id === item.track.id) {
    if (player.loading) return;
    if (player.playing) {
      void togglePlayback();
      return;
    }
  }
  if (!model.playbackQueue.length || !model.playbackQueueIds.has(item.track.id)) return;
  onPlayQueue(model.playbackQueue, item.track.id);
}

export function playDailyPrimaryOrToggle({
  model,
  player,
  verifyingAccount,
  onPlayQueue,
}: {
  model: DailyViewModel;
  player: PlayerState;
  verifyingAccount: boolean;
  onPlayQueue: (queue: CompactTrack[], startTrackId?: string) => void;
}) {
  if (verifyingAccount || !model.effectiveData || !model.playbackQueue.length) return;
  const first = model.playbackQueue[0];
  if (player.track?.id === first.id && player.loading) return;
  if (player.track?.id === first.id && player.playing) {
    void togglePlayback();
    return;
  }
  onPlayQueue(model.playbackQueue, first.id);
}

export function DailyStatusBanners({
  model,
  verifyingAccount,
  verifyError,
  jobProgress,
  onAnalyze,
}: {
  model: DailyViewModel;
  verifyingAccount: boolean;
  verifyError: boolean;
  jobProgress: DailyJobProgress | null;
  onAnalyze: () => void;
}) {
  return (
    <>
      {verifyingAccount && !verifyError && model.effectiveData && (
        <div className="hero-daily-verify-bar" role="status" data-daily-verifying="true">
          <span>正在复核网易云账号状态，完成前暂不可播放…</span>
        </div>
      )}

      {model.effectiveData && model.synced && model.syncFailed && !model.showAllDailyEmpty && (
        <div className="hero-daily-sync-warning" role="status" data-daily-sync-warning="true">
          <span>
            {model.effectiveData.error
              ? `刷新今日日推失败（${friendly(model.effectiveData.error)}），以下保留上次缓存列表`
              : '刷新今日日推失败，以下保留上次缓存列表'}
          </span>
        </div>
      )}

      {model.showAnalyzeStrip && (
        <div className="hero-daily-status-bar" role="status">
          {model.isAnalyzing ? (
            <div className="hero-daily-status-progress">
              <Sparkles size={14} aria-hidden="true"/>
              <span>
                {jobProgress
                  ? `正在分析今日日推 ${jobProgress.progress} / ${jobProgress.total}`
                  : `正在分析今日日推（已分析 ${model.effectiveData?.analyzed_count ?? 0}/${model.dailyTotal}）`}
              </span>
              {jobProgress && jobProgress.total > 0 && (
                <progress value={jobProgress.progress} max={jobProgress.total} aria-label="日推分析进度"/>
              )}
            </div>
          ) : (
            <>
              <span>{model.analyzeIdleMessage}</span>
              <Button variant="secondary" onClick={onAnalyze}>
                <Sparkles size={13} aria-hidden="true"/>
                {model.isAllDailyTheme ? '分析今日日推' : '分析以完成分类'}
              </Button>
            </>
          )}
        </div>
      )}
    </>
  );
}

export function DailyFallbackStates({
  theme,
  model,
  player,
  loading,
  syncing,
  verifyingAccount,
  verifyError,
  compact = false,
  onSync,
  onAnalyze,
  onPlayQueue,
  onOpenThemeSong,
  onOpenSettings,
  onVerifyAccount,
}: {
  theme: ThemePreset;
  model: DailyViewModel;
  player: PlayerState;
  loading: boolean;
  syncing: boolean;
  verifyingAccount: boolean;
  verifyError: boolean;
  compact?: boolean;
  onSync: (force: boolean) => void;
  onAnalyze: () => void;
  onPlayQueue: (queue: CompactTrack[], startTrackId?: string) => void;
  onOpenThemeSong: (theme: ThemePreset) => void;
  onOpenSettings: () => void;
  onVerifyAccount?: () => void;
}) {
  if (model.isStaleDate) {
    return (
      <div className="hero-daily-empty" role="status" data-daily-stale="true">
        <p>日推已跨天，点击刷新获取今日推荐</p>
        <div className="hero-daily-empty-actions">
          <Button variant="primary" disabled={syncing} onClick={() => onSync(true)}>
            <RefreshCw size={13} className={syncing ? 'hero-daily-spin' : undefined} aria-hidden="true"/>
            {syncing ? '刷新中…' : '刷新今日日推'}
          </Button>
        </div>
      </div>
    );
  }

  if (verifyError) {
    return (
      <div className="hero-daily-empty" role="status" data-daily-verify-error="true">
        <p>账号状态复核失败，已清空旧日推缓存，请检查网络连接后重新复核。</p>
        <div className="hero-daily-empty-actions">
          {onVerifyAccount && (
            <Button variant="primary" onClick={onVerifyAccount}>
              <RefreshCw size={13} aria-hidden="true"/>
              重新复核账号
            </Button>
          )}
          <Button variant="secondary" onClick={onOpenSettings}>
            <LogIn size={13} aria-hidden="true"/>
            检查连接设置
          </Button>
        </div>
      </div>
    );
  }

  if (!model.effectiveData) {
    return (
      <div className="hero-daily-empty" role="status" data-daily-transitioning="true">
        <p>{loading ? `正在读取「${theme.name}」的今日每日推荐…` : '正在读取今日每日推荐…'}</p>
      </div>
    );
  }

  if (model.needsLoginEmpty) {
    return (
      <div className="hero-daily-empty">
        <p>连接网易云账号后，每天自动为你拉取每日推荐并按各主题归类。</p>
        <div className="hero-daily-empty-actions">
          <Button variant="secondary" onClick={onOpenSettings}>
            <LogIn size={13} aria-hidden="true"/>
            去设置登录网易云
          </Button>
        </div>
      </div>
    );
  }

  if (model.showAllDailyEmpty) {
    return (
      <div className="hero-daily-empty">
        <p>
          {model.effectiveData.error
            ? friendly(model.effectiveData.error)
            : model.synced
              ? '今日每日推荐列表为空，可稍后点击刷新重试。'
              : '今日尚未同步每日推荐，点击即可拉取。'}
        </p>
        <div className="hero-daily-empty-actions">
          <Button variant="primary" disabled={syncing} onClick={() => onSync(true)}>
            {model.synced ? '重新同步' : '同步今日日推'}
          </Button>
        </div>
      </div>
    );
  }

  if (model.playbackMode === 'pending') {
    return (
      <div className="hero-daily-empty" role="status" data-daily-pending="true">
        <p>{model.pendingCopy}</p>
        {!model.isAnalyzing && (
          <div className="hero-daily-empty-actions">
            <Button variant="primary" onClick={onAnalyze}>
              <Sparkles size={13} aria-hidden="true"/>
              分析今日日推
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (model.themeSong && !model.themeSongMissing) {
    const song = model.themeSong;
    const cover = coverUrl(song);
    const unavailable = model.themeSongUnavailable;
    const isPlaying = player.track?.id === song.id && player.playing;
    return (
      <div
        className={`hero-theme-song-card${compact ? ' is-compact' : ''}`}
        data-theme-song-card="true"
        data-theme-song-unavailable={unavailable ? 'true' : undefined}
      >
        <span className="hero-theme-song-cover">
          {cover ? <img src={cover} alt="" width={46} height={46}/> : <Disc3 size={22} aria-hidden="true"/>}
        </span>
        <div className="hero-theme-song-copy">
          <div className="hero-theme-song-title-row">
            <strong>{song.title}</strong>
            <span className="hero-theme-song-tag">{unavailable ? '主题曲 · 不可播' : '主题曲'}</span>
          </div>
          <small>
            {unavailable
              ? `${song.artist || '本地音乐'} · 当前主题曲暂不可播${model.themeSongError ? `（${friendly(model.themeSongError)}）` : ''}，请更换曲目`
              : `${song.artist || '本地音乐'} · 今日暂无匹配日推，为你保留此主题曲`}
          </small>
        </div>
        <div className="hero-theme-song-actions">
          <Button
            variant="primary"
            disabled={unavailable || verifyingAccount}
            onClick={() => {
              if (verifyingAccount || unavailable) return;
              if (player.track?.id === song.id && player.loading) return;
              if (player.track?.id === song.id && player.playing) {
                void togglePlayback();
              } else {
                onPlayQueue([song], song.id);
              }
            }}
          >
            {unavailable ? (
              <>
                <Ban size={13} aria-hidden="true"/>
                暂不可播
              </>
            ) : isPlaying ? (
              <>
                <Pause size={13} aria-hidden="true"/>
                暂停
              </>
            ) : (
              <>
                <Play size={13} aria-hidden="true"/>
                播放主题曲
              </>
            )}
          </Button>
          <Button variant="secondary" onClick={() => onOpenThemeSong(theme)}>
            {unavailable ? '更换主题曲' : '更换'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="hero-daily-empty" data-theme-song-missing="true">
      <p>今日暂无符合此主题的每日推荐 · 主题曲尚未设定</p>
      <div className="hero-daily-empty-actions">
        <Button variant="primary" onClick={() => onOpenThemeSong(theme)}>
          <Music2 size={13} aria-hidden="true"/>
          设定主题曲
        </Button>
        {!model.synced && !model.loggedIn && (
          <Button variant="secondary" onClick={onOpenSettings}>
            去设置登录网易云
          </Button>
        )}
      </div>
    </div>
  );
}
