import { byId } from './dom';
import { sheetStep, type SheetAction, type SheetView } from './chrome';
import type { AppStore } from './state';

export interface Drawer {
  isOpen(): boolean;
  open(): void;
  close(): void;
  toggle(): void;
  /** Opens the sheet straight on one of its views (the readings table when the 3D map is unavailable). */
  show(view: Exclude<SheetView, 'closed'>): void;
  /** Escape key: steps back one view, or closes the sheet and returns focus to the menu button. False when it was closed. */
  closeFromEscape(): boolean;
}

/** Below this width the sheet is a bottom sheet and the detail card is a bottom sheet too. */
const NARROW = '(max-width: 719px)';

const VIEW_IDS = { settings: 'sheet-settings', table: 'sheet-table', sources: 'sheet-sources' } as const;

/**
 * The settings sheet: a bottom sheet on a phone, a card at the left on a wide screen. It has three views (settings, the
 * readings table, the sources) and the view lives here (`sheetStep`), not in the store. On narrow screens selecting a
 * station or point closes it so the detail sheet is visible, and while it is open the detail and location cards step aside
 * (style.css), so the sheets never overlap.
 */
export function bindDrawer(store: AppStore): Drawer {
  const toggleButton = byId<HTMLButtonElement>('menu-toggle');
  const panel = byId('drawer');
  const grab = byId<HTMLButtonElement>('sheet-grab');
  const views = { settings: byId(VIEW_IDS.settings), table: byId(VIEW_IDS.table), sources: byId(VIEW_IDS.sources) };
  const narrow = window.matchMedia(NARROW);
  let view: SheetView = 'closed';
  /** The button that opened a sub-view, so focus goes back to it. */
  let subOpener: HTMLElement | null = null;

  const isOpen = () => view !== 'closed';

  const go = (action: SheetAction) => {
    const prev = view;
    const next = sheetStep(view, action);
    if (next === prev) return;
    const hadFocus = panel.contains(document.activeElement);
    view = next;
    panel.hidden = next === 'closed';
    for (const [name, node] of Object.entries(views)) node.hidden = name !== next;
    toggleButton.setAttribute('aria-expanded', String(next !== 'closed'));
    toggleButton.setAttribute('aria-pressed', String(next !== 'closed'));
    panel.setAttribute('aria-label', next === 'table' ? 'Readings table' : next === 'sources' ? 'Sources' : 'Settings');
    if (next === 'closed') {
      if (hadFocus) toggleButton.focus();
      return;
    }
    panel.scrollTop = 0;
    if (next === 'settings') {
      if (prev !== 'closed' && subOpener) subOpener.focus();
      else panel.focus({ preventScroll: true });
    } else {
      views[next].querySelector<HTMLElement>('[data-sheet-back]')?.focus();
    }
  };

  toggleButton.addEventListener('click', () => go('toggle'));
  grab.addEventListener('click', () => go('toggle'));
  for (const b of panel.querySelectorAll<HTMLElement>('[data-sheet-back]')) b.addEventListener('click', () => go('back'));
  const openSub = (id: string, action: 'table' | 'sources') => {
    const b = byId(id);
    b.addEventListener('click', () => {
      subOpener = b;
      go(action);
    });
  };
  openSub('open-table', 'table');
  openSub('open-sources', 'sources');

  store.subscribe((n, p) => {
    if (n.selection !== p.selection && n.selection && narrow.matches && isOpen()) go('toggle');
  });

  return {
    isOpen,
    open: () => {
      if (!isOpen()) go('toggle');
    },
    close: () => {
      if (isOpen()) go('toggle');
    },
    toggle: () => go('toggle'),
    show(target) {
      if (!isOpen()) go('toggle');
      if (target !== 'settings') {
        subOpener = byId(target === 'table' ? 'open-table' : 'open-sources');
        go(target);
      }
    },
    closeFromEscape() {
      if (!isOpen()) return false;
      go('escape');
      if (!isOpen()) toggleButton.focus();
      return true;
    },
  };
}
