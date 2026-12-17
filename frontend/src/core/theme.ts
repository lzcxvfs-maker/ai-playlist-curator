export type Theme = 'dark' | 'light' | 'system';

const storageKey = 'color-scheme';
const themeEvent = 'shiyin-theme-change';
let activeTheme: Theme | undefined;

function normalizeTheme(value: string | null): Theme {
  return value === 'light' || value === 'system' ? value : 'dark';
}

function applyTheme(theme: Theme): void {
  activeTheme = theme;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.append(meta);
  }
  meta.content = theme === 'system' ? 'light dark' : theme;
  const resolved = theme === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : theme;
  document.documentElement.dataset.theme = resolved;
}

export function getTheme(): Theme {
  if (activeTheme) return activeTheme;
  try { return normalizeTheme(localStorage.getItem(storageKey)); }
  catch { return 'dark'; }
}

export function getResolvedScheme(): 'dark' | 'light' {
  const theme = getTheme();
  return theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
}

export function setTheme(theme: Theme): void {
  applyTheme(theme);
  try { localStorage.setItem(storageKey, theme); }
  catch { /* The appearance still applies when storage is unavailable. */ }
  window.dispatchEvent(new CustomEvent<Theme>(themeEvent, { detail: theme }));
}

export function toggleQuickTheme(): Theme {
  const theme = getResolvedScheme() === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  return theme;
}

export function subscribeThemeStorage(onChange: (theme: Theme) => void): () => void {
  const sync = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return;
    const theme = normalizeTheme(event.newValue);
    applyTheme(theme);
    onChange(theme);
  };
  const local = () => onChange(getTheme());
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const system = () => { if (getTheme() === 'system') { applyTheme('system'); onChange('system'); } };
  applyTheme(getTheme());
  window.addEventListener('storage', sync);
  window.addEventListener(themeEvent, local);
  media.addEventListener('change', system);
  return () => {
    window.removeEventListener('storage', sync);
    window.removeEventListener(themeEvent, local);
    media.removeEventListener('change', system);
  };
}
