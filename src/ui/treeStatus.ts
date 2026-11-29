/**
 * One line on the page that says what happened to the tree cover: whether the forest texture is on, how many tree sprites
 * there are, or why a part is missing. It lets a device we cannot test on tell us whether its trees loaded, drew, or failed.
 */

import type { AppStore, ForestState, TreeState } from './state';

const count = (n: number): string => n.toLocaleString('en-US');

/**
 * The status line: empty while loading, the count when drawn, the reason when it failed. With `forest` (the canopy maps) the line
 * states both parts and stays empty until both have an answer; without it, the sprite part alone.
 */
export function treeStatusText(trees: TreeState, forest?: ForestState): string {
  if (trees.status === 'loading' || forest?.status === 'loading') return '';
  const failed = trees.status === 'failed' ? `Tree cover could not be loaded: ${trees.reason}` : null;
  if (!forest) return failed ?? (trees.status === 'ready' ? `${count(trees.shown)} ${trees.shown === 1 ? 'tree' : 'trees'} drawn` : '');
  if (forest.status === 'ready') {
    const sprites = trees.status === 'ready' ? `${count(trees.shown)} tree ${trees.shown === 1 ? 'sprite' : 'sprites'} near the camera` : failed;
    return `Forest texture on · ${sprites}`;
  }
  const sprites = trees.status === 'ready' ? `${count(trees.shown)} ${trees.shown === 1 ? 'tree' : 'trees'} drawn` : failed;
  return `Forest texture unavailable: ${forest.reason} · ${sprites}`;
}

/** Keep the element with id `trees-status` (when the page has one) in step with the state; hidden while it has no text. */
export function bindTreeStatus(store: AppStore): void {
  const el = document.getElementById('trees-status');
  if (!el) return;
  const paint = (trees: TreeState, forest: ForestState) => {
    const text = treeStatusText(trees, forest);
    el.textContent = text;
    el.hidden = text === '';
  };
  paint(store.get().trees, store.get().forest);
  store.subscribe((n, p) => {
    if (n.trees !== p.trees || n.forest !== p.forest) paint(n.trees, n.forest);
  });
}
