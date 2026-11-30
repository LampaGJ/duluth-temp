// The status rule of the property proof of concept (issue #55): one designation per lot (demolished, condemned, vacant, county-held, licensed rental,
// owner homestead, unknown), with the evidence that decided it. Used by scripts/build-property.mjs and the property tests. No clock, no Math.random,
// no I/O: the same facts always give the same verdict, so the bake is replayable byte for byte. Every sort compares code units, never a locale.
//
// FIRST MATCH WINS, in this order:
//   1 demolished   a finished whole-building wrecking permit on the lot, or a rental licence record with status Torn Down; UNLESS the lot was rebuilt
//                  (the county's year built is later than the demolition year, or the lot has an active rental licence or a homestead flag today), or
//                  the county STILL LISTS A BUILDING on it although the demolition is from an earlier year than the county capture (the permit cannot
//                  say how much came down: about half of the lots with a finished wrecking permit still carry a county building value), in which
//                  case the rule falls through and the old demolition stays as a note and a flag. On such a lot (rebuilt, or in use today) an
//                  inspection dated in the demolition year or before is about the building that came down, so rules 2 and 3 do not read it
//   2 condemned    the lot's latest condemnation-family inspection (LS Condemnation Inspection, LS Condemnation Reinspection, LS Placard) has status Placard
//   3 vacant       the latest LS Vacant Building (or LS Board Up Reinspection) inspection is open (In Violation, Secured Building, Placard), or a rental
//                  licence record has status Vacant
//   4 county-held  the county lists the lot as tax forfeit land
//   5 rental       an active rental licence
//   6 homestead    the county's homestead flag
//   7 unknown
//
// CONDEMNED AND VACANT ARE STAND-INS. The city's portal never says "condemned", and the city's vacant-building register is not public. They are
// read from inspection results, and the page says so.
import { buildLotLookup, locateLot } from './property.mjs';

/** The designations, in rule order. The table's `status` column holds an index into this list. */
export const STATUSES = ['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown'];

/** The bits of the table's `flags` column. */
export const FLAG_DELINQUENT = 1;
export const FLAG_PROJECTED_FORFEIT = 2;
export const FLAG_OLDER_DEMOLITION = 4;
export const FLAG_CONDEMNATION_CLOSED = 8;

// ---- the portal's records -----------------------------------------------------------------------------------------------------------

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const PIN_FORM = /^\d{3}-\d{4}-\d{5}$/;
/** `2021-09-21T00:00:00` to `2021-09-21`; '' when there is no date. */
const day = (v) => text(v).slice(0, 10);
const yearOf = (d) => (/^\d{4}/.test(d) ? Number(d.slice(0, 4)) : 0);
const address = (rec) => text(rec?.Address?.FullAddress) || text(rec?.AddressDisplay) || text(rec?.Address?.AddressLine1) || undefined;
const lotNumber = (rec) => {
  const pin = text(rec?.MainParcel);
  return PIN_FORM.test(pin) ? pin : undefined;
};

/** THE ONE PLACE that knows the portal's inspection field names: a record becomes `{ id, number, type, status, requestDate, scheduleDate, pin, address }`. */
export function inspectionFields(rec) {
  return {
    id: text(rec?.CaseId),
    number: text(rec?.CaseNumber),
    type: text(rec?.CaseType),
    status: text(rec?.CaseStatus),
    requestDate: day(rec?.RequestDate),
    scheduleDate: day(rec?.ScheduleDate),
    pin: lotNumber(rec),
    address: address(rec),
  };
}

/**
 * THE ONE PLACE that knows the portal's permit field names: a record becomes `{ id, number, type, status, year, pin, address }`. `year` is the year of
 * the final date, else the issue date, else the apply date (0 when the permit has none).
 */
export function permitFields(rec) {
  return {
    id: text(rec?.CaseId),
    number: text(rec?.CaseNumber),
    type: text(rec?.CaseType),
    status: text(rec?.CaseStatus),
    year: yearOf(day(rec?.FinalDate)) || yearOf(day(rec?.IssueDate)) || yearOf(day(rec?.ApplyDate)),
    pin: lotNumber(rec),
    address: address(rec),
  };
}

// ---- the rules ----------------------------------------------------------------------------------------------------------------------

const DEMOLITION_DONE = new Set(['Finaled', 'Torn Down', 'Complete']);

/** True for a permit that means a whole building came down: not a partial demolition, not an accessory structure, and finished. */
export function isDemolitionPermit({ type, status }) {
  return !/partial/i.test(type) && !/accessory structure/i.test(type) && DEMOLITION_DONE.has(text(status));
}

