import { describe, expect, it } from 'vitest';
import { ParcelsJsonSchema } from '../src/property/contract';
import { missingFilesMessage } from '../src/property/propertyData';
import { cacheLine, cacheNotice, datasetSummary } from '../src/property/rules';
import { fixtureSidecar, fixtureTable } from './fixtures/property/fixture';

// The page says the property records are a cached copy of public records, and says so calmly when the cache is past its refresh date.

const table = fixtureTable();
const CACHE = {
  maxAgeDays: 7,
  sources: [
    { name: 'lot records', publisher: 'St. Louis County', capturedOn: '2026-11-30', expiresOn: '2026-12-07' },
    { name: 'rental licences', publisher: 'City of Duluth', capturedOn: '2026-11-30', expiresOn: '2026-12-07' },
  ],
};
const withCache = (cache: unknown = CACHE) => ({ ...fixtureSidecar(table, 160, 'roster'), cache }) as ReturnType<typeof fixtureSidecar>;

describe('the sidecar contract', () => {
  it('still parses a sidecar with no cache block (older files)', () => {
    expect(ParcelsJsonSchema.safeParse(fixtureSidecar(table, 160, 'roster')).success).toBe(true);
  });
  it('parses a cache block with an interval and its sources', () => {
    expect(ParcelsJsonSchema.safeParse(withCache()).success).toBe(true);
  });
  it('refuses a cache block with no source, a bad date or an interval of less than a day', () => {
    expect(ParcelsJsonSchema.safeParse(withCache({ maxAgeDays: 7, sources: [] })).success).toBe(false);
    expect(ParcelsJsonSchema.safeParse(withCache({ maxAgeDays: 7, sources: [{ ...CACHE.sources[0], expiresOn: 'soon' }] })).success).toBe(false);
    expect(ParcelsJsonSchema.safeParse(withCache({ maxAgeDays: 0, sources: CACHE.sources })).success).toBe(false);
  });
});

describe('cacheLine: the cache in plain words', () => {
  it('names each source, its publisher and its capture date, the interval, and that the records are not stored in the repository', () => {
    expect(cacheLine(CACHE)).toBe(
      "A cached copy of public records: lot records from St. Louis County captured 2026-11-30, rental licences from the City of Duluth captured 2026-11-30. The cache is refreshed from the source every 7 days. The records are not stored in this project's repository.",
    );
  });
  it('reads right with one source and with an interval of one day', () => {
    expect(cacheLine({ maxAgeDays: 1, sources: [CACHE.sources[0] as (typeof CACHE.sources)[number]] })).toBe(
      "A cached copy of public records: lot records from St. Louis County captured 2026-11-30. The cache is refreshed from the source every day. The records are not stored in this project's repository.",
    );
  });
  it('no longer says the records are not republished, because the live site shows them', () => {
    expect(cacheLine(CACHE)).not.toMatch(/republish/i);
  });
});

describe('cacheNotice: the calm notice when the cache is past its date', () => {
  it('is null on the expiry day itself and before it', () => {
    expect(cacheNotice(CACHE, '2026-11-30')).toBeNull();
    expect(cacheNotice(CACHE, '2026-12-07')).toBeNull();
  });
  it('names the refresh date and says the records may have changed, once expiry has passed', () => {
    expect(cacheNotice(CACHE, '2026-12-08')).toBe('This cache is past its refresh date (2026-12-07). The records may have changed at the source.');
  });
  it('names the earliest date when the sources expire on different days', () => {
    const c = {
      ...CACHE,
      sources: [
        { ...CACHE.sources[0]!, expiresOn: '2026-12-09' },
        { ...CACHE.sources[1]!, expiresOn: '2026-12-07' },
      ],
    };
    expect(cacheNotice(c, '2026-12-08')).toContain('(2026-12-07)');
  });
  it('is null when the sidecar has no cache block, because there is no date to compare', () => {
    expect(cacheNotice(undefined, '2030-01-01')).toBeNull();
  });
});

describe('datasetSummary with a cache block', () => {
  it('leads with the cache words and does not repeat the capture date in the counts line', () => {
    const lines = datasetSummary(withCache());
    expect(lines[0]).toBe('36 county lots, 8 owners after grouping.');
    expect(lines).toContain(cacheLine(CACHE));
  });
  it('keeps the old captured line when the sidecar has no cache block', () => {
    expect(datasetSummary(fixtureSidecar(table, 160, 'roster'))[0]).toBe('36 county lots, 8 owners after grouping, captured 2026-11-30.');
  });
});

describe('the files-not-present message', () => {
  it('keeps the not-published wording and says how to build the local cache', () => {
    const m = missingFilesMessage(404, 'text/html');
    expect(m).toContain('not published on this site yet');
    expect(m).toContain('Run npm run refresh:property to build the local cache.');
    expect(m).toContain('HTTP 404');
  });
});
