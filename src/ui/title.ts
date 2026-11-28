import { byId, clear, el } from './dom';
import { icon, type IconName } from './icons';
import { formatClock } from './format';
import type { AppState, AppStore } from './state';
import { titleLine } from './summary';

/** The title block: headline numbers, update time, refresh button and notices. */
export function bindTitle(store: AppStore, onRefresh: () => void): void {
  const summary = byId('summary');
  const updated = byId('updated');
  const notice = byId('notice');
  const button = byId<HTMLButtonElement>('refresh');
  const buttonLabel = byId('refresh-label');
  /** The summary line, with a leading icon for the loading and failure states. */
  const say = (text: string, iconName?: IconName, iconClass?: string) => {
    clear(summary);
    if (iconName) summary.append(icon(iconName, iconClass));
    summary.append(el('span', null, text));
  };
  button.addEventListener('click', onRefresh);

  const render = (s: AppState) => {
    const snap = s.snapshot;
    if (!snap) {
      if (s.loading) say('Reading stations…', 'progress_activity', 'spin');
      else say('No readings yet. The first update failed; try Refresh.', 'cloud_off');
    } else if (snap.sources.length > 0 && snap.sources.every((src) => src.status === 'error')) {
      say('Every source failed, so there are no readings to show. The Sources panel lists each error.', 'cloud_off');
    } else {
      say(titleLine(snap, s.unit));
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

    button.disabled = s.loading;
    buttonLabel.textContent = s.loading ? 'Refreshing…' : 'Refresh';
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
