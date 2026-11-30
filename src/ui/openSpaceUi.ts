/**
 * The parks and the paper lanes on the page (issue #55): their two switches among the layer chips, the lazy load the first time each is turned on,
 * the legend lines, and the plain notes when a file or a shader fails. The rules and the drawing are in `scene/openSpaceData.ts`,
 * `scene/openSpace.ts` and `scene/openSpaceOverlay.ts`; this file only moves state between the store and the scene.
 */

import type { GridIdentity } from '../scene/gridSchema';
import type { MapScene } from '../scene/mapScene';
import { loadPaperLanes, loadParks } from '../scene/openSpaceData';
import type { LayerChip } from './chrome';
import type { Controls } from './controls';
import { el } from './dom';
import { paperLanesNote, parksNote } from './mapNotes';
import type { AppState, AppStore, LazyLayerStatus, OpenSpaceState } from './state';

/** The two chips, after the others in the layer grid. Short labels like the others (`chrome.ts` `LAYER_CHIPS`), full names for the screen reader. */
export const OPEN_SPACE_CHIPS: readonly LayerChip[] = [
  { key: 'parks', id: 'layer-parks', label: 'Parks', name: 'Parks' },
  { key: 'paperLanes', id: 'layer-paper-lanes', label: 'Lanes', name: 'Paper lanes' },
];

/** A layer is read the first time its switch is on, and only then. */
export const shouldLoad = (on: boolean, status: LazyLayerStatus): boolean => on && status === 'idle';

const one = (reason: unknown): string => (reason instanceof Error ? reason.message : String(reason));

/** The open-space state with one layer's status changed. */
export const withStatus = (s: OpenSpaceState, kind: 'parks' | 'paperLanes', status: LazyLayerStatus): OpenSpaceState => ({ ...s, [kind]: status });

/** The open-space state after a layer failed: its status, and its plain-words note added once. */
export function withFailure(s: OpenSpaceState, kind: 'parks' | 'paperLanes', reason: string): OpenSpaceState {
  const note = kind === 'parks' ? parksNote(reason) : paperLanesNote(reason);
  return { ...s, [kind]: 'failed', notes: s.notes.includes(note) ? s.notes : [...s.notes, note] };
}

/**
 * A shader of these layers failed to compile on this device. A failed tint (`fill`) only drops the park tint (the outlines stay) and says so; a failed
 * ribbon shader hides both layers, turns their switches off with the reason and says so.
 */
export function openSpaceShaderFailed(store: AppStore, controls: Controls, what: 'fill' | 'ribbons', reason: string): void {
  const reasonText = `its shader did not compile on this device: ${reason}`;
  if (what === 'fill') {
    const note = `The park tint could not be drawn (${reasonText}). The park outlines are not affected.`;
    const s = store.get().openSpace;
    if (!s.notes.includes(note)) store.set({ openSpace: { ...s, notes: [...s.notes, note] } });
    return;
  }
  let open = store.get().openSpace;
  for (const kind of ['parks', 'paperLanes'] as const) {
    open = withFailure(open, kind, reasonText);
    controls.failLayer(kind, reasonText);
  }
  store.set({ openSpace: open, layers: { ...store.get().layers, parks: false, paperLanes: false } });
}

/** One legend line: a run of swatches then text (`parts`: a swatch class, or a text), and whether it is the small-print note. */
export interface KeyLine {
  parts: readonly { swatch?: 'park' | 'street' | 'alley' | 'pedestrian'; text?: string }[];
  note?: boolean;
}

/** The legend lines for the two layers while they are shown: what the colours mean and, for the lanes, the limits in plain words. Pure. */
export function openSpaceKeyLines(s: Pick<AppState, 'layers' | 'openSpace'>): KeyLine[] {
  const out: KeyLine[] = [];
  const o = s.openSpace;
  if (s.layers.parks) {
    if (o.parks === 'ready') out.push({ parts: [{ swatch: 'park' }, { text: ' park boundary, from the City of Duluth' }] });
    else if (o.parks === 'loading') out.push({ parts: [{ text: 'Parks: loading…' }] });
  }
  if (s.layers.paperLanes) {
    if (o.paperLanes === 'loading') out.push({ parts: [{ text: 'Paper lanes: loading…' }] });
    else if (o.paperLanes === 'ready') {
      out.push({
        parts: [
          { swatch: 'street' },
          { text: ' street ' },
          { swatch: 'alley' },
          { text: ' alley ' },
          { swatch: 'pedestrian' },
          { text: ` walk: paper lanes${o.laneCount === null ? '' : ` (${o.laneCount})`}` },
        ],
      });
      if (o.laneNote) out.push({ parts: [{ text: o.laneNote }], note: true });
    }
  }
  return out;
}

