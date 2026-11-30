import { describe, expect, it } from 'vitest';
import {
  FLAG_CONDEMNATION_CLOSED,
  FLAG_DELINQUENT,
  FLAG_OLDER_DEMOLITION,
  FLAG_PROJECTED_FORFEIT,
  STATUSES,
  assignStatuses,
  buildForfeitMap,
  decideStatus,
  inspectionFields,
  isDemolitionPermit,
  latestRecord,
  permitFields,
  placeRecords,
  type StatusFacts,
} from '../scripts/lib/property-status.mjs';

// The status rule (issue #55): per lot, first match wins: demolished, condemned, vacant, county-held, rental, homestead, unknown.
// Pure: the facts of one lot go in, the verdict and its evidence come out.

const WRECKING = 'Wrecking/Demolish Building (Dwelling) - 1 & 2 Family Dwelling';
const insp = (over: Record<string, unknown> = {}) => ({
  id: 'i1',
  number: 'CK3:1',
  type: 'LS Condemnation Inspection',
  status: 'Placard',
  requestDate: '2024-03-01',
  scheduleDate: '2024-03-02',
  ...over,
});
const permit = (over: Record<string, unknown> = {}) => ({ id: 'p1', number: 'BBLDG1-1', type: WRECKING, status: 'Finaled', year: 1998, ...over });
const facts = (over: Partial<StatusFacts> = {}): StatusFacts => ({
  yearBuilt: 1925,
  emvBldg: 0,
  referenceYear: 2026,
  homestead: false,
  rentalActive: false,
  countyHeld: false,
  delinquent: false,
  forfeitYear: 0,
  inspections: [],
  permits: [],
  licences: [],
  ...over,
});
const status = (f: StatusFacts) => decideStatus(f).status;

describe('the status list', () => {
  it('is the seven designations in rule order', () => {
    expect(STATUSES).toEqual(['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown']);
  });
});

describe('isDemolitionPermit: which permits mean a building came down', () => {
  it('takes a whole-building wrecking permit that was finished', () => {
    for (const s of ['Finaled', 'Torn Down', 'Complete']) expect(isDemolitionPermit({ type: WRECKING, status: s })).toBe(true);
    expect(isDemolitionPermit({ type: 'C Wrecking - C Wrecking', status: 'Finaled' })).toBe(true);
    expect(isDemolitionPermit({ type: 'Wrecking/Demolish Building - Commercial & 3+ Multi-Family', status: 'Torn Down' })).toBe(true);
  });
  it('refuses a partial demolition and an accessory structure, whatever the status', () => {
    expect(isDemolitionPermit({ type: 'Partial Demolition - 1 and 2 Family Dwelling', status: 'Finaled' })).toBe(false);
    expect(isDemolitionPermit({ type: 'Partial Demolition - Commercial & 3+ Multi-Family', status: 'Finaled' })).toBe(false);
    expect(isDemolitionPermit({ type: 'Wrecking/Demolish Building (Accessory Structure) - 1 & 2 Family Dwelling', status: 'Torn Down' })).toBe(false);
  });
  it('refuses a permit that was not finished', () => {
    for (const s of ['Issued', 'Void', 'Expired Permit', 'Withdrawn', 'In Review', '']) expect(isDemolitionPermit({ type: WRECKING, status: s })).toBe(false);
  });
});

