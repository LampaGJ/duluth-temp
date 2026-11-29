import type { Station } from '../contract';
import { byId, clear, el } from './dom';
import { icon, type IconName } from './icons';
import type { AppState, AppStore } from './state';
import { placePhrase } from '../scene/hoods';
import { lowHighCard, statusLine, type CardHalf } from './chrome';

/**
 * The sheet's status line, the LOW / HIGH card in the top bar, and the notice strip under the top bar.
 * Readings refresh by themselves (see `tick` in main.ts); there is no refresh control.
 * `pick` is called with the station behind a card half when it is pressed.
 */
export function bindTitle(store: AppStore, pick: (station: Station) => void): void {
  const summary = byId('summary');
  const notice = byId('notice');
  const halves = {
    low: { button: byId<HTMLButtonElement>('lohi-low'), value: byId('lohi-low-val'), place: byId('lohi-low-place'), fallback: 'Show coldest reading on the map' },
    high: { button: byId<HTMLButtonElement>('lohi-high'), value: byId('lohi-high-val'), place: byId('lohi-high-place'), fallback: 'Show warmest reading on the map' },
  };
  const keys: { low: string | null; high: string | null } = { low: null, high: null };

  /** Writes a line into `target`, with a leading icon for the loading and failure states. */
  const say = (target: HTMLElement, text: string, iconName?: IconName, iconClass?: string) => {
    clear(target);
    if (iconName) target.append(icon(iconName, iconClass));
    target.append(el('span', null, text));
    target.title = text;
  };

  for (const which of ['low', 'high'] as const) {
    halves[which].button.addEventListener('click', () => {
      const st = store.get().snapshot?.stations.find((s) => s.key === keys[which]);
      if (st) pick(st);
    });
  }

  const paintHalf = (which: 'low' | 'high', half: CardHalf | null, placeholder: string, waiting: string) => {
    const h = halves[which];
    keys[which] = half?.key ?? null;
    h.value.textContent = half ? half.value : placeholder;
    h.place.textContent = half ? half.place : waiting;
    h.place.title = half ? half.place : '';
    h.button.disabled = !half;
    h.button.setAttribute('aria-label', half ? half.label : `${h.fallback}: ${waiting}`);
  };

  const render = (s: AppState) => {
    const snap = s.snapshot;
    if (!snap) {
      if (s.loading) say(summary, 'Reading stations…', 'progress_activity', 'spin');
      else say(summary, 'No readings yet. The first update failed; the page tries again every 5 minutes.', 'cloud_off');
    } else if (snap.sources.length > 0 && snap.sources.every((src) => src.status === 'error')) {
      say(summary, 'Every source failed, so there are no readings to show. Sources lists each error.', 'cloud_off');
    } else {
      say(summary, statusLine(snap));
    }

    const card = lowHighCard(snap, s.unit, s.loading, (st) => placePhrase(st, s.hoodsData));
    const waiting = card.state === 'loading' ? 'Reading stations…' : 'no reading';
    const placeholder = card.state === 'loading' ? '··' : '–';
    paintHalf('low', card.low, placeholder, waiting);
    paintHalf('high', card.high, placeholder, waiting);

    const notes: string[] = [];
    if (s.refreshError) notes.push(s.refreshError);
    if (s.unplaced.length > 0) {
      const n = s.unplaced.length;
      notes.push(`${n} station${n === 1 ? '' : 's'} ${n === 1 ? 'is' : 'are'} outside the terrain and listed only in the table.`);
    }
    notice.textContent = notes.join(' ');
    notice.hidden = notes.length === 0;
  };

  render(store.get());
  store.subscribe((next, prev) => {
    if (
      next.snapshot !== prev.snapshot ||
      next.loading !== prev.loading ||
      next.refreshError !== prev.refreshError ||
      next.unit !== prev.unit ||
      next.unplaced !== prev.unplaced ||
      next.hoodsData !== prev.hoodsData
    ) {
      render(next);
    }
  });
}
