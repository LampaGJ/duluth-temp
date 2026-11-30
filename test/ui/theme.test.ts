import { afterEach, describe, expect, it, vi } from 'vitest';
import { THEME_DEFAULT, THEME_KEY, loadTheme, parseTheme, saveTheme } from '../../src/ui/theme';

describe('theme', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to light', () => {
    expect(THEME_DEFAULT).toBe('light');
    expect(parseTheme(null)).toBe('light');
    expect(parseTheme('purple')).toBe('light');
    expect(parseTheme(42)).toBe('light');
  });

  it('keeps a valid stored choice', () => {
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme('light')).toBe('light');
  });

  it('loads and saves under its own key', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    expect(loadTheme()).toBe('light');
    saveTheme('dark');
    expect(store.get(THEME_KEY)).toBe('dark');
    expect(THEME_KEY).toBe('duluth-temp:theme');
    expect(loadTheme()).toBe('dark');
  });

  it('falls back when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('private');
      },
      setItem: () => {
        throw new Error('private');
      },
    });
    expect(loadTheme()).toBe('light');
    expect(() => saveTheme('dark')).not.toThrow();
  });
});
