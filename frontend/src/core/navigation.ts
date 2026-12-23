import {isEnglish, tr} from './i18n';
export const TAB_LABELS = {
  scope: tr('选择歌曲', "Select tracks"),
  taste: tr('筛选条件', "Filters"),
  results: tr('筛选结果', "Results"),
  saved: tr('已存歌单', "Saved playlists"),
  library: tr('曲库', "Library"),
  home: tr('首页', "Home"),
  settings: tr('设置', "Settings"),
  daily: tr('每日推荐', "Daily Picks"),
} as const;

export type Page = keyof typeof TAB_LABELS;
export type WorkspaceTab = Exclude<Page, 'home' | 'settings' | 'daily'>;

export function isWorkspaceTab(page: Page | undefined): page is WorkspaceTab {
  return !!page && page !== 'home' && page !== 'settings' && page !== 'daily';
}

const aliases: Partial<Record<string, Page>> = {
  references: 'taste', conditions: 'taste', progress: 'results', confirm: 'results', detail: 'saved',
};

export function navigationPage(id: unknown): Page | undefined {
  if (typeof id !== 'string') return undefined;
  if (Object.hasOwn(TAB_LABELS, id)) return id as Page;
  return Object.hasOwn(aliases, id) ? aliases[id] : undefined;
}

export const openPageLabel = (page: Page) => (isEnglish ? `Open ${TAB_LABELS[page]}` : `打开「${TAB_LABELS[page]}」`);

// Match the original inline text in saved messages, but label its button by destination.
export function entityLabel(entity: {entity_id: string; label: string}): string {
  const page = navigationPage(entity.entity_id);
  return page ? openPageLabel(page) : entity.label;
}
