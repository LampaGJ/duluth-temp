// Change detection for the property layer (issue #56): what changed between two captures of the public records, kept for good in a history file,
// and the dated source records of the last 90 days. Used by scripts/build-property.mjs, scripts/simulate-property-change.mjs and the tests.
// No clock, no Math.random, no network, no disk: dates are arguments, every sort compares code units, and the same inputs give the same bytes.
//
// DIFF. `diffLotTables(previous, next, detectedOn)` compares two baked lot tables (the columnar form of src/property/contract.ts) lot by lot. A lot is
// found again by its county lot number (`pin`). Where one lot number occurs on more than one row (about 1,200 rows of 69,000 share a number: condominium
// units, split parcels) the key is the lot number plus the row's order among its duplicates (`pin`, `pin#1`, `pin#2`, ...), so the first row of a number
// is compared with the first row of that number in the other table. A row with no lot number cannot be found again and is left out. A lot that only
// moved position in the table is not a change. A group of columns is compared only when BOTH tables carry it (a table that gains the status columns
// would otherwise report every lot as changed).
// PIECES. One lot number can be several map features (pieces) that repeat the lot's record (the table's `piece` column: 0 the lot's primary row, 1 a further
// piece). When either table has the column, the comparison is by lot: only primary rows are compared, keyed by the lot number alone, so a change found on
// every piece of a lot is reported ONCE (on the primary row), and a lot that gained or lost a piece is not a lot that appeared or went away. A table with
// no piece column (a bake made before it) gets the same flags from the same rule (`lotPieces`, the largest `emvTotal`, a tie to the first row, which is the
// lowest county feature id because the capture keeps that order). Where neither table has the column the duplicate keys above apply unchanged.
//
// PREMISES (issue #57). `diffPremises` compares the liquor licences placed on lots between two bakes (the premises files, with the lot tables that give each lot index its lot
// number): by (normalised trade name, category), one record per lot. It runs only when BOTH bakes have a premises file, so the first bake that has one reports no flood of
// licences that "appeared".
//
// HISTORY. One line per detected change in `data/cache/property-history.jsonl`, appended each time a bake sees newer captures than the baked files it is
// replacing, never rewritten. A `run` line records each comparison (also one that found nothing); every line carries the run key (sha256 of the
// previous and the new data input hashes), so the same comparison run twice appends once.
import { createHash } from 'node:crypto';
import { ACTIVE_STATUSES, buildLotLookup, licenceFields, locateLot, lotPieces, normaliseStreetAddress } from './property.mjs';
import { nameKey } from './liquor-match.mjs';
import { FLAG_DELINQUENT, FLAG_PROJECTED_FORFEIT, inspectionFields, isDemolitionPermit, permitFields } from './property-status.mjs';

/** The kinds of detected change, and the kinds of dated source record, in the order the contract lists them (src/property/contract.ts). */
export const CHANGE_KINDS = ['status', 'licence', 'homestead', 'tax', 'owner', 'value', 'lot', 'premises'];
export const RECENT_KINDS = ['placard', 'vacant', 'demolition', 'licence-issued', 'licence-ended', 'council'];
/** A value move is a change only when it is at least this share of the earlier value AND at least this many dollars; smaller moves are noise. */
export const VALUE_MIN_SHARE = 0.1;
export const VALUE_MIN_DOLLARS = 10_000;
/** The window of dated source records (days before the newest capture date), and the caps on what `changes.json` keeps. */
export const RECENT_WINDOW_DAYS = 90;
export const RECENT_CAP = 1000;
export const HISTORY_CAP = 2000;
/** A council matter's title is cut to this many characters in the dated list. */
const COUNCIL_TITLE_CHARS = 200;

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// ---- days ------------------------------------------------------------------------------------------------------------------------------

