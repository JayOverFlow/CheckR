import { describe, expect, it } from 'vitest';
import indexHtmlRaw from '../index.html?raw';
import {
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import { createCheckRService } from '../src/service/index.ts';
import {
  applyTheme,
  initAppTheme,
  readStoredTheme,
  resolveTheme,
  setAppTheme,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  writeStoredTheme,
  type ThemeTarget,
} from '../src/ui/theme.ts';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    snapshot() {
      return Object.fromEntries(data.entries());
    },
  };
}

function createTargetStub() {
  const attrs = new Map<string, string>();
  const metaAttrs = new Map<string, string>();
  const style: { colorScheme?: string } = {};

  const target: ThemeTarget = {
    root: {
      setAttribute(name, value) {
        attrs.set(name, value);
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      style,
    },
    themeColorMeta: {
      setAttribute(name, value) {
        metaAttrs.set(name, value);
      },
    },
  };

  return { target, attrs, metaAttrs, style };
}

describe('theme controller', () => {
  it('exposes Light, Dark, and Pink options with Light first', () => {
    expect(THEME_OPTIONS.map((opt) => opt.id)).toEqual(['light', 'dark', 'pink']);
    expect(THEME_OPTIONS.map((opt) => opt.label)).toEqual(['Light', 'Dark', 'Pink']);
  });

  it('defaults to light when value is empty or invalid', () => {
    expect(resolveTheme(null)).toBe('light');
    expect(resolveTheme(undefined)).toBe('light');
    expect(resolveTheme('')).toBe('light');
    expect(resolveTheme('sepia')).toBe('light');
    expect(resolveTheme(123)).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme('pink')).toBe('pink');
    expect(resolveTheme('light')).toBe('light');
  });

  it('reads stored theme from localStorage and falls back to light on missing, invalid, or throwing storage', () => {
    expect(readStoredTheme(createMemoryStorage())).toBe('light');
    expect(
      readStoredTheme(createMemoryStorage({ [THEME_STORAGE_KEY]: 'invalid' })),
    ).toBe('light');
    expect(
      readStoredTheme(createMemoryStorage({ [THEME_STORAGE_KEY]: 'dark' })),
    ).toBe('dark');
    expect(
      readStoredTheme(createMemoryStorage({ [THEME_STORAGE_KEY]: 'pink' })),
    ).toBe('pink');
    expect(
      readStoredTheme({
        getItem() {
          throw new Error('SecurityError');
        },
      }),
    ).toBe('light');
  });

  it('writes theme to localStorage and handles storage write failures safely', () => {
    const storage = createMemoryStorage();
    expect(writeStoredTheme('dark', storage)).toBe(true);
    expect(storage.snapshot()).toEqual({ [THEME_STORAGE_KEY]: 'dark' });

    expect(writeStoredTheme('pink', storage)).toBe(true);
    expect(storage.snapshot()).toEqual({ [THEME_STORAGE_KEY]: 'pink' });

    expect(writeStoredTheme('light', storage)).toBe(true);
    expect(storage.snapshot()).toEqual({ [THEME_STORAGE_KEY]: 'light' });

    expect(
      writeStoredTheme('dark', {
        setItem() {
          throw new Error('QuotaExceededError');
        },
      }),
    ).toBe(false);
  });

  it('applies data-theme, color-scheme, and theme-color meta attributes to target stub', () => {
    const { target, attrs, metaAttrs, style } = createTargetStub();

    applyTheme('dark', target);
    expect(attrs.get('data-theme')).toBe('dark');
    expect(style.colorScheme).toBe('dark');
    expect(metaAttrs.get('content')).toBe('#0D0E12');

    applyTheme('pink', target);
    expect(attrs.get('data-theme')).toBe('pink');
    expect(style.colorScheme).toBe('light');
    expect(metaAttrs.get('content')).toBe('#FDF4F7');

    applyTheme('light', target);
    expect(attrs.get('data-theme')).toBe('light');
    expect(style.colorScheme).toBe('light');
    expect(metaAttrs.get('content')).toBe('#F2F2F7');
  });

  it('initializes and switches themes while persisting in localStorage', () => {
    const storage = createMemoryStorage();
    const { target, attrs, metaAttrs, style } = createTargetStub();

    expect(initAppTheme({ storage, target })).toBe('light');
    expect(attrs.get('data-theme')).toBe('light');
    expect(metaAttrs.get('content')).toBe('#F2F2F7');

    expect(setAppTheme('dark', { storage, target })).toBe('dark');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(attrs.get('data-theme')).toBe('dark');
    expect(style.colorScheme).toBe('dark');
    expect(metaAttrs.get('content')).toBe('#0D0E12');

    expect(initAppTheme({ storage, target })).toBe('dark');
    expect(attrs.get('data-theme')).toBe('dark');

    expect(setAppTheme('pink', { storage, target })).toBe('pink');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('pink');
    expect(attrs.get('data-theme')).toBe('pink');
    expect(style.colorScheme).toBe('light');
    expect(metaAttrs.get('content')).toBe('#FDF4F7');

    expect(initAppTheme({ storage, target })).toBe('pink');
    expect(attrs.get('data-theme')).toBe('pink');
  });

  it('keeps theme preference in localStorage and excludes it from AppSettings and JSON backups', async () => {
    const db: CheckRDatabase = createCheckRDatabase(
      `checkr-theme-test-${crypto.randomUUID()}`,
    );
    try {
      const service = createCheckRService(db);
      const storage = createMemoryStorage();
      const { target } = createTargetStub();

      setAppTheme('dark', { storage, target });
      const { json } = await service.exportJsonBackup();
      const parsed = JSON.parse(json) as {
        data: { settings?: Record<string, unknown> };
      };

      expect(parsed.data.settings).not.toHaveProperty('theme');
      expect(JSON.stringify(parsed)).not.toContain(THEME_STORAGE_KEY);

      await service.clearAllAppData();
      expect(readStoredTheme(storage)).toBe('dark');
    } finally {
      await db.delete();
    }
  });

  it('executes the index.html inline boot script synchronously without light flash', () => {
    const match = indexHtmlRaw.match(/<script>\s*([\s\S]*?)<\/script>/);
    expect(match?.[1]).toBeTruthy();
    const bootScript = match![1];

    const runBoot = (initial: Record<string, string>) => {
      const storage = createMemoryStorage(initial);
      const { target, attrs, metaAttrs, style } = createTargetStub();
      const execute = new Function('window', 'document', bootScript) as (
        window: { localStorage: typeof storage },
        document: {
          documentElement: ThemeTarget['root'];
          querySelector: (selector: string) => ThemeTarget['themeColorMeta'] | null;
        },
      ) => void;
      execute(
        { localStorage: storage },
        {
          documentElement: target.root,
          querySelector(selector: string) {
            return selector === 'meta[name="theme-color"]'
              ? target.themeColorMeta
              : null;
          },
        },
      );
      return { attrs, metaAttrs, style };
    };

    const darkRun = runBoot({ [THEME_STORAGE_KEY]: 'dark' });
    expect(darkRun.attrs.get('data-theme')).toBe('dark');
    expect(darkRun.style.colorScheme).toBe('dark');
    expect(darkRun.metaAttrs.get('content')).toBe('#0D0E12');

    const pinkRun = runBoot({ [THEME_STORAGE_KEY]: 'pink' });
    expect(pinkRun.attrs.get('data-theme')).toBe('pink');
    expect(pinkRun.style.colorScheme).toBe('light');
    expect(pinkRun.metaAttrs.get('content')).toBe('#FDF4F7');

    const fallbackRun = runBoot({ [THEME_STORAGE_KEY]: 'unknown' });
    expect(fallbackRun.attrs.get('data-theme')).toBe('light');
    expect(fallbackRun.style.colorScheme).toBe('light');
    expect(fallbackRun.metaAttrs.get('content')).toBe('#F2F2F7');
  });
});
