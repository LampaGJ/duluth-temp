// The pure rules that put a council liquor licence on a lot (issue #57). Used by scripts/build-property.mjs and test/liquor-match.test.ts.
//
// WHAT THE COUNCIL'S LIST HAS. A licensee, a trade name (the "DBA") and, on a few rows, an address note. No licence number and no lot number. So a licence is placed on
// a lot by three methods, tried in this order, and the method is recorded with the result so the page can say how a licence was placed:
//
//   address         the row's own address note parses to a house number and street that exactly one lot has (the roster matcher's address normaliser).
//   place-name      the trade name (then the licensee name) equals the name of a named OpenStreetMap place (name, alt_name, old_name, brand). Three passes, strongest
//                   first: exact after normalising; exact after also dropping the words THE, BAR, GRILL, PUB, RESTAURANT, TAVERN, SALOON, LOUNGE, BREWING, BREWERY,
//                   COMPANY, CAFE and DULUTH (the "loose" pass); one name's words wholly inside the other's with at least two words in common (the "tokens" pass).
//                   NO edit distance and no guessing at spelling. A name that matches several places (a chain) is settled by the row's address note, else it is
//                   `ambiguous` and no lot is assigned. The place's point goes to the lot that holds it, else the nearest lot within 25 m (flagged `near`).
//   matter-address  a council matter title (not a temporary licence) names the business and carries a street address that exactly one lot has.
//   unmatched       otherwise.
//
// `lookupAddress` and `placeLot` are injected, so the rules are tested without the county's lots. A lot here is always a PRIMARY row of the lot table (the bake
// maps every row of a repeated lot number to its primary row before it calls in). No clock, no Math.random, no I/O: the same input gives the same output.
import { findLot, normaliseStreetAddress } from './property.mjs';
import { distanceToSegment } from './vector.mjs';

/** A place whose point is in no lot falls back to the nearest lot within this many metres. */
export const NEAREST_LOT_METRES = 25;

// ---- names ------------------------------------------------------------------------------------------------------------------------

/** Legal forms, dropped from the end of a name in every pass (after INCORPORATED, CORPORATION and LIMITED are written INC, CORP and LTD). */
const LEGAL = new Set(['LLC', 'INC', 'CORP', 'CO', 'LTD']);
const LEGAL_WORDS = new Map([
  ['INCORPORATED', 'INC'],
  ['CORPORATION', 'CORP'],
  ['LIMITED', 'LTD'],
]);
/** Words dropped only in the loose pass (and the tokens pass): they say what kind of place it is, not which one. AND is a joiner. */
const LOOSE_WORDS = new Set(['THE', 'BAR', 'GRILL', 'PUB', 'RESTAURANT', 'TAVERN', 'SALOON', 'LOUNGE', 'BREWING', 'BREWERY', 'COMPANY', 'CAFE', 'DULUTH', 'AND']);

