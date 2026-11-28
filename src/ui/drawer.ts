import { byId, clear } from './dom';
import { icon } from './icons';
import type { AppStore } from './state';

export interface Drawer {
  isOpen(): boolean;
  open(): void;
  close(): void;
  toggle(): void;
  /** Escape key: closes the drawer and returns focus to the Menu button. Returns false when it was already closed. */
  closeFromEscape(): boolean;
}

/** Below this width the drawer spans the screen and the detail card is a bottom sheet. */
const NARROW = '(max-width: 719px)';

/**
 * The menu drawer under the menu button at the upper left. Whether it is open lives here (the `hidden` attribute
 * is the state), not in the store. On narrow screens selecting a station or point closes it
 * so the detail card is visible.
 */
export function bindDrawer(store: AppStore): Drawer {
  const toggleButton = byId<HTMLButtonElement>('menu-toggle');
  const panel = byId('drawer');
  const narrow = window.matchMedia(NARROW);

  const isOpen = () => !panel.hidden;

  const render = () => {
    const open = isOpen();
    toggleButton.setAttribute('aria-expanded', String(open));
    toggleButton.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    toggleButton.title = open ? 'Close menu' : 'Menu';
    clear(toggleButton);
    toggleButton.append(icon(open ? 'close' : 'menu'));
  };

  const open = () => {
    panel.hidden = false;
    render();
  };
  const close = () => {
    // Do not leave keyboard focus on an element that is about to be hidden.
    const hadFocus = panel.contains(document.activeElement);
    panel.hidden = true;
    render();
    if (hadFocus) toggleButton.focus();
  };
  const toggle = () => (isOpen() ? close() : open());

  toggleButton.addEventListener('click', toggle);
  render();

  store.subscribe((n, p) => {
    if (n.selection !== p.selection && n.selection && narrow.matches && isOpen()) close();
  });

  return {
    isOpen,
    open,
    close,
    toggle,
    closeFromEscape() {
      if (!isOpen()) return false;
      close();
      toggleButton.focus();
      return true;
    },
  };
}
