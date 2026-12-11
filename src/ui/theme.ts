export const THEME_STORAGE_KEY = 'checkr-theme';

export const THEME_OPTIONS = [
  { id: 'light', label: 'Light', colorScheme: 'light', themeColor: '#F2F2F7' },
  { id: 'dark', label: 'Dark', colorScheme: 'dark', themeColor: '#0D0E12' },
  { id: 'pink', label: 'Pink', colorScheme: 'light', themeColor: '#FDF4F7' },
] as const;

export type AppTheme = (typeof THEME_OPTIONS)[number]['id'];

export interface ThemeTarget {
  root?: {
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
    style?: { colorScheme?: string };
  } | null;
  themeColorMeta?: {
    setAttribute(name: string, value: string): void;
  } | null;
}

export interface ThemeOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  target?: ThemeTarget;
}

const THEME_BY_ID = new Map<string, (typeof THEME_OPTIONS)[number]>(
  THEME_OPTIONS.map((option) => [option.id, option]),
);

function getDefaultStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== 'undefined'
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function getDefaultTarget(): ThemeTarget {
  if (typeof document === 'undefined') {
    return {};
  }
  return {
    root: document.documentElement,
    themeColorMeta: document.querySelector('meta[name="theme-color"]'),
  };
}

/** Resolves an arbitrary stored or input value to a supported theme, defaulting to 'light'. */
export function resolveTheme(raw: unknown): AppTheme {
  return typeof raw === 'string' && THEME_BY_ID.has(raw)
    ? (raw as AppTheme)
    : 'light';
}

/** Reads the device-local theme preference from localStorage without throwing. */
export function readStoredTheme(
  storage: Pick<Storage, 'getItem'> | null | undefined = getDefaultStorage(),
): AppTheme {
  if (!storage) return 'light';
  try {
    return resolveTheme(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'light';
  }
}

/** Persists the selected theme in device-local localStorage without throwing. */
export function writeStoredTheme(
  theme: AppTheme,
  storage: Pick<Storage, 'setItem'> | null | undefined = getDefaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, resolveTheme(theme));
    return true;
  } catch {
    return false;
  }
}

/** Applies data-theme, color-scheme, and theme-color metadata to the target document. */
export function applyTheme(
  theme: AppTheme,
  target: ThemeTarget = getDefaultTarget(),
): AppTheme {
  const resolved = resolveTheme(theme);
  const meta = THEME_BY_ID.get(resolved)!;

  if (target.root) {
    target.root.setAttribute('data-theme', resolved);
    if (target.root.style) {
      target.root.style.colorScheme = meta.colorScheme;
    }
  }
  target.themeColorMeta?.setAttribute('content', meta.themeColor);
  return resolved;
}

/** Reads the stored theme and applies it to the document. */
export function initAppTheme(options: ThemeOptions = {}): AppTheme {
  const theme = readStoredTheme(options.storage);
  return applyTheme(theme, options.target);
}

/** Persists and immediately applies a new app theme. */
export function setAppTheme(
  theme: AppTheme,
  options: ThemeOptions = {},
): AppTheme {
  const resolved = resolveTheme(theme);
  writeStoredTheme(resolved, options.storage);
  return applyTheme(resolved, options.target);
}