/** A name as upper-case words: accents read as the plain letter, apostrophes dropped, `&` read as AND, any other punctuation a space. */
function tokenise(raw) {
  const s = String(raw ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[‘’ʼ'`]/g, '')
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  return s === '' ? [] : s.split(' ').map((w) => LEGAL_WORDS.get(w) ?? w);
}

/**
 * The words of a name, legal forms dropped from its end; with `loose` the words of `LOOSE_WORDS` are dropped too. `L L C` is one word LLC first.
 */
export function nameTokens(raw, { loose = false } = {}) {
  let words = tokenise(String(raw ?? '').replace(/\bL\.?\s?L\.?\s?C\b\.?/gi, 'LLC'));
  while (words.length > 0 && LEGAL.has(words[words.length - 1])) words = words.slice(0, -1);
  return loose ? words.filter((w) => !LOOSE_WORDS.has(w)) : words;
}

/** The key two names are compared by: their words joined with a space. */
export const nameKey = (raw, opts) => nameTokens(raw, opts).join(' ');

/** The strict names of a place: its name, each part of `alt_name` (`;` separates), `old_name` and `brand`, empty ones left out, each once. */
export function placeNameKeys(place) {
  const raw = [place.name, ...String(place.altName ?? '').split(';'), place.oldName, place.brand];
  const keys = [];
  for (const r of raw) {
    const k = nameKey(r);
    if (k !== '' && !keys.includes(k)) keys.push(k);
  }
  return keys;
}

// ---- street addresses -------------------------------------------------------------------------------------------------------------

const DIRS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW']);
/** Street type words after `normaliseStreetAddress` (and the county's own abbreviations, below). */
const TYPES = new Set(['ST', 'AVE', 'RD', 'BLVD', 'DR', 'LN', 'CT', 'PL', 'TER', 'HWY', 'CIR', 'PKWY', 'ALY', 'TRL', 'SQ', 'ENT', 'WAY', 'BYPASS', 'BYPA', 'TRAIL', 'PT', 'LOOP']);
/** How the county and the council write a street type that `normaliseStreetAddress` does not know. */
const EXTRA_TYPES = new Map([
  ['ENTRANCE', 'ENT'],
  ['ENTR', 'ENT'],
  ['DRV', 'DR'],
  ['LA', 'LN'],
  ['BYPA', 'BYPASS'],
]);
const GUARD = 'MINNESOTASTREETNAME';

/** The index of the street type word of a key's words: the last one, or the one before a trailing direction; -1 when there is none. */
function typeAt(words) {
  const last = words.length - 1;
  if (last >= 2 && TYPES.has(words[last])) return last;
  if (last >= 3 && DIRS.has(words[last]) && TYPES.has(words[last - 1])) return last - 1;
  return -1;
}

/**
 * A street address as a matching key, '' when the text does not start with a house number. It is the roster matcher's normaliser (`normaliseStreetAddress`, so
 * `925 Kenwood Avenue, Duluth, MN 55803` and `925 KENWOOD AVE` agree) with three additions the county's and the council's writing needs: the county's
 * `E 2 EAST CENTRAL ENTR` (direction first) is read as `2 E CENTRAL ENT`; `ENTRANCE`, `ENTR`, `DRV` and `LA` as the street types ENT, ENT, DR and LN; and a doubled direction
 * is one. `Minnesota Avenue` keeps its name (the normaliser cuts a city name `Minnesota` from the end of an address).
 */
export function addressKey(raw) {
  let s = String(raw ?? '')
    .toUpperCase()
    .trim();
  s = s.replace(/^([NSEW])\s+(\d+)\s+/, '$2 $1 ').replace(/\bMINNESOTA\b(?=\s+(AVE|AVENUE|AV)\b)/g, GUARD);
  const base = normaliseStreetAddress(s).replace(new RegExp(GUARD, 'g'), 'MINNESOTA');
  if (base === '') return '';
  const words = base.split(' ');
  const at = typeAt(words) >= 0 ? typeAt(words) : words.length - 1 - (DIRS.has(words[words.length - 1] ?? '') ? 1 : 0);
  if (at >= 2 && EXTRA_TYPES.has(words[at])) words[at] = EXTRA_TYPES.get(words[at]);
  const out = [];
  for (const w of words) if (!(DIRS.has(w) && out[out.length - 1] === w)) out.push(w);
  return out.join(' ');
}

/** Whether a key ends in a street type (with or without a trailing direction after it). */
const hasType = (key) => typeAt(key.split(' ')) >= 0;

/** The key without its street type and a trailing direction: `321 N CENTRAL AVE` and `321 N CENTRAL` are both `321 N CENTRAL`. */
export function looseAddressKey(key) {
  if (key === '') return '';
  const words = key.split(' ');
  if (words.length > 3 && DIRS.has(words[words.length - 1] ?? '') && TYPES.has(words[words.length - 2] ?? '')) words.pop();
  if (words.length > 2 && TYPES.has(words[words.length - 1] ?? '')) words.pop();
  return words.join(' ');
}

/**
 * The index of the lots' street addresses: `entries` is `{ addr, lot }` (the lot's site address as the county writes it, and its primary row). One map by the
 * strict key and one by the loose key; a key lists each lot once.
 */
export function buildAddressIndex(entries) {
  const strict = new Map();
  const loose = new Map();
  const add = (map, key, lot) => {
    if (key === '') return;
    const list = map.get(key) ?? [];
    if (!list.includes(lot)) list.push(lot);
    map.set(key, list);
  };
  for (const { addr, lot } of entries) {
    const key = addressKey(addr);
    add(strict, key, lot);
    add(loose, looseAddressKey(key), lot);
  }
  return { strict, loose };
}

/**
 * The lot for a street address as written in a licence note or a council title: `{ lot, how: 'exact' }` when exactly one lot has that address, `{ lot, how: 'loose' }`
 * when the text leaves out its street type and exactly one lot has the address with any type; `{ lot: -1, how: 'shared' }` when two lots have it (not guessed) and
 * `{ lot: -1, how: 'none' }` when no lot does or the text has no house number.
 */
export function lookupAddress(index, raw) {
  const key = addressKey(raw);
  if (key === '') return { lot: -1, how: 'none' };
  const exact = index.strict.get(key);
  if (exact !== undefined) return exact.length === 1 ? { lot: exact[0], how: 'exact' } : { lot: -1, how: 'shared' };
  if (!hasType(key)) {
    const near = index.loose.get(key);
    if (near !== undefined) return near.length === 1 ? { lot: near[0], how: 'loose' } : { lot: -1, how: 'shared' };
  }
  return { lot: -1, how: 'none' };
}

/**
 * Every lot that has this street address, as `lookupAddress` reads it (the same strict then loose rule), when two lots share it too: [] when none does or the text has no house number.
 * A licence note whose address two lots share is not placed by `address`, but it still says which lot a place of a chain must be on.
 */
export function lotsAtAddress(index, raw) {
  const key = addressKey(raw);
  if (key === '') return [];
  const exact = index.strict.get(key);
  if (exact !== undefined) return exact.slice();
  return !hasType(key) ? (index.loose.get(key) ?? []).slice() : [];
}

/** The house number and street of a place, as one address text; '' when it lacks either. */
export const placeAddress = (place) => (place.housenumber !== '' && place.street !== '' ? `${place.housenumber} ${place.street}` : '');

/**
 * The street address a council matter title names: the house number and the words after it, just before the word "Duluth" (`508 E Superior St. Duluth, MN 55802`,
 * `At, 321 N Central Duluth`). '' when the title has no house number before a city name.
 */
export function titleAddress(title) {
  const text = String(title ?? '');
  for (const m of text.matchAll(/\bDuluth\b/gi)) {
    const words = text
      .slice(0, m.index)
      .split(/\s+/)
      .map((w) => w.replace(/,+$/, ''))
      .filter((w) => w !== '');
    for (let n = 2; n <= 7 && n <= words.length; n++) {
      if (/^\d{1,5}$/.test(words[words.length - n])) return words.slice(words.length - n).join(' ');
    }
  }
  return '';
}

// ---- a place on a lot -------------------------------------------------------------------------------------------------------------

/** The nearest row of the lot index to a point (pixels) within `maxPx`, by the distance to its outline; ties go to the lower row; -1 when none. */
function nearestRow(index, x, y, maxPx, eligible) {
  const cellOf = (v, lo) => Math.floor((v - lo) / index.cell);
  const c0 = Math.max(0, cellOf(x - maxPx, index.minX));
  const c1 = Math.min(index.cols - 1, cellOf(x + maxPx, index.minX));
  const r0 = Math.max(0, cellOf(y - maxPx, index.minY));
  const r1 = Math.min(index.rows - 1, cellOf(y + maxPx, index.minY));
  const rows = new Set();
  for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) for (let k = index.start[cy * index.cols + cx]; k < index.start[cy * index.cols + cx + 1]; k++) rows.add(index.items[k]);
  let best = -1;
  let bestDistance = Infinity;
  for (const row of [...rows].sort((a, b) => a - b)) {
    if (!eligible(row)) continue;
    const b = index.boxes[row];
    if (Math.max(b[0] - x, 0, x - b[2]) > maxPx || Math.max(b[1] - y, 0, y - b[3]) > maxPx) continue;
    let d = Infinity;
    for (const ring of index.lots[row].rings) for (let i = 0; i < ring.length - 1; i++) d = Math.min(d, distanceToSegment([x, y], ring[i], ring[i + 1]));
    if (d <= maxPx && d < bestDistance) {
      best = row;
      bestDistance = d;
    }
  }
  return best;
}

/**
 * The lot a named place stands on: the lot whose outline holds its point (`near` false), else the nearest lot within `NEAREST_LOT_METRES` (`near` true), as the
 * PRIMARY row of that lot. Null when no lot is that close or the lot is not eligible (not a City of Duluth lot). `ctx`: `index` (`buildLotIndex` over every row of the
 * table, outlines in pixels), `project(lon, lat) => [x, y]` pixels, `metresPerPixel`, `primaryOf` (row to its lot's primary row) and `eligible(primaryRow)`.
 */
export function placeToLot(place, ctx) {
  const [x, y] = ctx.project(place.lon, place.lat);
  const holding = ctx.index.lots.length === 0 ? -1 : findLot(ctx.index, x, y);
  if (holding >= 0) {
    const lot = ctx.primaryOf[holding];
    return ctx.eligible(lot) ? { lot, near: false } : null;
  }
  const row = nearestRow(ctx.index, x, y, NEAREST_LOT_METRES / ctx.metresPerPixel, (r) => ctx.eligible(ctx.primaryOf[r]));
  return row < 0 ? null : { lot: ctx.primaryOf[row], near: true };
}

// ---- the matching ------------------------------------------------------------------------------------------------------------------

const PASSES = ['exact', 'loose', 'tokens'];

/** True when `words` holds `run` as a run of consecutive words. */
function containsRun(words, run) {
  if (run.length === 0) return false;
  for (let i = 0; i + run.length <= words.length; i++) {
    let j = 0;
    while (j < run.length && words[i + j] === run[j]) j++;
    if (j === run.length) return true;
  }
  return false;
}

/**
 * Words that name where a place is or what kind of place it is, not which one: the tokens pass does not count them as shared words ("Lake Superior Zoo" and "Lake Superior
 * Brewing" share two words and are two places). Dropped only when counting shared words in the tokens pass; the exact and loose passes compare whole names.
 */
const GENERIC = new Set([
  'LAKE',
  'LAKES',
  'SUPERIOR',
  'NORTH',
  'SOUTH',
  'EAST',
  'WEST',
  'NORTHERN',
  'SOUTHERN',
  'EASTERN',
  'WESTERN',
  'CANAL',
  'PARK',
  'POINT',
  'HARBOR',
  'SHORE',
  'HILL',
  'HILLS',
  'RIVER',
  'BAY',
  'ARROWHEAD',
  'NORTHLAND',
  'GREAT',
  'CENTER',
  'CENTRAL',
  'MAIN',
  'MINNESOTA',
  'CITY',
  'DOWNTOWN',
  'AMERICAN',
  'STATE',
  'ST',
  'AVE',
]);

/** A matter whose title says it is a temporary licence is an event, not where the business is. */
const isTemporary = (title) => /\btemp(orary)?\b/i.test(title);

/** The runs of words of a name to look for in a title: the strict one, then the loose one; a run needs at least four characters. */
function titleRuns(raw) {
  const runs = [];
  for (const loose of [false, true]) {
    const run = nameTokens(raw, { loose });
    if (run.length > 0 && run.join(' ').length >= 4 && !runs.some((r) => r.join(' ') === run.join(' '))) runs.push(run);
  }
  return runs;
}

/** Whether a street-only note (`Woodland`, `Canal Park`) fits a place's street: every word of the note is a word of the street. */
function streetOnlyFits(note, place) {
  const words = (raw) => {
    const k = addressKey(`1 ${raw}`);
    return k === '' ? [] : k.split(' ').slice(1);
  };
  const want = words(note);
  const have = words(place.street);
  return want.length > 0 && want.every((w) => have.includes(w));
}

/**
 * Whether a licence's address note fits a place: the place stands on a lot that has that address (`lotsAt`), or its own address tags say the same address (or, when the note
 * leaves out its street type, the same address without it); or, for a street name alone, the place's street holds those words.
 */
function noteFits(note, place, lot, lotsAt) {
  const nk = addressKey(note);
  if (nk === '') return streetOnlyFits(note, place);
  if (lotsAt(note).includes(lot)) return true;
  const pk = addressKey(placeAddress(place));
  if (pk === '') return false;
  return pk === nk || (!hasType(nk) && looseAddressKey(pk) === nk);
}

/**
 * Put every licence on a lot, or say why not. `licences`: `{ category, licensee, tradeName, addressNote, row }`; `places`: the pinned OpenStreetMap places; `matters`:
 * council matters `{ id, file, date, title, type, status }`; `lookupAddress(text)` as `lookupAddress` above bound to the lots (and `lotsAt(text)`, optional, as `lotsAtAddress`);
 * `placeLot(place)` gives `{ lot, near }` or null (`placeToLot` bound to the lots). Returns one result per licence, in the licences' order:
 * `{ row, method, lot, near, place, pass, via, candidates, matter }` with `method` one of `address`, `place-name`, `matter-address`, `ambiguous`, `unmatched`; `lot` is
 * -1 unless the method placed it; `place` is `{ type, id }` for `place-name`; `pass` is `exact`, `loose` or `tokens`; `via` says which name matched; `candidates` counts
 * the places or lots an `ambiguous` result could not choose between; `matter` is `{ id, file }` for `matter-address`.
 */
export function matchPremises({ licences, places, matters, lookupAddress: lookup, lotsAt: lotsAtGiven, placeLot }) {
  const lotsAt =
    lotsAtGiven ??
    ((text) => {
      const found = lookup(text);
      return found.lot >= 0 ? [found.lot] : [];
    });
  // Only places that stand on a lot are candidates: a place in Wisconsin, or off every lot, cannot be where a City of Duluth licence is.
  const placeable = [];
  for (const place of places) {
    const at = placeLot(place);
    if (at === null) continue;
    const keys = placeNameKeys(place);
    const tokenSets = [place.name, ...String(place.altName ?? '').split(';'), place.oldName, place.brand].map((n) => nameTokens(n, { loose: true })).filter((t) => t.length > 0);
    placeable.push({ place, at, keys, looseKeys: tokenSets.map((t) => t.join(' ')), tokenSets });
  }
  const usable = matters.filter((m) => !isTemporary(m.title));
  const matterAddresses = usable.map((m) => ({ m, address: titleAddress(m.title) })).filter((x) => x.address !== '');

  const fits = (pass, raw, p) => {
    if (pass === 'exact') {
      const k = nameKey(raw);
      return k !== '' && p.keys.includes(k);
    }
    const loose = nameTokens(raw, { loose: true });
    if (loose.length === 0) return false;
    if (pass === 'loose') return p.looseKeys.includes(loose.join(' '));
    return p.tokenSets.some((b) => {
      const shared = loose.filter((w) => b.includes(w));
      return shared.filter((w) => !GENERIC.has(w)).length >= 2 && (shared.length === loose.length || shared.length === b.length);
    });
  };

  const byPlaceName = (l) => {
    const names = [
      ['trade name', l.tradeName],
      ['licensee name', l.licensee],
    ].filter(([, raw]) => String(raw ?? '').trim() !== '');
    for (const pass of PASSES) {
      for (const [via, raw] of names) {
        const found = placeable.filter((p) => fits(pass, raw, p));
        if (found.length === 0) continue;
        // The one place with the name is not the place when its own address tags contradict the licence row's address note (the note names another street); a place with no address
        // tag cannot be contradicted. Several places are settled below, by the note.
        if (found.length === 1 && l.addressNote !== '' && found[0].place.street !== '' && !noteFits(l.addressNote, found[0].place, found[0].at.lot, lotsAt)) continue;
        const sameLot = (list) => list.every((p) => p.at.lot === list[0].at.lot);
        let chosen = found;
        if (found.length > 1 && !sameLot(found) && l.addressNote !== '') chosen = found.filter((p) => noteFits(l.addressNote, p.place, p.at.lot, lotsAt));
        if (chosen.length > 0 && sameLot(chosen)) return { status: 'one', lot: chosen[0].at.lot, near: chosen[0].at.near, place: { type: chosen[0].place.type, id: chosen[0].place.id }, pass, via };
        return { status: 'ambiguous', candidates: chosen.length > 0 ? chosen.length : found.length };
      }
    }
    return { status: 'none' };
  };

  const byMatter = (l) => {
    const names = [
      ['trade name', l.tradeName],
      ['licensee name', l.licensee],
    ].filter(([, raw]) => String(raw ?? '').trim() !== '');
    const hits = [];
    for (const { m, address } of matterAddresses) {
      const words = tokenise(m.title);
      for (const [via, raw] of names) {
        if (!titleRuns(raw).some((run) => containsRun(words, run))) continue;
        const found = lookup(address);
        if (found.lot >= 0) hits.push({ lot: found.lot, matter: { id: m.id, file: m.file }, via });
        break;
      }
    }
    const lots = [...new Set(hits.map((h) => h.lot))];
    if (lots.length === 1) return { status: 'one', ...hits[0] };
    return lots.length > 1 ? { status: 'ambiguous', candidates: lots.length } : { status: 'none' };
  };

  return licences.map((l) => {
    const base = { row: l.row, lot: -1, near: false, place: null, pass: null, via: null, candidates: 0, matter: null };
    if (l.addressNote !== '') {
      const found = lookup(l.addressNote);
      if (found.lot >= 0) return { ...base, method: 'address', lot: found.lot };
    }
    const named = byPlaceName(l);
    if (named.status === 'one') return { ...base, method: 'place-name', lot: named.lot, near: named.near, place: named.place, pass: named.pass, via: named.via };
    const council = byMatter(l);
    if (council.status === 'one') return { ...base, method: 'matter-address', lot: council.lot, matter: council.matter, via: council.via };
    if (named.status === 'ambiguous') return { ...base, method: 'ambiguous', candidates: named.candidates };
    if (council.status === 'ambiguous') return { ...base, method: 'ambiguous', candidates: council.candidates };
    return { ...base, method: 'unmatched' };
  });
}

/**
 * The lot of each council matter, for the change feed: the lot of the matched licence whose TRADE name the title names (strict run, then loose run), or -1 when the
 * title names none, or names licences on different lots, or only a licence that is on no lot. `premises`: `{ tradeName, licensee, lot }`.
 */
export function councilMatterLots(matters, premises) {
  const named = premises.filter((p) => p.lot >= 0).map((p) => ({ lot: p.lot, runs: titleRuns(p.tradeName) }));
  return matters.map((m) => {
    const words = tokenise(m.title);
    const lots = new Set(named.filter((p) => p.runs.some((run) => containsRun(words, run))).map((p) => p.lot));
    return lots.size === 1 ? [...lots][0] : -1;
  });
}
