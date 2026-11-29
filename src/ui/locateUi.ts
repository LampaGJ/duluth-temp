/**
 * The "My location" button under the compass and the card that says where the person is and what the nearest reading
 * is. The words come from `locateText.ts`, the nearest rule from `locate.ts`; this file only draws them.
 */
import { placePhrase } from '../scene/hoods';
import { byId, clear, el } from './dom';
import { icon } from './icons';
import { nearestByCost, type LocationState, type Locator } from './locate';
import { cardContent, iosDeviceOf, platformOf, type CardContent } from './locateText';
import type { AppState, AppStore } from './state';

export interface LocateUiDeps {
  store: AppStore;
  locator: Locator;
  /** The map's terrain height in metres at a point (inner grid, then outer); null when unknown. */
  elevationAt(lon: number, lat: number): number | null;
  /** Select a station (opens its detail panel). */
  selectStation(key: string): void;
  /** The browser's user agent and touch points, which tell the card where the settings are; omitted means "other". */
  environment?: { userAgent: string; maxTouchPoints: number };
}

/** What the button shows and says for a state. */
export function buttonLook(state: LocationState): { pressed: boolean; label: string; title: string; icon: 'my_location' | 'my_location_fill' | 'location_searching'; mode: string } {
  switch (state.status) {
    case 'asking':
      return { pressed: true, label: 'Finding your position. Tap to cancel.', title: 'Finding your position…', icon: 'location_searching', mode: 'asking' };
    case 'tracking':
    case 'outside':
      return { pressed: true, label: 'Stop showing my location', title: 'Stop showing my location', icon: 'my_location_fill', mode: state.status };
    case 'denied':
    case 'unavailable':
      return { pressed: false, label: 'Show my location (it did not work; tap to try again)', title: 'My location (tap to try again)', icon: 'my_location', mode: 'problem' };
    case 'idle':
      return { pressed: false, label: 'Show my location', title: 'My location', icon: 'my_location', mode: 'idle' };
  }
}

/** The lines the card shows are quiet to screen readers when they only restate a changing accuracy or age. */
const isQuiet = (line: string) => line.startsWith('Position accurate') || line.startsWith('Last updated');

export function bindLocateUi(deps: LocateUiDeps): void {
  const { store, locator } = deps;
  const button = byId<HTMLButtonElement>('locate-toggle');
  const card = byId('locate-card');
  let structure = '';
  let lines: HTMLElement[] = [];
  let steps: HTMLElement[] = [];
  let detail: HTMLElement | null = null;
  let errorNote: HTMLElement | null = null;
  const env = deps.environment;
  const platform = env ? platformOf(env.userAgent, env.maxTouchPoints) : 'other';
  const device = env ? iosDeviceOf(env.userAgent, env.maxTouchPoints) : 'iPhone';

  button.addEventListener('click', () => locator.toggle());

  const renderButton = (state: LocationState) => {
    const look = buttonLook(state);
    button.setAttribute('aria-pressed', String(look.pressed));
    button.setAttribute('aria-label', look.label);
    button.title = look.title;
    button.dataset.mode = look.mode;
    clear(button);
    button.append(icon(look.icon, look.mode === 'asking' ? 'pulse' : undefined));
  };

  const contentFor = (s: AppState): CardContent | null => {
    const state = s.location;
    if (state.status === 'idle') return null;
    if (state.status !== 'tracking') return cardContent({ state, platform, device, unit: s.unit, now: s.now.getTime(), place: '', groundM: null, nearest: null });
    const at = { lon: state.lon, lat: state.lat };
    return cardContent({
      state,
      unit: s.unit,
      now: s.now.getTime(),
      place: placePhrase(at, s.hoodsData),
      groundM: deps.elevationAt(at.lon, at.lat),
      nearest: nearestByCost(at, s.snapshot?.stations ?? [], deps.elevationAt),
    });
  };

  const build = (content: CardContent) => {
    clear(card);
    const close = el('button', { type: 'button', class: 'close', 'aria-label': 'Stop showing my location', title: 'Stop showing my location' }, icon('close'));
    close.addEventListener('click', () => locator.stop());
    card.append(el('div', { class: 'detail-head' }, el('h2', { class: 'name' }, icon('my_location'), 'My location'), close));
    lines = content.lines.map((text) => el('p', { class: 'locate-line', 'aria-live': isQuiet(text) ? 'off' : null }, text));
    card.append(...lines);
    steps = content.steps.map((text) => el('li', {}, text));
    if (steps.length > 0) card.append(el('ol', { class: 'locate-steps' }, ...steps));
    if (content.stationKey !== null) {
      const key = content.stationKey;
      const show = el('button', { type: 'button', class: 'btn' }, icon('near_me'), 'Show station');
      show.addEventListener('click', () => deps.selectStation(key));
      card.append(el('p', { class: 'locate-actions' }, show));
    }
    detail = content.detail === null ? null : el('p', { class: 'locate-note muted' }, content.detail);
    if (detail) card.append(detail);
    // The browser's own words go in as a text node (`el` never parses HTML), so a message cannot add markup.
    errorNote = content.errorNote === null ? null : el('p', { class: 'locate-note locate-error-note muted' }, content.errorNote);
    if (errorNote) card.append(errorNote);
    card.append(el('p', { class: 'locate-note muted' }, content.privacy));
  };

  const renderCard = (s: AppState) => {
    const content = contentFor(s);
    card.hidden = content === null;
    card.dataset.tone = content?.tone ?? '';
    if (!content) {
      clear(card);
      structure = '';
      lines = [];
      steps = [];
      detail = null;
      errorNote = null;
      return;
    }
    const next = `${content.tone}|${content.lines.length}|${content.steps.length}|${content.detail === null ? 0 : 1}|${content.errorNote === null ? 0 : 1}|${content.stationKey ?? ''}|${content.lines.map(isQuiet).join()}`;
    if (next !== structure) {
      structure = next;
      build(content);
      return;
    }
    // Same shape: change only the text that moved, so a focused button keeps focus as the fixes arrive.
    content.lines.forEach((text, i) => {
      const node = lines[i];
      if (node && node.textContent !== text) node.textContent = text;
    });
    content.steps.forEach((text, i) => {
      const node = steps[i];
      if (node && node.textContent !== text) node.textContent = text;
    });
    if (detail && content.detail !== null && detail.textContent !== content.detail) detail.textContent = content.detail;
    if (errorNote && content.errorNote !== null && errorNote.textContent !== content.errorNote) errorNote.textContent = content.errorNote;
  };

  renderButton(store.get().location);
  renderCard(store.get());
  store.subscribe((n, p) => {
    if (n.location !== p.location) renderButton(n.location);
    if (n.location !== p.location || n.snapshot !== p.snapshot || n.unit !== p.unit || n.now !== p.now || n.hoodsData !== p.hoodsData) renderCard(n);
  });
}
