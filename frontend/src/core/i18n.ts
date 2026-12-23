export type Locale = 'zh-CN' | 'en';
const preferenceKey = 'tuneseek.locale';

export function resolveLocale(preference: string | null, browserLanguage: string): Locale {
  if (preference === 'en' || preference === 'zh-CN') return preference;
  return /^zh(?:-|$)/i.test(browserLanguage) ? 'zh-CN' : 'en';
}

function readLocale(): Locale {
  if (typeof window === 'undefined') return 'zh-CN';
  let saved = null;
  try { saved = window.localStorage.getItem(preferenceKey); } catch { /* Storage is optional. */ }
  // A URL override keeps the switch usable even if the browser blocks storage.
  const override = new URLSearchParams(window.location.search).get('lang');
  return resolveLocale(override || saved, window.navigator.language);
}

export const locale = readLocale();
export const isEnglish = locale === 'en';
export const tr = (zh: string, en: string): string => isEnglish ? en : zh;

export function switchLanguage(): void {
  const next = isEnglish ? 'zh-CN' : 'en';
  const url = new URL(window.location.href);
  try {
    window.localStorage.setItem(preferenceKey, next);
    url.searchParams.delete('lang');
  } catch {
    url.searchParams.set('lang', next);
  }
  // Reload all module-level labels and reconnect events in the new language.
  window.location.replace(url.href);
}

// Drafts saved by either version remain drafts after a language switch.
const draftNames = new Set([
  '', '新对话', '新的整理', '我的整理', '新整理', '新会话', '当前歌单整理',
  'New chat', 'New selection', 'My selection', 'New session', 'Current playlist',
]);
export const isDraftName = (name: string) => draftNames.has(name);