/** The legend lines as DOM, for `legend.ts`. */
export function openSpaceKeys(s: Pick<AppState, 'layers' | 'openSpace'>): HTMLElement[] {
  return openSpaceKeyLines(s).map((line) =>
    el(
      'div',
      { class: line.note ? 'key-item wide open-space-note' : 'key-item wide' },
      ...line.parts.map((p) => (p.swatch ? el('span', { class: p.swatch === 'park' ? 'swatch swatch-park' : `swatch swatch-lane swatch-lane-${p.swatch}`, 'aria-hidden': 'true' }) : (p.text ?? ''))),
    ),
  );
}

export interface OpenSpaceDeps {
  store: AppStore;
  scene: MapScene;
  /** The inner grid the baked files must have been cut for. */
  grid: GridIdentity;
  controls: Controls;
}

/**
 * Keep the scene in step with the two switches. Nothing is fetched until a switch is turned on; a failed read or draw turns that switch off with a
 * plain note (`mapNotes.ts`) and leaves the rest of the map alone.
 */
export function bindOpenSpace(deps: OpenSpaceDeps): void {
  const { store, scene, grid, controls } = deps;

  const fail = (kind: 'parks' | 'paperLanes', reason: string) => {
    store.set({ openSpace: withFailure(store.get().openSpace, kind, reason), layers: { ...store.get().layers, [kind]: false } });
    controls.failLayer(kind, reason);
  };

  const loadParksOnce = async () => {
    store.set({ openSpace: withStatus(store.get().openSpace, 'parks', 'loading') });
    try {
      const data = await loadParks(grid);
      const made = scene.setParks(data);
      // eslint-disable-next-line no-console -- dev-only layer report, behind import.meta.env.DEV
      if (import.meta.env.DEV && made) console.info('parks', made);
      store.set({ openSpace: withStatus(store.get().openSpace, 'parks', 'ready') });
      scene.setParksVisible(store.get().layers.parks);
    } catch (err) {
      console.warn(`The parks could not be added (${one(err)}).`);
      fail('parks', one(err));
    }
  };

  const loadLanesOnce = async () => {
    store.set({ openSpace: withStatus(store.get().openSpace, 'paperLanes', 'loading') });
    try {
      const data = await loadPaperLanes(grid);
      const made = scene.setPaperLanes(data);
      // eslint-disable-next-line no-console -- dev-only layer report, behind import.meta.env.DEV
      if (import.meta.env.DEV && made) console.info('paper lanes', made);
      store.set({ openSpace: { ...withStatus(store.get().openSpace, 'paperLanes', 'ready'), laneNote: data.note, laneCount: data.lanes.length } });
      scene.setPaperLanesVisible(store.get().layers.paperLanes);
    } catch (err) {
      console.warn(`The paper lanes could not be added (${one(err)}).`);
      fail('paperLanes', one(err));
    }
  };

  const sync = (s: AppState) => {
    scene.setParksVisible(s.layers.parks && s.openSpace.parks === 'ready');
    scene.setPaperLanesVisible(s.layers.paperLanes && s.openSpace.paperLanes === 'ready');
  };

  store.subscribe((n, p) => {
    if (n.layers.parks !== p.layers.parks || n.openSpace.parks !== p.openSpace.parks) {
      if (shouldLoad(n.layers.parks, n.openSpace.parks)) void loadParksOnce();
      else scene.setParksVisible(n.layers.parks && n.openSpace.parks === 'ready');
    }
    if (n.layers.paperLanes !== p.layers.paperLanes || n.openSpace.paperLanes !== p.openSpace.paperLanes) {
      if (shouldLoad(n.layers.paperLanes, n.openSpace.paperLanes)) void loadLanesOnce();
      else scene.setPaperLanesVisible(n.layers.paperLanes && n.openSpace.paperLanes === 'ready');
    }
  });
  sync(store.get());
}