/** `YYYY-MM-DD` when `s` is a real calendar day, else ''. */
function realDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m === null) return '';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const back = new Date(Date.UTC(y, mo - 1, d));
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? s : '';
}
/** The day `n` days after `day` (negative: before), UTC arithmetic. */
function shiftDay(day, n) {
  const [y, mo, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d + n)).toISOString().slice(0, 10);
}
const dayOf = (v) => realDay(text(v).slice(0, 10));

// ---- the diff --------------------------------------------------------------------------------------------------------------------------

/** Lot key to row index: the lot number, and for a repeated number `pin#1`, `pin#2` in row order. Rows with no lot number are left out. */
export function keyLots(table) {
  const seen = new Map();
  const keys = new Map();
  for (let i = 0; i < table.pin.length; i++) {
    const pin = table.pin[i] ?? '';
    if (pin === '') continue;
    const n = seen.get(pin) ?? 0;
    seen.set(pin, n + 1);
    keys.set(n === 0 ? pin : `${pin}#${n}`, i);
  }
  return keys;
}

/**
 * Lot number to the row of the lot's primary row, for a table that has (or is given) piece flags: pieces are left out, rows with no lot number too. The flags are
 * the table's `piece` column, else derived with `lotPieces` from the lot numbers and `emvTotal` (a tie goes to the first row).
 */
export function keyPrimaryLots(table) {
  const piece = table.piece ?? lotPieces(table.pin.map((pin, i) => ({ pin, value: table.emvTotal[i] ?? 0, objectId: i }))).piece;
  const keys = new Map();
  for (let i = 0; i < table.pin.length; i++) {
    const pin = table.pin[i] ?? '';
    if (pin !== '' && piece[i] === 0) keys.set(pin, i);
  }
  return keys;
}

const usd = (v) => (v > 0 ? `$${String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}` : 'unknown');
const LICENCE_WORDS = ['', 'single family', 'duplex', 'multi dwelling'];

const hasStatusColumns = (t) => t.status !== undefined && t.statuses !== undefined && t.statusNote !== undefined;
const hasLicenceColumns = (t) => t.licType !== undefined && t.licStatus !== undefined && t.licStatuses !== undefined;
const hasTaxColumns = (t) => t.flags !== undefined && t.forfeitYear !== undefined;

const statusName = (t, i) => t.statuses?.[t.status?.[i] ?? -1] ?? '';
const licenceText = (t, i) => {
  const type = t.licType?.[i] ?? 0;
  if (type === 0) return 'no licence';
  const status = t.licStatuses?.[t.licStatus?.[i] ?? 0] ?? '';
  return `${LICENCE_WORDS[type] ?? 'rental'} licence${status === '' ? '' : `, ${status}`}`;
};
const forfeitText = (t, i) => {
  if (((t.flags?.[i] ?? 0) & FLAG_PROJECTED_FORFEIT) === 0) return 'no projected forfeiture';
  const year = t.forfeitYear?.[i] ?? 0;
  return year > 0 ? `forfeiture projected for ${year}` : 'forfeiture projected';
};
const ownerText = (t, i) => {
  const o = t.owners[t.owner[i] ?? -1];
  if (o === undefined) return '';
  return o.mail === '' ? o.name : `${o.name} (${o.mail})`;
};
const ownerKey = (t, i) => {
  const o = t.owners[t.owner[i] ?? -1];
  return o === undefined ? '' : `${o.name}\u0000${o.mail}`;
};

/**
 * The change records between two lot tables, sorted by lot number, kind, from, to, note and address (code units). Each is
 * `{ kind, pin, addr, from, to, note, detectedOn }`; `detectedOn` is the date given (the newest capture date of the new capture, never the clock).
 */