describe('branch 1: demolished', () => {
  it('marks a lot with a finished wrecking permit and no building built since', () => {
    const v = decideStatus(facts({ yearBuilt: 0, permits: [permit()] }));
    expect(v.status).toBe('demolished');
    expect(v.year).toBe(1998);
    expect(v.note).toBe('Wrecking permit BBLDG1-1 finaled 1998');
    expect(v.branch).toBe('demolished-permit');
  });
  it('marks a lot whose rental licence record says Torn Down', () => {
    const v = decideStatus(facts({ yearBuilt: 0, licences: [{ id: 'l1', status: 'Torn Down', issued: '2016-05-04' }] }));
    expect(v.status).toBe('demolished');
    expect(v.year).toBe(2016);
    expect(v.branch).toBe('demolished-licence');
  });
  it('takes the year from the final date, else the issue date, else the apply date, at the portal (permitFields)', () => {
    const rec = (over: Record<string, unknown>) =>
      permitFields({ CaseId: 'a', CaseNumber: 'N', CaseType: WRECKING, CaseStatus: 'Finaled', MainParcel: '010-0001-00010', ApplyDate: '2001-02-03T00:00:00', ...over });
    expect(rec({ FinalDate: '2003-04-05T00:00:00', IssueDate: '2002-01-01T00:00:00' }).year).toBe(2003);
    expect(rec({ FinalDate: null, IssueDate: '2002-01-01T00:00:00' }).year).toBe(2002);
    expect(rec({ FinalDate: null, IssueDate: null }).year).toBe(2001);
  });
  it('beats condemned, vacant, county-held, rental and homestead', () => {
    const v = decideStatus(
      facts({
        yearBuilt: 0,
        countyHeld: true,
        permits: [permit()],
        inspections: [insp(), insp({ id: 'i2', type: 'LS Vacant Building', status: 'In Violation' })],
      }),
    );
    expect(v.status).toBe('demolished');
  });
  it('ignores a partial demolition, an accessory structure and an unfinished permit', () => {
    const f = facts({
      permits: [
        permit({ id: 'a', type: 'Partial Demolition - 1 and 2 Family Dwelling' }),
        permit({ id: 'b', type: 'Wrecking/Demolish Building (Accessory Structure) - 1 & 2 Family Dwelling' }),
        permit({ id: 'c', status: 'Issued' }),
      ],
    });
    expect(status(f)).toBe('unknown');
    expect(decideStatus(f).flags & FLAG_OLDER_DEMOLITION).toBe(0);
  });
});

describe('branch 1: demolished and rebuilt is not marked demolished', () => {
  const old = permit({ year: 1998 });
  it('falls through when the county shows a building built after the demolition, and keeps the old demolition as a note and a flag', () => {
    const v = decideStatus(facts({ yearBuilt: 2004, homestead: true, permits: [old] }));
    expect(v.status).toBe('homestead');
    expect(v.note).toBe('Wrecking permit finaled 1998; a building was built in 2004');
    expect(v.flags & FLAG_OLDER_DEMOLITION).toBe(FLAG_OLDER_DEMOLITION);
    expect(v.rebuilt).toBe('built');
  });
  it('is not rebuilt when the building is older than the demolition, or built in the same year (only a LATER year counts)', () => {
    expect(status(facts({ yearBuilt: 1925, permits: [old] }))).toBe('demolished');
    expect(status(facts({ yearBuilt: 1998, permits: [old] }))).toBe('demolished');
    expect(status(facts({ yearBuilt: 0, permits: [old] }))).toBe('demolished');
  });
  it('falls through for an active rental licence today, and for a homestead flag today', () => {
    const r = decideStatus(facts({ yearBuilt: 1925, rentalActive: true, permits: [old] }));
    expect(r.status).toBe('rental');
    expect(r.rebuilt).toBe('rental');
    const h = decideStatus(facts({ yearBuilt: 1925, homestead: true, permits: [old] }));
    expect(h.status).toBe('homestead');
    expect(h.rebuilt).toBe('homestead');
    expect(h.note).toBe('Wrecking permit finaled 1998; the lot has a homestead flag today');
  });
  it('falls through when the county still lists a building and the demolition is from an earlier year than the county capture', () => {
    const v = decideStatus(facts({ yearBuilt: 1925, emvBldg: 120000, permits: [old] }));
    expect(v.status).toBe('unknown');
    expect(v.rebuilt).toBe('standing');
    expect(v.note).toBe('Wrecking permit finaled 1998; the county still lists a building');
    expect(v.flags & FLAG_OLDER_DEMOLITION).toBe(FLAG_OLDER_DEMOLITION);
  });
  it('still marks a demolition from the year of the county capture (the county lags a recent demolition), and a lot with no building value', () => {
    expect(status(facts({ emvBldg: 120000, permits: [permit({ year: 2026 })] }))).toBe('demolished');
    expect(status(facts({ emvBldg: 0, permits: [old] }))).toBe('demolished');
  });
  it('does not read an inspection from the demolition year or before on a rebuilt lot: it was about the building that came down', () => {
    const rebuiltLot = { yearBuilt: 2020, homestead: true, permits: [permit({ year: 2018 })] };
    const before = decideStatus(facts({ ...rebuiltLot, inspections: [insp({ scheduleDate: '2017-09-29' })] }));
    expect(before.status).toBe('homestead');
    const sameYear = decideStatus(facts({ ...rebuiltLot, inspections: [insp({ scheduleDate: '2018-02-01', requestDate: '2018-02-01' })] }));
    expect(sameYear.status).toBe('homestead');
    const vacantBefore = decideStatus(facts({ ...rebuiltLot, inspections: [insp({ type: 'LS Vacant Building', status: 'In Violation', scheduleDate: '2016-01-01' })] }));
    expect(vacantBefore.status).toBe('homestead');
    const after = decideStatus(facts({ ...rebuiltLot, inspections: [insp({ scheduleDate: '2021-03-03' })] }));
    expect(after.status).toBe('condemned');
  });
  it('still reads an older inspection where the county only lists a building (the placard may be about it)', () => {
    const v = decideStatus(facts({ yearBuilt: 1925, emvBldg: 90000, permits: [permit({ year: 2012 })], inspections: [insp({ scheduleDate: '2010-05-05' })] }));
    expect(v.rebuilt).toBe('standing');
    expect(v.status).toBe('condemned');
  });
  it('lets a later rule decide, and still carries the old demolition note after the deciding note', () => {
    const v = decideStatus(facts({ yearBuilt: 2004, permits: [old], inspections: [insp({ number: 'CK3:77', scheduleDate: '2026-11-20' })] }));
    expect(v.status).toBe('condemned');
    expect(v.note).toBe('Condemnation inspection CK3:77: Placard, 2026-11-20. Wrecking permit finaled 1998; a building was built in 2004');
  });
  it('judges the rebuilding against the latest demolition', () => {
    const v = decideStatus(facts({ yearBuilt: 2004, permits: [old, permit({ id: 'p2', number: 'B2', year: 2010 })] }));
    expect(v.status).toBe('demolished');
    expect(v.year).toBe(2010);
  });
  it('treats a Torn Down rental licence the same way', () => {
    const v = decideStatus(facts({ yearBuilt: 2010, homestead: true, licences: [{ id: 'l1', status: 'Torn Down', issued: '2005-01-01' }] }));
    expect(v.status).toBe('homestead');
    expect(v.rebuilt).toBe('built');
  });
});