const CONDEMNATION_TYPES = new Set(['LS Condemnation Inspection', 'LS Condemnation Reinspection', 'LS Placard']);
/** A later record with one of these statuses closes a condemnation. */
const CONDEMNATION_CLOSING = new Set(['Passed', 'Approved', 'LS Compliant', 'Completed']);
/** The vacant-building records that are open. Passed, Unfounded and Closed - Legacy close one; other statuses do neither. */
const VACANT_OPEN = new Set(['In Violation', 'Secured Building', 'Placard']);

const TYPE_LABEL = new Map([
  ['LS Condemnation Inspection', 'Condemnation inspection'],
  ['LS Condemnation Reinspection', 'Condemnation reinspection'],
  ['LS Placard', 'Placard inspection'],
  ['LS Vacant Building', 'Vacant building inspection'],
  ['LS Board Up Reinspection', 'Board-up reinspection'],
]);

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The latest inspection: by schedule date, then request date, then case number (all compared as text, code units). Undefined for none. */
export function latestRecord(records) {
  let best;
  for (const r of records) {
    if (
      best === undefined ||
      byCodeUnit(r.scheduleDate, best.scheduleDate) > 0 ||
      (r.scheduleDate === best.scheduleDate && (byCodeUnit(r.requestDate, best.requestDate) > 0 || (r.requestDate === best.requestDate && byCodeUnit(r.number, best.number) > 0)))
    )
      best = r;
  }
  return best;
}

const recordDay = (r) => r.scheduleDate || r.requestDate;
const inspectionNote = (r) => `${TYPE_LABEL.get(r.type) ?? r.type} ${r.number}: ${r.status}, ${recordDay(r)}`;
const PERMIT_WORD = new Map([
  ['Finaled', 'finaled'],
  ['Torn Down', 'torn down'],
  ['Complete', 'complete'],
]);
const withYear = (year) => (year > 0 ? ` ${year}` : '');

/** The demolition evidence of one lot: finished wrecking permits, then Torn Down rental licence records, each `{ kind, year, ... }`. */
function demolitions(permits, licences) {
  const out = [];
  for (const p of permits) if (isDemolitionPermit(p)) out.push({ kind: 'permit', year: p.year, number: p.number, word: PERMIT_WORD.get(text(p.status)) ?? 'finished' });
  for (const l of licences) if (l.status === 'Torn Down') out.push({ kind: 'licence', year: yearOf(day(l.issued)), number: '', word: '' });
  return out;
}

/** The latest demolition (the highest year; on a tie the first listed, a permit before a licence). */
function latestDemolition(list) {
  let best;
  for (const d of list) if (best === undefined || d.year > best.year) best = d;
  return best;
}

/**
 * The verdict for one lot. `facts`: `yearBuilt` (county, 0 when none), `homestead`, `rentalActive` (an active rental licence), `countyHeld`, `delinquent`,
 * `forfeitYear` (0 when none), `emvBldg` (the county's building value, 0 when none), `referenceYear` (the year of the county capture), and the lot's `inspections` (inspectionFields), `permits` (permitFields) and rental licence records (`{ id, status, issued }`).
 * Returns `{ status, index, year, note, flags, forfeitYear, branch, rebuilt }`: `year` is the year of the deciding record (0 when none), `note` is short plain
 * text, `branch` names the rule that decided, and `rebuilt` is why a demolition on record did NOT mark the lot (`built`, `rental`, `homestead`, `standing`) or null.
 */