export function diffLotTables(previous, next, detectedOn) {
  // By lot (primary rows only) when either table carries the piece column; else by lot number and duplicate order.
  const byLot = previous.piece !== undefined || next.piece !== undefined;
  const before = byLot ? keyPrimaryLots(previous) : keyLots(previous);
  const after = byLot ? keyPrimaryLots(next) : keyLots(next);
  const status = hasStatusColumns(previous) && hasStatusColumns(next);
  const licence = hasLicenceColumns(previous) && hasLicenceColumns(next);
  const tax = hasTaxColumns(previous) && hasTaxColumns(next);
  const out = [];
  const add = (kind, t, i, from, to, note) => out.push({ kind, pin: t.pin[i] ?? '', addr: t.addr[i] ?? '', from, to, note, detectedOn });

  for (const [key, i] of before) {
    if (!after.has(key)) add('lot', previous, i, 'on record', 'not on record', 'The lot is no longer in the county records');
  }
  for (const [key, j] of after) {
    const i = before.get(key);
    if (i === undefined) {
      add('lot', next, j, 'not on record', 'on record', 'The lot appeared in the county records');
      continue;
    }
    if (status) {
      const a = statusName(previous, i);
      const b = statusName(next, j);
      if (a !== b) {
        const noteOf = (t, k) => text(t.statusNote?.[k]) || 'no evidence note';
        add('status', next, j, a, b, `Was: ${noteOf(previous, i)}. Now: ${noteOf(next, j)}`);
      }
    }
    if (licence) {
      const a = licenceText(previous, i);
      const b = licenceText(next, j);
      if (a !== b) {
        const typeA = previous.licType?.[i] ?? 0;
        const typeB = next.licType?.[j] ?? 0;
        let note;
        if (typeA === 0) note = 'A rental licence appeared on this lot';
        else if (typeB === 0) note = 'The rental licence is no longer on record';
        else {
          const statusA = previous.licStatuses?.[previous.licStatus?.[i] ?? 0] ?? '';
          const statusB = next.licStatuses?.[next.licStatus?.[j] ?? 0] ?? '';
          note = typeA !== typeB && statusA !== statusB ? 'The licence type and status changed' : typeA !== typeB ? 'The licence type changed' : 'The licence status changed';
        }
        add('licence', next, j, a, b, note);
      }
    }
    const hA = previous.homestead[i] === 1;
    const hB = next.homestead[j] === 1;
    if (hA !== hB)
      add(
        'homestead',
        next,
        j,
        hA ? 'homestead flag' : 'no homestead flag',
        hB ? 'homestead flag' : 'no homestead flag',
        hB ? 'The county homestead flag was set' : 'The county homestead flag was cleared',
      );
    if (tax) {
      const dA = ((previous.flags?.[i] ?? 0) & FLAG_DELINQUENT) !== 0;
      const dB = ((next.flags?.[j] ?? 0) & FLAG_DELINQUENT) !== 0;
      if (dA !== dB)
        add(
          'tax',
          next,
          j,
          dA ? 'delinquent' : 'not delinquent',
          dB ? 'delinquent' : 'not delinquent',
          dB ? 'The county marked the property tax delinquent' : 'The county no longer marks the property tax delinquent',
        );
      const fA = forfeitText(previous, i);
      const fB = forfeitText(next, j);
      if (fA !== fB) {
        const onA = ((previous.flags?.[i] ?? 0) & FLAG_PROJECTED_FORFEIT) !== 0;
        const onB = ((next.flags?.[j] ?? 0) & FLAG_PROJECTED_FORFEIT) !== 0;
        add('tax', next, j, fA, fB, !onA ? 'The county projects forfeiture of this lot' : !onB ? 'The county no longer projects forfeiture of this lot' : 'The projected forfeiture year changed');
      }
    }
    if (ownerKey(previous, i) !== ownerKey(next, j)) add('owner', next, j, ownerText(previous, i), ownerText(next, j), 'The taxpayer of record changed');
    const vA = previous.emvTotal[i] ?? 0;
    const vB = next.emvTotal[j] ?? 0;
    const delta = Math.abs(vB - vA);
    // Integer test: delta / vA >= VALUE_MIN_SHARE, written without a division so exactly 10 percent counts.
    if (delta >= VALUE_MIN_DOLLARS && delta >= vA * VALUE_MIN_SHARE) {
      const note =
        vA === 0
          ? 'The estimated market value appeared'
          : vB === 0
            ? 'The estimated market value is no longer on record'
            : `The estimated market value ${vB > vA ? 'rose' : 'fell'} ${Math.round((delta / vA) * 100)}%`;
      add('value', next, j, usd(vA), usd(vB), note);
    }
  }
  return sortChanges(out);
}

