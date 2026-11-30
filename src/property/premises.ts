/**
 * The licensed premises on the page (issue #57): the groups of a liquor licence category and their colours, the building codes of the Licensed premises mode, the
 * wording of the lot card and the legend, and the list with its filter. Pure, tested in node (`test/premises-ui-rules.test.ts`); `propertyUi.ts` builds the DOM.
 *
 * The data is the council's yearly renewal list (`premises.json`, `PremisesJsonSchema`). Each licence is on a lot or not, and the method says how it was placed:
 * the list has no lot number, so a placement is by an address note, by the name of a place on the map or by a council record, and can be wrong.
 *
 * @pocTriage: not a throwaway. This is the committed page rule set of the Licensed premises mode (issue #57); it reads the contract's `PremisesJson` and `ParcelTable`.
 */

import type { LiquorMethod, ParcelTable, PremisesJson, PremisesRecord } from './contract';

/** The groups of a category, in the order of the shader's palette (building code 1 to 5). */
export const LIQUOR_GROUPS = ['on-sale', 'off-sale', 'producer', 'club', 'other'] as const;
export type LiquorGroup = (typeof LIQUOR_GROUPS)[number];

/** The group a lot takes when it has licences of several groups: the first of these. A bar that also brews is a bar on the map. */
const PRIORITY: readonly LiquorGroup[] = ['on-sale', 'producer', 'club', 'off-sale', 'other'];

export const LIQUOR_GROUP_CSS: Record<LiquorGroup, string> = {
  'on-sale': '#e03131',
  'off-sale': '#1971c2',
  producer: '#7048e8',
  club: '#2f9e44',
  other: '#868e96',
};
export const LIQUOR_GROUP_LABELS: Record<LiquorGroup, string> = {
  'on-sale': 'On sale (drinks served on the premises)',
  'off-sale': 'Off sale (sold to take away)',
  producer: 'Brewer, distiller or cidery',
  club: 'Club',
  other: 'Other category',
};

/** The building code of a lot with no licence: the muted colour in the shader's palette (codes 1 to 5 are the groups, 0 is "no lot"). */
export const LICENSED_NONE = 6;

/** Which group a council category belongs to. A category this code does not know is `other`, never one of the four silently. */
export function categoryGroup(name: string): LiquorGroup {
  if (/^(brewer|microdistiller|cidery)/i.test(name)) return 'producer';
  if (/\bclub\b/i.test(name)) return 'club';
  if (/^off sale/i.test(name)) return 'off-sale';
  if (/^(on sale|combination)/i.test(name)) return 'on-sale';
  return 'other';
}

/** The building code of a table row in Licensed mode: 1 to 5 for the group (`LIQUOR_GROUPS` order), `LICENSED_NONE` for a lot with no licence. A piece carries its lot's mask. */
export function lotCode(table: ParcelTable, row: number): number {
  const mask = table.liquorTypes?.[row] ?? 0;
  const categories = table.liquorCategories ?? [];
  if (mask === 0) return LICENSED_NONE;
  let best = PRIORITY.length;
  for (let i = 0; i < categories.length; i++) {
    if ((mask & (1 << i)) === 0) continue;
    best = Math.min(best, PRIORITY.indexOf(categoryGroup(categories[i] ?? '')));
  }
  const group = PRIORITY[best];
  return group === undefined ? LICENSED_NONE : 1 + LIQUOR_GROUPS.indexOf(group);
}

/** `#rrggbb` as sRGB 0..1, as the building palette is. */
const cssRgb = (css: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16) / 255) as [number, number, number];

/** The seven colours the building shader reads in Licensed mode: the five groups, then the muted colour for a lot with no licence (twice, the palette has seven slots). */
export function licensedPalette(muted: readonly number[]): [number, number, number][] {
  const m = [muted[0] ?? 0, muted[1] ?? 0, muted[2] ?? 0] as [number, number, number];
  return [...LIQUOR_GROUPS.map((g) => cssRgb(LIQUOR_GROUP_CSS[g])), m, m];
}

// ---- the words -------------------------------------------------------------------------------------------------------------------