export function decideStatus(facts) {
  let flags = 0;
  if (facts.delinquent) flags |= FLAG_DELINQUENT;
  if (facts.forfeitYear > 0) flags |= FLAG_PROJECTED_FORFEIT;

  const condemnationClosed = (list) => {
    const latest = latestRecord(list.filter((r) => CONDEMNATION_TYPES.has(r.type)));
    return latest !== undefined && CONDEMNATION_CLOSING.has(latest.status);
  };
  if (condemnationClosed(facts.inspections)) flags |= FLAG_CONDEMNATION_CLOSED;

  const verdict = (status, year, note, branch, rebuilt = null, oldNote = '') => ({
    status,
    index: STATUSES.indexOf(status),
    year,
    note: [note, oldNote].filter((s) => s !== '').join('. '),
    flags,
    forfeitYear: facts.forfeitYear,
    branch,
    rebuilt,
  });

  // 1: demolished, unless rebuilt.
  const demolition = latestDemolition(demolitions(facts.permits, facts.licences));
  let oldNote = '';
  let rebuilt = null;
  let inspections = facts.inspections;
  if (demolition !== undefined) {
    const what = demolition.kind === 'permit' ? `Wrecking permit ${demolition.word}${withYear(demolition.year)}` : `Rental licence marked Torn Down${withYear(demolition.year)}`;
    if (demolition.year > 0 && facts.yearBuilt > demolition.year) rebuilt = 'built';
    else if (facts.rentalActive) rebuilt = 'rental';
    else if (facts.homestead) rebuilt = 'homestead';
    else if (facts.emvBldg > 0 && demolition.year < facts.referenceYear) rebuilt = 'standing';
    if (rebuilt === null) {
      const ref = demolition.kind === 'permit' ? `Wrecking permit ${demolition.number} ${demolition.word}${withYear(demolition.year)}` : what;
      return verdict('demolished', demolition.year, ref, demolition.kind === 'permit' ? 'demolished-permit' : 'demolished-licence');
    }
    flags |= FLAG_OLDER_DEMOLITION;
    // Where the lot was rebuilt (or is in use today), an inspection dated in the demolition year or before is about the building that came down: it does not describe what stands now.
    if (rebuilt !== 'standing' && demolition.year > 0) {
      inspections = facts.inspections.filter((r) => yearOf(recordDay(r)) > demolition.year);
      flags = condemnationClosed(inspections) ? flags | FLAG_CONDEMNATION_CLOSED : flags & ~FLAG_CONDEMNATION_CLOSED;
    }
    oldNote = `${what}; ${rebuilt === 'built' ? `a building was built in ${facts.yearBuilt}` : rebuilt === 'rental' ? 'the lot has an active rental licence today' : rebuilt === 'homestead' ? 'the lot has a homestead flag today' : 'the county still lists a building'}`;
  }

  // 2: condemned (the latest record of the family is a Placard).
  const latestFamily = latestRecord(inspections.filter((r) => CONDEMNATION_TYPES.has(r.type)));
  if (latestFamily !== undefined && latestFamily.status === 'Placard') return verdict('condemned', yearOf(recordDay(latestFamily)), inspectionNote(latestFamily), 'condemned', rebuilt, oldNote);

  // 3: vacant (an open vacant-building or board-up record, or a licence record with status Vacant).
  const latestVacant = latestRecord(inspections.filter((r) => r.type === 'LS Vacant Building'));
  const latestBoard = latestRecord(inspections.filter((r) => r.type === 'LS Board Up Reinspection'));
  const open = [latestVacant, latestBoard].filter((r) => r !== undefined && VACANT_OPEN.has(r.status));
  const openLatest = latestRecord(open);
  if (openLatest !== undefined) return verdict('vacant', yearOf(recordDay(openLatest)), inspectionNote(openLatest), 'vacant-inspection', rebuilt, oldNote);
  const vacantLicence = facts.licences.filter((l) => l.status === 'Vacant').sort((a, b) => byCodeUnit(b.issued, a.issued))[0];
  if (vacantLicence !== undefined)
    return verdict('vacant', yearOf(day(vacantLicence.issued)), `Rental licence status Vacant${withYear(yearOf(day(vacantLicence.issued)))}`, 'vacant-licence', rebuilt, oldNote);

  // 4 to 7
  if (facts.countyHeld) return verdict('county-held', 0, 'Listed by the county as tax forfeit land', 'county-held', rebuilt, oldNote);
  if (facts.rentalActive) return verdict('rental', 0, '', 'rental', rebuilt, oldNote);
  if (facts.homestead) return verdict('homestead', 0, '', 'homestead', rebuilt, oldNote);
  return verdict('unknown', 0, '', 'unknown', rebuilt, oldNote);
}

// ---- placing records on lots ----------------------------------------------------------------------------------------------------------

/**
 * Place records (`{ pin, address }` each) on lots (`{ pin, addrKey }` each): by lot number, else by a street address only one lot has. Returns the
 * records per lot index and an honest count: `read`, `byPin`, `byAddress`, `unmatched`, and `noLotNumber` (records with a junk, empty or missing lot
 * number, whether or not an address then placed them).
 */
export function placeRecords(lots, records) {
  const lookup = buildLotLookup(lots);
  const byLot = new Map();
  const counts = { read: 0, byPin: 0, byAddress: 0, unmatched: 0, noLotNumber: 0 };
  for (const rec of records) {
    counts.read++;
    if (rec.pin === undefined) counts.noLotNumber++;
    const { lot, how } = locateLot(lookup, rec);
    if (how === 'pin') counts.byPin++;
    else if (how === 'address') counts.byAddress++;
    else counts.unmatched++;
    if (lot >= 0) {
      const list = byLot.get(lot);
      if (list === undefined) byLot.set(lot, [rec]);
      else list.push(rec);
    }
  }
  return { byLot, counts };
}

const pinKey = (pin) =>
  text(pin)
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();

