import { byId } from './dom';
import type { Unit } from './format';
import { saveUnit, type AppStore, type Layers } from './state';

/** Binds the drawer's controls section (unit, layers, vertical exaggeration) to the store. */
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

  const range = byId<HTMLInputElement>('exaggeration');
  const out = byId('exaggeration-value');
  const showExaggeration = (v: number) => {
    out.textContent = `${v}×`;
  };
  range.value = String(store.get().exaggeration);
  showExaggeration(store.get().exaggeration);
  range.addEventListener('input', () => {
    const v = Number(range.value);
    showExaggeration(v);
    store.set({ exaggeration: v });
  });
}
