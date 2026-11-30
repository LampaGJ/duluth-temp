/**
 * The property layer's pure rules (issue #55): the colour codes the building shader reads, the value scale and its legend, the
 * owner ranking and filter, an owner's lots and their box, the detail card's rows and the plain words for the rental basis. No DOM,
 * no three.js: everything here is tested in node (`test/property-ui-rules.test.ts`).
 */

import {
  CHANGE_KINDS,
  RECENT_KINDS,
  type ChangeKind,
  type ChangeRecord,
  type ChangesJson,
  type RecentKind,
  FLAG_CONDEMNATION_CLOSED,
  FLAG_DELINQUENT,
  FLAG_OLDER_DEMOLITION,
  FLAG_PROJECTED_FORFEIT,
  NO_PARCEL,
  RENTAL_LICENSED,
  RENTAL_NONE,
  RENTAL_STAND_IN,
  parcelAt,
  type ParcelTable,
  type ParcelsJson,
} from './contract';
import { lotCode } from './premises';

export type PropertyMode = 'value' | 'rental' | 'owner' | 'status' | 'licensed';

/** Per-building codes in owner and rental modes (value mode uses 1..255 as the value level). 0 is always "no lot". */
export const CODE_NONE = 0;
export const CODE_STRONG = 1;
export const CODE_PALE = 2;
export const CODE_MUTED = 3;

// ---- value scale -------------------------------------------------------------------------------------

/** The value scale's ends, whole dollars: a log scale from $30,000 to $3,000,000; values beyond are clamped. */
export const VALUE_MIN = 30_000;
export const VALUE_MAX = 3_000_000;
export const VALUE_TICKS: readonly number[] = [30_000, 100_000, 300_000, 1_000_000, 3_000_000];

/** 0..1 on the log scale; null for an unknown (zero) value. */
export function valueFraction(dollars: number): number | null {
  if (!(dollars > 0)) return null;
  const t = Math.log(dollars / VALUE_MIN) / Math.log(VALUE_MAX / VALUE_MIN);
  return Math.min(1, Math.max(0, t));
}

/**
 * The value ramp, sRGB 0..1, low to high: teal, green, gold, orange, magenta. Both ends are saturated and of middle lightness, so
 * the low end does not vanish into the pale ground photo and the high end does not read as shadow. The shader reads these stops.
 */
export const VALUE_RAMP: readonly (readonly [number, number, number])[] = [
  [0.16, 0.62, 0.72],
  [0.42, 0.76, 0.36],
  [0.98, 0.8, 0.2],
  [0.95, 0.45, 0.16],
  [0.84, 0.16, 0.5],
];

/** Relative lightness (0..1) of an sRGB colour: the legibility check the tests run on the ramp ends. */
export function lightness(c: readonly number[]): number {
  return 0.299 * (c[0] ?? 0) + 0.587 * (c[1] ?? 0) + 0.114 * (c[2] ?? 0);
}

/** One byte per building: 1 for a building standing on `lot`, 0 otherwise (the clicked lot's highlight). */
export function selectedFlags(link: Uint32Array, lot: number | null, out: Uint8Array<ArrayBuffer> = new Uint8Array(link.length)): Uint8Array<ArrayBuffer> {
  for (let i = 0; i < link.length; i++) out[i] = lot !== null && link[i] === lot ? 1 : 0;
  return out;
}

type CacheBlock = NonNullable<ParcelsJson['cache']>;

/** "the" before a city or a county's "City of ..." name, so a publisher reads as a sentence part ("from the City of Duluth"). */
const withArticle = (publisher: string) => (/^City of /.test(publisher) ? `the ${publisher}` : publisher);

/** The cache in plain words: what it is, where each part came from and when, how often it is refreshed, and that the records are not stored in the repository. */
export function cacheLine(cache: CacheBlock): string {
  const parts = cache.sources.map((s) => `${s.name} from ${withArticle(s.publisher)} captured ${s.capturedOn}`).join(', ');
  const every = cache.maxAgeDays === 1 ? 'every day' : `every ${cache.maxAgeDays} days`;
  return `A cached copy of public records: ${parts}. The cache is refreshed from the source ${every}. The records are not stored in this project's repository.`;
}

/**
 * A calm notice when `today` (a `YYYY-MM-DD` day, UTC) is after the day a source's copy stopped being fresh; null while every source is fresh,
 * and when the sidecar has no cache block. The date named is the earliest such day. ISO days compare correctly as text.
 */