/** Change records in the one order the history uses: by lot number, kind, from, to, note and address (code units). Sorts and returns the list it is given. */
export function sortChanges(records) {
  return records.sort(
    (a, b) => byCodeUnit(a.pin, b.pin) || byCodeUnit(a.kind, b.kind) || byCodeUnit(a.from, b.from) || byCodeUnit(a.to, b.to) || byCodeUnit(a.note, b.note) || byCodeUnit(a.addr, b.addr),
  );
}

// ---- the liquor licences ---------------------------------------------------------------------------------------------------------------

const NO_LIQUOR = 'no liquor licence';

/** Lot number to `{ addr, items }` for the placed licences of one bake: each item is `{ key, text, name }`, a licence once per (normalised name, category). */
function licencesByLot({ table, premises }) {
  const out = new Map();
  for (const l of premises.licences) {
    if (l.lot < 0) continue;
    const pin = table.pin[l.lot] ?? '';
    if (pin === '') continue;
    const label = l.trade !== '' ? l.trade : l.licensee;
    const name = nameKey(label);
    const category = premises.categories[l.category] ?? '';
    const entry = out.get(pin) ?? { addr: table.addr[l.lot] ?? '', items: new Map() };
    const key = `${name}|${category}`;
    if (!entry.items.has(key)) entry.items.set(key, { key, name, text: `${label} (${category})` });
    out.set(pin, entry);
  }
  return out;
}

/**
 * The liquor licences that appeared on a lot, left a lot or changed category between two bakes, one record per lot (kind `premises`), sorted by lot number. `previous` and
 * `next` are `{ table, premises }`: the lot table (`pin`, `addr`) and the premises file (`categories`, `licences` with `lot` an index into that table, -1 when not placed).
 * A licence is the pair (normalised trade name, category), so a new licensee, a punctuation or legal-suffix spelling or a moved row is no change. `detectedOn` is the date given.
 */
export function diffPremises({ previous, next, detectedOn }) {
  const before = licencesByLot(previous);
  const after = licencesByLot(next);
  const out = [];
  for (const pin of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(pin);
    const b = after.get(pin);
    const was = a?.items ?? new Map();
    const now = b?.items ?? new Map();
    const added = [...now.values()].filter((i) => !was.has(i.key));
    const removed = [...was.values()].filter((i) => !now.has(i.key));
    if (added.length === 0 && removed.length === 0) continue;
    let note = 'The liquor licences on this lot changed';
    if (removed.length === 0) note = 'A liquor licence appeared on this lot';
    else if (added.length === 0) note = 'A liquor licence left this lot';
    else if (added.length === 1 && removed.length === 1 && added[0].name === removed[0].name) note = 'A liquor licence changed category';
    const text = (m) =>
      m.size === 0
        ? NO_LIQUOR
        : [...m.values()]
            .map((i) => i.text)
            .sort(byCodeUnit)
            .join('; ');
    out.push({ kind: 'premises', pin, addr: b?.addr ?? a?.addr ?? '', from: text(was), to: text(now), note, detectedOn });
  }
  return out.sort((x, y) => byCodeUnit(x.pin, y.pin));
}

// ---- captures and the run key ----------------------------------------------------------------------------------------------------------

/** The newest capture date among sources (`{ name, capturedOn }` each). */
export function newestCapture(sources) {
  return sources.map((s) => s.capturedOn).reduce((a, b) => (b > a ? b : a), '');
}

