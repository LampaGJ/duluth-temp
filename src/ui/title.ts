import { byId, clear, el } from './dom';
import { icon, type IconName } from './icons';
import { formatClock } from './format';
import type { AppState, AppStore } from './state';
import { placePhrase } from '../scene/hoods';
import { titleLine } from './summary';

/**
 * The drawer's summary sentence and update time, and the notice strip at the top of the page.
 * Readings refresh by themselves (see `tick` in main.ts); there is no refresh control.
 */
export function bindTitle(store: AppStore): void {
  const summary = byId('summary');
  const updated = byId('updated');
  const notice = byId('notice');
  /** Writes a line into `target`, with a leading icon for the loading and failure states. */
  const say = (target: HTMLElement, text: string, iconName?: IconName, iconClass?: string) => {
    clear(target);
    if (iconName) target.append(icon(iconName, iconClass));
    target.append(el('span', null, text));
    target.title = text;
  };

  const render = (s: AppState) => {
    const snap = s.snapshot;
    if (!snap) {
      if (s.loading) {
        say(summary, 'Reading stations…', 'progress_activity', 'spin');
      } else {
        say(summary, 'No readings yet. The first update failed; the page tries again every 5 minutes.', 'cloud_off');
      }
    } else if (snap.sources.length > 0 && snap.sources.every((src) => src.status === 'error')) {
      say(summary, 'Every source failed, so there are no readings to show. The Sources section lists each error.', 'cloud_off');
    } else {
      say(summary, titleLine(snap, s.unit, (st) => placePhrase(st, s.hoodsData)));
    }
    updated.textContent = snap ? `Updated ${formatClock(snap.generatedAt, true)}` : '';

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