describe('latestRecord: the order of the inspections', () => {
  it('goes by schedule date, then request date, then case number', () => {
    const a = insp({ id: 'a', number: 'N1', scheduleDate: '2020-01-01', requestDate: '2019-01-01' });
    const b = insp({ id: 'b', number: 'N2', scheduleDate: '2021-01-01', requestDate: '2018-01-01' });
    expect(latestRecord([a, b])?.id).toBe('b');
    expect(latestRecord([b, a])?.id).toBe('b');
    const c = insp({ id: 'c', number: 'N3', scheduleDate: '2021-01-01', requestDate: '2019-06-01' });
    expect(latestRecord([b, c])?.id).toBe('c');
    const d = insp({ id: 'd', number: 'N9', scheduleDate: '2021-01-01', requestDate: '2019-06-01' });
    expect(latestRecord([d, c])?.id).toBe('d');
    expect(latestRecord([c, d])?.id).toBe('d');
  });
  it('is undefined for none', () => {
    expect(latestRecord([])).toBeUndefined();
  });
});

describe('branch 2: condemned (an inspection result, a stand-in)', () => {
  it('is a lot whose latest condemnation record is a Placard, with its year and note', () => {
    const v = decideStatus(facts({ inspections: [insp({ number: 'CK3:9', scheduleDate: '2026-11-20' })] }));
    expect(v.status).toBe('condemned');
    expect(v.year).toBe(2026);
    expect(v.note).toBe('Condemnation inspection CK3:9: Placard, 2026-11-20');
    expect(v.branch).toBe('condemned');
  });
  it('counts a reinspection and a placard inspection in the same family', () => {
    expect(status(facts({ inspections: [insp({ type: 'LS Condemnation Reinspection' })] }))).toBe('condemned');
    expect(status(facts({ inspections: [insp({ type: 'LS Placard' })] }))).toBe('condemned');
  });
  it('is closed by a later Passed, Approved, LS Compliant or Completed record, and says a condemnation is on record, closed', () => {
    for (const closing of ['Passed', 'Approved', 'LS Compliant', 'Completed']) {
      const v = decideStatus(facts({ inspections: [insp(), insp({ id: 'i2', type: 'LS Condemnation Reinspection', status: closing, scheduleDate: '2025-01-01' })] }));
      expect([closing, v.status]).toEqual([closing, 'unknown']);
      expect([closing, v.flags & FLAG_CONDEMNATION_CLOSED]).toEqual([closing, FLAG_CONDEMNATION_CLOSED]);
    }
  });
  it('is not condemned when the later record is not a Placard and not a closing status either', () => {
    const v = decideStatus(facts({ inspections: [insp(), insp({ id: 'i2', status: 'In Violation', scheduleDate: '2025-01-01' })] }));
    expect(v.status).toBe('unknown');
    expect(v.flags & FLAG_CONDEMNATION_CLOSED).toBe(0);
  });
  it('is condemned again when a Placard comes after a closing record', () => {
    const v = decideStatus(facts({ inspections: [insp({ status: 'Passed', scheduleDate: '2020-01-01' }), insp({ id: 'i2', scheduleDate: '2024-06-01' })] }));
    expect(v.status).toBe('condemned');
    expect(v.flags & FLAG_CONDEMNATION_CLOSED).toBe(0);
  });
  it('is not made by a Placard on a record outside the family (check occupancy, demolition process)', () => {
    expect(status(facts({ inspections: [insp({ type: 'LS Check Occupancy' })] }))).toBe('unknown');
    expect(status(facts({ inspections: [insp({ type: 'CS Demo Process Inspection' })] }))).toBe('unknown');
  });
  it('beats vacant, county-held, rental and homestead', () => {
    const f = facts({ countyHeld: true, rentalActive: true, homestead: true, inspections: [insp(), insp({ id: 'v', type: 'LS Vacant Building', status: 'In Violation' })] });
    expect(status(f)).toBe('condemned');
  });
});