/** True when the two lists of sources do not name the same sources with the same capture dates. */
export function capturesDiffer(a, b) {
  if (a.length !== b.length) return true;
  const dates = new Map(a.map((s) => [s.name, s.capturedOn]));
  return b.some((s) => dates.get(s.name) !== s.capturedOn);
}

/**
 * The sources of `next` that the earlier bake (`previous`) also had. A source added since (the liquor licences and the named places arrived after the first five) is not a
 * changed capture, so the bake compares the capture dates of the sources both bakes know.
 */
export function comparableSources(previous, next) {
  const known = new Set(previous.map((s) => s.name));
  return next.filter((s) => known.has(s.name));
}

const DATA_INPUT = (key) => !/^(scripts|src)\//.test(key);
const dataEntries = (inputs) =>
  Object.entries(inputs ?? {})
    .filter(([k]) => DATA_INPUT(k))
    .sort((a, b) => byCodeUnit(a[0], b[0]));
/**
 * The key of one comparison: sha256 of the previous and the new sidecar's data input hashes (the captures, the elevation grid, the buildings; not the
 * code files, so a code edit between a failed and a repeated run does not make the same comparison look new).
 */
export function runKeyOf(previousInputs, nextInputs) {
  return sha256(JSON.stringify([dataEntries(previousInputs), dataEntries(nextInputs)]));
}

// ---- the history file ------------------------------------------------------------------------------------------------------------------

/**
 * The lines to append for one comparison: a `run` line, then one `change` line per record. Nothing when `existing` already holds a line with this
 * run key, so a comparison run twice appends once.
 */
export function planHistoryAppend({ existing, key, previousCapturedOn, capturedOn, records }) {
  if (existing.some((l) => l.runKey === key)) return [];
  return [
    { entry: 'run', runKey: key, previousCapturedOn, capturedOn, changes: records.length },
    ...records.map((r) => ({ entry: 'change', runKey: key, kind: r.kind, pin: r.pin, addr: r.addr, from: r.from, to: r.to, note: r.note, detectedOn: r.detectedOn })),
  ];
}

