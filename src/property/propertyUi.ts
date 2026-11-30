/**
 * The property layer on the page (issue #55): its switch among the layer chips, the Property block in the settings sheet (mode,
 * legend, the ranked owner list), the lot card in the bottom dock, the building colours and the ground markers for the selected
 * owner's lots without a building. Loaded the first time the switch is turned on. The rules are in `rules.ts` and `pick.ts`; this
 * file only builds DOM and calls the scene.
 */

import { BoxGeometry, Color, Group, InstancedMesh, MeshBasicMaterial, Object3D } from 'three';
import type { MapScene } from '../scene/mapScene';
import { byId, clear, el } from '../ui/dom';
import type { AppStore } from '../ui/state';
import { createStore } from '../ui/store';
import { unpackBuilding } from '../scene/buildings';
import { structureExaggeration } from '../scene/structures';
import { buildIndex, pickAlongRay, pickBuilding, type BuildingIndex } from './pick';
import { CHANGE_KINDS, type ChangeKind } from './contract';
import { loadProperty, type PropertyData } from './propertyData';
import {
  CAPACITY_LINE,
  LIQUOR_GROUPS,
  LIQUOR_GROUP_CSS,
  PLACEMENT_CAVEAT,
  groupCounts,
  legendSource,
  licenceRow,
  licencesOnLot,
  licensedLotRows,
  licensedPalette,
  listLicences,
  lotCode,
} from './premises';
import {
  CHANGES_MARKER_CSS,
  CHANGE_KIND_LABELS,
  HISTORY_EMPTY,
  LIST_CAP,
  RECENT_KIND_LABELS,
  RECENT_NOTE,
  RECENT_TITLE,
  changeKindCounts,
  changeWhat,
  changesCompareLines,
  lotHistory,
  lotIndexByPin,
  markerLots,
  recentSummaryLine,
  selectChanges,
  toggleKind,
  MUTED_CSS,
  OWNER_LIT_CSS,
  SELECTED_CSS,
  datasetSummary,
  selectedFlags,
  RENTAL_PALE_CSS,
  RENTAL_STRONG_CSS,
  STATUS_CAVEAT,
  STATUS_CSS,
  STATUS_ORDER,
  VALUE_RAMP,
  VALUE_TICKS,
  alsoLicensedLine,
  basisWords,
  buildingCodes,
  cacheNotice,
  condemnedOrVacantAlsoLicensed,
  condemnedOrVacantByOwner,
  count,
  dollars,
  hasStatus,
  lotAtPoint,
  lotsBox,
  lotsWithoutBuilding,
  ownerLots,
  ownerSummary,
  parcelCard,
  rankOwners,
  shortDollars,
  statusBoxLots,
  statusLegend,
  valueFraction,
  type PropertyMode,
  type RankBy,
} from './rules';

interface PropState {
  on: boolean;
  status: 'idle' | 'loading' | 'ready' | 'failed';
  error: string | null;
  mode: PropertyMode;
  owner: number | null;
  lot: number | null;
  rankBy: RankBy;
  filter: string;
  /** The Changes and the Recent records sections are open (the map marks the lots of an open list), and the kinds the Changes list is narrowed to (none: all). */
  changesOpen: boolean;
  recentOpen: boolean;
  kinds: ChangeKind[];
  /** Licensed premises mode (issue #57): the list narrowed to one category (an index into the premises file's categories; null for all) and by a text. */
  premisesCategory: number | null;
  premisesText: string;
}

/** `#rrggbb` as sRGB 0..1, as the building palette is (no colour-space conversion: the shader mixes sRGB tones). */
const rgb = (css: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16) / 255) as [number, number, number];

/** One ground box of the marker meshes: the lot, its colour, the lot's size times `scale` (at least `min`, at most `max`, km) and a height `rise` km (a flat 4 m slab when absent). */
interface GroundBox {
  lot: number;
  colour: string;
  scale: number;
  min?: number;
  max?: number;
  rise?: number;
}

/** County-held ground boxes are drawn only within this view-space depth of the camera, km. */
const COUNTY_HELD_FAR_KM = 7;

const CHECK_SVG =
  '<svg class="chip-check" aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.5 L5.5 10.5 L11.5 3.5"/></svg>';

export interface PropertyDeps {
  store: AppStore;
  scene: MapScene;
  /** Closes the settings sheet (on a phone, so the framed owner is visible). */
  closeSheetIfNarrow(): void;
}

