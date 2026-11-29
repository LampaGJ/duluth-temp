/**
 * The page's colour theme, light or dark. Light is the default. The choice is remembered between visits.
 * index.html sets `data-theme` on the root element before first paint from the same key; keep the two in step.
 */
import { z } from 'zod';

export type Theme = 'light' | 'dark';
export const THEME_DEFAULT: Theme = 'light';
export const THEME_KEY = 'duluth-temp:theme';

/**
 * @displayName Stored colour theme
 * @strategicPurpose Keep the reader's chosen theme between visits without trusting what the browser stored.
 * @tacticalObjective Parse the localStorage string into 'light' or 'dark', or the default.
 */
const StoredTheme = z.enum(['light', 'dark']).catch(THEME_DEFAULT);

export function parseTheme(raw: unknown): Theme {
  return StoredTheme.parse(raw);
}

export function loadTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return THEME_DEFAULT;
  }
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* private mode: the choice just is not remembered */
  }
}

/** Puts the theme on the root element, where the CSS tokens switch on it. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = theme;
}
