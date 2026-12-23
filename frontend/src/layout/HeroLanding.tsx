import {LanguageSwitch} from './LanguageSwitch';
import {tr} from '../core/i18n';
import {useEffect, useId, useRef, useState} from 'react';
import {Bookmark, BookMarked, History, Library, PanelsTopLeft, Settings2} from 'lucide-react';
import {localTodayKey, type CompactTrack, type DailyRecommendationsResponse} from '../core/api';
import {getThemePreset, recordVisibleHeroTitle, useAtmosphere, type ThemePreset} from '../core/themes';
import {Brand, SessionHistory, ThemeToggle, type ShellNavigationProps} from './AppSidebar';
import {Composer} from './WelcomeStage';
import {HeroNoteField} from './HeroNoteField';
import {HeroBandStrip, ThemeDirectSwitch} from './ThemeSwitcher';
import {HeroDailyPopover, type DailyJobProgress} from '../components/themes/HeroDailyPopover';
import '../styles/hero-v3.css';

type Props = ShellNavigationProps & {
  composer: Parameters<typeof Composer>[0];
  scopeCount: number;
  workspaceTab: 'library' | 'taste' | 'results';
  listening?: boolean;
  fieldPaused?: boolean;
  dailyData: DailyRecommendationsResponse | null;
  dailyThemeCounts?: {date: string; counts: Record<string, number>} | null;
  dailyLoading: boolean;
  dailySyncing: boolean;
  dailyAnalyzing: boolean;
  dailyVerifyingAccount?: boolean;
  dailyVerifyError?: boolean;
  dailyJobProgress: DailyJobProgress | null;
  onDailySync: (force: boolean) => void;
  onDailyAnalyze: () => void;
  onPlayDailyQueue: (queue: CompactTrack[], startTrackId?: string) => void;
  onOpenThemeSong: (theme: ThemePreset) => void;
  onOpenDailyPage: () => void;
  onVerifyAccount?: () => void;
  templateDirectMode?: boolean;
  onToggleTemplateDirectMode?: (next: boolean) => void;
};

export function HeroLanding(props: Props) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const historyId = useId();
  const {themes, themeId, heroTitle} = useAtmosphere();
  const preset = getThemePreset(themeId, themes);
  const [unavailableArt, setUnavailableArt] = useState<string | null>(null);
  const titleArt = preset.title_image !== unavailableArt ? preset.title_image : null;
  useEffect(() => { recordVisibleHeroTitle(themeId, heroTitle); }, [themeId, heroTitle]);
  const todayKey = localTodayKey();
  const freshDaily = props.dailyData && !props.dailyData.is_stale_date && props.dailyData.date === todayKey
    ? props.dailyData
    : null;
  const datedFallbackCounts = props.dailyThemeCounts && props.dailyThemeCounts.date === todayKey
    ? props.dailyThemeCounts.counts
    : undefined;
  const countsForStrip = freshDaily?.theme_counts && Object.keys(freshDaily.theme_counts).length > 0
    ? freshDaily.theme_counts
    : datedFallbackCounts;
  const stripSynced = Boolean(
    (freshDaily?.has_cached_data ?? freshDaily?.synced) ||
    (countsForStrip && Object.keys(countsForStrip).length > 0),
  );

  useEffect(() => {
    if (!historyOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!history.current?.contains(event.target as Node)) setHistoryOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHistoryOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [historyOpen]);

  return <section className="hero-landing" aria-label={tr("首页", "Home")}>
    <HeroNoteField paused={props.fieldPaused}/>
    <header className="hero-corners">
      <Brand listening={props.listening}/>
      <div className="hero-controls">
        {preset.has_preset && props.onToggleTemplateDirectMode && (
          <ThemeDirectSwitch
            themeName={preset.name}
            checked={Boolean(props.templateDirectMode)}
            entityId="theme-direct-toggle"
            onToggle={props.onToggleTemplateDirectMode}
          />
        )}
        <HeroDailyPopover
          theme={preset}
          data={props.dailyData}
          loading={props.dailyLoading}
          syncing={props.dailySyncing}
          analyzing={props.dailyAnalyzing}
          verifyingAccount={props.dailyVerifyingAccount}
          verifyError={props.dailyVerifyError}
          jobProgress={props.dailyJobProgress}
          onSync={props.onDailySync}
          onAnalyze={props.onDailyAnalyze}
          onPlayQueue={props.onPlayDailyQueue}
          onOpenThemeSong={props.onOpenThemeSong}
          onOpenSettings={props.onSettings}
          onOpenDailyPage={props.onOpenDailyPage}
          onVerifyAccount={props.onVerifyAccount}
        />
        <div className="hero-history" ref={history}>
          <button ref={trigger} aria-expanded={historyOpen} aria-controls={historyId}
            onClick={() => setHistoryOpen(value => !value)}><History size={16} aria-hidden="true"/>{tr("历史", "History")}</button>
          {historyOpen && <section id={historyId} className="hero-history-popover" aria-label={tr("历史对话", "Chat history")}>
            <SessionHistory {...props} onSelectSession={id => { setHistoryOpen(false); props.onSelectSession(id); }}/>
          </section>}
        </div>
        <button onClick={props.onSettings}><Settings2 size={16} aria-hidden="true"/>{tr("设置", "Settings")}</button>
        <LanguageSwitch/>
        <ThemeToggle {...props}/>
      </div>
    </header>
    <div className="hero-stack">
      <h1 className={titleArt ? 'hero-title hero-title--art' : 'hero-title'} data-band-tagline={themeId}>
        {titleArt ? <img className="hero-title-art" src={titleArt} alt={heroTitle}
          onError={() => setUnavailableArt(titleArt)}/> : heroTitle}
      </h1>
      <Composer {...props.composer} heroScope={{count: props.scopeCount, open: () => props.onNavigate('scope')}}/>
      <nav className="hero-entries" aria-label={tr("工作台入口", "Workspace shortcuts")}>
        <button onClick={() => props.onNavigate(props.workspaceTab)}><PanelsTopLeft size={15} aria-hidden="true"/>{tr("进入工作台", "Open workspace")}</button>
        <span className="hero-entry-sep" aria-hidden="true">·</span>
        <button onClick={() => props.onNavigate('library')}><Library size={15} aria-hidden="true"/>{tr("选择歌曲", "Select tracks")}</button>
        <span className="hero-entry-sep" aria-hidden="true">·</span>
        <button onClick={() => props.onNavigate('saved')}><Bookmark size={15} aria-hidden="true"/>{tr("已存歌单", "Saved playlists")}</button>
        <span className="hero-entry-sep" aria-hidden="true">·</span>
        <button onClick={props.onOpenRecipes}><BookMarked size={15} aria-hidden="true"/>{tr("已存配方", "Saved recipes")}</button>
      </nav>
      <HeroBandStrip
        onSelectTheme={props.onSelectBand}
        onManage={props.onSettings}
        dailyCounts={countsForStrip}
        dailySynced={stripSynced}
      />
    </div>
  </section>;
}