describe('branch 3: vacant (an inspection result, a stand-in)', () => {
  const vac = (over: Record<string, unknown> = {}) => insp({ id: 'v1', number: 'V1', type: 'LS Vacant Building', status: 'In Violation', scheduleDate: '2023-05-05', ...over });
  it('is a lot whose latest vacant-building record is In Violation, Secured Building or Placard', () => {
    for (const open of ['In Violation', 'Secured Building', 'Placard']) {
      const v = decideStatus(facts({ inspections: [vac({ status: open })] }));
      expect([open, v.status, v.year]).toEqual([open, 'vacant', 2023]);
    }
    expect(decideStatus(facts({ inspections: [vac()] })).note).toBe('Vacant building inspection V1: In Violation, 2023-05-05');
  });
  it('is closed by Passed, Unfounded or Closed - Legacy', () => {
    for (const closing of ['Passed', 'Unfounded', 'Closed - Legacy']) {
      expect([closing, status(facts({ inspections: [vac(), vac({ id: 'v2', number: 'V2', status: closing, scheduleDate: '2024-01-01' })] }))]).toEqual([closing, 'unknown']);
    }
  });
  it('is not made by a status that is neither open nor closing (Default, See Notes)', () => {
    expect(status(facts({ inspections: [vac({ status: 'Default' })] }))).toBe('unknown');
    expect(status(facts({ inspections: [vac({ status: 'See Notes' })] }))).toBe('unknown');
  });
  it('is made by an open board-up reinspection', () => {
    const board = insp({ id: 'b1', number: 'B1', type: 'LS Board Up Reinspection', status: 'Secured Building', scheduleDate: '2022-02-02' });
    const v = decideStatus(facts({ inspections: [board] }));
    expect(v.status).toBe('vacant');
    expect(v.note).toBe('Board-up reinspection B1: Secured Building, 2022-02-02');
    expect(status(facts({ inspections: [{ ...board, status: 'LS Compliant' }] }))).toBe('unknown');
  });
  it('is made by a rental licence record with status Vacant', () => {
    const v = decideStatus(facts({ rentalActive: true, licences: [{ id: 'l1', status: 'Vacant', issued: '2021-03-03' }] }));
    expect(v.status).toBe('vacant');
    expect(v.year).toBe(2021);
    expect(v.branch).toBe('vacant-licence');
  });
  it('beats county-held, rental and homestead', () => {
    expect(status(facts({ countyHeld: true, rentalActive: true, homestead: true, inspections: [vac()] }))).toBe('vacant');
  });
  it('does not take the dilapidated-building or check-occupancy records', () => {
    expect(status(facts({ inspections: [insp({ type: 'LS Dilapidated Bldg', status: 'In Violation' }), insp({ id: 'o', type: 'LS Check Occupancy', status: 'In Violation' })] }))).toBe('unknown');
  });
});

