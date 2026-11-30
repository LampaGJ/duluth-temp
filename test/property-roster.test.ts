import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RosterRecordSchema, isRental, parseRosterFile, searchBody, uniqueCaseIds } from '../scripts/lib/rental-roster.mjs';
import { parseRoster } from '../scripts/lib/property.mjs';

// The roster capture's parse side (scripts/capture-rental-licences.mjs). The roster file itself is a git-ignored cache, so its checks are skipped where it is absent.

const record = (over: Record<string, unknown> = {}) => ({
  CaseId: 'a',
  CaseType: 'Rental License - Duplex',
  CaseStatus: 'Issued',
  IssueDate: '2023-08-15T00:00:00',
  MainParcel: '010-2710-03741',
  AddressDisplay: '925 KENWOOD AVE DULUTH MN',
  Address: { FullAddress: '925 KENWOOD AVE DULUTH MN', AddressLine1: '925 KENWOOD AVE', IsMain: true },
  CompanyName: 'SISTERS BENEDICTINE',
  HolderCompanyName: 'SISTERS BENEDICTINE',
  Highlights: [],
  ...over,
});

describe('the roster schema', () => {
  it('takes a portal record, keeping the keys it does not read', () => {
    const parsed = RosterRecordSchema.parse(record());
    expect(parsed.Highlights).toEqual([]);
  });

  it('refuses a record with no CaseId or with a number where a text belongs', () => {
    expect(RosterRecordSchema.safeParse(record({ CaseId: '' })).success).toBe(false);
    expect(RosterRecordSchema.safeParse(record({ CaseStatus: 7 })).success).toBe(false);
    expect(() => parseRosterFile([record(), record({ MainParcel: 5 })])).toThrow();
  });

  it('knows a rental licence by its case type', () => {
    expect(isRental({ CaseType: 'Rental License - Single Family' })).toBe(true);
    expect(isRental({ CaseType: 'Business License' })).toBe(false);
    expect(isRental({ CaseType: null })).toBe(false);
  });

  it('counts unique case ids', () => {
    expect(uniqueCaseIds([{ CaseId: 'a' }, { CaseId: 'a' }, { CaseId: 'b' }])).toBe(2);
  });
});

describe('the search body', () => {
  const criteria = { Keyword: 'x', SearchModule: 0, FilterModule: 0, PageNumber: 0, PageSize: 0, SortBy: null, SortAscending: false, LicenseCriteria: { LicenseTypeId: null, PageNumber: 0 } };

  it('sets the paging inside the model and inside the licence criteria, and the type filters to none', () => {
    const b = searchBody(criteria, 3);
    expect(b).toMatchObject({ Keyword: '', SearchModule: 1, FilterModule: 10, PageNumber: 3, PageSize: 1000, SortBy: 'LicenseNumber.keyword', SortAscending: true });
    expect(b.LicenseCriteria).toMatchObject({ LicenseTypeId: 'none', PageNumber: 3, PageSize: 1000, SortBy: 'LicenseNumber.keyword', SortAscending: true });
  });

  it('does not change the model it was given', () => {
    searchBody(criteria, 2);
    expect(criteria.Keyword).toBe('x');
    expect(criteria.LicenseCriteria.PageNumber).toBe(0);
  });
});

const cache = join(__dirname, '..', 'data', 'cache', 'rental-licences.json');
const cacheText = (() => {
  try {
    return readFileSync(cache, 'utf8');
  } catch {
    return null;
  }
})();
describe.skipIf(cacheText === null)(
  cacheText === null ? 'the roster file in the cache is not built here, so its checks are skipped (run npm run refresh:property to build it)' : 'the roster file in the cache',
  () => {
    it('parses with the schema, every record a rental licence with its own CaseId', () => {
      const rows = parseRosterFile(JSON.parse(cacheText ?? '[]'));
      expect(rows.filter((r) => !isRental(r)).length).toBe(0);
      expect(uniqueCaseIds(rows)).toBe(rows.length);
      expect(rows.length).toBeGreaterThan(1000);
    });

    it('reads into licences, dropping only the test records', () => {
      const raw = JSON.parse(cacheText ?? '[]');
      const { licences, dropped } = parseRoster(raw);
      expect(licences.length + dropped).toBe(raw.length);
      expect(licences.filter((l) => l.type === 0).length).toBe(0);
    });
  },
);
