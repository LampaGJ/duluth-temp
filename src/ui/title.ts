import { byId, clear, el } from './dom';
import { icon, type IconName } from './icons';
import { formatClock } from './format';
import type { AppState, AppStore } from './state';
import { compactLine, titleLine } from './summary';

/**
 * The header bar's live line and refresh button, plus the drawer's summary sentence,
 * update time and the notice strip under the bar.
 */
export function bindTitle(store: AppStore, onRefresh: () => void): void {
  const compact = byId('summary-compact');
  const summary = byId('summary');
  const updated = byId('updated');
  const notice = byId('notice');
  const button = byId<HTMLButtonElement>('refresh');
  /** Writes a line into `target`, with a leading icon for the loading and failure states. */
  const say = (target: HTMLElement, text: string, iconName?: IconName, iconClass?: string) => {
    clear(target);
    if (iconName) target.append(icon(iconName, iconClass));
    target.append(el('span', null, text));
    target.title = text;
  };
  button.addEventListener('click', onRefresh);

  const render = (s: AppState) => {
    const snap = s.snapshot;
    if (!snap) {
      if (s.loading) {
        say(compact, 'Reading stations…', 'progress_activity', 'spin');
        say(summary, 'Reading stations…', 'progress_activity', 'spin');
      } else {
        say(compact, compactLine(null, s.unit), 'cloud_off');
        say(summary, 'No readings yet. The first update failed; try Refresh.', 'cloud_off');
      }
    } else if (snap.sources.length > 0 && snap.sources.every((src) => src.status === 'error')) {
      say(compact, 'Every source failed', 'cloud_off');
      say(summary, 'Every source failed, so there are no readings to show. The Sources section lists each error.', 'cloud_off');
    } else {
      say(compact, compactLine(snap, s.unit));
      say(summary, titleLine(snap, s.unit));
    }
    // The bar line is truncated with an ellipsis, so its tooltip carries the full sentence.
    if (snap) compact.title = summary.title;
    updated.textContent = snap ? `Updated ${formatClock(snap.generatedAt, true)}` : '';

    const notes: string[] = [];
    if (s.refreshError) notes.push(s.refreshError);
    if (s.unplaced.length > 0) {
      const n = s.unplaced.length;
      notes.push(`${n} station${n === 1 ? '' : 's'} ${n === 1 ? 'is' : 'are'} outside the terrain and listed only in the table.`);
    }
    notice.textContent = notes.join(' ');
    notice.hidden = notes.length === 0;

    button.disabled = s.loading;
    button.querySelector('.icon')?.classList.toggle('spin', s.loading);
  };

  render(store.get());
  store.subscribe((next, prev) => {
    if (
      next.snapshot !== prev.snapshot ||
      next.loading !== prev.loading ||
      next.refreshError !== prev.refreshError ||
      next.unit !== prev.unit ||
      next.unplaced !== prev.unplaced
    ) {
      render(next);
    }
  });
}
