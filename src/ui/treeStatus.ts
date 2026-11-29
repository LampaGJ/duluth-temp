/**
 * One line on the page that says what happened to the tree cover: how many trees are drawn, or why there are none.
 * It lets a device we cannot test on tell us whether its trees loaded, drew, or failed.
 */

import type { AppStore, TreeState } from './state';

/** The status line: empty while loading, the count when drawn, the reason when it failed. */
export function treeStatusText(trees: TreeState): string {
  switch (trees.status) {
    case 'loading':
      return '';
    case 'ready':
      return `${trees.shown.toLocaleString('en-US')} ${trees.shown === 1 ? 'tree' : 'trees'} drawn`;
    case 'failed':
      return `Tree cover could not be loaded: ${trees.reason}`;
  }
}

/** Keep the element with id `trees-status` (when the page has one) in step with the state; hidden while it has no text. */
export function bindTreeStatus(store: AppStore): void {
  const el = document.getElementById('trees-status');
  if (!el) return;
  const paint = (trees: TreeState) => {
    const text = treeStatusText(trees);
    el.textContent = text;
    el.hidden = text === '';
  };
  paint(store.get().trees);
  store.subscribe((n, p) => {
    if (n.trees !== p.trees) paint(n.trees);
  });
}
