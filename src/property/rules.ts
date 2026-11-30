/**
 * The property layer's pure rules (issue #55): the colour codes the building shader reads, the value scale and its legend, the
 * owner ranking and filter, an owner's lots and their box, the detail card's rows and the plain words for the rental basis. No DOM,
 * no three.js: everything here is tested in node (`test/property-ui-rules.test.ts`).
 */

import {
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

export type PropertyMode = 'value' | 'rental' | 'owner' | 'status';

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

/** The cache in plain words: what it is, where each part came from and when, how often it is refreshed, and that it is not republished. */
export function cacheLine(cache: CacheBlock): string {
  const parts = cache.sources.map((s) => `${s.name} from ${withArticle(s.publisher)} captured ${s.capturedOn}`).join(', ');
  const every = cache.maxAgeDays === 1 ? 'every day' : `every ${cache.maxAgeDays} days`;
  return `A cached copy of public records: ${parts}. The cache is refreshed from the source ${every} and is not republished.`;
}

/**
 * A calm notice when `today` (a `YYYY-MM-DD` day, UTC) is after the day a source's copy stopped being fresh; null while every source is fresh,
 * and when the sidecar has no cache block. The date named is the earliest such day. ISO days compare correctly as text.
 */
export function cacheNotice(cache: CacheBlock | undefined, today: string): string | null {
  if (!cache) return null;
  const past = cache.sources.map((s) => s.expiresOn).filter((d) => today > d).sort();
  const first = past[0];
  return first === undefined ? null : `This cache is past its refresh date (${first}). The records may have changed at the source.`;
}

/** The one-glance summary at the top of the panel, in plain words. */
export function datasetSummary(sidecar: ParcelsJson): string[] {
  const c = sidecar.counts;
  const counts = `${count(c.parcels)} county lots, ${count(c.owners)} owners after grouping`;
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
 * ... 7 unknown; a table with no status columns reads as unknown). Always 0 for a building on no lot.
 */
export function buildingCodes(link: Uint32Array, table: ParcelTable, mode: PropertyMode, ownerIndex: number | null, out: Uint8Array<ArrayBuffer> = new Uint8Array(link.length)): Uint8Array<ArrayBuffer> {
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

/** The card's short word for a designation. */
const STATUS_WORDS: Record<string, string> = {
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

/** One legend row per designation, in order: its name, label, colour and lot count (the sidecar's count when it has one, else counted from the table). */
export function statusLegend(table: ParcelTable, sidecar: ParcelsJson): { name: string; label: string; css: string; count: number }[] {
  const counted = new Array<number>(STATUS_ORDER.length).fill(0);
  for (const s of table.status ?? []) counted[s] = (counted[s] ?? 0) + 1;
  return STATUS_ORDER.map((name, i) => ({ name, label: STATUS_LABELS[name] ?? name, css: STATUS_CSS[name] ?? MUTED_CSS, count: sidecar.status?.perStatus[name] ?? counted[i] ?? 0 }));
}

const isCondemnedOrVacant = (s: number | undefined) => s === 1 || s === 2;

/** Owners ranked by their condemned or vacant lots (a count each), largest first, ties by owner index; the owners with none are left out. */
export function condemnedOrVacantByOwner(table: ParcelTable, limit = 15): { index: number; name: string; count: number }[] {
  if (!table.status) return [];
  const per = new Map<number, number>();
  for (let i = 0; i < table.pin.length; i++) if (isCondemnedOrVacant(table.status[i])) per.set(table.owner[i] as number, (per.get(table.owner[i] as number) ?? 0) + 1);
  return [...per.entries()]
    .map(([index, n]) => ({ index, name: table.owners[index]?.name ?? '', count: n }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .slice(0, limit);
}

/** The condemned or vacant lots that also carry an active rental licence (status is first match, so the rental column still says it). */
export function condemnedOrVacantAlsoLicensed(table: ParcelTable): number {
  if (!table.status) return 0;
  let n = 0;
  for (let i = 0; i < table.pin.length; i++) if (isCondemnedOrVacant(table.status[i]) && table.rental[i] === RENTAL_LICENSED) n++;
  return n;
}

export function alsoLicensedLine(n: number): string {
  if (n === 0) return 'No condemned or vacant lot also carries an active rental licence';
  return n === 1 ? '1 condemned or vacant lot also carries an active rental licence' : `${count(n)} condemned or vacant lots also carry an active rental licence`;
}

/** The lots Status mode draws a ground box for: demolished, condemned, vacant or county-held, and no building stands on them. */
export function statusBoxLots(table: ParcelTable, link: Uint32Array): number[] {
  if (!table.status) return [];
  const has = new Set<number>();
  for (let i = 0; i < link.length; i++) has.add(link[i] as number);
  const out: number[] = [];
  for (let i = 0; i < table.pin.length; i++) if ((table.status[i] ?? STATUS_ORDER.length) <= 3 && !has.has(i)) out.push(i);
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

/** Per owner: the lots marked licensed (`RENTAL_LICENSED`), their units and value, counted from the table. */
export function licensedTotals(table: ParcelTable): { lots: Uint32Array; units: Float64Array; value: Float64Array } {
  const m = table.owners.length;
  const lots = new Uint32Array(m);
  const units = new Float64Array(m);
  const value = new Float64Array(m);
  for (let i = 0; i < table.pin.length; i++) {
    if (table.rental[i] !== RENTAL_LICENSED) continue;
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
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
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

/** Lots of these with no building linked to them (the owner's empty lots get a ground marker). */
export function lotsWithoutBuilding(link: Uint32Array, lots: readonly number[]): number[] {
  const has = new Set<number>();
  for (let i = 0; i < link.length; i++) has.add(link[i] as number);
  return lots.filter((l) => !has.has(l));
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
export function parcelCard(table: ParcelTable, index: number, basis: ParcelsJson['rentalBasis']): { title: string; rows: CardRow[]; otherNames: string[]; ownerIndex: number; flagLines: string[] } | null {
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