export function bindProperty(deps: PropertyDeps): void {
  const { store, scene } = deps;
  const ps = createStore<PropState>({
    on: false,
    status: 'idle',
    error: null,
    mode: 'value',
    owner: null,
    lot: null,
    rankBy: 'lots',
    filter: '',
    changesOpen: false,
    recentOpen: false,
    kinds: [],
    premisesCategory: null,
    premisesText: '',
  });
  let data: PropertyData | null = null;
  /** Lot number to table row, for the rows of the Changes and Recent lists (set when the files load). */
  let pinIndex = new Map<string, number>();
  let index: BuildingIndex | null = null;
  let codes: Uint8Array<ArrayBuffer> | null = null;
  let markers: Group | null = null;
  /** The lots Status mode draws a ground box for (no building stands on them), listed once when the files load. */
  let statusLots: number[] = [];
  /** The lots Licensed premises mode marks (a licence is placed on them), listed once when the files load. */
  let licensedLots: number[] = [];

  // ---- the switch, with the other layer chips
  const box = el('input', { type: 'checkbox', id: 'layer-property', class: 'chip-input', 'aria-label': 'Property records' });
  const label = el('label', { class: 'chip', id: 'layer-property-label', for: 'layer-property' }, box);
  label.insertAdjacentHTML('beforeend', CHECK_SVG);
  label.append(el('span', { class: 'chip-text' }, 'Property'));
  byId('layer-grid').append(label);
  box.addEventListener('change', () => ps.set({ on: box.checked }));

  // ---- the Property block in the settings sheet, after the layers block
  const panel = el('div', { class: 'block property-panel', id: 'property-panel', hidden: true });
  byId('layer-grid').closest('.block')?.after(panel);

  // ---- the lot card in the dock
  const card = el('aside', { class: 'panel detail property-card', id: 'property-card', 'aria-live': 'polite', 'aria-label': 'Selected property', hidden: true });
  byId('detail').after(card);

  const colours = () => ({
    ramp: VALUE_RAMP,
    strong: rgb(ps.get().mode === 'owner' ? OWNER_LIT_CSS : RENTAL_STRONG_CSS),
    pale: rgb(RENTAL_PALE_CSS),
    muted: rgb(MUTED_CSS),
    status: ps.get().mode === 'licensed' ? licensedPalette(rgb(MUTED_CSS)) : STATUS_ORDER.map((name) => rgb(STATUS_CSS[name] ?? MUTED_CSS)),
  });

  const syncBuildings = () => {
    const b = scene.propertyBuildings;
    if (!b) return;
    const s = ps.get();
    b.layer.setRoofs(s.on && data !== null);
    scene.setPropertyFocus(s.on && data !== null);
    if (data) b.layer.setPropertySelection(selectedFlags(data.link, s.on ? s.lot : null));
    if (!s.on || !data) {
      b.layer.setProperty(0, null);
      scene.requestRender();
      return;
    }
    codes = buildingCodes(data.link, data.table, s.mode, s.owner, codes ?? undefined);
    b.layer.setProperty(s.mode === 'value' ? 1 : s.mode === 'status' ? 3 : s.mode === 'licensed' ? 4 : 2, codes, colours());
    scene.requestRender();
  };

  /** The lots of the lists that are open (the Changes list as filtered, the Recent list), each once, at most MARKER_CAP. */
  const listedLots = (): number[] => {
    const s = ps.get();
    const c = data?.changes;
    if (!c) return [];
    const lists: { pin: string }[][] = [];
    if (s.changesOpen) lists.push(selectChanges(c, s.kinds, LIST_CAP).rows);
    if (s.recentOpen) lists.push(c.recent.slice(0, LIST_CAP));
    return markerLots(pinIndex, lists);
  };

  const syncMarkers = () => {
    if (markers) {
      scene.propertyOverlay(markers, false);
      for (const m of markers.children as InstancedMesh[]) {
        m.geometry.dispose();
        (m.material as MeshBasicMaterial).dispose();
      }
      markers = null;
    }
    const s = ps.get();
    if (!s.on || !data) return;
    const t = data.table;
    // The selected owner's lots with no building (orange), and the clicked lot's own ground box (accent), drawn on top.
    const boxes: GroundBox[] = [];
    // The lots of an open Changes or Recent list, first, so everything else draws over them: blue, a little larger than the lot and a little tall, with a size floor and
    // ceiling in km so a small lot still shows from afar and a large one does not blot out the map. The clicked lot keeps its own accent box.
    for (const lot of listedLots()) if (lot !== s.lot) boxes.push({ lot, colour: CHANGES_MARKER_CSS, scale: 1.3, min: 0.035, max: 0.12, rise: 0.025 });
    // Status mode: every demolished, condemned or vacant lot with no building gets a box in its designation's colour. The county-held ones
    // (about 3,700, many of them large) are drawn apart and only near the camera: city-wide they read as purple confetti, not as a pattern.
    const near: { lot: number; colour: string; scale: number }[] = [];
    if (s.mode === 'status' && hasStatus(t)) {
      for (const lot of statusLots) {
        const name = STATUS_ORDER[t.status?.[lot] ?? -1] ?? 'unknown';
        (name === 'county-held' ? near : boxes).push({ lot, colour: STATUS_CSS[name] ?? MUTED_CSS, scale: 0.9 });
      }
    }
    // Licensed premises mode: a pillar on every lot a licence is placed on (with or without a building), in its group's colour, so single premises show from across the city.
    if (s.mode === 'licensed' && data.premises !== null) {
      for (const lot of licensedLots) boxes.push({ lot, colour: LIQUOR_GROUP_CSS[LIQUOR_GROUPS[lotCode(t, lot) - 1] ?? 'other'], scale: 1.3, min: 0.03, max: 0.07, rise: 0.05 });
    }
    if (s.owner !== null) for (const lot of lotsWithoutBuilding(data.link, ownerLots(t, s.owner), t)) boxes.push({ lot, colour: OWNER_LIT_CSS, scale: 0.8 });
    if (s.lot !== null) boxes.push({ lot: s.lot, colour: SELECTED_CSS, scale: 1 });
    if (boxes.length === 0 && near.length === 0) return;
    const { frame, width, height, exaggeration } = scene.propertyFrame;
    const k = frame.kmPerPx;
    const boxMesh = (list: GroundBox[], nearOnly: boolean): InstancedMesh => {
      const material = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false });
      if (nearOnly) {
        // Cut the boxes beyond COUNTY_HELD_FAR_KM of the camera (view-space depth): a fragment test, so the cut follows the camera without any code per frame.
        material.onBeforeCompile = (shader) => {
          shader.vertexShader = shader.vertexShader
            .replace('void main() {', 'varying float vNearDepth;\nvoid main() {')
            .replace('#include <project_vertex>', '#include <project_vertex>\nvNearDepth = -mvPosition.z;');
          shader.fragmentShader = shader.fragmentShader.replace('void main() {', `varying float vNearDepth;\nvoid main() {\n  if (vNearDepth > ${COUNTY_HELD_FAR_KM.toFixed(1)}) discard;`);
        };
        material.customProgramCacheKey = () => 'property-boxes-near';
      }
      const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), material, list.length);
      const o = new Object3D();
      const tint = new Color();
      list.forEach(({ lot, colour, scale, min, max, rise }, i) => {
        mesh.setColorAt(i, tint.set(colour));
        const x = ((t.cx[lot] ?? 0) / 8 - width / 2) * k;
        const z = ((t.cy[lot] ?? 0) / 8 - height / 2) * k;
        const ll = frame.worldToLonLat(x, z);
        const g = ((frame.elevationAt(ll.lon, ll.lat) ?? 183) / 1000) * exaggeration;
        const size = (half: number) => Math.min(max ?? Infinity, Math.max(min ?? 0.006, (half / 8) * 2 * k * scale));
        const h = rise ?? 0.004;
        o.position.set(x, g + h / 2 + (rise === undefined ? 0 : 0.002), z);
        o.scale.set(size(t.hw[lot] ?? 0), h, size(t.hh[lot] ?? 0));
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      });
      mesh.frustumCulled = false;
      return mesh;
    };
    const group = new Group();
    if (near.length > 0) group.add(boxMesh(near, true));
    if (boxes.length > 0) group.add(boxMesh(boxes, false));
    markers = group;
    scene.propertyOverlay(group, true);
  };

  const start = () => {
    const b = scene.propertyBuildings;
    if (!b) {
      if (store.get().buildingsStatus === 'failed') ps.set({ status: 'failed', error: 'the buildings did not load, so there is nothing to link the records to' });
      return; // waits for the buildings (subscription below)
    }
    // A failed load is tried again the next time the switch is turned on (the files may have been published since).
    if (ps.get().status === 'loading' || ps.get().status === 'ready') return;
    ps.set({ status: 'loading', error: null });
    const { frame, grid } = scene.propertyFrame;
    loadProperty(grid, b.records.count)
      .then((d) => {
        data = d;
        pinIndex = lotIndexByPin(d.table);
        statusLots = statusBoxLots(d.table, d.link);
        licensedLots = d.premises === null ? [] : licensedLotRows(d.premises);
        index = buildIndex(b.records, frame.kmPerPx * 1000);
        ps.set({ status: 'ready' });
      })
      .catch((err: unknown) => {
        const reason = err instanceof Error ? err.message : String(err);
        console.warn(`The property records could not be loaded (${reason}).`);
        ps.set({ status: 'failed', error: reason });
      });
  };

  scene.propertyClick = (gx, gy, ray) => {
    const s = ps.get();
    const b = scene.propertyBuildings;
    if (!s.on || !data || !index || !b) return false;
    // The box the pointer is on first (a wall or a roof), then the building at the ground point.
    const exag = scene.propertyFrame.exaggeration;
    const groundKm = (k: number) => (unpackBuilding(b.layer.packed, k).groundM / 1000) * exag;
    const topKm = (k: number) => groundKm(k) + ((b.records.heightM[k] ?? 0) / 1000) * structureExaggeration(exag);
    let i = pickAlongRay(index, ray, groundKm, topKm);
    if (i < 0) i = pickBuilding(index, gx, gy, 2);
    if (i < 0) {
      // Status and Licensed premises modes: a lot with no building is picked by its ground box.
      const bare = s.mode === 'status' ? lotAtPoint(data.table, statusLots, gx, gy) : s.mode === 'licensed' ? lotAtPoint(data.table, licensedLots, gx, gy) : -1;
      if (bare < 0) return false;
      store.set({ selection: null });
      ps.set({ lot: bare });
      return true;
    }
    const lot = data.link[i];
    if (lot === undefined || lot >= data.table.pin.length) return false;
    store.set({ selection: null });
    ps.set({ lot });
    return true;
  };

  const selectOwner = (owner: number | null) => {
    ps.set({ owner, mode: owner === null ? ps.get().mode : 'owner' });
    if (owner !== null && data) {
      const box = lotsBox(data.table, ownerLots(data.table, owner), 0.1);
      // On a wide screen the open sheet covers the left of the map: frame the lots in the rest.
      const sheet = document.getElementById('drawer');
      const inset = sheet && !sheet.hidden && window.innerWidth >= 720 ? sheet.getBoundingClientRect().right : 0;
      if (box) scene.frameGridBox(box.minX, box.minY, box.maxX, box.maxY, inset);
      deps.closeSheetIfNarrow();
    }
  };

  /** A row of the Changes or Recent list: select that lot (its card opens, the clicked-lot highlight marks it) and bring the camera to it. */
  const selectLot = (pin: string) => {
    const lot = pinIndex.get(pin);
    if (lot === undefined) return;
    selectLotRow(lot);
  };
  /** Select a table row (its card opens, the clicked-lot highlight marks it) and bring the camera to it. */
  const selectLotRow = (lot: number) => {
    if (!data) return;
    store.set({ selection: null });
    ps.set({ lot });
    const box = lotsBox(data.table, [lot]);
    // On a wide screen the open sheet covers the left of the map: frame the lot in the rest. A single point is framed at the helper's minimum span (about 0.7 km away).
    const sheet = document.getElementById('drawer');
    const wide = window.innerWidth >= 720;
    const inset = sheet && !sheet.hidden && wide ? sheet.getBoundingClientRect().right : 0;
    // On a phone the lot card covers the lower half of the screen: frame the lot in the upper half.
    if (box) scene.frameGridBox(box.minX, box.minY, box.maxX, box.maxY, inset, wide ? 0 : Math.round(window.innerHeight * 0.5));
    deps.closeSheetIfNarrow();
  };

  // ---- the panel
  const seg = <T extends string>(caption: string, options: readonly [T, string][], value: T, pick: (v: T) => void) => {
    const id = `prop-${caption.toLowerCase().replace(/\W+/g, '-')}-cap`;
    const g = el('div', { class: 'seg', role: 'group', 'aria-labelledby': id });
    for (const [v, text] of options) {
      const b = el('button', { type: 'button', 'aria-pressed': String(v === value) }, text);
      b.addEventListener('click', () => pick(v));
      g.append(b);
    }
    return el('div', { class: 'seg-field' }, el('div', { class: 'cap', id }, caption), g);
  };

  const swatch = (css: string) => el('span', { class: 'prop-swatch', style: `background:${css}` });

  const legend = (s: PropState, d: PropertyData) => {
    const words = basisWords(d.sidecar.rentalBasis);
    if (s.mode === 'status') {
      return el(
        'div',
        { class: 'prop-legend' },
        ...statusLegend(d.table, d.sidecar).map((r) => el('div', { class: 'prop-key' }, swatch(r.css), r.label, el('span', { class: 'prop-key-count' }, count(r.count)))),
        el('p', { class: 'small-note prop-warn' }, STATUS_CAVEAT),
      );
    }
    if (s.mode === 'licensed' && d.premises !== null) {
      return el(
        'div',
        { class: 'prop-legend' },
        ...groupCounts(d.premises)
          .filter((r) => r.total > 0)
          .map((r) => el('div', { class: 'prop-key' }, swatch(r.css), r.label, el('span', { class: 'prop-key-count' }, `${count(r.placed)} placed of ${count(r.total)}`))),
        el('div', { class: 'prop-key' }, swatch(MUTED_CSS), 'No licence placed on the lot, or no lot'),
        el('p', { class: 'small-note', role: 'status' }, legendSource(d.premises)),
        el('p', { class: 'small-note prop-warn' }, PLACEMENT_CAVEAT),
        el('p', { class: 'small-note' }, CAPACITY_LINE),
      );
    }
    if (s.mode === 'value') {
      const stops = VALUE_RAMP.map((c, i) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')}) ${(i / (VALUE_RAMP.length - 1)) * 100}%`).join(',');
      const ticks = el('div', { class: 'prop-ticks' });
      for (const v of VALUE_TICKS) ticks.append(el('span', { style: `left:${(valueFraction(v) ?? 0) * 100}%` }, shortDollars(v)));
      return el(
        'div',
        { class: 'prop-legend' },
        el('div', { class: 'small-note' }, 'Estimated market value of the lot (county estimate), log scale'),
        el('div', { class: 'prop-ramp', style: `background:linear-gradient(90deg,${stops})` }),
        ticks,
        el('div', { class: 'prop-key' }, swatch(MUTED_CSS), 'No lot or no value on record'),
      );
    }
    if (s.mode === 'rental') {
      return el(
        'div',
        { class: 'prop-legend' },
        el('div', { class: 'prop-key' }, swatch(RENTAL_STRONG_CSS), words.strong),
        el('div', { class: 'prop-key' }, swatch(RENTAL_PALE_CSS), words.pale),
        el('div', { class: 'prop-key' }, swatch(MUTED_CSS), 'Everything else, or no lot'),
        d.sidecar.rentalBasis === 'stand-in' ? el('p', { class: 'small-note prop-warn' }, words.note) : null,
      );
    }
    return el(
      'div',
      { class: 'prop-legend' },
      el('div', { class: 'prop-key' }, swatch(OWNER_LIT_CSS), s.owner === null ? 'Pick an owner below to light up their buildings' : 'Buildings and empty lots of the selected owner'),
      el('div', { class: 'prop-key' }, swatch(MUTED_CSS), 'Everything else'),
    );
  };

  /** One row of a change or recent list: the lot's address, what happened, and the date. A lot the table does not have is shown, not clickable. */
  const listRow = (pin: string, addr: string, what: string, date: string, title: string) => {
    const known = pinIndex.has(pin);
    const row = el(
      'button',
      { type: 'button', class: 'prop-row', title, disabled: !known },
      el('span', { class: 'prop-name' }, addr || (pin === '' ? 'City council' : `Lot ${pin}`)),
      el('span', { class: 'prop-date' }, date),
      el('span', { class: 'prop-what' }, what),
    );
    if (known) row.addEventListener('click', () => selectLot(pin));
    return el('li', null, row);
  };

  /** The Changes section (issue #56): what it compares with, the kind chips with a count each, and the list, newest first. Shown in every colour mode. */
  const changesSection = (s: PropState, d: PropertyData) => {
    const c = d.changes;
    const sec = el('details', { class: 'prop-section', open: s.changesOpen });
    sec.addEventListener('toggle', () => ps.set({ changesOpen: sec.open }));
    sec.append(el('summary', null, 'Changes', c ? el('span', { class: 'prop-badge prop-badge-changes', title: 'changes on record' }, count(c.history.length)) : null));
    for (const line of changesCompareLines(c, d.sidecar.cache)) sec.append(el('p', { class: 'small-note', role: 'status' }, line));
    if (c === null && d.changesNote) sec.append(el('p', { class: 'small-note prop-warn' }, `The changes file was left out: ${d.changesNote}.`));
    if (c === null || c.history.length === 0) return sec;
    const counts = changeKindCounts(c.history);
    const chips = el('div', { class: 'prop-chips', role: 'group', 'aria-label': 'Show changes of these kinds' });
    for (const kind of CHANGE_KINDS) {
      const chip = el(
        'button',
        { type: 'button', class: 'prop-chip', 'aria-pressed': String(s.kinds.includes(kind)), disabled: counts[kind] === 0 && !s.kinds.includes(kind) },
        `${CHANGE_KIND_LABELS[kind]} ${count(counts[kind])}`,
      );
      chip.addEventListener('click', () => ps.set({ kinds: toggleKind(ps.get().kinds, kind) }));
      chips.append(chip);
    }
    const { rows, total } = selectChanges(c, s.kinds, LIST_CAP);
    const list = el('ol', { class: 'prop-rows prop-changes' }, ...rows.map((r) => listRow(r.pin, r.addr, changeWhat(r), r.detectedOn, r.note)));
    sec.append(chips, list);
    if (total > rows.length) sec.append(el('p', { class: 'small-note' }, `Showing the newest ${count(rows.length)} of ${count(total)}.`));
    return sec;
  };

  /** The Recent records section: dated source records of the last 90 days, labelled as such (they are NOT detected changes). */
  const recentSection = (s: PropState, d: PropertyData) => {
    const c = d.changes;
    const sec = el('details', { class: 'prop-section', open: s.recentOpen });
    sec.addEventListener('toggle', () => ps.set({ recentOpen: sec.open }));
    sec.append(el('summary', null, RECENT_TITLE, c ? el('span', { class: 'prop-badge prop-badge-recent', title: 'dated entries' }, count(c.recent.length)) : null));
    sec.append(el('p', { class: 'small-note' }, RECENT_NOTE));
    if (c === null) return sec;
    sec.append(el('p', { class: 'small-note' }, recentSummaryLine(c)));
    const shown = c.recent.slice(0, LIST_CAP);
    sec.append(el('ol', { class: 'prop-rows prop-recent' }, ...shown.map((r) => listRow(r.pin, r.addr, `${RECENT_KIND_LABELS[r.kind]}: ${r.what}`, r.date, r.source))));
    if (c.recent.length > shown.length) sec.append(el('p', { class: 'small-note' }, `Showing the newest ${count(shown.length)} of ${count(c.recent.length)}.`));
    return sec;
  };

  let filterInput: HTMLInputElement | null = null;
  let premisesInput: HTMLInputElement | null = null;

  /** The Licensed premises panel (issue #57): the category chips, the text filter and every licence of the council's list, placed ones clickable. */
  const licensedList = (s: PropState, d: PropertyData, premises: NonNullable<PropertyData['premises']>) => {
    const all = listLicences(premises, d.table, null, '');
    const rows = listLicences(premises, d.table, s.premisesCategory, s.premisesText);
    const perCategory = premises.categories.map((_, i) => all.filter((r) => r.category === i).length);
    const chips = el('div', { class: 'prop-chips', role: 'group', 'aria-label': 'Show licences of this category' });
    const chip = (text: string, pressed: boolean, pick: () => void) => {
      const b = el('button', { type: 'button', class: 'prop-chip', 'aria-pressed': String(pressed) }, text);
      b.addEventListener('click', pick);
      return b;
    };
    chips.append(chip(`All ${count(all.length)}`, s.premisesCategory === null, () => ps.set({ premisesCategory: null })));
    premises.categories.forEach((name, i) =>
      chips.append(chip(`${name} ${count(perCategory[i] ?? 0)}`, s.premisesCategory === i, () => ps.set({ premisesCategory: s.premisesCategory === i ? null : i }))),
    );
    premisesInput = el('input', { type: 'search', class: 'prop-filter', placeholder: 'Filter by name, licensee or address', 'aria-label': 'Filter licences by text' });
    premisesInput.value = s.premisesText;
    premisesInput.addEventListener('input', () => ps.set({ premisesText: premisesInput?.value ?? '' }));
    const list = el(
      'ol',
      { class: 'prop-rows prop-premises' },
      ...rows.map((r) => {
        const b = el(
          'button',
          { type: 'button', class: r.placed ? 'prop-row' : 'prop-row prop-unplaced', title: r.detail, disabled: !r.placed },
          el('span', { class: 'prop-name' }, r.name),
          el('span', { class: 'prop-date' }, r.where),
          el('span', { class: 'prop-what' }, `${r.categoryName} · ${r.licensee} · ${r.detail}`),
        );
        if (r.placed) b.addEventListener('click', () => selectLotRow(r.lot));
        return el('li', null, b);
      }),
    );
    if (rows.length === 0) list.append(el('li', { class: 'small-note' }, 'No licence matches.'));
    return [
      el('h3', { class: 'cap prop-title' }, 'Liquor licences on the council’s list'),
      el('p', { class: 'small-note' }, `${count(rows.length)} of ${count(all.length)} shown. A licence that is not placed is listed with the words not placed.`),
      chips,
      premisesInput,
      list,
    ];
  };

  const renderPanel = () => {
    const s = ps.get();
    panel.hidden = !s.on;
    const hadFocus = document.activeElement === filterInput;
    const hadPremisesFocus = document.activeElement === premisesInput;
    // Keep the sheet's and the list's scroll positions across the rebuild.
    const sheet = document.getElementById('drawer');
    const sheetTop = sheet?.scrollTop ?? 0;
    const listTop = panel.querySelector('.prop-owners')?.scrollTop ?? 0;
    clear(panel);
    if (!s.on) return;
    panel.append(el('h3', { class: 'cap' }, 'Property records'));
    if (s.status === 'loading' || s.status === 'idle') {
      panel.append(el('p', { class: 'small-note', role: 'status' }, 'Loading property records…'));
      return;
    }
    if (s.status === 'failed' || !data) {
      panel.append(el('p', { class: 'small-note', role: 'status' }, `The property records could not be loaded (${s.error ?? 'unknown reason'}). The rest of the map is not affected.`));
      return;
    }
    const d = data;
    const words = basisWords(d.sidecar.rentalBasis);
    panel.append(el('div', { class: 'prop-glance' }, ...datasetSummary(d.sidecar).map((line) => el('p', null, line))));
    // Display only, so the page may read the clock here: the day in UTC, the same day the cache dates are written in.
    const stale = cacheNotice(d.sidecar.cache, new Date().toISOString().slice(0, 10));
    if (stale !== null) panel.append(el('p', { class: 'small-note prop-warn', role: 'status' }, stale));
    const modes: [PropertyMode, string][] = [
      ['value', 'Value'],
      ['rental', 'Rental'],
      ['owner', 'Owner'],
    ];
    if (hasStatus(d.table)) modes.push(['status', 'Status']);
    if (d.premises !== null) modes.push(['licensed', 'Licensed premises']);
    panel.append(
      el(
        'div',
        { class: 'seg-row' },
        seg('Colour buildings by', modes, s.mode, (mode) => ps.set({ mode })),
      ),
      legend(s, d),
      changesSection(s, d),
      recentSection(s, d),
    );
    if (s.mode === 'licensed' && d.premises !== null) {
      // The Licensed premises panel: the list of every licence replaces the rental owner list.
      panel.append(...licensedList(s, d, d.premises), el('p', { class: 'small-note' }, d.sidecar.credits.join(' ')));
      if (sheet) sheet.scrollTop = sheetTop;
      if (hadPremisesFocus && premisesInput) {
        premisesInput.focus();
        premisesInput.setSelectionRange(premisesInput.value.length, premisesInput.value.length);
      }
      return;
    }
    if (s.mode === 'status' && hasStatus(d.table)) {
      // The Status panel: who holds the condemned or vacant lots, and how many of those also carry a rental licence. The rental owner list is not shown here.
      const ranked = condemnedOrVacantByOwner(d.table, 15);
      const list = el('ol', { class: 'prop-owners' });
      ranked.forEach((r, i) => {
        list.append(
          el(
            'li',
            null,
            el(
              'div',
              { class: 'prop-owner' },
              el('span', { class: 'prop-rank' }, String(i + 1)),
              el('span', { class: 'prop-name', title: r.name }, r.name),
              el('span', { class: 'prop-badge prop-badge-status', title: 'condemned or vacant lots' }, count(r.count)),
            ),
          ),
        );
      });
      if (ranked.length === 0) list.append(el('li', { class: 'small-note' }, 'No condemned or vacant lot in the records.'));
      panel.append(
        el('h3', { class: 'cap prop-title' }, 'Condemned or vacant lots by owner'),
        el('p', { class: 'small-note' }, 'Owners with the most lots whose latest inspection result is a placard or an open vacant-building record.'),
        list,
        el('p', { class: 'prop-summary', role: 'status' }, alsoLicensedLine(condemnedOrVacantAlsoLicensed(d.table))),
        el('p', { class: 'small-note' }, d.sidecar.credits.join(' ')),
      );
      if (sheet) sheet.scrollTop = sheetTop;
      return;
    }
    if (s.owner !== null) {
      const clearBtn = el('button', { type: 'button', class: 'sheet-btn prop-clear' }, 'Clear owner');
      clearBtn.addEventListener('click', () => ps.set({ owner: null }));
      panel.append(el('p', { class: 'prop-summary', role: 'status' }, ownerSummary(d.table, s.owner, d.sidecar.rentalBasis)), clearBtn);
    }
    panel.append(el('h3', { class: 'cap prop-title' }, words.title), el('p', { class: 'small-note' }, words.note));
    const rankLots = d.sidecar.rentalBasis === 'roster' ? 'Licensed lots' : 'Lots';
    panel.append(
      el(
        'div',
        { class: 'seg-row' },
        seg(
          'Rank by',
          [
            ['lots', 'Lots'],
            ['units', 'Units'],
            ['value', 'Value'],
          ],
          s.rankBy,
          (rankBy) => ps.set({ rankBy }),
        ),
      ),
    );
    filterInput = el('input', { type: 'search', class: 'prop-filter', placeholder: 'Filter by owner name', 'aria-label': 'Filter owners by name' });
    filterInput.value = s.filter;
    filterInput.addEventListener('input', () => ps.set({ filter: filterInput?.value ?? '' }));
    panel.append(filterInput);
    const rows = rankOwners(d.table, d.sidecar.rentalBasis, s.rankBy, s.filter, 60);
    const list = el('ol', { class: 'prop-owners' });
    rows.forEach((r, i) => {
      const b = el(
        'button',
        { type: 'button', class: 'prop-owner', 'aria-pressed': String(r.index === s.owner) },
        el('span', { class: 'prop-rank' }, String(i + 1)),
        el('span', { class: 'prop-name' }, r.name),
        el('span', { class: 'prop-badge', title: `${rankLots.toLowerCase()}` }, count(r.rentalLots)),
        el('span', { class: 'prop-meta' }, `${count(r.rentalUnits)} units · ${dollars(r.rentalValue)} est.`),
      );
      b.addEventListener('click', () => selectOwner(r.index === s.owner ? null : r.index));
      list.append(el('li', null, b));
    });
    if (rows.length === 0) list.append(el('li', { class: 'small-note' }, 'No owner matches.'));
    panel.append(list, el('p', { class: 'small-note' }, d.sidecar.credits.join(' ')));
    list.scrollTop = listTop;
    if (sheet) sheet.scrollTop = sheetTop;
    list.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    if (hadFocus) {
      filterInput.focus();
      filterInput.setSelectionRange(filterInput.value.length, filterInput.value.length);
    }
  };

  const renderCard = () => {
    const s = ps.get();
    clear(card);
    card.hidden = !(s.on && data && s.lot !== null);
    if (card.hidden || !data || s.lot === null) return;
    const c = parcelCard(data.table, s.lot, data.sidecar.rentalBasis);
    if (!c) return;
    const close = el('button', { type: 'button', class: 'close', 'aria-label': 'Close property details' }, '×');
    close.addEventListener('click', () => ps.set({ lot: null }));
    const dl = el('dl', { class: 'prop-dl' });
    for (const r of c.rows) {
      dl.append(el('dt', null, r.label), el('dd', null, r.value));
      if (r.label === 'Owner (taxpayer)' && c.otherNames.length > 0) dl.append(el('dt', null, 'Also written as'), el('dd', null, c.otherNames.join('; ')));
    }
    const flags = el('ul', { class: 'prop-flags', hidden: c.flagLines.length === 0 }, ...c.flagLines.map((line) => el('li', null, line)));
    const holds = el('button', { type: 'button', class: 'sheet-btn' }, 'Show everything this owner holds');
    holds.addEventListener('click', () => selectOwner(c.ownerIndex));
    // The History block: this lot's detected changes and its dated source records, newest first.
    const history = lotHistory(data.changes, data.table.pin[s.lot] ?? '');
    const historyBlock = el(
      'div',
      { class: 'prop-history' },
      el('h3', { class: 'cap prop-title' }, 'History'),
      history.length === 0
        ? el('p', { class: 'small-note' }, data.changes === null ? 'The list of changes is not available.' : HISTORY_EMPTY)
        : el(
            'ul',
            { class: 'prop-history-list' },
            ...history.map((e) =>
              el(
                'li',
                { class: e.detected ? 'prop-hist-detected' : 'prop-hist-dated' },
                el('span', { class: 'prop-date' }, e.date),
                el('span', null, `${e.label}: ${e.text}`),
                e.detected ? null : el('span', { class: 'prop-hist-src' }, 'dated source record'),
              ),
            ),
          ),
    );
    // The liquor licences placed on this lot (issue #57), read by the lot's primary row (a further piece of a lot has the same licences).
    const premises = data.premises;
    const here = premises === null ? [] : licencesOnLot(premises, pinIndex.get(data.table.pin[s.lot] ?? '') ?? s.lot);
    const liquorBlock =
      premises === null || here.length === 0
        ? null
        : el(
            'div',
            { class: 'prop-liquor' },
            el('h3', { class: 'cap prop-title' }, 'Liquor licences'),
            el(
              'ul',
              { class: 'prop-liquor-list' },
              ...here.map((l) => {
                const r = licenceRow(premises, l);
                return el(
                  'li',
                  null,
                  el('strong', null, `${r.category}: ${r.name}`),
                  el('span', { class: 'prop-liquor-sub' }, `Licensee: ${r.licensee}`),
                  el('span', { class: 'prop-liquor-sub' }, `${r.how}${l.near === 1 ? ' (the nearest lot to the place on the map)' : ''}`),
                );
              }),
            ),
            el('p', { class: 'small-note' }, PLACEMENT_CAVEAT),
          );
    card.append(
      el('div', { class: 'detail-head' }, el('h2', { class: 'name' }, c.title), close),
      el('p', { class: 'muted' }, 'County property record. Values are the county’s estimated market value.'),
      dl,
      flags,
      ...(liquorBlock === null ? [] : [liquorBlock]),
      historyBlock,
      holds,
    );
  };

  ps.subscribe((n, p) => {
    if (n.on !== p.on) {
      box.checked = n.on;
      if (n.on) start();
    }
    if (n.on !== p.on || n.status !== p.status || n.mode !== p.mode || n.owner !== p.owner || n.lot !== p.lot) syncBuildings();
    if (
      n.on !== p.on ||
      n.status !== p.status ||
      n.mode !== p.mode ||
      n.owner !== p.owner ||
      n.lot !== p.lot ||
      n.changesOpen !== p.changesOpen ||
      n.recentOpen !== p.recentOpen ||
      n.kinds !== p.kinds
    )
      syncMarkers();
    if (
      n.on !== p.on ||
      n.status !== p.status ||
      n.mode !== p.mode ||
      n.owner !== p.owner ||
      n.rankBy !== p.rankBy ||
      n.filter !== p.filter ||
      n.kinds !== p.kinds ||
      n.premisesCategory !== p.premisesCategory ||
      n.premisesText !== p.premisesText
    )
      renderPanel();
    if (n.on !== p.on || n.status !== p.status || n.lot !== p.lot) renderCard();
  });
  store.subscribe((n, p) => {
    if (n.selection !== p.selection && n.selection) ps.set({ lot: null });
    if (n.buildingsStatus !== p.buildingsStatus && ps.get().on) start();
    if (n.exaggeration !== p.exaggeration && markers) syncMarkers();
  });
  if (import.meta.env.DEV)
    (window as unknown as { __property?: unknown }).__property = {
      ps,
      get data() {
        return data;
      },
    };
}