describe('branches 4 to 7', () => {
  it('county-held beats rental and homestead, and carries no year', () => {
    const v = decideStatus(facts({ countyHeld: true, rentalActive: true, homestead: true }));
    expect(v.status).toBe('county-held');
    expect(v.year).toBe(0);
    expect(v.note).toBe('Listed by the county as tax forfeit land');
  });
  it('rental beats homestead', () => {
    expect(status(facts({ rentalActive: true, homestead: true }))).toBe('rental');
  });
  it('homestead, then unknown, with no note', () => {
    expect(decideStatus(facts({ homestead: true })).status).toBe('homestead');
    const u = decideStatus(facts());
    expect(u.status).toBe('unknown');
    expect(u.note).toBe('');
    expect(u.year).toBe(0);
  });
});

describe('the tax flags', () => {
  it('carry delinquent and projected forfeiture on any status, with the year', () => {
    const v = decideStatus(facts({ homestead: true, delinquent: true, forfeitYear: 2028 }));
    expect(v.status).toBe('homestead');
    expect(v.flags & FLAG_DELINQUENT).toBe(FLAG_DELINQUENT);
    expect(v.flags & FLAG_PROJECTED_FORFEIT).toBe(FLAG_PROJECTED_FORFEIT);
    expect(v.forfeitYear).toBe(2028);
  });
  it('are clear when the county says nothing', () => {
    const v = decideStatus(facts({ homestead: true }));
    expect(v.flags).toBe(0);
    expect(v.forfeitYear).toBe(0);
  });
});

describe('the portal records', () => {
  const rec = (over: Record<string, unknown> = {}) => ({
    CaseId: 'a',
    CaseNumber: 'CK3:1',
    CaseType: 'LS Condemnation Inspection',
    CaseStatus: 'Placard',
    RequestDate: '2021-09-21T00:00:00',
    ScheduleDate: '2021-09-22T00:00:00',
    MainParcel: '010-1010-00220',
    AddressDisplay: '113 E 5TH ST DULUTH MN 55805',
    ...over,
  });
  it('reads an inspection into days and a lot number', () => {
    expect(inspectionFields(rec())).toEqual({
      id: 'a',
      number: 'CK3:1',
      type: 'LS Condemnation Inspection',
      status: 'Placard',
      requestDate: '2021-09-21',
      scheduleDate: '2021-09-22',
      pin: '010-1010-00220',
      address: '113 E 5TH ST DULUTH MN 55805',
    });
  });
  it('gives no lot number for a junk value or none, and no day for a missing date', () => {
    for (const bad of ['010-PARK-CAMPS', '', null, undefined, '   ']) expect(inspectionFields(rec({ MainParcel: bad })).pin).toBeUndefined();
    expect(inspectionFields(rec({ ScheduleDate: null })).scheduleDate).toBe('');
  });
  it('trims status and type text (the portal has a status with a trailing space)', () => {
    expect(permitFields({ CaseId: 'p', CaseNumber: 'N', CaseType: WRECKING, CaseStatus: 'Expired Application ', MainParcel: null, ApplyDate: null }).status).toBe('Expired Application');
  });
});

describe('placeRecords: records onto lots, with an honest count', () => {
  const lots = [
    { pin: '010-0001-00010', addrKey: '1 A ST' },
    { pin: '010-0001-00020', addrKey: '2 A ST' },
    { pin: '010-0001-00030', addrKey: '3 A ST' },
    { pin: '010-0001-00040', addrKey: '3 A ST' },
  ];
  const r = (id: string, pin: string | undefined, address?: string) => ({ id, pin, address });
  it('places by lot number first, then by an address only one lot has, and counts the rest as unmatched', () => {
    const placed = placeRecords(lots, [r('a', '010-0001-00010'), r('b', undefined, '2 A Street, Duluth MN'), r('c', undefined, '3 A ST'), r('d', undefined), r('e', '999-0000-00000', '1 A ST')]);
    expect(placed.counts).toEqual({ read: 5, byPin: 1, byAddress: 2, unmatched: 2, noLotNumber: 3 });
    expect([...placed.byLot.keys()].sort()).toEqual([0, 1]);
    expect(placed.byLot.get(0)?.map((x: { id: string }) => x.id)).toEqual(['a', 'e']);
  });
  it('counts the records with a junk or empty lot number apart, whether or not an address placed them', () => {
    const placed = placeRecords(lots, [r('a', undefined, '2 A ST'), r('b', undefined), r('c', '010-0001-00010')]);
    expect(placed.counts).toEqual({ read: 3, byPin: 1, byAddress: 1, unmatched: 1, noLotNumber: 2 });
  });
});