export function cacheNotice(cache: CacheBlock | undefined, today: string): string | null {
  if (!cache) return null;
  const past = cache.sources
    .map((s) => s.expiresOn)
    .filter((d) => today > d)
    .sort();
  const first = past[0];
  return first === undefined ? null : `This cache is past its refresh date (${first}). The records may have changed at the source.`;
}

/** The one-glance summary at the top of the panel, in plain words. */
export function datasetSummary(sidecar: ParcelsJson): string[] {
  const c = sidecar.counts;
  // One lot number can be several map features (pieces): the lots are the distinct lot numbers, and the pieces are said in brackets when there are more rows than lots.
  const lots = c.lots ?? c.parcels;
  const pieces = c.features !== undefined && c.features > lots ? ` (${count(c.features)} map pieces)` : '';
  const counts = `${count(lots)} county lots${pieces}, ${count(c.owners)} owners after grouping`;
  // A sidecar with a cache block says when each source was captured in the cache line; an older one keeps the single capture date.
  const lines = sidecar.cache ? [`${counts}.`, cacheLine(sidecar.cache)] : [`${counts}, captured ${sidecar.capturedOn}.`];
  const cov = coverageLine(sidecar);
  if (sidecar.rentalBasis === 'roster') lines.push(cov ? `${cov}; ${count(c.rentalLicensed)} lots carry an active rental licence.` : `${count(c.rentalLicensed)} lots carry an active rental licence.`);
  else lines.push('No rental licence roster: rental marks are a stand-in (residential, no homestead flag).');
  lines.push('Owners are the county taxpayer record, grouped by mailing address (by name when a lot has none). A licence holder can be a property manager, not the owner.');
  return lines;
}

