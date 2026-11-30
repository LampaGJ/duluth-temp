import { describe, expect, it } from 'vitest';
import {
  LEGISTAR_BASE,
  LiquorFileSchema,
  MATTERS_SINCE,
  attachmentsUrl,
  licencesFromRows,
  mattersSinceUrl,
  normaliseTitle,
  parseAttachments,
  parseLiquorFile,
  parseMatters,
  parseWorkbook,
  pickRenewalMatter,
  pickWorkbook,
  readZip,
  renewalSearchUrl,
  serialiseLiquorFile,
  sheetRows,
} from '../scripts/lib/liquor-licences.mjs';
import { parseInputsManifest, serialiseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { type Cell, workbook, zip } from './helpers/xlsx';

// The council's yearly liquor-licence renewal list (issue #57): a Legistar attachment that is an .xlsx workbook. These tests build a small synthetic
// workbook of the real layout (section header rows, a blank row between sections, a typo in one header, a few address notes) from strings; the real
// workbook is not committed because its document properties name a staff member and a folder.

const R = (row: number, cells: Record<string, Cell>) => ({ row, cells });

const LAYOUT = [
  R(1, { A: 'Liquor Licenses Up for Renewal 2099', B: null, C: null }),
  R(2, { A: null, B: null }),
  R(3, { A: 'On Sale Intoxicating Licensee Name', B: 'DBA' }),
  R(4, { A: 'Alpine Bar & Lounge Inc.', B: 'Alpine Bar & Lounge' }),
  R(5, { A: { inline: 'Clyde Industrial Park Inc.  ' }, B: { inline: 'Clyde Iron Works Restaurant & Bar' }, C: null }),
  R(6, { A: 'Cafe Zed LLC', B: 'Café Zed' }),
  R(7, {}),
  R(8, { A: 'Off Sale Liecensee Name', B: 'DBA' }),
  R(9, { A: 'Example Liquor Inc', B: 'Example Liquor', C: '12 W Central Ent.' }),
  R(10, { A: 'Quantity Co', B: 'Quantity', C: 7 }),
  R(11, { A: null, B: null }),
  R(12, { A: 'Off Sale 3.2% Malt Liquor  Licensee Name', B: 'DBA' }),
  R(13, { A: 'Gas Stop Inc.', B: 'Gas Stop # 12', C: '2605 London Rd' }),
];

describe('readZip', () => {
  it('reads deflated and stored entries and returns their bytes', () => {
    const z = zip([
      { name: 'a.txt', data: 'hello hello hello hello' },
      { name: 'dir/b.txt', data: 'stored text', stored: true },
    ]);
    const entries = readZip(z);
    expect([...entries.keys()].sort()).toEqual(['a.txt', 'dir/b.txt']);
    expect(new TextDecoder().decode(entries.get('a.txt'))).toBe('hello hello hello hello');
    expect(new TextDecoder().decode(entries.get('dir/b.txt'))).toBe('stored text');
  });

  it('refuses bytes that are not a zip archive, and a truncated one', () => {
    expect(() => readZip(new TextEncoder().encode('<html>not a zip</html>'))).toThrow(/zip/i);
    const z = zip([{ name: 'a.txt', data: 'abc' }]);
    expect(() => readZip(z.slice(0, z.length - 10))).toThrow(/zip/i);
  });

  it('refuses an entry whose checksum is wrong, and an encrypted entry', () => {
    expect(() => readZip(zip([{ name: 'a.txt', data: 'abc', badCrc: true }]))).toThrow(/checksum/i);
    expect(() => readZip(zip([{ name: 'a.txt', data: 'abc', encrypted: true }]))).toThrow(/encrypted/i);
  });

  it('refuses an entry that claims to be bigger than the limit', () => {
    const z = zip([{ name: 'big.txt', data: 'x'.repeat(5000) }]);
    expect(() => readZip(z, { maxEntryBytes: 1000 })).toThrow(/limit/i);
  });
});

describe('sheetRows', () => {
  it('reads shared strings, inline strings, numbers and empty cells, with entities decoded, in row order', () => {
    const rows = sheetRows(workbook({ rows: LAYOUT }));
    const byRow = new Map(rows.map((r) => [r.row, r.cells]));
    expect(byRow.get(4)).toEqual({ A: 'Alpine Bar & Lounge Inc.', B: 'Alpine Bar & Lounge' });
    expect(byRow.get(5)).toEqual({ A: 'Clyde Industrial Park Inc.  ', B: 'Clyde Iron Works Restaurant & Bar' });
    expect(byRow.get(6)).toEqual({ A: 'Cafe Zed LLC', B: 'Café Zed' });
    expect(byRow.get(10)).toEqual({ A: 'Quantity Co', B: 'Quantity', C: '7' });
    expect(byRow.has(2)).toBe(false);
    expect(rows.map((r) => r.row)).toEqual([...rows.map((r) => r.row)].sort((a, b) => a - b));
  });

  it('works on stored entries too', () => {
    expect(sheetRows(workbook({ rows: LAYOUT, stored: true })).length).toBe(sheetRows(workbook({ rows: LAYOUT })).length);
  });

  it('reads the FIRST sheet in the workbook order, not the file called sheet1.xml', () => {
    const rows = sheetRows(workbook({ rows: LAYOUT, secondSheet: true }));
    expect(rows).toEqual([{ row: 1, cells: { A: 'not this sheet' } }]);
  });

  it('decodes character references and the _xHHHH_ escape, and ignores phonetic runs and rich-text formatting', () => {
    const sst = '<?xml version="1.0"?><sst><si><r><rPr><b/></rPr><t>Caf</t></r><r><t>&#233; &#x26; Bar_x000D_</t></r><rPh sb="0" eb="1"><t>kana</t></rPh></si></sst>';
    const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="str"><v>formula text</v></c><c r="C1" t="b"><v>1</v></c></row></sheetData></worksheet>';
    const wb = '<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>';
    const rels = '<Relationships><Relationship Id="rId1" Type="t/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
    const z = zip([
      { name: 'xl/workbook.xml', data: wb },
      { name: 'xl/_rels/workbook.xml.rels', data: rels },
      { name: 'xl/worksheets/sheet1.xml', data: sheet },
      { name: 'xl/sharedStrings.xml', data: sst },
    ]);
    expect(sheetRows(z)).toEqual([{ row: 1, cells: { A: 'Café & Bar\r', B: 'formula text', C: '1' } }]);
  });

  it('stops with a plain message when the workbook has no worksheet', () => {
    expect(() => sheetRows(zip([{ name: 'xl/workbook.xml', data: '<workbook/>' }]))).toThrow(/worksheet/i);
  });
});

describe('licencesFromRows', () => {
  const parsed = () => licencesFromRows(sheetRows(workbook({ rows: LAYOUT })));

  it('takes the category from each section header (the header cell minus "Licensee Name", also with the typo "Liecensee"), and the rows below it', () => {
    const { licences, categories } = parsed();
    expect(categories).toEqual(['On Sale Intoxicating', 'Off Sale', 'Off Sale 3.2% Malt Liquor']);
    expect(licences.map((l) => `${l.category}|${l.licensee}|${l.tradeName}|${l.addressNote}`)).toEqual([
      'On Sale Intoxicating|Alpine Bar & Lounge Inc.|Alpine Bar & Lounge|',
      'On Sale Intoxicating|Clyde Industrial Park Inc.|Clyde Iron Works Restaurant & Bar|',
      'On Sale Intoxicating|Cafe Zed LLC|Café Zed|',
      'Off Sale|Example Liquor Inc|Example Liquor|12 W Central Ent.',
      'Off Sale|Quantity Co|Quantity|7',
      'Off Sale 3.2% Malt Liquor|Gas Stop Inc.|Gas Stop # 12|2605 London Rd',
    ]);
  });

  it('keeps the sheet row of each licence, and skips the title row and the blank rows', () => {
    expect(parsed().licences.map((l) => l.row)).toEqual([4, 5, 6, 9, 10, 13]);
  });

  it('refuses a data row that comes before any section header (the layout changed)', () => {
    const rows = [R(1, { A: 'Some Inc', B: 'Some Place' })];
    expect(() => licencesFromRows(sheetRows(workbook({ rows })))).toThrow(/section header/i);
  });

  it('refuses a filled cell beyond column C (a layout that carries a column this reader does not know)', () => {
    const rows = [R(1, { A: 'On Sale Licensee Name', B: 'DBA' }), R(2, { A: 'X Inc', B: 'X', D: 'extra' })];
    expect(() => licencesFromRows(sheetRows(workbook({ rows })))).toThrow(/column D/i);
  });

  it('refuses a sheet with no section header at all, and one that yields no licence', () => {
    expect(() => licencesFromRows(sheetRows(workbook({ rows: [R(1, { A: 'Title only' })] })))).toThrow(/section header|no licence/i);
    expect(() => licencesFromRows(sheetRows(workbook({ rows: [R(1, { A: 'On Sale Licensee Name', B: 'DBA' })] })))).toThrow(/no licence/i);
  });

  it('parseWorkbook is the two steps in one', () => {
    expect(parseWorkbook(workbook({ rows: LAYOUT })).licences.length).toBe(6);
  });
});

describe('the Legistar requests', () => {
  it('searches the renewal resolutions by title, newest first, asking only for the six fields the bake reads', () => {
    const url = new URL(renewalSearchUrl());
    expect(url.origin + url.pathname).toBe(`${LEGISTAR_BASE}/matters`);
    expect(url.searchParams.get('$filter')).toBe("substringof('LIQUOR LICENSE RENEWALS',MatterTitle)");
    expect(url.searchParams.get('$orderby')).toBe('MatterIntroDate desc,MatterId desc');
    expect(url.searchParams.get('$select')).toBe('MatterId,MatterFile,MatterTitle,MatterTypeName,MatterStatusName,MatterIntroDate');
  });

  it('asks for the liquor matters since the fixed day, and for the attachment fields it reads', () => {
    const url = new URL(mattersSinceUrl());
    expect(url.searchParams.get('$filter')).toBe(`substringof('LIQUOR',MatterTitle) and MatterIntroDate ge datetime'${MATTERS_SINCE}'`);
    expect(url.searchParams.get('$top')).toBe('1000');
    const att = new URL(attachmentsUrl(13045));
    expect(att.pathname).toBe('/v1/duluth-mn/matters/13045/attachments');
    expect(att.searchParams.get('$select')).toBe('MatterAttachmentId,MatterAttachmentName,MatterAttachmentHyperlink,MatterAttachmentIsHyperlink');
  });

  it('refuses a matter id that is not a positive whole number', () => {
    expect(() => attachmentsUrl(0)).toThrow();
    expect(() => attachmentsUrl(1.5)).toThrow();
  });
});

const matter = (over: Record<string, unknown> = {}) => ({
  MatterId: 1,
  MatterFile: '99-0001R',
  MatterTitle: 'RESOLUTION APPROVING 2099/2100 LIQUOR LICENSE RENEWALS',
  MatterTypeName: 'Resolution',
  MatterStatusName: 'Passed',
  MatterIntroDate: '2099-06-05T00:00:00',
  ...over,
});

describe('parseMatters', () => {
  it('reads the six fields, the date as a day, and the title on one line', () => {
    const [m] = parseMatters(JSON.stringify([matter({ MatterTitle: 'Liquor License Transfer\r\nWick Inc.\n\nAt 508 E Superior St.  ' })]));
    expect(m).toEqual({ id: 1, file: '99-0001R', date: '2099-06-05', title: 'Liquor License Transfer Wick Inc. At 508 E Superior St.', type: 'Resolution', status: 'Passed' });
  });

  it('refuses an answer that carries a field nobody asked for (an e-mail address the council keeps on a matter), naming it', () => {
    expect(() => parseMatters(JSON.stringify([matter({ MatterText2: 'someone@example.org' })]))).toThrow(/MatterText2/);
  });

  it('refuses an answer that is not a list, a matter with no title and a date that is not a day', () => {
    expect(() => parseMatters('{"error":1}')).toThrow();
    expect(() => parseMatters(JSON.stringify([matter({ MatterTitle: null })]))).toThrow();
    expect(() => parseMatters(JSON.stringify([matter({ MatterIntroDate: 'soon' })]))).toThrow();
    expect(() => parseMatters('not json')).toThrow(/JSON/);
  });

  it('normaliseTitle collapses any run of white space', () => {
    expect(normaliseTitle(' a \n\n b\t c ')).toBe('a b c');
  });
});

describe('pickRenewalMatter', () => {
  const ms = (list: Record<string, unknown>[]) => parseMatters(JSON.stringify(list));

  it('is the newest resolution whose title is the renewal resolution, found by title and never by a fixed id', () => {
    const picked = pickRenewalMatter(
      ms([
        matter({ MatterId: 5, MatterIntroDate: '2098-06-05T00:00:00', MatterFile: '98-1R' }),
        matter({ MatterId: 7, MatterIntroDate: '2099-06-05T00:00:00', MatterFile: '99-1R' }),
        matter({ MatterId: 9, MatterIntroDate: '2099-07-01T00:00:00', MatterFile: 'AGT1', MatterTypeName: 'AGT Item', MatterTitle: '2099/2100 LIQUOR LICENSE RENEWALS' }),
      ]),
    );
    expect(picked?.id).toBe(7);
  });

  it('breaks a tie of dates by the higher matter id, and gives null when no matter qualifies', () => {
    const two = ms([matter({ MatterId: 3 }), matter({ MatterId: 4 })]);
    expect(pickRenewalMatter(two)?.id).toBe(4);
    expect(pickRenewalMatter(ms([matter({ MatterTitle: 'RESOLUTION APPROVING THE ISSUANCE OF VARIOUS LIQUOR LICENSES' })]))).toBeNull();
  });
});

describe('the attachments', () => {
  const att = (over: Record<string, unknown> = {}) => ({
    MatterAttachmentId: 15566,
    MatterAttachmentName: 'Liquor Licenses Up for Renewal 2099',
    MatterAttachmentHyperlink: 'https://duluth-mn.legistar1.com/duluth-mn/attachments/38c86b4f-994f-4bc5-b7b0-cc4ee9e33d7c.xlsx',
    MatterAttachmentIsHyperlink: false,
    ...over,
  });

  it('picks the workbook: the first attachment whose address ends in .xlsx on the Legistar host', () => {
    const list = parseAttachments(JSON.stringify([att({ MatterAttachmentId: 1, MatterAttachmentHyperlink: 'https://duluth-mn.legistar1.com/duluth-mn/attachments/aa.pdf' }), att()]));
    expect(pickWorkbook(list)).toEqual({
      id: 15566,
      name: 'Liquor Licenses Up for Renewal 2099',
      url: 'https://duluth-mn.legistar1.com/duluth-mn/attachments/38c86b4f-994f-4bc5-b7b0-cc4ee9e33d7c.xlsx',
    });
  });

  it('gives null when there is no workbook, and refuses an address on another host', () => {
    expect(pickWorkbook(parseAttachments(JSON.stringify([att({ MatterAttachmentHyperlink: 'https://duluth-mn.legistar1.com/x/y.pdf' })])))).toBeNull();
    expect(pickWorkbook(parseAttachments(JSON.stringify([att({ MatterAttachmentHyperlink: 'https://example.org/evil.xlsx' })])))).toBeNull();
  });

  it('refuses an attachment record with a field nobody asked for', () => {
    expect(() => parseAttachments(JSON.stringify([att({ MatterAttachmentBinary: null })]))).toThrow(/MatterAttachmentBinary/);
  });
});

describe('the cache file', () => {
  const file = () => ({
    format: 'duluth-liquor-licences' as const,
    version: 1 as const,
    matter: { id: 13045, file: '26-0541R', date: '2026-06-05', title: 'RESOLUTION APPROVING 2026/2027 LIQUOR LICENSE RENEWALS' },
    attachment: { id: 15566, name: 'Liquor Licenses Up for Renewal 2026' },
    categories: ['On Sale Intoxicating'],
    licences: [{ category: 'On Sale Intoxicating', licensee: 'A Inc.', tradeName: 'A Bar', addressNote: '', row: 4 }],
    mattersSince: '2025-01-01',
    matters: [{ id: 1, file: 'AGT1', date: '2026-01-01', title: 'Temporary Liquor License', type: 'AGT Item', status: 'Passed' }],
  });

  it('round-trips through its own serialiser, with one licence or matter to a line', () => {
    const text = serialiseLiquorFile(file());
    expect(parseLiquorFile(text)).toEqual(file());
    expect(text.split('\n').length).toBeGreaterThan(5);
  });

  it('refuses an unknown key, a licence in a category the list does not name, and an empty licence list', () => {
    expect(LiquorFileSchema.safeParse({ ...file(), extra: 1 }).success).toBe(false);
    expect(LiquorFileSchema.safeParse({ ...file(), licences: [{ ...file().licences[0], category: 'Other' }] }).success).toBe(false);
    expect(LiquorFileSchema.safeParse({ ...file(), licences: [] }).success).toBe(false);
  });
});

describe('the manifest form', () => {
  const manifest = () => ({
    format: 'duluth-liquor-licences-inputs',
    version: 1,
    source: 'City of Duluth city council, Legistar web API: the yearly liquor licence renewal resolution and its attached list',
    baseUrl: LEGISTAR_BASE,
    userAgent: 'duluth-temp-map/0.1 (static demo)',
    capturedOn: '2026-11-30',
    file: 'data/cache/liquor-licences.json',
    committed: false,
    matter: { id: 13045, file: '26-0541R', date: '2026-06-05' },
    workbook: { url: 'https://duluth-mn.legistar1.com/duluth-mn/attachments/38c86b4f-994f-4bc5-b7b0-cc4ee9e33d7c.xlsx', bytes: 17603, sha256: 'a'.repeat(64) },
    licences: 176,
    matters: 62,
    mattersSince: '2025-01-01',
    bytes: 40000,
    sha256: 'b'.repeat(64),
    credit: 'City of Duluth city council (Legistar)',
    licence: 'public record published by the city council',
  });

  it('is in the inputs-manifest union, strict, and round-trips', () => {
    const text = serialiseInputsManifest(manifest(), 'm');
    expect(parseInputsManifest(text, 'm', 'duluth-liquor-licences-inputs')).toEqual(manifest());
    expect(() => serialiseInputsManifest({ ...manifest(), licensee: 'A Inc.' }, 'm')).toThrow(/licensee/);
  });

  it('holds no business name, licensee or address: only counts, hashes and the matter file number and date', () => {
    const text = JSON.stringify(manifest());
    expect(text).not.toMatch(/Alpine|Inc\.|LLC/);
  });
});
