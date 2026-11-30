import type { Weather } from '../scene/weather';
import { LAYER_CHIPS, chipModel, setWeatherLevel, type LayerChip, type WeatherKind } from './chrome';
import { byId, el } from './dom';
import { EXAGGERATION_MAX, EXAGGERATION_MIN, EXAGGERATION_STEP, parseExaggeration, saveExaggeration } from './exaggeration';
import type { Unit } from './format';
import { OPEN_SPACE_CHIPS } from './openSpaceUi';
import { saveUnit, type AppStore, type Layers } from './state';
import { applyTheme, loadTheme, saveTheme, type Theme } from './theme';

export interface Controls {
  /** A layer that could not be drawn: its chip turns off and disabled, with the plain reason as its description and title. */
  failLayer(key: keyof Layers, reason: string): void;
}

const CHECK_SVG =
  '<svg class="chip-check" aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.5 L5.5 10.5 L11.5 3.5"/></svg>';

const WEATHER_ROWS: readonly { kind: WeatherKind; name: string }[] = [
  { kind: 'snow', name: 'Snow' },
  { kind: 'rain', name: 'Rain' },
  { kind: 'fog', name: 'Fog' },
];
const LEVEL_NAMES = ['Off', 'Min', 'Med', 'Max'] as const;

/** Every pressed-state button group: `aria-pressed` follows the value. */
const syncPressed = (buttons: readonly HTMLButtonElement[], pressed: (b: HTMLButtonElement) => boolean) => {
  for (const b of buttons) b.setAttribute('aria-pressed', String(pressed(b)));
};

/** Builds one layer chip: a label holding a visually hidden checkbox, so the input ids stay as they were. */
export function makeChip(chip: LayerChip): { label: HTMLLabelElement; box: HTMLInputElement; text: HTMLElement } {
  const box = el('input', { type: 'checkbox', id: chip.id, class: 'chip-input', 'aria-label': chip.name });
  const text = el('span', { class: 'chip-text', id: `${chip.id}-text` }, chip.label);
  const label = el('label', { class: 'chip', id: `${chip.id}-label`, for: chip.id }, box);
  label.insertAdjacentHTML('beforeend', CHECK_SVG);
  label.append(text);
  return { label, box, text };
}

/** Binds the sheet's controls (units, theme, layer chips, vertical exaggeration, simulated weather) to the store. */
export function bindControls(store: AppStore): Controls {
  // ---- units
  const unitButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-unit]'));
  const syncUnit = (unit: Unit) => syncPressed(unitButtons, (b) => b.dataset.unit === unit);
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

  // ---- theme (not in the store: nothing else reads it; the CSS tokens switch on the root attribute)
  const themeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-theme-choice]'));
  const setTheme = (theme: Theme) => {
    applyTheme(theme);
    syncPressed(themeButtons, (b) => b.dataset.themeChoice === theme);
  };
  for (const b of themeButtons) {
    b.addEventListener('click', () => {
      const theme: Theme = b.dataset.themeChoice === 'dark' ? 'dark' : 'light';
      saveTheme(theme);
      setTheme(theme);
    });
  }
  setTheme(loadTheme());

  // ---- layer chips
  const grid = byId('layer-grid');
  const chips = new Map<keyof Layers, { chip: LayerChip; box: HTMLInputElement; label: HTMLLabelElement; text: HTMLElement }>();
  for (const chip of [...LAYER_CHIPS, ...OPEN_SPACE_CHIPS]) {
    const made = makeChip(chip);
    grid.append(made.label);
    chips.set(chip.key, { chip, ...made });
    made.box.checked = store.get().layers[chip.key];
    made.box.addEventListener('change', () => store.set({ layers: { ...store.get().layers, [chip.key]: made.box.checked } }));
  }

  // ---- vertical exaggeration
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

  // ---- simulated weather (not remembered between visits)
  const weatherRoot = byId('weather');
  const levelButtons: HTMLButtonElement[] = [];
  for (const row of WEATHER_ROWS) {
    const capId = `weather-${row.kind}-cap`;
    const seg = el('div', { class: 'seg seg-4', role: 'group', 'aria-labelledby': capId });
    LEVEL_NAMES.forEach((name, level) => {
      const b = el('button', { type: 'button', 'data-weather': row.kind, 'data-level': level, 'aria-pressed': 'false' }, name);
      b.addEventListener('click', () => store.set({ weather: setWeatherLevel(store.get().weather, row.kind, level) }));
      levelButtons.push(b);
      seg.append(b);
    });
    weatherRoot.append(el('div', { class: 'weather-row' }, el('span', { class: 'weather-name', id: capId }, row.name), seg));
  }
  const syncWeather = (w: Weather) => syncPressed(levelButtons, (b) => Number(b.dataset.level) === w[b.dataset.weather as WeatherKind]);
  syncWeather(store.get().weather);
  store.subscribe((n, p) => {
    if (n.weather !== p.weather) syncWeather(n.weather);
  });

  return {
    failLayer(key, reason) {
      const c = chips.get(key);
      if (!c) return;
      const m = chipModel(c.chip, false, reason);
      c.box.checked = false;
      c.box.disabled = true;
      c.box.setAttribute('aria-label', `${m.name} (did not load)`);
      c.box.setAttribute('aria-description', m.reason ?? '');
      c.label.title = m.reason ?? '';
      c.label.classList.add('is-disabled');
    },
  };
}
