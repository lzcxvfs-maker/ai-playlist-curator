import {tr} from '../../core/i18n';
import {useRef} from 'react';
import {
  ArrowLeft,
  MessagesSquare,
  Ban,
  Disc3,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import {
  friendly,
  localTodayKey,
  type CompactTrack,
  type DailyRecommendationsResponse,
} from '../../core/api';
import {coverUrl, useAudioPlayer} from '../../core/audioPlayer';
import type {Theme} from '../../core/theme';
import {getThemeMaterial, getThemePreset, type ThemeId, type ThemePreset} from '../../core/themes';
import {ThemeToggle} from '../../layout/AppSidebar';
import {Button} from '../primitives/Button';
import {
  DailyFallbackStates,
  DailyStatusBanners,
  getItemMatchedThemes,
  isDailyItemUnavailable,
  NeteaseLogoIcon,
  playDailyItemOrToggle,
  playDailyPrimaryOrToggle,
  resolveDailyViewModel,
  themeSwatchProps,
  type DailyJobProgress,
} from './dailyShared';
import './themes-stage2.css';

export type DailyRecsPageProps = {
  themes: ThemePreset[];
  activeSceneId: ThemeId;
  data: DailyRecommendationsResponse | null;
  themeCounts?: {date: string; counts: Record<string, number>} | null;
  loading: boolean;
  syncing: boolean;
  analyzing: boolean;
  verifyingAccount?: boolean;
  verifyError?: boolean;
  jobProgress: DailyJobProgress | null;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onBack: () => void;
  onChat: () => void;
  onSelectScene: (sceneId: ThemeId) => void;
  onSync: (force: boolean) => void;
  onAnalyze: () => void;
  onPlayQueue: (queue: CompactTrack[], startTrackId?: string) => void;
  onOpenThemeSong: (theme: ThemePreset) => void;
  onVerifyAccount?: () => void;
};

export function DailyRecsPage({
  themes,
  activeSceneId,
  data,
  themeCounts,
  loading,
  syncing,
  analyzing,
  verifyingAccount = false,
  verifyError = false,
  jobProgress,
  theme,
  onToggleTheme,
  onOpenSettings,
  onBack,
  onChat,
  onSelectScene,
  onSync,
  onAnalyze,
  onPlayQueue,
  onOpenThemeSong,
  onVerifyAccount,
}: DailyRecsPageProps) {
  const player = useAudioPlayer();
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const activeScene = getThemePreset(activeSceneId, themes);
  const model = resolveDailyViewModel({
    theme: activeScene,
    data,
    loading,
    analyzing,
    jobProgress,
    verifyError,
  });
  const {
    effectiveData,
    isDefault,
    isAllDailyTheme,
    items,
    playbackQueue,
    playbackQueueIds,
    playbackMode,
    synced,
    hasList,
    showPrimaryPlay,
    metaSummary,
  } = model;

  const sceneById = new Map(themes.map(item => [item.id, item]));
  const todayStr = effectiveData?.date || data?.today || localTodayKey();
  const todayKey = localTodayKey();
  const datedFallbackCounts = themeCounts && themeCounts.date === todayKey ? themeCounts.counts : undefined;
  const countsSource = effectiveData?.theme_counts && Object.keys(effectiveData.theme_counts).length > 0
    ? effectiveData.theme_counts
    : (datedFallbackCounts || {});
  const countsAvailable = !model.isStaleDate && !verifyError && (synced || Object.keys(countsSource).length > 0);

  function handleTabKeyDown(currentIndex: number, key: string, event: React.KeyboardEvent<HTMLButtonElement>) {
    if (!themes.length) return;
    let nextIndex = -1;
    if (key === 'ArrowRight') nextIndex = (currentIndex + 1) % themes.length;
    else if (key === 'ArrowLeft') nextIndex = (currentIndex - 1 + themes.length) % themes.length;
    else if (key === 'Home') nextIndex = 0;
    else if (key === 'End') nextIndex = themes.length - 1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const target = themes[nextIndex];
    const btn = tabRefs.current[target.id];
    btn?.focus();
    btn?.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }

  return (
    <section
      className="daily-recs-page"
      aria-label={tr('每日推荐独立页', 'Daily Picks')}
      data-daily-theme-id={activeScene.id}
      data-playback-mode={effectiveData ? playbackMode : 'loading'}
      data-verifying-account={verifyingAccount ? 'true' : undefined}
    >
      <header className="daily-page-topbar">
        <div className="daily-page-topbar-left">
          <button type="button" className="daily-back-btn" onClick={onBack}>
            <ArrowLeft size={16} aria-hidden="true"/>
            <span>{tr('返回首页', 'Home')}</span>
          </button>
          <span className="daily-page-brand">
            <NeteaseLogoIcon size={17} className="hero-daily-logo"/>
            <span>{tr('每日推荐', 'Daily Picks')}</span>
            <small>{todayStr}</small>
          </span>
        </div>
        <div className="daily-page-topbar-right">
          <button type="button" className="daily-top-control daily-back-to-chat" onClick={onChat} aria-label={tr('回到对话', 'Back to chat')} title={tr('回到对话', 'Back to chat')}>
            <MessagesSquare size={16} aria-hidden="true"/>
            <span>{tr('回到对话', 'Back to chat')}</span>
          </button>
          <button type="button" className="daily-top-control" onClick={onOpenSettings}>
            <Settings2 size={16} aria-hidden="true"/>
            <span>{tr('设置', 'Settings')}</span>
          </button>
          <ThemeToggle theme={theme} onToggleTheme={onToggleTheme}/>
        </div>
      </header>

      <div className="daily-page-scroll">
        <div className="daily-page-container">
          <div className="daily-scene-tabs-wrap">
            <div
              className="daily-scene-tabs"
              role="tablist"
              aria-label={tr('按听歌场景筛选今日每日推荐', 'Filter Daily Picks by listening mood')}
            >
              {themes.map((item, idx) => {
                const selected = item.id === activeScene.id;
                const swatch = themeSwatchProps(item);
                const label = item.id === 'default' ? tr('全部日推', 'All picks') : item.name;
                const count = countsAvailable ? countsSource[item.id] : undefined;
                const showTabCount = typeof count === 'number' && (item.id === 'default' || item.has_preset || count > 0);
                return (
                  <button
                    key={item.id}
                    ref={el => { tabRefs.current[item.id] = el; }}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className="daily-scene-tab"
                    data-scene-id={item.id}
                    data-custom-theme={item.is_custom ? 'true' : undefined}
                    onClick={event => {
                      event.currentTarget.scrollIntoView({block: 'nearest', inline: 'nearest'});
                      onSelectScene(item.id);
                    }}
                    onKeyDown={event => handleTabKeyDown(idx, event.key, event)}
                  >
                    <span
                      className={`theme-swatch-dot ${swatch.className}`}
                      style={swatch.style}
                      data-swatch="split"
                      aria-hidden="true"
                    />
                    <span className="daily-scene-tab-label">{label}</span>
                    {showTabCount && (
                      <span className="daily-scene-tab-count">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="daily-scene-isolation-note">
              {tr('切换场景仅筛选今日推荐曲目，不改变当前网页皮肤', 'Choosing a mood filters today’s picks without changing the app’s appearance.')}
            </p>
          </div>

          <section className="daily-page-head" aria-label={isDefault ? tr('全部今日推荐', 'All of today’s picks') : activeScene.name}>
            <div className="daily-page-title-block">
              <div className="daily-page-title-row">
                <h1>{isDefault ? tr('全部今日推荐', 'All of today’s picks') : activeScene.name}</h1>
                {metaSummary && <span className="hero-daily-meta">{metaSummary}</span>}
              </div>
              <p className="daily-page-subtitle">
                {isDefault
                  ? tr('每首歌右侧标出了今日适合的听歌场景，点击标签可快捷筛选', 'Use the mood tags next to each track to filter the list.')
                  : (activeScene.tagline || getThemeMaterial(activeScene).detail)}
              </p>
            </div>
            <div className="daily-page-actions">
              {showPrimaryPlay && (
                <Button
                  variant="primary"
                  disabled={verifyingAccount}
                  onClick={() => playDailyPrimaryOrToggle({model, player, verifyingAccount, onPlayQueue})}
                >
                  <Play size={14} aria-hidden="true"/>
                  {playbackMode === 'daily_matched'
                    ? tr(`播放今日匹配（${items.length} 首）`, `Play matches (${items.length})`)
                    : tr(`播放全部（${playbackQueue.length} 首）`, `Play all (${playbackQueue.length})`)}
                </Button>
              )}
              {!isDefault && (
                <Button variant="secondary" onClick={() => onOpenThemeSong(activeScene)}>
                  <Disc3 size={14} aria-hidden="true"/>
                  {activeScene.theme_song ? tr('更换主题曲', 'Change song') : tr('设定主题曲', 'Set theme song')}
                </Button>
              )}
              <Button
                variant="secondary"
                disabled={syncing || loading || (verifyingAccount && !verifyError)}
                aria-label={tr('同步今日每日推荐', 'Sync Daily Picks')}
                onClick={() => onSync(true)}
              >
                <RefreshCw size={14} className={syncing ? 'hero-daily-spin' : undefined} aria-hidden="true"/>
                {syncing ? tr('同步中…', 'Syncing…') : synced ? tr('刷新日推', 'Refresh picks') : tr('同步日推', 'Sync picks')}
              </Button>
            </div>
          </section>

          <DailyStatusBanners
            model={model}
            verifyingAccount={verifyingAccount}
            verifyError={verifyError}
            jobProgress={jobProgress}
            onAnalyze={onAnalyze}
          />

          {hasList ? (
            <div
              className="daily-page-list"
              data-daily-list={playbackMode === 'daily_matched' ? 'matched' : 'all'}
            >
              {items.map((item, idx) => {
                const rowUnavailable = isDailyItemUnavailable(item, playbackQueueIds);
                const isCurrent = !rowUnavailable && player.track?.id === item.track.id;
                const isPlaying = isCurrent && player.playing;
                const cover = coverUrl(item.track);
                const subtext = rowUnavailable
                  ? friendly(item.track.error || tr('受版权或权限限制，暂不可播', 'Unavailable due to licensing or access restrictions'))
                  : (playbackMode === 'daily_matched' ? (item.plain_reason || item.reason) : item.reason);
                const matchedBadges = getItemMatchedThemes(item, effectiveData);

                return (
                  <div
                    key={item.track_id}
                    className="daily-page-row"
                    data-daily-track-id={item.track_id}
                    data-playing={isPlaying}
                    data-unavailable={rowUnavailable ? 'true' : undefined}
                  >
                    <button
                      type="button"
                      className="daily-page-track-btn"
                      disabled={rowUnavailable || verifyingAccount}
                      title={rowUnavailable ? subtext : undefined}
                      onClick={() => playDailyItemOrToggle({item, model, player, verifyingAccount, onPlayQueue})}
                    >
                      <span className="daily-page-index" aria-hidden="true">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="daily-page-cover">
                        {cover ? <img src={cover} alt="" width={44} height={44} loading="lazy"/> : <Music2 size={17} aria-hidden="true"/>}
                        {!rowUnavailable && (
                          <span className="hero-daily-cover-badge" aria-hidden="true">
                            {isPlaying ? <Pause size={15}/> : <Play size={15}/>}
                          </span>
                        )}
                      </span>
                      <span className="daily-page-copy">
                        <span className="daily-page-headline">
                          <strong>{item.track.title}</strong>
                          <small>{item.track.artist || tr('本地音乐', 'Local music')}</small>
                        </span>
                        {subtext && <span className="daily-page-reason">{subtext}</span>}
                      </span>
                      {playbackMode === 'daily_matched' && !rowUnavailable && item.score !== null && (
                        <span className="hero-daily-score">{tr('契合', 'Match')} {Math.round(item.score)}</span>
                      )}
                    </button>

                    <div className="daily-page-row-meta">
                      {rowUnavailable ? (
                        <span className="hero-daily-unavailable-tag">
                          <Ban size={11} aria-hidden="true"/>
                          {tr('暂不可播', 'Unavailable')}
                        </span>
                      ) : matchedBadges.length > 0 ? (
                        <div className="daily-page-scenes" aria-label={tr(`《${item.track.title}》适用场景`, `Moods for “${item.track.title}”`)}>
                          {matchedBadges.map(badge => {
                            const fullTheme = sceneById.get(badge.id);
                            const swatch = themeSwatchProps({
                              is_custom: badge.is_custom,
                              accent_rgb: fullTheme?.accent_rgb || '',
                              base_theme_id: fullTheme?.base_theme_id || badge.base_theme_id,
                            });
                            const isCurrentScene = badge.id === activeScene.id;
                            return (
                              <button
                                key={badge.id}
                                type="button"
                                className="daily-scene-badge"
                                data-scene-badge={badge.id}
                                data-current-scene={isCurrentScene ? 'true' : undefined}
                                title={tr(`查看「${badge.name}」场景日推`, `Show Daily Picks for “${badge.name}”`)}
                                onClick={() => onSelectScene(badge.id)}
                              >
                                <span
                                  className={`theme-swatch-dot ${swatch.className}`}
                                  style={swatch.style}
                                  data-swatch="split"
                                  aria-hidden="true"
                                />
                                <span>{badge.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="daily-scene-muted">
                          {item.analyzed ? (isAllDailyTheme ? tr('通用推荐', 'General') : tr('已归类', 'Sorted')) : tr('待分析', 'Pending')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <DailyFallbackStates
              theme={activeScene}
              model={model}
              player={player}
              loading={loading}
              syncing={syncing}
              verifyingAccount={verifyingAccount}
              verifyError={verifyError}
              onSync={onSync}
              onAnalyze={onAnalyze}
              onPlayQueue={onPlayQueue}
              onOpenThemeSong={onOpenThemeSong}
              onOpenSettings={onOpenSettings}
              onVerifyAccount={onVerifyAccount}
            />
          )}
        </div>
      </div>
    </section>
  );
}