export function rampColour(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (VALUE_RAMP.length - 1);
  const i = Math.min(VALUE_RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = VALUE_RAMP[i] as readonly number[];
  const b = VALUE_RAMP[i + 1] as readonly number[];
  return [0, 1, 2].map((k) => (a[k] as number) + ((b[k] as number) - (a[k] as number)) * f) as [number, number, number];
}

export const RENTAL_STRONG_CSS = '#d6336c';
export const RENTAL_PALE_CSS = '#f2a7c0';
/** A light warm grey: "not selected", still shaded by the sun, set back from the ground photo. */
export const MUTED_CSS = '#d9d3c7';
/** The clicked lot's accent: distinct from the owner orange and the rental pinks. */
export const SELECTED_CSS = '#22d3ee';
export const OWNER_LIT_CSS = '#ffb000';

// ---- building codes ------------------------------------------------------------------------------------

/**
 * One byte per building for the shader. Value mode: 1..255, the lot's value on the log scale (an unknown value is `CODE_MUTED`
 * shifted out of the ramp: it is drawn muted, see the shader). Rental: strong for licensed, pale for stand-in, muted otherwise.
 * Owner: strong for the selected owner's buildings, muted otherwise. Status: 1 + the lot's index in `STATUS_ORDER` (1 demolished
 * ... 7 unknown; a table with no status columns reads as unknown). Licensed premises (issue #57): 1 to 5 for the group of the lot's liquor licences, 6 for a lot with none
 * (`lotCode`, `src/property/premises.ts`). Always 0 for a building on no lot.
 */
export function buildingCodes(
  link: Uint32Array,
  table: ParcelTable,
  mode: PropertyMode,
  ownerIndex: number | null,
  out: Uint8Array<ArrayBuffer> = new Uint8Array(link.length),
): Uint8Array<ArrayBuffer> {
  const n = table.pin.length;
  for (let i = 0; i < link.length; i++) {
    const p = link[i] as number;
    if (p === NO_PARCEL || p >= n) {
      out[i] = CODE_NONE;
      continue;
    }
    if (mode === 'value') {
      const f = valueFraction(table.emvTotal[p] ?? 0);
      out[i] = f === null ? CODE_NONE : 1 + Math.round(f * 254);
    } else if (mode === 'rental') {
      const r = table.rental[p];
      out[i] = r === RENTAL_LICENSED ? CODE_STRONG : r === RENTAL_STAND_IN ? CODE_PALE : CODE_MUTED;
    } else if (mode === 'licensed') {
      out[i] = lotCode(table, p);
    } else if (mode === 'status') {
      out[i] = 1 + (table.status?.[p] ?? STATUS_ORDER.length - 1);
    } else {
      out[i] = ownerIndex !== null && table.owner[p] === ownerIndex ? CODE_STRONG : CODE_MUTED;
    }
  }
  return out;
}

// ---- status (issue #55) ---------------------------------------------------------------------------------

/** The designations in the order the bake writes them (`scripts/lib/property-status.mjs` STATUSES); a building's Status code is its index plus one. */
export const STATUS_ORDER: readonly string[] = ['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown'];

/** The colour of each designation in Status mode: dark for demolished, strong red condemned, orange vacant, purple county-held, the rental pink, calm blue-green homestead, the light grey unknown. */
export const STATUS_CSS: Record<string, string> = {
  demolished: '#4a4640',
  condemned: '#d7191c',
  vacant: '#f28e1c',
  'county-held': '#7b4fa3',
  rental: RENTAL_STRONG_CSS,
  homestead: '#2a9d8f',
  unknown: MUTED_CSS,
};

/** The legend words. The two stand-ins say "inspection result": the city never says condemned or vacant in a list it publishes. */
export const STATUS_LABELS: Record<string, string> = {
  demolished: 'Demolished (finished wrecking permit)',
  condemned: 'Condemned (placard in the latest inspection result)',
  vacant: 'Vacant (open vacant-building inspection result)',
  'county-held': 'County-held (tax forfeit land)',
  rental: 'Licensed rental',
  homestead: 'Owner homestead',
  unknown: 'Unknown',
};

/** The card's short word for a designation (also the words of a detected status change, `changeWhat` below). */
export const STATUS_WORDS: Record<string, string> = {
  demolished: 'Demolished',
  condemned: 'Condemned (inspection result)',
  vacant: 'Vacant (inspection result)',
  'county-held': 'County-held (tax forfeit)',
  rental: 'Licensed rental',
  homestead: 'Owner homestead',
  unknown: 'Unknown',
};

export const STATUS_CAVEAT = 'Condemned and vacant are read from city inspection results; the city does not publish those lists. No public record shows whether a home is lived in today.';

/** True when the table carries the status columns, in the order the shader's palette and the building codes assume. */
export function hasStatus(table: ParcelTable): boolean {
  return table.status !== undefined && table.statuses !== undefined && table.statuses.length === STATUS_ORDER.length && table.statuses.every((s, i) => s === STATUS_ORDER[i]);
}

/** One legend row per designation, in order: its name, label, colour and lot count (the sidecar's count when it has one, else counted from the table, once per lot number). */
export function statusLegend(table: ParcelTable, sidecar: ParcelsJson): { name: string; label: string; css: string; count: number }[] {
  const counted = new Array<number>(STATUS_ORDER.length).fill(0);
  (table.status ?? []).forEach((s, i) => {
    if (!isPiece(table, i)) counted[s] = (counted[s] ?? 0) + 1;
  });
  return STATUS_ORDER.map((name, i) => ({ name, label: STATUS_LABELS[name] ?? name, css: STATUS_CSS[name] ?? MUTED_CSS, count: sidecar.status?.perStatus[name] ?? counted[i] ?? 0 }));
}

const isCondemnedOrVacant = (s: number | undefined) => s === 1 || s === 2;

/** Owners ranked by their condemned or vacant lots (a count each), largest first, ties by owner index; the owners with none are left out. */
export function condemnedOrVacantByOwner(table: ParcelTable, limit = 15): { index: number; name: string; count: number }[] {
  if (!table.status) return [];
  const per = new Map<number, number>();
  for (let i = 0; i < table.pin.length; i++) if (isCondemnedOrVacant(table.status[i]) && !isPiece(table, i)) per.set(table.owner[i] as number, (per.get(table.owner[i] as number) ?? 0) + 1);
  return [...per.entries()]
    .map(([index, n]) => ({ index, name: table.owners[index]?.name ?? '', count: n }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .slice(0, limit);
}

/** The condemned or vacant lots that also carry an active rental licence (status is first match, so the rental column still says it). */
export function condemnedOrVacantAlsoLicensed(table: ParcelTable): number {
  if (!table.status) return 0;
  let n = 0;
  for (let i = 0; i < table.pin.length; i++) if (isCondemnedOrVacant(table.status[i]) && table.rental[i] === RENTAL_LICENSED && !isPiece(table, i)) n++;
  return n;
}

export function alsoLicensedLine(n: number): string {
  if (n === 0) return 'No condemned or vacant lot also carries an active rental licence';
  return n === 1 ? '1 condemned or vacant lot also carries an active rental licence' : `${count(n)} condemned or vacant lots also carry an active rental licence`;
}

/** True for a row that is a further map piece of a lot number counted on another row (the table's `piece` column; a table without it has none). */
export const isPiece = (table: ParcelTable, i: number): boolean => table.piece?.[i] === 1;

const stackedCache = new WeakMap<ParcelTable, Map<number, number>>();

/**
 * Rows that are a further piece of a lot number drawn exactly over an earlier row of the same lot number (the same outline box): the row's index and the first
 * row that has the box. The county draws some pieces of one lot over each other (most repeated lot numbers), and a building links to only one of them, so the
 * others would show a ground box around a lot that has a building, or several boxes in one place. Empty for a table with no piece column.
 */
export function stackedPieces(table: ParcelTable): Map<number, number> {
  const cached = stackedCache.get(table);
  if (cached) return cached;
  const out = new Map<number, number>();
  const piece = table.piece;
  if (piece) {
    const repeated = new Set<string>();
    for (let i = 0; i < table.pin.length; i++) if (piece[i] === 1) repeated.add(table.pin[i] as string);
    const first = new Map<string, number>();
    for (let i = 0; i < table.pin.length; i++) {
      if (!repeated.has(table.pin[i] as string)) continue;
      const key = `${table.pin[i]}|${table.cx[i]}|${table.cy[i]}|${table.hw[i]}|${table.hh[i]}`;
      const at = first.get(key);
      if (at === undefined) first.set(key, i);
      else out.set(i, at);
    }
  }
  stackedCache.set(table, out);
  return out;
}

/** The set of rows with a building on them, counting a stacked twin as the same place (a building on either twin is a building on both). */
function rowsWithBuilding(table: ParcelTable | undefined, link: Uint32Array): Set<number> {
  const has = new Set<number>();
  for (let i = 0; i < link.length; i++) has.add(link[i] as number);
  if (table) {
    for (const [row, at] of stackedPieces(table)) {
      if (has.has(row)) has.add(at);
      else if (has.has(at)) has.add(row);
    }
  }
  return has;
}

/** The lots Status mode draws a ground box for: demolished, condemned, vacant or county-held, and no building stands on them (one box where pieces are drawn over each other). */
export function statusBoxLots(table: ParcelTable, link: Uint32Array): number[] {
  if (!table.status) return [];
  const has = rowsWithBuilding(table, link);
  const stacked = stackedPieces(table);
  const out: number[] = [];
  for (let i = 0; i < table.pin.length; i++) if ((table.status[i] ?? STATUS_ORDER.length) <= 3 && !has.has(i) && !stacked.has(i)) out.push(i);
  return out;
}

/** The lot among `lots` whose box holds the ground point (grid pixels), the smaller box when two do, then the lower index; -1 when none does. */
export function lotAtPoint(table: ParcelTable, lots: readonly number[], gx: number, gy: number): number {
  let best = -1;
  let bestArea = Infinity;
  for (const i of lots) {
    const hw = (table.hw[i] ?? 0) / 8;
    const hh = (table.hh[i] ?? 0) / 8;
    if (Math.abs(gx - (table.cx[i] ?? 0) / 8) > hw || Math.abs(gy - (table.cy[i] ?? 0) / 8) > hh) continue;
    const area = hw * hh;
    if (area < bestArea) {
      best = i;
      bestArea = area;
    }
  }
  return best;
}

/** The flag bits of a lot in plain words (an empty list when none is set). */
export function flagLines(table: ParcelTable, index: number): string[] {
  const f = table.flags?.[index] ?? 0;
  const out: string[] = [];
  if (f & FLAG_DELINQUENT) out.push('Property tax marked delinquent by the county');
  if (f & FLAG_PROJECTED_FORFEIT) out.push(`County projects forfeiture in ${table.forfeitYear?.[index] ?? 0}`);
  if (f & FLAG_OLDER_DEMOLITION) out.push('An older demolition is on record for this lot');
  if (f & FLAG_CONDEMNATION_CLOSED) out.push('A condemnation inspection is on record and now closed');
  return out;
}

// ---- owners -------------------------------------------------------------------------------------------

export type RankBy = 'lots' | 'units' | 'value';

export interface OwnerRow {
  index: number;
  name: string;
  /** Licensed rental lots (on the roster basis) or rental lots (stand-in basis). */
  rentalLots: number;
  rentalUnits: number;
  rentalValue: number;
  lots: number;
}

/** Per owner: the lots marked licensed (`RENTAL_LICENSED`), their units and value, counted from the table, once per lot number (a further map piece of a lot is skipped). */
export function licensedTotals(table: ParcelTable): { lots: Uint32Array; units: Float64Array; value: Float64Array } {
  const m = table.owners.length;
  const lots = new Uint32Array(m);
  const units = new Float64Array(m);
  const value = new Float64Array(m);
  for (let i = 0; i < table.pin.length; i++) {
    if (table.rental[i] !== RENTAL_LICENSED || isPiece(table, i)) continue;
    const o = table.owner[i] as number;
    lots[o] = (lots[o] ?? 0) + 1;
    units[o] = (units[o] ?? 0) + (table.units[i] ?? 0);
    value[o] = (value[o] ?? 0) + (table.emvTotal[i] ?? 0);
  }
  return { lots, units, value };
}

/**
 * The ranked owner list: on the roster basis by licensed lots (counted from the lots), on the stand-in basis by the owners' own
 * rental totals. Ties fall back to the table's own order. Owners with no rental lot are left out. `filter` matches any spelling.
 */
export function rankOwners(table: ParcelTable, basis: ParcelsJson['rentalBasis'], by: RankBy, filter = '', limit = 100): OwnerRow[] {
  const lic = basis === 'roster' ? licensedTotals(table) : null;
  const q = filter.trim().toLowerCase();
  const rows: OwnerRow[] = [];
  table.owners.forEach((o, index) => {
    const row: OwnerRow = lic
      ? { index, name: o.name, rentalLots: lic.lots[index] ?? 0, rentalUnits: lic.units[index] ?? 0, rentalValue: lic.value[index] ?? 0, lots: o.parcels }
      : { index, name: o.name, rentalLots: o.rentalParcels, rentalUnits: o.rentalUnits, rentalValue: o.rentalValue, lots: o.parcels };
    if (row.rentalLots === 0) return;
    if (q && !o.aliases.some((a) => a.toLowerCase().includes(q)) && !o.name.toLowerCase().includes(q)) return;
    rows.push(row);
  });
  const key = (r: OwnerRow) => (by === 'lots' ? r.rentalLots : by === 'units' ? r.rentalUnits : r.rentalValue);
  rows.sort((a, b) => key(b) - key(a) || b.rentalLots - a.rentalLots || b.rentalUnits - a.rentalUnits || a.index - b.index);
  return rows.slice(0, limit);
}

/** Every lot of one owner, in table order. */
export function ownerLots(table: ParcelTable, ownerIndex: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < table.owner.length; i++) if (table.owner[i] === ownerIndex) out.push(i);
  return out;
}

/**
 * The box (grid pixels) around the centres of these lots, or null for none. `trim` (0..0.25) drops that share of the lots at each
 * end of x and of y, so a handful of outliers does not push the camera out to the whole county.
 */
export function lotsBox(table: ParcelTable, lots: readonly number[], trim = 0): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (lots.length === 0) return null;
  if (trim > 0 && lots.length >= 8) {
    const xs = lots.map((i) => (table.cx[i] ?? 0) / 8);
    const ys = lots.map((i) => (table.cy[i] ?? 0) / 8);
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    const lo = Math.floor(Math.min(0.25, trim) * (lots.length - 1));
    const hi = lots.length - 1 - lo;
    return { minX: xs[lo] as number, minY: ys[lo] as number, maxX: xs[hi] as number, maxY: ys[hi] as number };
  }
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const i of lots) {
    const x = (table.cx[i] ?? 0) / 8;
    const y = (table.cy[i] ?? 0) / 8;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Lots of these with no building linked to them (the owner's empty lots get a ground marker). With the table, pieces drawn exactly over an earlier row of
 * their lot number (`stackedPieces`) count as that row: one marker for them, none when a building stands on either.
 */
export function lotsWithoutBuilding(link: Uint32Array, lots: readonly number[], table?: ParcelTable): number[] {
  const has = rowsWithBuilding(table, link);
  const stacked = table ? stackedPieces(table) : null;
  return lots.filter((l) => !has.has(l) && !(stacked?.has(l) ?? false));
}

// ---- words --------------------------------------------------------------------------------------------

/** `$1,234,567`, no cents; "unknown" for zero. */
export function dollars(v: number): string {
  if (!(v > 0)) return 'unknown';
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

/** `$1.2M`, `$350k` for legend ticks. */
export function shortDollars(v: number): string {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}M`;
  return `$${Math.round(v / 1000)}k`;
}

export const count = (v: number): string => Math.round(v).toLocaleString('en-US');

/** The legend line and panel words for the rental basis. */
export function basisWords(basis: ParcelsJson['rentalBasis']): { strong: string; pale: string; title: string; note: string } {
  if (basis === 'roster') {
    return {
      strong: 'Licensed rental (city rental licence roster)',
      pale: 'Residential, no homestead flag, no active licence (possible unlicensed rental)',
      title: 'Largest owners of rental-licensed properties',
      note: 'Ranked by lots with an active city rental licence.',
    };
  }
  return {
    strong: 'Licensed rental',
    pale: 'Stand-in: residential lot with no homestead flag',
    title: 'Largest owners of likely rentals (stand-in)',
    note: 'No rental licence roster was available: these are residential lots with no homestead flag, NOT rental licences.',
  };
}

/** Optional licence columns (additive in the contract; read defensively). */
interface LicenceColumns {
  licType?: number[];
  licStatus?: number[];
  licStatuses?: string[];
  licHolder?: string[];
}
const LIC_TYPES = ['', 'Single family', 'Duplex', 'Multi dwelling'];

/** "3,899 of 3,904 active licences matched to a county lot", when the sidecar carries the licence counts. */
export function coverageLine(sidecar: ParcelsJson): string | null {
  const c = sidecar.counts as Record<string, unknown>;
  const active = c.licencesActive;
  const byPin = c.licencesMatchedByPin;
  const byAddr = c.licencesMatchedByAddress;
  if (typeof active !== 'number' || typeof byPin !== 'number') return null;
  const matched = byPin + (typeof byAddr === 'number' ? byAddr : 0);
  return `${count(Math.min(matched, active))} of ${count(active)} active licences matched to a county lot`;
}

export interface CardRow {
  label: string;
  value: string;
}

/** The detail card for one lot: a title and its rows. */
export function parcelCard(
  table: ParcelTable,
  index: number,
  basis: ParcelsJson['rentalBasis'],
): { title: string; rows: CardRow[]; otherNames: string[]; ownerIndex: number; flagLines: string[] } | null {
  const v = parcelAt(table, index);
  if (!v) return null;
  const lic = table as ParcelTable & LicenceColumns;
  const words = basisWords(basis);
  const year = (y: number) => (y > 0 ? String(y) : 'unknown');
  const rows: CardRow[] = [
    { label: 'Lot number', value: v.pin || 'unknown' },
    { label: 'Owner (taxpayer)', value: v.owner.name },
    { label: 'Mailing address', value: v.owner.mail || 'unknown' },
    { label: 'Estimated market value', value: dollars(v.emvTotal) },
    { label: 'Land (estimated)', value: dollars(v.emvLand) },
    { label: 'Building (estimated)', value: dollars(v.emvBldg) },
    { label: 'Year built', value: year(v.yearBuilt) },
    { label: 'Units', value: v.units > 0 ? count(v.units) : 'unknown' },
    { label: 'Use class', value: v.useClass || 'unknown' },
    { label: 'Homestead', value: v.homestead ? 'yes' : 'no' },
    { label: 'Last sale', value: v.saleYear > 0 ? `${v.saleYear}, ${dollars(v.saleValue)}` : 'none on record' },
    { label: 'Finished area', value: v.finSqFt > 0 ? `${count(v.finSqFt)} sq ft` : 'unknown' },
    { label: 'Rental', value: v.rental === RENTAL_LICENSED ? words.strong : v.rental === RENTAL_STAND_IN ? words.pale : v.rental === RENTAL_NONE ? 'not marked as a rental' : '' },
  ];
  if (hasStatus(table)) {
    const name = STATUS_ORDER[table.status?.[index] ?? -1] ?? 'unknown';
    const year = table.statusDate?.[index] ?? 0;
    rows.push({ label: 'Status', value: `${STATUS_WORDS[name] ?? name}${year > 0 ? `, ${year}` : ''}` });
    const note = table.statusNote?.[index] ?? '';
    if (note !== '') rows.push({ label: 'Status evidence', value: note });
  }
  const t = lic.licType?.[index];
  if (t !== undefined && t > 0) rows.push({ label: 'Licence type', value: LIC_TYPES[t] ?? 'unknown' });
  const s = lic.licStatus?.[index];
  if (s !== undefined && t !== undefined && t > 0) rows.push({ label: 'Licence status', value: lic.licStatuses?.[s] ?? 'unknown' });
  const h = lic.licHolder?.[index];
  if (h) rows.push({ label: 'Licence held by (city licence holder)', value: h });
  const otherNames = v.owner.aliases.filter((a) => a !== v.owner.name).slice(0, 5);
  return { title: v.addr || 'No street address on record', rows, otherNames, ownerIndex: v.ownerIndex, flagLines: flagLines(table, index) };
}

/** One summary line for a selected owner. */
export function ownerSummary(table: ParcelTable, ownerIndex: number, basis: ParcelsJson['rentalBasis']): string {
  const o = table.owners[ownerIndex];
  if (!o) return '';
  const lic = basis === 'roster' ? licensedTotals(table) : null;
  const rl = lic ? (lic.lots[ownerIndex] ?? 0) : o.rentalParcels;
  const kind = basis === 'roster' ? 'rental-licensed' : 'stand-in rental';
  return `${o.name}: ${count(o.parcels)} lots (${count(rl)} ${kind}), ${count(o.units)} units, ${dollars(o.value)} estimated market value in total.`;
}

// ---- detected changes and dated source records (issue #56) -------------------------------------------------
//
// The Changes section of the Property panel, the Recent records list under it, the map markers and the History block of the lot card. The data is
// `changes.json` (contract `ChangesJson`); everything here is pure and tested in node (`test/property-changes-ui.test.ts`).

/** The word each kind of change goes by in the list and on its chip. */
export const CHANGE_KIND_LABELS: Record<ChangeKind, string> = {
  status: 'Status',
  licence: 'Licence',
  homestead: 'Homestead',
  tax: 'Tax',
  owner: 'Owner',
  value: 'Value',
  lot: 'Lot',
  premises: 'Liquor',
};
/** The word each kind of dated source record goes by. */
export const RECENT_KIND_LABELS: Record<RecentKind, string> = {
  placard: 'Placard',
  vacant: 'Vacant building',
  demolition: 'Demolition finished',
  'licence-issued': 'Licence issued',
  'licence-ended': 'Licence ended',
  council: 'Council',
};
export const RECENT_TITLE = 'Recent records (last 90 days)';
export const RECENT_NOTE = 'Dated entries in the city and county records. These are not detected changes.';
export const HISTORY_EMPTY = 'No change on record';
/** The most rows either list shows, and the most lots the map marks (the lists are longer in the file). */
export const LIST_CAP = 500;
export const MARKER_CAP = 500;
/** Ground boxes of the lots in the open lists: a blue distinct from the status colours, the owner orange and the clicked-lot cyan. */
export const CHANGES_MARKER_CSS = '#2f4bff';

/**
 * What the Changes section compares, in plain words: the capture it was compared with, or that only one capture exists so far and when the next
 * refresh is due (the earliest `expiresOn` of the cache block, the day the page's own stale notice names), and a count of what was found.
 */
export function changesCompareLines(changes: ChangesJson | null, cache: CacheBlock | undefined): string[] {
  if (changes === null) return ['The list of changes is not available: the changes file was not found for these records.'];
  const { previousCapturedOn, capturedOn } = changes.generatedFrom;
  if (previousCapturedOn === null) {
    const due = cache === undefined ? undefined : cache.sources.map((s) => s.expiresOn).sort()[0];
    return [`Only one capture exists so far (${capturedOn}). Changes appear after the next refresh${due === undefined ? '' : `, due ${due}`}.`];
  }
  const n = changes.latest.length;
  return [
    `Compared with the capture of ${previousCapturedOn} (this capture: ${capturedOn}).`,
    n === 0 ? 'No change was detected between the two captures.' : n === 1 ? '1 change detected.' : `${count(n)} changes detected.`,
  ];
}

/** The kind filter after a click on a chip: the kind added or removed, always in the contract's order. An empty filter means every kind. */
export function toggleKind(kinds: readonly ChangeKind[], kind: ChangeKind): ChangeKind[] {
  const on = new Set(kinds);
  if (on.has(kind)) on.delete(kind);
  else on.add(kind);
  return CHANGE_KINDS.filter((k) => on.has(k));
}

/** Records per kind, every kind present (zero included), in the contract's order. */
export function changeKindCounts(records: readonly ChangeRecord[]): Record<ChangeKind, number> {
  const out = Object.fromEntries(CHANGE_KINDS.map((k) => [k, 0])) as Record<ChangeKind, number>;
  for (const r of records) out[r.kind]++;
  return out;
}

/** The history (newest first, as the file has it) narrowed to the chosen kinds (none chosen: all), at most `cap` rows; `total` counts them all. */
export function selectChanges(changes: ChangesJson | null, kinds: readonly ChangeKind[], cap = LIST_CAP): { rows: ChangeRecord[]; total: number } {
  if (changes === null) return { rows: [], total: 0 };
  const rows = kinds.length === 0 ? changes.history : changes.history.filter((r) => kinds.includes(r.kind));
  return { rows: rows.slice(0, cap), total: rows.length };
}

/** `from → to` of a change; a status change uses the card's words for its two designations. */
export function changeDetail(r: ChangeRecord): string {
  const word = (s: string) => (r.kind === 'status' ? (STATUS_WORDS[s] ?? s) : s);
  return `${word(r.from)} → ${word(r.to)}`;
}

/** One line for a change: its kind, then what it was and what it is. */
export function changeWhat(r: ChangeRecord): string {
  return `${CHANGE_KIND_LABELS[r.kind]}: ${changeDetail(r)}`;
}

/** Lot number to the table row that stands for it: the lot's primary row when the table has a piece column, else the first row that has the number. */
export function lotIndexByPin(table: ParcelTable): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < table.pin.length; i++) {
    const pin = table.pin[i] as string;
    if (pin !== '' && !out.has(pin) && !isPiece(table, i)) out.set(pin, i);
  }
  return out;
}

/** The lots the map marks for the open lists: each lot of the lists once, in list order, lots the table does not have skipped, at most `cap`. */
export function markerLots(pinIndex: ReadonlyMap<string, number>, lists: readonly (readonly { pin: string }[])[], cap = MARKER_CAP): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const list of lists) {
    for (const r of list) {
      const lot = pinIndex.get(r.pin);
      if (lot === undefined || seen.has(lot)) continue;
      seen.add(lot);
      out.push(lot);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

/** One entry of a lot's history: a detected change or a dated source record. */
export interface HistoryEntry {
  date: string;
  label: string;
  text: string;
  /** True for a detected change, false for a dated entry the source records carry. */
  detected: boolean;
}

/** A lot's own detected changes and dated source records, newest first; on one day the detected changes come first. Empty for none. */
export function lotHistory(changes: ChangesJson | null, pin: string): HistoryEntry[] {
  if (changes === null) return [];
  const detected: HistoryEntry[] = changes.history.filter((r) => r.pin === pin).map((r) => ({ date: r.detectedOn, label: CHANGE_KIND_LABELS[r.kind], text: changeDetail(r), detected: true }));
  const dated: HistoryEntry[] = changes.recent.filter((r) => r.pin === pin).map((r) => ({ date: r.date, label: RECENT_KIND_LABELS[r.kind], text: r.what, detected: false }));
  return [...detected, ...dated]
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.date < b.e.date ? 1 : a.e.date > b.e.date ? -1 : Number(b.e.detected) - Number(a.e.detected) || a.i - b.i))
    .map((x) => x.e);
}

/** The recent list's one-line summary: how many entries per kind, over what days, and what was left out and why. */
export function recentSummaryLine(changes: ChangesJson): string {
  const { from, to } = changes.recentWindow;
  const total = RECENT_KINDS.reduce((n, k) => n + changes.recentCounts[k], 0);
  const left = changes.recentSkipped;
  const leftTotal = left.noDate + left.unplaced + left.afterCapture;
  const why = [
    left.noDate > 0 ? `${count(left.noDate)} have no usable date` : '',
    left.unplaced > 0 ? `${count(left.unplaced)} fit no lot` : '',
    left.afterCapture > 0 ? `${count(left.afterCapture)} are dated after the capture` : '',
  ].filter((s) => s !== '');
  const tail = leftTotal === 0 ? '' : ` ${count(leftTotal)} more records were left out: ${why.join(', ')}.`;
  if (total === 0) return `No dated entries from ${from} to ${to}.${tail}`;
  const parts = RECENT_KINDS.filter((k) => changes.recentCounts[k] > 0).map((k) => `${count(changes.recentCounts[k])} ${RECENT_KIND_LABELS[k].toLowerCase()}`);
  return `${count(total)} entries from ${from} to ${to}: ${parts.join(', ')}.${tail}`;
}
