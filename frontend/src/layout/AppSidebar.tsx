import {isDraftName, isEnglish, tr} from '../core/i18n';
import {useEffect, useRef, useState} from 'react';
import {
  Check, CircleUserRound, Disc3, Library, ListMusic, Moon, PanelLeftClose, PanelLeftOpen, BookMarked,
  Plus, Settings2, SlidersHorizontal, SquarePen, Sun, Trash2,
} from 'lucide-react';
import type {Session} from '../core/api';
import {getResolvedScheme, type Theme} from '../core/theme';
import type {ThemeId} from '../core/themes';
import {BackgroundQueue} from './BackgroundQueue';
import type {StudioTab} from './StudioView';

export type ShellNavigationProps = {
  sessions: Session[];
  currentSessionId: string;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  theme: Theme;
  onToggleTheme: () => void;
  onSelectBand: (themeId: ThemeId) => void;
  onToggleAutoAtmosphere: (enabled: boolean) => void;
  onNotice?: (message: string) => void;
  onSettings: () => void;
  onNavigate: (tab: StudioTab) => void;
  onOpenRecipes: () => void;
};

export function Brand({onClick, compact = false, listening = false}: {onClick?: () => void; compact?: boolean; listening?: boolean}) {
  const contents = <>
    <svg className={`tuneseek-mark${listening ? ' is-listening' : ''}`} viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
      <use href="/favicon.svg#grooves"/>
      <use href="/favicon.svg#stylus" fill={listening ? 'var(--beacon-red)' : 'currentColor'}/>
    </svg>
    {!compact && <span className="tuneseek-wordmark">TuneSeek</span>}
  </>;
  return onClick
    ? <button className="tuneseek-brand" aria-label="TuneSeek" onClick={onClick}>{contents}</button>
    : <span className="tuneseek-brand">{contents}</span>;
}

export function ThemeToggle({theme, onToggleTheme}: Pick<ShellNavigationProps, 'theme' | 'onToggleTheme'>) {
  const [scheme, setScheme] = useState(getResolvedScheme);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setScheme(getResolvedScheme());
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [theme]);
  const Icon = scheme === 'dark' ? Sun : Moon;
  return <button className="v3-icon-button" aria-label={tr("切换深浅外观", "Toggle light and dark mode")} title={tr("切换深浅外观", "Toggle light and dark mode")} onClick={onToggleTheme}>
    <Icon size={17} aria-hidden="true"/>
  </button>;
}

function sessionTitle(session: Session) {
  if (!isDraftName(session.name)) return session.name;
  return session.payload.messages.find(message => message.role === 'user' && message.content)?.content.slice(0, 40)
    || session.payload.library_folders?.[0]?.name || session.payload.criteria.description?.slice(0, 24) || tr('未命名草稿', "Untitled draft");
}

export function SessionHistory(props: Pick<ShellNavigationProps, 'sessions' | 'currentSessionId' | 'onSelectSession' | 'onDeleteSession'>) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const week = new Date(today);
  week.setDate(week.getDate() - 6);
  const groups = [{name: tr('今天', "Today"), since: +today}, {name: tr('7 天内', "Last 7 days"), since: +week}, {name: tr('更早', "Older"), since: -Infinity}];
  const byGroup = groups.map(() => [] as Session[]);
  for (const session of props.sessions) {
    const index = groups.findIndex(group => session.updated * 1000 >= group.since);
    byGroup[index].push(session);
  }
  return <div className="v3-history">
    {groups.map((group, index) => byGroup[index].length > 0 && <section key={group.name}>
      <h2>{group.name}</h2>
      {byGroup[index].map(session => {
        const title = sessionTitle(session);
        const current = session.id === props.currentSessionId;
        return <div key={session.id} className="session-row" data-session-id={session.id} data-current={current}>
          <button className="session-select" title={title} aria-current={current || undefined}
            onClick={() => props.onSelectSession(session.id)}>{title}</button>
          {props.sessions.length > 1 && <button className="history-delete v3-icon-button"
            aria-label={(isEnglish ? `Delete draft “${title}”` : `删除草稿：${title}`)} title={tr("删除草稿", "Delete draft")} onClick={() => props.onDeleteSession(session.id)}>
            <Trash2 size={14} aria-hidden="true"/>
          </button>}
        </div>;
      })}
    </section>)}
  </div>;
}

const workflowSteps = [
  {id: 'library', step: 1, label: tr('选择歌曲', "Select tracks"), Icon: Library},
  {id: 'taste', step: 2, label: tr('筛选条件', "Filters"), Icon: SlidersHorizontal},
  {id: 'results', step: 3, label: tr('筛选结果', "Results"), Icon: ListMusic},
] as const;

const allNavIds = ['library', 'taste', 'results', 'saved', 'recipes'] as const;

