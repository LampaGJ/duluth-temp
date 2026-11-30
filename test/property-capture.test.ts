import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CITY_SOURCES, CityPageSchema, citySearchBody, keepRecord, parseCityFile, recordCounts, uniqueCaseIds } from '../scripts/lib/city-records.mjs';
import { parseInputsManifest, serialiseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { FORFEIT_LAYER_URL, FORFEIT_PAGE_SIZE, TaxFeatureSchema, forfeitQuery, parseTaxForfeitFile, taxQuery, taxRecords } from '../scripts/lib/tax-forfeit.mjs';

// The three new captures of the property status (issue #55): the city's inspection and permit searches, and the county's tax-forfeit query.
// Their parse side and request bodies are tested here; no test calls the network. The cache files are git-ignored, so those checks skip where absent.

const root = join(__dirname, '..');
const present = (rel: string) => existsSync(join(root, rel));
const json = (rel: string) => JSON.parse(readFileSync(join(root, rel), 'utf8'));

/** A shortened blank search model, with the keys the request body sets. */
const criteria = () => ({
  Keyword: null,
  SearchModule: 0,
  FilterModule: 0,
  PageNumber: 0,
  PageSize: 0,
  SortBy: null,
  SortAscending: false,
  InspectionCriteria: { InspectionTypeId: null, InspectionStatusId: null, TypeId: null, WorkClassIds: [], PageNumber: 0, PageSize: 0, SortBy: null, SortAscending: false },
  PermitCriteria: { PermitTypeId: null, PermitWorkclassId: null, PermitStatusId: null, TypeId: null, WorkClassIds: null, PageNumber: 0, PageSize: 0, SortBy: null, SortAscending: false },
  LicenseCriteria: { LicenseTypeId: null, PageNumber: 0 },
});

describe('the city search body', () => {
  it('asks the inspection module (filter 4) for one keyword and one page, in the criteria block and at the top', () => {
    const b = citySearchBody(criteria(), 'inspections', 'condemnation', 3);
    expect(b).toMatchObject({ Keyword: 'condemnation', SearchModule: 1, FilterModule: 4, PageNumber: 3, PageSize: 1000, SortBy: 'InspectionNumber.keyword', SortAscending: true });
    expect(b.InspectionCriteria).toMatchObject({ PageNumber: 3, PageSize: 1000, SortBy: 'InspectionNumber.keyword', SortAscending: true });
  });
  it('sets every type and status filter of the criteria block to "none" (the type filter does not work, only the keyword)', () => {
    const b = citySearchBody(criteria(), 'inspections', 'vacant', 1);
    expect(b.InspectionCriteria).toMatchObject({ InspectionTypeId: 'none', InspectionStatusId: 'none', TypeId: 'none' });
    const p = citySearchBody(criteria(), 'permits', 'wrecking', 1);
    expect(p.PermitCriteria).toMatchObject({ PermitTypeId: 'none', PermitStatusId: 'none', TypeId: 'none' });
  });
  it('asks the permit module (filter 2) with its own criteria block and sort', () => {
    const p = citySearchBody(criteria(), 'permits', 'demolition', 2);
    expect(p).toMatchObject({ Keyword: 'demolition', SearchModule: 1, FilterModule: 2, PageNumber: 2, SortBy: 'PermitNumber.keyword' });
    expect(p.PermitCriteria).toMatchObject({ PageNumber: 2, PageSize: 1000, SortBy: 'PermitNumber.keyword' });
  });
  it('does not change the criteria it was given', () => {
    const c = criteria();
    citySearchBody(c, 'inspections', 'placard', 5);
    expect(c).toEqual(criteria());
  });
  it('names the keywords the capture reads', () => {
    expect(CITY_SOURCES.inspections.keywords).toEqual(['condemnation', 'vacant', 'placard', 'secured', 'occupancy', 'demo', 'dilapidated', 'board']);
    expect(CITY_SOURCES.permits.keywords).toEqual(['wrecking', 'demolition']);
  });
});

describe('which records the capture keeps', () => {
  it('keeps exactly the nine inspection types', () => {
    const nine = [
      'LS Condemnation Inspection',
      'LS Check Occupancy',
      'LS Condemnation Reinspection',
      'LS Vacant Building',
      'CS Demo Process Inspection',
      'LS Dilapidated Bldg',
      'LS Dilapidated Bldg Reinspection',
      'LS Board Up Reinspection',
      'LS Placard',
    ];
    expect(nine.filter((t) => keepRecord('inspections', { CaseType: t })).length).toBe(9);
    expect(keepRecord('inspections', { CaseType: 'LS Condemnation Inspection Extra' })).toBe(false);
    expect(keepRecord('inspections', { CaseType: 'Fire Inspection' })).toBe(false);
    expect(keepRecord('inspections', { CaseType: null })).toBe(false);
  });
  it('keeps a permit whose type says wrecking, demolish or demolition', () => {
    for (const t of ['C Wrecking - C Wrecking', 'Wrecking/Demolish Building (Dwelling) - 1 & 2 Family Dwelling', 'Partial Demolition - 1 and 2 Family Dwelling']) {
      expect([t, keepRecord('permits', { CaseType: t })]).toEqual([t, true]);
    }
    expect(keepRecord('permits', { CaseType: 'Electrical Permit' })).toBe(false);
    expect(keepRecord('permits', { CaseType: null })).toBe(false);
  });
});

describe('the city answer schemas', () => {
  const rec = (over: Record<string, unknown> = {}) => ({
    CaseId: 'a',
    CaseNumber: 'CK3:1',
    CaseType: 'LS Vacant Building',
    CaseStatus: 'Passed',
    RequestDate: '2021-09-21T00:00:00',
    ScheduleDate: null,
    MainParcel: '010-1010-00220',
    AddressDisplay: '113 E 5TH ST DULUTH MN 55805',
    Address: null,
    Highlights: [],
    ...over,
  });
  const page = (records: unknown[]) => ({ Result: { EntityResults: records, TotalPages: 1, TotalFound: records.length } });
  it('takes a page of records, keeping the keys it does not read', () => {
    const parsed = CityPageSchema.parse(page([rec()]));
    expect(parsed.Result.EntityResults[0]).toHaveProperty('Highlights');
  });
  it('refuses a page whose record has no CaseId, or whose list is not a list', () => {
    expect(CityPageSchema.safeParse(page([rec({ CaseId: '' })])).success).toBe(false);
    expect(CityPageSchema.safeParse({ Result: { EntityResults: 'x' } }).success).toBe(false);
  });
  it('refuses a record with a number where a text belongs, once the kept records are parsed', () => {
    expect(() => parseCityFile('inspections', [rec({ MainParcel: 5 })])).toThrow(/does not fit/);
  });
  it('counts the records per type, and the unique case ids', () => {
    expect(recordCounts([rec(), rec({ CaseId: 'b' }), rec({ CaseId: 'c', CaseType: 'LS Placard' })])).toEqual({ 'LS Placard': 1, 'LS Vacant Building': 2 });
    expect(uniqueCaseIds([rec(), rec(), rec({ CaseId: 'b' })])).toBe(2);
  });
  it('refuses a file that holds a record that does not fit, naming it', () => {
    expect(() => parseCityFile('inspections', [rec(), rec({ CaseId: 7 })])).toThrow(/does not fit/);
    expect(() => parseCityFile('inspections', { not: 'a list' })).toThrow();
  });
});

describe('the county tax query', () => {
  it('asks the Parcels layer 7 for tax forfeit lots in Duluth (lot numbers starting 010-), two named fields, no geometry, in OBJECTID order', () => {
    expect(FORFEIT_LAYER_URL).toBe('https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Open_Data/MapServer/7');
    const q = forfeitQuery(2000);
    expect(q).toMatchObject({
      where: "Ownership='Tax Forfeit' AND PRCL_NBR like '010-%'",
      outFields: 'PRCL_NBR,Ownership',
      returnGeometry: 'false',
      orderByFields: 'OBJECTID',
      resultOffset: '2000',
      resultRecordCount: String(FORFEIT_PAGE_SIZE),
      f: 'json',
    });
  });
  it('asks for the delinquent and projected-forfeiture lots with their two fields', () => {
    const q = taxQuery(0);
    expect(q).toMatchObject({
      where: "PRCL_NBR like '010-%' AND (DELINQUENT='Y' OR PRJ_FORF_YR IS NOT NULL)",
      outFields: 'PRCL_NBR,DELINQUENT,PRJ_FORF_YR',
      returnGeometry: 'false',
      resultOffset: '0',
    });
  });
  it('refuses a feature with an attribute it did not ask for (a strict schema), and takes null where the county has none', () => {
    expect(TaxFeatureSchema.safeParse({ attributes: { PRCL_NBR: '010-0001-00010', DELINQUENT: 'Y', PRJ_FORF_YR: null } }).success).toBe(true);
    expect(TaxFeatureSchema.safeParse({ attributes: { PRCL_NBR: '010-0001-00010', DELINQUENT: 'Y', PRJ_FORF_YR: null, OWNAME: 'X' } }).success).toBe(false);
    expect(TaxFeatureSchema.safeParse({ attributes: { PRCL_NBR: '010-0001-00010', DELINQUENT: 'Y', PRJ_FORF_YR: null }, geometry: { rings: [] } }).success).toBe(false);
  });
  it('reads the cache file into the two lists the status rule takes', () => {
    const file = {
      forfeited: [{ PRCL_NBR: '010-0001-00010', Ownership: 'Tax Forfeit' }],
      tax: [
        { PRCL_NBR: '010-0001-00020', DELINQUENT: 'Y', PRJ_FORF_YR: null },
        { PRCL_NBR: '010-0001-00030', DELINQUENT: null, PRJ_FORF_YR: 2027 },
      ],
    };
    const parsed = parseTaxForfeitFile(file);
    expect(parsed.forfeited).toEqual([{ pin: '010-0001-00010' }]);
    expect(taxRecords(parsed)).toEqual([
      { pin: '010-0001-00020', delinquent: true, projectedYear: 0 },
      { pin: '010-0001-00030', delinquent: false, projectedYear: 2027 },
    ]);
  });
  it('reads the county placeholder year 3000 as no projected year', () => {
    const parsed = parseTaxForfeitFile({ forfeited: [], tax: [{ PRCL_NBR: '010-2110-10310', DELINQUENT: 'Y', PRJ_FORF_YR: 3000 }] });
    expect(taxRecords(parsed)).toEqual([{ pin: '010-2110-10310', delinquent: true, projectedYear: 0 }]);
  });
  it('refuses a cache file whose forfeit record is not owned by tax forfeit', () => {
    expect(() => parseTaxForfeitFile({ forfeited: [{ PRCL_NBR: '010-0001-00010', Ownership: 'Private' }], tax: [] })).toThrow();
  });
});

describe('the three new manifests', () => {
  const sha = 'a'.repeat(64);
  const city = (format: string) => ({
    format,
    version: 1,
    source: 'City of Duluth licence portal: records',
    baseUrl: 'https://eplace.duluthmn.gov/energov_prod/selfservice/api',
    provenance: 'pinned-existing',
    request: 'POST /energov/search/search',
    keywords: ['wrecking'],
    userAgent: 'duluth-temp-map/0.1 (static demo)',
    capturedOn: '2026-11-30',
    file: 'data/cache/x.json',
    committed: false,
    rows: 2,
    uniqueCaseIds: 2,
    types: { 'C Wrecking - C Wrecking': 2 },
    bytes: 10,
    sha256: sha,
    credit: 'City of Duluth, MN',
    licence: 'public records of the city',
  });
  it('take a well-formed inspections, permits and tax-forfeit manifest, and write it back unchanged', () => {
    const tax = {
      format: 'duluth-tax-forfeit-inputs',
      version: 1,
      source: 'St. Louis County, MN: Parcels (Open_Data MapServer, layer 7)',
      url: FORFEIT_LAYER_URL,
      queries: ["where=Ownership='Tax Forfeit' AND PRCL_NBR like '010-%'"],
      outFields: ['PRCL_NBR', 'Ownership'],
      pageSize: 2000,
      userAgent: 'duluth-temp-map/0.1 (static demo)',
      capturedOn: '2026-11-30',
      file: 'data/cache/tax-forfeit.json',
      committed: false,
      forfeited: 3,
      taxMarked: 2,
      bytes: 10,
      sha256: sha,
      credit: 'St. Louis County, MN',
      licence: 'published by the county as Open Data',
    };
    for (const m of [city('duluth-inspections-inputs'), city('duluth-demolition-permits-inputs'), tax]) {
      const text = serialiseInputsManifest(m, 'x');
      expect(parseInputsManifest(text, 'x', m.format)).toEqual(m);
    }
  });
  it('refuse an extra field, so a field nobody reads is never pinned', () => {
    expect(() => serialiseInputsManifest({ ...city('duluth-inspections-inputs'), holder: 'someone' }, 'x')).toThrow(/holder/);
  });
});

describe('the three capture scripts', () => {
  it('stop with the usage line (exit 2) when --date is missing, before any request is made', () => {
    const out: string[] = [];
    for (const script of ['capture-inspections.mjs', 'capture-demolition-permits.mjs', 'capture-tax-forfeit.mjs']) {
      try {
        execFileSync('node', [join(root, 'scripts', script)], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
        out.push(`${script}: ran`);
      } catch (e) {
        const x = e as { status: number; stderr: string };
        out.push(`${script}: ${x.status} ${x.stderr.includes(`usage: node scripts/${script} --date YYYY-MM-DD`) ? 'usage' : x.stderr}`);
      }
    }
    expect(out).toEqual(['capture-inspections.mjs: 2 usage', 'capture-demolition-permits.mjs: 2 usage', 'capture-tax-forfeit.mjs: 2 usage']);
  });
});

describe.skipIf(!present('data/cache/inspections.json'))('the captured inspections (local cache)', () => {
  it('parse with the capture schema, with unique case ids, all of the nine kept types', () => {
    const rows = parseCityFile('inspections', json('data/cache/inspections.json'));
    expect(rows.length).toBeGreaterThan(0);
    expect(uniqueCaseIds(rows)).toBe(rows.length);
    expect(rows.filter((r) => !keepRecord('inspections', r)).length).toBe(0);
  });
});

describe.skipIf(!present('data/cache/demolition-permits.json'))('the captured demolition permits (local cache)', () => {
  it('parse with the capture schema, with unique case ids, all of a demolition type', () => {
    const rows = parseCityFile('permits', json('data/cache/demolition-permits.json'));
    expect(rows.length).toBeGreaterThan(0);
    expect(uniqueCaseIds(rows)).toBe(rows.length);
    expect(rows.filter((r) => !keepRecord('permits', r)).length).toBe(0);
  });
});

describe.skipIf(!present('data/cache/tax-forfeit.json'))('the captured tax records (local cache)', () => {
  it('parse with the capture schema, every forfeit record a Duluth lot number', () => {
    const parsed = parseTaxForfeitFile(json('data/cache/tax-forfeit.json'));
    expect(parsed.forfeited.length).toBeGreaterThan(0);
    expect(parsed.forfeited.filter((f) => !/^010-/.test(f.pin)).length).toBe(0);
  });
});
