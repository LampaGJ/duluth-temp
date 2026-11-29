import { byId } from './dom';
import { EXAGGERATION_MAX, EXAGGERATION_MIN, EXAGGERATION_STEP, parseExaggeration, saveExaggeration } from './exaggeration';
import type { Unit } from './format';
import { saveUnit, type AppStore, type Layers } from './state';

/** Binds the drawer's controls (the unit switch in the drawer header, the layer switches and vertical exaggeration in the controls section) to the store. */
export function bindControls(store: AppStore): void {
  const unitButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-unit]'));
  const syncUnit = (unit: Unit) => {
    for (const b of unitButtons) b.setAttribute('aria-pressed', String(b.dataset.unit === unit));
  };
  for (const b of unitButtons) {
    b.addEventListener('click', () => {
      const unit: Unit = b.dataset.unit === 'C' ? 'C' : 'F';
      saveUnit(unit);
      store.set({ unit });
    });
  }
  syncUnit(store.get().unit);
  store.subscribe((n, p) => {
    if (n.unit !== p.unit) syncUnit(n.unit);
  });

  const layerBox = (id: string, key: keyof Layers) => {
    const box = byId<HTMLInputElement>(id);
    box.checked = store.get().layers[key];
    box.addEventListener('change', () => store.set({ layers: { ...store.get().layers, [key]: box.checked } }));
  };
  layerBox('layer-agency', 'agency');
  layerBox('layer-citizen', 'citizen');
  layerBox('layer-water', 'water');
  layerBox('layer-model', 'model');
  layerBox('layer-photo', 'photo');
  layerBox('layer-trees', 'trees');
  layerBox('layer-hoods', 'hoods');
  layerBox('layer-lines', 'lines');
  layerBox('layer-buildings', 'buildings');

  const range = byId<HTMLInputElement>('exaggeration');
  const out = byId('exaggeration-value');
  const showExaggeration = (v: number) => {
    out.textContent = `${v}×`;
  };
  // The limits come from one place, so the markup cannot drift from the stored-value check.
  range.min = String(EXAGGERATION_MIN);
  range.max = String(EXAGGERATION_MAX);
  range.step = String(EXAGGERATION_STEP);
  range.value = String(store.get().exaggeration);
  showExaggeration(store.get().exaggeration);
  range.addEventListener('input', () => {
    const v = parseExaggeration(range.value);
    showExaggeration(v);
    saveExaggeration(v);
    store.set({ exaggeration: v });
  });
}