/** How a licence was placed, in plain words (the three methods that place one), or why it was not. */
export function methodWords(method: LiquorMethod): string {
  switch (method) {
    case 'address':
      return 'matched by address';
    case 'place-name':
      return 'matched to a named place on the map';
    case 'matter-address':
      return 'matched from a council record';
    case 'ambiguous':
      return 'not placed: the name fits several places';
    default:
      return 'not placed';
  }
}

export const PLACEMENT_CAVEAT =
  'The council’s list has no lot number. A licence is put on a lot by an address note, by the name of a place on the map, or by a council record. A placement is by name and may be wrong.';
export const CAPACITY_LINE = 'Occupant capacity is not published as data by the city or the state.';

const num = (n: number) => n.toLocaleString('en-US');

/** The number of licences placed on a lot. */
export const placedCount = (p: PremisesJson): number => p.licences.filter((l) => l.lot >= 0).length;

/** The legend's one line: where the list is from and how many licences could be placed. */
export function legendSource(p: PremisesJson): string {
  return `From the city council's yearly renewal list (${p.matter.file}, ${p.matter.date}). ${num(placedCount(p))} of ${num(p.licences.length)} licences could be placed on a lot; the rest are listed below.`;
}

/** One legend row per group, in palette order: licences placed on a lot and licences in all, with the group's colour and label. */
export function groupCounts(p: PremisesJson): { group: LiquorGroup; label: string; css: string; placed: number; total: number }[] {
  const groupOf = p.categories.map(categoryGroup);
  return LIQUOR_GROUPS.map((group) => {
    const mine = p.licences.filter((l) => groupOf[l.category] === group);
    return { group, label: LIQUOR_GROUP_LABELS[group], css: LIQUOR_GROUP_CSS[group], placed: mine.filter((l) => l.lot >= 0).length, total: mine.length };
  });
}

// ---- a lot's licences, and the list ----------------------------------------------------------------------------------------------

/** The licences placed on a lot (the lot's primary row, as `premises.json` names it), in the council's order. */
export const licencesOnLot = (p: PremisesJson, lot: number): PremisesRecord[] => (lot < 0 ? [] : p.licences.filter((l) => l.lot === lot));

/** One licence on the lot card: its category, the name it trades under (the licensee when it has none), the licensee, and how it was placed. */
export function licenceRow(p: PremisesJson, l: PremisesRecord): { category: string; name: string; licensee: string; how: string } {
  return { category: p.categories[l.category] ?? '', name: l.trade !== '' ? l.trade : l.licensee, licensee: l.licensee, how: methodWords(l.method) };
}

/** The table rows (primary rows) that carry at least one licence, once each, in table order: where the map marks premises. */
export const licensedLotRows = (p: PremisesJson): number[] => [...new Set(p.licences.filter((l) => l.lot >= 0).map((l) => l.lot))].sort((a, b) => a - b);

export interface ListedLicence {
  /** The licence's place in the council's list. */
  index: number;
  name: string;
  licensee: string;
  category: number;
  categoryName: string;
  placed: boolean;
  /** The table row to select; -1 when the licence is not placed. */
  lot: number;
  /** The lot's street address, or `not placed`. */
  where: string;
  /** How it was placed, or why not. */
  detail: string;
}

/** Lower case, apostrophes dropped, every other mark a space, white space collapsed: what a text filter compares. */
const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Every licence of the list in the council's order, narrowed to one category (`category`, an index into the file's categories; null for all) and to those whose trade name,
 * licensee, category or lot address holds the filter text (`text`; empty for all).
 */
export function listLicences(p: PremisesJson, table: ParcelTable, category: number | null, text: string): ListedLicence[] {
  const q = plain(text);
  const rows: ListedLicence[] = [];
  p.licences.forEach((l, index) => {
    if (category !== null && l.category !== category) return;
    const row = licenceRow(p, l);
    const placed = l.lot >= 0;
    const where = placed ? (table.addr[l.lot] ?? '') || 'no street address' : 'not placed';
    if (q !== '' && !plain(`${row.name} ${row.licensee} ${row.category} ${placed ? where : ''}`).includes(q)) return;
    rows.push({ index, name: row.name, licensee: row.licensee, category: l.category, categoryName: row.category, placed, lot: l.lot, where, detail: row.how });
  });
  return rows;
}