type Props = ShellNavigationProps & {
  collapsed: boolean;
  compactRail?: boolean;
  onExpandRail?: () => void;
  onCollapse: (collapsed: boolean) => void;
  onNewSession: () => void;
  onHome: () => void;
  activeTab: StudioTab | null;
  recipeSelected?: boolean;
  counts: Partial<Record<StudioTab, number>>;
  stepDone?: Partial<Record<'library' | 'taste' | 'results', boolean>>;
  connected: boolean | null | 'error';
  onAccount?: () => void;
  listening?: boolean;
};

export function AppSidebar(props: Props) {
  const toggle = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const changeCollapsed = (next: boolean) => {
    restoreFocus.current = true;
    props.onCollapse(next);
  };
  useEffect(() => {
    if (restoreFocus.current) toggle.current?.focus({preventScroll: true});
    restoreFocus.current = false;
  }, [props.collapsed, props.compactRail]);
  const closeMobile = () => {
    if (matchMedia('(max-width: 700px)').matches) props.onCollapse(true);
  };

  if (props.collapsed) return <div className="sidebar-float">
    <Brand compact onClick={props.onHome} listening={props.listening}/>
    <button ref={toggle} className="v3-icon-button" aria-label={tr("展开边栏", "Expand sidebar")} title={tr("展开边栏", "Expand sidebar")} aria-expanded="false"
      onClick={() => changeCollapsed(false)}><PanelLeftOpen size={19} aria-hidden="true"/></button>
    <button className="v3-icon-button" aria-label={tr("开启新对话", "New chat")} title={tr("开启新对话", "New chat")} onClick={props.onNewSession}>
      <SquarePen size={18} aria-hidden="true"/>
    </button>
  </div>;

  const currentTab = props.activeTab === 'scope' ? 'library' : props.activeTab;
  const recipesActive = currentTab === 'saved' && !!props.recipeSelected;
  const playlistsActive = currentTab === 'saved' && !recipesActive;
  const focusNavByOffset = (currentId: typeof allNavIds[number], key: string, event: React.KeyboardEvent) => {
    const index = allNavIds.indexOf(currentId);
    const next = {
      ArrowDown: (index + 1) % allNavIds.length,
      ArrowUp: (index + allNavIds.length - 1) % allNavIds.length,
      Home: 0,
      End: allNavIds.length - 1,
    }[key];
    if (next === undefined) return;
    event.preventDefault();
    document.getElementById(`nav-${allNavIds[next]}`)?.focus();
  };

  if (props.compactRail) {
    return (
      <aside className="app-sidebar is-rail" aria-label={tr("边栏", "Sidebar")} data-rail="true">
        <div className="rail-top">
          <Brand compact onClick={props.onHome} listening={props.listening}/>
          <button
            type="button"
            className="rail-new-btn"
            aria-label={tr("开启新对话", "New chat")}
            title={tr("开启新对话", "New chat")}
            onClick={props.onNewSession}
          >
            <Plus size={18} aria-hidden="true"/>
          </button>
        </div>

        <nav className="rail-nav" aria-label={tr("工作区", "Workspace")}>
          <div role="tablist" aria-label={tr("工作区页面", "Workspace pages")} aria-orientation="vertical">
            {workflowSteps.map(({id, label, Icon}) => {
              const selected = currentTab === id;
              const done = !!props.stepDone?.[id];
              return (
                <button
                  key={id}
                  role="tab"
                  id={`nav-${id}`}
                  aria-label={label}
                  title={props.counts[id] !== undefined ? (isEnglish ? `${label} (${props.counts[id]} tracks)` : `${label} (${props.counts[id]} 首)`) : label}
                  aria-selected={selected}
                  data-done={done || undefined}
                  aria-controls={selected ? `view-${id}` : undefined}
                  onClick={() => props.onNavigate(id)}
                  onKeyDown={event => focusNavByOffset(id, event.key, event)}
                >
                  <span className="rail-tab-icon" aria-hidden="true">
                    <Icon size={18}/>
                    {done && !selected && <span className="rail-done-mark"><Check size={9} strokeWidth={2.6}/></span>}
                  </span>
                </button>
              );
            })}
            <span className="sidebar-nav-divider" aria-hidden="true"/>
            <button
              role="tab"
              id="nav-saved"
              aria-label={tr("已存歌单", "Saved playlists")}
              title={tr("已存歌单", "Saved playlists")}
              aria-selected={playlistsActive}
              aria-controls={playlistsActive ? 'view-saved' : undefined}
              onClick={() => props.onNavigate('saved')}
              onKeyDown={event => focusNavByOffset('saved', event.key, event)}
            >
              <Disc3 size={18} aria-hidden="true"/>
            </button>
            <button role="tab" id="nav-recipes" aria-selected={recipesActive}
              aria-controls={recipesActive ? 'view-saved' : undefined}
              onKeyDown={event => focusNavByOffset('recipes', event.key, event)}
              onClick={props.onOpenRecipes} aria-label={tr("已存配方", "Saved recipes")} title={tr("已存配方", "Saved recipes")}>
              <BookMarked size={18} aria-hidden="true"/>
            </button>
          </div>
        </nav>

        <footer className="rail-footer">
          <button className="v3-icon-button" aria-label={tr("设置", "Settings")} title={tr("设置", "Settings")} onClick={props.onSettings}>
            <Settings2 size={17} aria-hidden="true"/>
          </button>
          <ThemeToggle {...props}/>
          <button
            ref={toggle}
            className="v3-icon-button"
            aria-label={tr("展开边栏", "Expand sidebar")}
            title={tr("展开边栏", "Expand sidebar")}
            aria-expanded="false"
            onClick={() => {
              restoreFocus.current = true;
              props.onExpandRail?.();
            }}
          >
            <PanelLeftOpen size={17} aria-hidden="true"/>
          </button>
        </footer>
      </aside>
    );
  }

  const account = props.connected === true ? tr('已连接', "Online") : props.connected === false ? tr('未连接', "Sign in") : props.connected === 'error' ? tr('状态未知', "Unknown") : tr('账号', "Account");
  return <>
    <button className="sidebar-scrim" tabIndex={-1} aria-label={tr("关闭导航", "Close navigation")} onClick={() => changeCollapsed(true)}/>
    <aside className="app-sidebar" aria-label={tr("边栏", "Sidebar")}>
      <div className="sidebar-heading">
        <Brand onClick={props.onHome} listening={props.listening}/>
        <button ref={toggle} className="v3-icon-button" aria-label={tr("收起边栏", "Collapse sidebar")} title={tr("收起边栏", "Collapse sidebar")} aria-expanded="true"
          onClick={() => changeCollapsed(true)}><PanelLeftClose size={18} aria-hidden="true"/></button>
      </div>
      <button className="sidebar-new" onClick={props.onNewSession}><Plus size={17} aria-hidden="true"/>{tr("开启新对话", "New chat")}</button>
      <nav className="sidebar-navigation" aria-label={tr("工作区", "Workspace")}>
        <div role="tablist" aria-label={tr("工作区页面", "Workspace pages")} aria-orientation="vertical">
          {workflowSteps.map(({id, step, label}) => {
            const selected = currentTab === id;
            const done = !!props.stepDone?.[id];
            return <button key={id} role="tab" id={`nav-${id}`}
              aria-selected={selected}
              data-done={done || undefined}
              aria-description={props.counts[id] === undefined ? undefined : (isEnglish ? `${props.counts[id]} tracks` : `${props.counts[id]} 首`)}
              aria-controls={selected ? `view-${id}` : undefined}
              onClick={() => { props.onNavigate(id); closeMobile(); }}
              onKeyDown={event => focusNavByOffset(id, event.key, event)}>
              <span className="step-badge" aria-hidden="true">
                {done && !selected ? <Check size={12}/> : step}
              </span>
              <span>{label}</span>
              {props.counts[id] !== undefined && <small aria-hidden="true" data-count={props.counts[id]}/>}
            </button>;
          })}
          <span className="sidebar-nav-divider" aria-hidden="true"/>
          <button role="tab" id="nav-saved"
            aria-selected={playlistsActive}
            aria-controls={playlistsActive ? 'view-saved' : undefined}
            onClick={() => { props.onNavigate('saved'); closeMobile(); }}
            onKeyDown={event => focusNavByOffset('saved', event.key, event)}>
            <Disc3 size={17} aria-hidden="true"/><span>{tr("已存歌单", "Saved playlists")}</span>
          </button>
          <button role="tab" id="nav-recipes" aria-selected={recipesActive}
            aria-controls={recipesActive ? 'view-saved' : undefined}
            onKeyDown={event => focusNavByOffset('recipes', event.key, event)}
            onClick={()=>{props.onOpenRecipes();closeMobile();}}>
            <BookMarked size={17} aria-hidden="true"/><span>{tr("已存配方", "Saved recipes")}</span>
          </button>
        </div>
      </nav>
      <div className="sidebar-history"><SessionHistory {...props}
        onSelectSession={id => { props.onSelectSession(id); closeMobile(); }}/></div>
      <footer className="sidebar-footer">
        <button title={account} className="account-status" onClick={props.onAccount || props.onSettings} aria-label={(isEnglish ? `Account · ${account}` : `账号：${account}`)}>
          <CircleUserRound size={20} aria-hidden="true"/><span>{account}</span>
        </button>
        <BackgroundQueue/>
        <button className="v3-icon-button" aria-label={tr("设置", "Settings")} title={tr("设置", "Settings")} onClick={props.onSettings}>
          <Settings2 size={16} aria-hidden="true"/>
        </button>
        <ThemeToggle {...props}/>
      </footer>
    </aside>
  </>;
}