/** Read the history file's text: one JSON object per line, each parsed with `parseLine` (the contract's HistoryLineSchema). Names the line that fails. */
export function parseHistory(fileText, parseLine) {
  const lines = [];
  fileText.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    let raw;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Error(`the property history has a line that is not JSON (line ${i + 1})`);
    }
    try {
      lines.push(parseLine(raw));
    } catch (err) {
      throw new Error(`the property history has a line that does not fit its schema (line ${i + 1}): ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  return lines;
}

/** The text to append for these lines, each checked with `parseLine` first; '' for none. */
export function historyText(lines, parseLine) {
  return lines.map((l) => `${JSON.stringify(parseLine(l))}\n`).join('');
}

// ---- the dated source records of the last 90 days --------------------------------------------------------------------------------------

const VACANT_TYPES = new Set(['LS Vacant Building', 'LS Board Up Reinspection']);
// The same open vacant-building results as VACANT_OPEN in scripts/lib/property-status.mjs, without Placard (a placard is its own kind here).
const VACANT_OPEN_RESULTS = new Set(['In Violation', 'Secured Building']);
const ENDED_LICENCE_STATUSES = new Set(['Revoked', 'Inactive', 'Withdrawn', 'Torn Down']);
const TYPE_PHRASE = ['Rental licence', 'Single family rental licence', 'Duplex rental licence', 'Multi dwelling rental licence'];

/**
 * The dated entries the city and county records already hold for the 90 days up to the newest capture date, newest first, at most `cap`:
 * an inspection whose result is a placard or an open vacant-building result (its schedule date), a finished whole-building wrecking permit (its final date),
 * a rental licence in force with an issue date in the window, and a licence with the status Revoked, Inactive, Withdrawn or Torn Down (its issue date, else its apply date).
 * These are dated source records, NOT detected changes. `lots` is `{ pin, addr }` per table row; the records are the portal's raw records.
 * A record with no usable date is left out and counted (`skipped.noDate`), one placed on no lot too (`skipped.unplaced`), one dated after the capture too
 * (`skipped.afterCapture`). The counts per kind are taken before the cap.
 */
export function selectRecent({ capturedOn, lots, inspections, permits, licences, council = [], windowDays = RECENT_WINDOW_DAYS, cap = RECENT_CAP }) {
  const from = shiftDay(capturedOn, -windowDays);
  const skipped = { noDate: 0, unplaced: 0, afterCapture: 0 };
  const seen = new Set();
  const found = [];
  const consider = (source, id, kind, rawDay, what, address, pin) => {
    if (id !== '') {
      if (seen.has(`${source}|${id}`)) return;
      seen.add(`${source}|${id}`);
    }
    if (rawDay === '') {
      skipped.noDate++;
      return;
    }
    if (rawDay < from) return;
    if (rawDay > capturedOn) {
      skipped.afterCapture++;
      return;
    }
    found.push({ kind, date: rawDay, what, source, address, pin });
  };

  for (const rec of inspections) {
    const f = inspectionFields(rec);
    const kind = f.status === 'Placard' ? 'placard' : VACANT_TYPES.has(f.type) && VACANT_OPEN_RESULTS.has(f.status) ? 'vacant' : null;
    if (kind === null) continue;
    consider('City inspections', f.id, kind, dayOf(f.scheduleDate), `${f.type.replace(/^(LS|CS) /, '')} ${f.number}: ${f.status}`, f.address, f.pin);
  }
  for (const rec of permits) {
    const f = permitFields(rec);
    if (!isDemolitionPermit(f)) continue;
    consider('City wrecking permits', f.id, 'demolition', dayOf(rec?.FinalDate), `Wrecking permit ${f.number} ${f.status.toLowerCase()}`, f.address, f.pin);
  }
  for (const rec of licences) {
    if (/TEST/i.test(text(rec?.MainParcel))) continue;
    const f = licenceFields(rec);
    const number = text(rec?.CaseNumber);
    const phrase = `${TYPE_PHRASE[f.type] ?? 'Rental licence'}${number === '' ? '' : ` ${number}`}`;
    if (ACTIVE_STATUSES.has(f.status)) consider('City rental licences', f.id, 'licence-issued', dayOf(f.issued), `${phrase} issued`, f.address, f.pin);
    else if (ENDED_LICENCE_STATUSES.has(f.status))
      consider('City rental licences', f.id, 'licence-ended', dayOf(f.issued) || dayOf(rec?.ApplyDate), `${phrase} ${f.status.toLowerCase()}`, f.address, f.pin);
  }

  const lookup = buildLotLookup(lots.map((l) => ({ pin: l.pin, addrKey: normaliseStreetAddress(l.addr) })));
  const placed = [];
  for (const c of found) {
    const { lot } = locateLot(lookup, { pin: c.pin, address: c.address });
    const row = lot >= 0 ? lots[lot] : undefined;
    if (row === undefined || row.pin === '') {
      skipped.unplaced++;
      continue;
    }
    placed.push({ kind: c.kind, pin: row.pin, addr: row.addr ?? '', what: c.what, date: c.date, source: c.source });
  }
  // The council's liquor-titled matters (issue #57): dated by the day they were introduced; each names a lot only when its title names a matched trade name.
  for (const c of council) {
    if (c.date < from) continue;
    if (c.date > capturedOn) {
      skipped.afterCapture++;
      continue;
    }
    if (seen.has(`City council|${c.id}`)) continue;
    seen.add(`City council|${c.id}`);
    const title = c.title.length > COUNCIL_TITLE_CHARS ? `${c.title.slice(0, COUNCIL_TITLE_CHARS - 1)}\u2026` : c.title;
    placed.push({ kind: 'council', pin: c.pin, addr: c.addr, what: c.file === '' ? title : `${c.file}: ${title}`, date: c.date, source: 'City council (Legistar)' });
  }
  placed.sort((a, b) => byCodeUnit(b.date, a.date) || byCodeUnit(a.kind, b.kind) || byCodeUnit(a.pin, b.pin) || byCodeUnit(a.what, b.what));
  const counts = Object.fromEntries(RECENT_KINDS.map((k) => [k, 0]));
  for (const r of placed) counts[r.kind]++;
  return { window: { from, to: capturedOn, days: windowDays }, counts, skipped, recent: placed.slice(0, cap) };
}

// ---- changes.json ----------------------------------------------------------------------------------------------------------------------

/**
 * The content of `public/property/changes.json` from the history lines (as read from the file) and the dated source records. `capturedOn` is the
 * newest capture date of the property files being baked. The newest run is `latest` only when it compared THIS capture; otherwise no comparison is
 * on record for it (`previousCapturedOn` null, `latest` empty). `history` is every detected change, newest first (by detection date, then run, then the
 * diff's own order), at most HISTORY_CAP.
 */
export function buildChangesJson({ history, capturedOn, selection }) {
  const runs = history.filter((l) => l.entry === 'run');
  const last = runs[runs.length - 1];
  const compared = last !== undefined && last.capturedOn === capturedOn ? last : null;
  const runIndex = new Map(runs.map((r, i) => [r.runKey, i]));
  const strip = (l) => ({ kind: l.kind, pin: l.pin, addr: l.addr, from: l.from, to: l.to, note: l.note, detectedOn: l.detectedOn });
  const changes = history.map((l, seq) => ({ l, seq })).filter((x) => x.l.entry === 'change');
  const latest = compared === null ? [] : changes.filter((x) => x.l.runKey === compared.runKey).map((x) => strip(x.l));
  const newestFirst = [...changes].sort((a, b) => byCodeUnit(b.l.detectedOn, a.l.detectedOn) || (runIndex.get(b.l.runKey) ?? -1) - (runIndex.get(a.l.runKey) ?? -1) || a.seq - b.seq);
  const counts = Object.fromEntries(CHANGE_KINDS.map((k) => [k, 0]));
  for (const r of latest) counts[r.kind]++;
  return {
    format: 'duluth-property-changes',
    version: 1,
    generatedFrom: { previousCapturedOn: compared === null ? null : compared.previousCapturedOn, capturedOn },
    counts,
    latest,
    history: newestFirst.slice(0, HISTORY_CAP).map((x) => strip(x.l)),
    recentWindow: selection.window,
    recentCounts: selection.counts,
    recentSkipped: selection.skipped,
    recent: selection.recent,
  };
}

// ---- the simulated second capture (a demo aid, scripts/simulate-property-change.mjs) --------------------------------------------------

const PER_LOT_COLUMNS = [
  'pin',
  'addr',
  'owner',
  'emvTotal',
  'emvLand',
  'emvBldg',
  'yearBuilt',
  'units',
  'useClass',
  'homestead',
  'saleYear',
  'saleValue',
  'finSqFt',
  'rental',
  'cx',
  'cy',
  'hw',
  'hh',
  'licType',
  'licStatus',
  'licHolder',
  'status',
  'statusDate',
  'statusNote',
  'flags',
  'forfeitYear',
  'piece',
];

/**
 * A modified copy of a baked lot table, as a second capture would have changed it, with a handful of fixed edits: three status flips, a licence withdrawn
 * and a licence gone, a homestead flag cleared, a value raised 25%, a taxpayer swapped, a delinquent mark, a lot removed and a lot added. Each edit
 * lands on the n-th lot that fits, so the same table always gives the same copy. Returns the table and `planted` (the number of changes per kind a
 * correct diff finds). The input is not changed. Throws when the table has no status or licence columns.
 */
export function simulateSecondCapture(table) {
  for (const c of ['status', 'statuses', 'statusNote', 'flags', 'licType', 'licStatus', 'licStatuses', 'licHolder']) {
    if (table[c] === undefined) throw new Error(`the simulation needs the status and licence columns of the baked table (${c} is missing)`);
  }
  if (table.owners.length < 2) throw new Error('the simulation needs at least two owners');
  const t = structuredClone(table);
  const n = t.pin.length;
  const used = new Set();
  // A lot number on several rows (pieces) is never picked: a planted change lands on a lot that has one row, so the count of planted changes stays one per change.
  const pinRows = new Map();
  for (const pin of t.pin) pinRows.set(pin, (pinRows.get(pin) ?? 0) + 1);
  const name = (i) => t.statuses[t.status[i]];
  const pick = (what, fits, nth) => {
    let seen = 0;
    for (let i = 0; i < n; i++) {
      if (used.has(i) || t.pin[i] === '' || pinRows.get(t.pin[i]) > 1 || !fits(i)) continue;
      if (seen === nth) {
        used.add(i);
        return i;
      }
      seen++;
    }
    throw new Error(`the simulation could not find ${what} (it needs at least ${nth + 1})`);
  };
  const statusIndex = (s) => {
    const k = t.statuses.indexOf(s);
    if (k < 0) throw new Error(`the table has no ${s} designation`);
    return k;
  };

  const a = pick('an unknown lot with an address', (i) => name(i) === 'unknown' && t.addr[i] !== '', 9);
  t.status[a] = statusIndex('condemned');
  t.statusNote[a] = 'Simulated placard inspection';
  const b = pick('a rental lot', (i) => name(i) === 'rental', 9);
  t.status[b] = statusIndex('vacant');
  t.statusNote[b] = 'Simulated open vacant-building inspection';
  const c = pick('a condemned lot', (i) => name(i) === 'condemned', 4);
  t.status[c] = statusIndex('demolished');
  t.statusNote[c] = 'Simulated wrecking permit finaled';

  const withdrawn = (() => {
    const k = t.licStatuses.indexOf('Withdrawn');
    if (k >= 0) return k;
    t.licStatuses.push('Withdrawn');
    return t.licStatuses.length - 1;
  })();
  const d = pick('a licensed lot in good standing', (i) => (t.licType[i] ?? 0) > 0 && t.licStatuses[t.licStatus[i] ?? 0] === 'Issued', 9);
  t.licStatus[d] = withdrawn;
  const e = pick('a licensed lot', (i) => (t.licType[i] ?? 0) > 0, 19);
  t.licType[e] = 0;
  t.licStatus[e] = 0;
  t.licHolder[e] = '';

  const f = pick('a homestead lot', (i) => t.homestead[i] === 1, 9);
  t.homestead[f] = 0;
  const g = pick('a lot valued at $100,000 or more', (i) => (t.emvTotal[i] ?? 0) >= 100_000, 14);
  t.emvTotal[g] = Math.round((t.emvTotal[g] ?? 0) * 1.25);
  const h = pick('a lot', () => true, 29);
  t.owner[h] = t.owner[h] === 0 ? 1 : 0;
  const k = pick('a lot not marked delinquent', (i) => ((t.flags[i] ?? 0) & FLAG_DELINQUENT) === 0, 24);
  t.flags[k] = (t.flags[k] ?? 0) | FLAG_DELINQUENT;

  const copyOf = pick('a lot to copy', () => true, 49);
  const gone = pick('a lot to remove', () => true, 39);
  // The added lot: a copy of another lot under a lot number no county lot has. Appended first, then the removed row is cut, so indexes stay valid.
  for (const col of PER_LOT_COLUMNS) {
    const column = t[col];
    if (column === undefined) continue;
    column.push(col === 'pin' ? '999-9999-99999' : col === 'addr' ? 'Simulated new lot' : column[copyOf]);
  }
  for (const col of PER_LOT_COLUMNS) t[col]?.splice(gone, 1);
  return { table: t, planted: { status: 3, licence: 2, homestead: 1, tax: 1, owner: 1, value: 1, lot: 2 } };
}