/**
 * The county's tax records as a lookup by lot number. `forfeited`: `{ pin }` of every lot the county lists as tax forfeit; `tax`: `{ pin, delinquent,
 * projectedYear }` of lots marked delinquent or projected to forfeit. `lotPins` are the county table's lot numbers. Returns the map (key: the lot
 * number as the table writes it; value `{ countyHeld, delinquent, forfeitYear }`) and, per list, how many records `read` and `matched` a table lot.
 */
export function buildForfeitMap(lotPins, forfeited, tax) {
  const known = new Map();
  lotPins.forEach((pin) => known.set(pinKey(pin), pin));
  const map = new Map();
  const counts = { forfeited: { read: 0, matched: 0 }, tax: { read: 0, matched: 0 } };
  const entry = (pin) => {
    let e = map.get(pin);
    if (e === undefined) {
      e = { countyHeld: false, delinquent: false, forfeitYear: 0 };
      map.set(pin, e);
    }
    return e;
  };
  for (const f of forfeited) {
    counts.forfeited.read++;
    const pin = known.get(pinKey(f.pin));
    if (pin === undefined) continue;
    counts.forfeited.matched++;
    entry(pin).countyHeld = true;
  }
  for (const t of tax) {
    counts.tax.read++;
    const pin = known.get(pinKey(t.pin));
    if (pin === undefined) continue;
    counts.tax.matched++;
    const e = entry(pin);
    if (t.delinquent) e.delinquent = true;
    if (t.projectedYear > 0) e.forfeitYear = t.projectedYear;
  }
  return { map, counts };
}

// ---- every lot ------------------------------------------------------------------------------------------------------------------------

/**
 * The verdict of every lot. `lots`: `{ pin, addrKey, yearBuilt, emvBldg, homestead, rentalActive }` each. `inspections` (inspectionFields), `permits` (permitFields)
 * and `licences` (`{ id, pin, address, status, issued }`; only the Torn Down and Vacant ones matter and only those are placed) come from the sources;
 * `forfeit` is `buildForfeitMap`'s map, `referenceYear` the year of the county capture (a lot's `emvBldg` is its county building value). Returns the verdicts in lot order, the lots per status, the demolition branches, the flag totals, the
 * condemned or vacant lots that also carry an active rental licence, and the per-source placing counts.
 */
export function assignStatuses({ lots, inspections, permits, licences, forfeit, referenceYear }) {
  const insp = placeRecords(lots, inspections);
  const perm = placeRecords(lots, permits);
  const lic = placeRecords(
    lots,
    licences.filter((l) => l.status === 'Torn Down' || l.status === 'Vacant'),
  );
  const perStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  const demolition = { permit: 0, licence: 0, rebuiltNotMarked: 0, rebuiltBy: { built: 0, rental: 0, homestead: 0, standing: 0 } };
  const flags = { delinquent: 0, projectedForfeit: 0, olderDemolition: 0, condemnationClosed: 0 };
  let condemnedOrVacantAlsoLicensed = 0;
  const verdicts = lots.map((lot, i) => {
    const tax = forfeit.get(lot.pin) ?? { countyHeld: false, delinquent: false, forfeitYear: 0 };
    const v = decideStatus({
      yearBuilt: lot.yearBuilt,
      emvBldg: lot.emvBldg,
      referenceYear,
      homestead: lot.homestead,
      rentalActive: lot.rentalActive,
      countyHeld: tax.countyHeld,
      delinquent: tax.delinquent,
      forfeitYear: tax.forfeitYear,
      inspections: insp.byLot.get(i) ?? [],
      permits: perm.byLot.get(i) ?? [],
      licences: lic.byLot.get(i) ?? [],
    });
    perStatus[v.status]++;
    if (v.branch === 'demolished-permit') demolition.permit++;
    else if (v.branch === 'demolished-licence') demolition.licence++;
    if (v.rebuilt !== null) {
      demolition.rebuiltNotMarked++;
      demolition.rebuiltBy[v.rebuilt]++;
    }
    if (v.flags & FLAG_DELINQUENT) flags.delinquent++;
    if (v.flags & FLAG_PROJECTED_FORFEIT) flags.projectedForfeit++;
    if (v.flags & FLAG_OLDER_DEMOLITION) flags.olderDemolition++;
    if (v.flags & FLAG_CONDEMNATION_CLOSED) flags.condemnationClosed++;
    if ((v.status === 'condemned' || v.status === 'vacant') && lot.rentalActive) condemnedOrVacantAlsoLicensed++;
    return v;
  });
  return { lots: verdicts, perStatus, demolition, flags, condemnedOrVacantAlsoLicensed, sources: { inspections: insp.counts, permits: perm.counts, licences: lic.counts } };
}
