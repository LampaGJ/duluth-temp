import { EXTRA_LAYER_KEYS, loadExtraLines, type ExtraLayerKey } from '../scene/extraLineData';
import type { GridIdentity } from '../scene/gridSchema';
import type { MapScene } from '../scene/mapScene';
import { chipModel, type LayerChip } from './chrome';
import { makeChip } from './controls';
import { TRAIL_LEGEND } from '../scene/extraLineStyle';
import { byId, el } from './dom';
import { extraLineNote } from './mapNotes';
import type { AppState, AppStore } from './state';

/** The switches of the three extra line layers, appended to the layer chips of the sheet. */
export const EXTRA_CHIPS: Record<ExtraLayerKey, Pick<LayerChip, 'id' | 'label' | 'name'>> = {
  streets: { id: 'layer-streets', label: 'Streets', name: 'Streets' },
  ways: { id: 'layer-ways', label: 'Paths', name: 'Alleys and paths' },
  trails: { id: 'layer-trails', label: 'Trails', name: 'Trails' },
  streams: { id: 'layer-streams', label: 'Streams', name: 'Streams' },
};

/** The legend lines of the extra line layers: the trails by main use, with the colour each is drawn in, while the trails are shown. */
export function extraLineKeys(s: Pick<AppState, 'layers' | 'extraLines'>): HTMLElement[] {
  if (!s.layers.trails || s.extraLines.trails !== 'ready') return [];
  const row = el('div', { class: 'key-item wide trail-key' });
  for (const l of TRAIL_LEGEND) {
    const swatch = el('span', { class: 'swatch swatch-trail', 'aria-hidden': 'true' });
    swatch.style.background = l.css;
    row.append(swatch, l.label);
  }
  return [row];
}

export interface ExtraLinesBinding {
  /** The layers' shader did not compile on this device: every extra line layer is turned off, each with the reason. */
  failAll(reason: string): void;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * The switches and the lazy loading of the alleys and paths, the trails and the streams. Each layer is off at the start and its file is not
 * fetched until its switch is turned on for the first time. A layer that cannot be loaded or drawn switches itself off, disables its chip with the
 * plain reason, and leaves a note in the legend and the Sources list (`mapNotes`).
 */
export function bindExtraLines(opts: { store: AppStore; scene: MapScene; terrainMeta: GridIdentity }): ExtraLinesBinding {
  const { store, scene, terrainMeta } = opts;
  const grid = byId('layer-grid');
  const chips = new Map<ExtraLayerKey, { chip: LayerChip; box: HTMLInputElement; label: HTMLLabelElement }>();

  for (const key of EXTRA_LAYER_KEYS) {
    const chip: LayerChip = { key, ...EXTRA_CHIPS[key] };
    const made = makeChip(chip);
    made.box.checked = store.get().layers[key];
    made.box.addEventListener('change', () => store.set({ layers: { ...store.get().layers, [key]: made.box.checked } }));
    grid.append(made.label);
    chips.set(key, { chip, box: made.box, label: made.label });
  }

  const setStatus = (key: ExtraLayerKey, status: 'loading' | 'ready') => store.set({ extraLines: { ...store.get().extraLines, [key]: status } });

  const fail = (key: ExtraLayerKey, reason: string) => {
    const s = store.get();
    store.set({
      layers: { ...s.layers, [key]: false },
      extraLines: { ...s.extraLines, [key]: 'failed' },
      extraLineNotes: { ...s.extraLineNotes, [key]: extraLineNote(key, reason) },
    });
    const c = chips.get(key);
    if (!c) return;
    const m = chipModel(c.chip, false, reason);
    c.box.checked = false;
    c.box.disabled = true;
    c.box.setAttribute('aria-label', `${m.name} (did not load)`);
    c.box.setAttribute('aria-description', m.reason ?? '');
    c.label.title = m.reason ?? '';
    c.label.classList.add('is-disabled');
  };

  const load = (key: ExtraLayerKey) => {
    if (store.get().extraLines[key] !== 'idle') return;
    setStatus(key, 'loading');
    loadExtraLines(key, terrainMeta)
      .then((file) => {
        const made = scene.setExtraLines(key, file);
        // eslint-disable-next-line no-console -- dev-only layer report, behind import.meta.env.DEV
        if (import.meta.env.DEV && made) console.info(key, made);
        // A shader failure while it was drawing the first frame has already marked it failed: that stays.
        if (store.get().extraLines[key] === 'loading') setStatus(key, 'ready');
      })
      .catch((err: unknown) => {
        console.warn(`The ${EXTRA_CHIPS[key].name.toLowerCase()} could not be added (${errorText(err)}); showing the map without them.`);
        fail(key, errorText(err));
      });
  };

  store.subscribe((n, p) => {
    for (const key of EXTRA_LAYER_KEYS) {
      if (n.layers[key] === p.layers[key]) continue;
      scene.setExtraLinesVisible(key, n.layers[key]);
      if (n.layers[key]) load(key);
    }
  });

  return {
    failAll(reason) {
      for (const key of EXTRA_LAYER_KEYS) fail(key, `their shader did not compile on this device: ${reason}`);
    },
  };
}