describe('buildForfeitMap: the county tax records onto the lots', () => {
  const pins = ['010-0001-00010', '010-0001-00020', '010-0001-00030'];
  it('marks county-held, delinquent and the projected year, and counts what matched', () => {
    const { map, counts } = buildForfeitMap(
      pins,
      [{ pin: '010-0001-00010' }, { pin: '010-9999-99999' }],
      [
        { pin: '010-0001-00020', delinquent: true, projectedYear: 0 },
        { pin: '010-0001-00010', delinquent: false, projectedYear: 2027 },
        { pin: '010-8888-88888', delinquent: true, projectedYear: 2026 },
      ],
    );
    expect(map.get('010-0001-00010')).toEqual({ countyHeld: true, delinquent: false, forfeitYear: 2027 });
    expect(map.get('010-0001-00020')).toEqual({ countyHeld: false, delinquent: true, forfeitYear: 0 });
    expect(map.has('010-0001-00030')).toBe(false);
    expect(counts).toEqual({ forfeited: { read: 2, matched: 1 }, tax: { read: 3, matched: 2 } });
  });
  it('matches a lot number however it is punctuated', () => {
    const { map } = buildForfeitMap(pins, [{ pin: '010000100030' }], []);
    expect(map.get('010-0001-00030')?.countyHeld).toBe(true);
  });
});

describe('assignStatuses: every lot, with the counts per branch', () => {
  const lots = [
    { pin: '010-0001-00010', addrKey: '1 A ST', yearBuilt: 0, emvBldg: 0, homestead: false, rentalActive: false },
    { pin: '010-0001-00020', addrKey: '2 A ST', yearBuilt: 2004, emvBldg: 100, homestead: true, rentalActive: false },
    { pin: '010-0001-00030', addrKey: '3 A ST', yearBuilt: 1950, emvBldg: 100, homestead: false, rentalActive: true },
    { pin: '010-0001-00040', addrKey: '4 A ST', yearBuilt: 1950, emvBldg: 0, homestead: false, rentalActive: false },
  ];
  const result = assignStatuses({
    lots,
    inspections: [insp({ id: 'c', pin: '010-0001-00030' }), insp({ id: 'x', pin: '010-0001-00040', type: 'LS Vacant Building', status: 'Secured Building' })],
    permits: [permit({ id: 'p1', pin: '010-0001-00010' }), permit({ id: 'p2', pin: '010-0001-00020' })],
    licences: [],
    forfeit: new Map([['010-0001-00040', { countyHeld: true, delinquent: false, forfeitYear: 0 }]]),
    referenceYear: 2026,
  });
  it('gives one verdict per lot', () => {
    expect(result.lots.map((l: { status: string }) => l.status)).toEqual(['demolished', 'homestead', 'condemned', 'vacant']);
  });
  it('counts the lots per status, and the demolition branches', () => {
    expect(result.perStatus).toEqual({ demolished: 1, condemned: 1, vacant: 1, 'county-held': 0, rental: 0, homestead: 1, unknown: 0 });
    expect(result.demolition).toEqual({ permit: 1, licence: 0, rebuiltNotMarked: 1, rebuiltBy: { built: 1, rental: 0, homestead: 0, standing: 0 } });
  });
  it('counts the condemned or vacant lots that also carry an active rental licence', () => {
    expect(result.condemnedOrVacantAlsoLicensed).toBe(1);
  });
  it('counts the flags', () => {
    expect(result.flags).toEqual({ delinquent: 0, projectedForfeit: 0, olderDemolition: 1, condemnationClosed: 0 });
  });
});
