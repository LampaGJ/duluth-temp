// The pure steps of scripts/capture-liquor-licences.mjs (issue #57): the City of Duluth council's yearly liquor-licence renewal list.
//
// WHERE THE LIST IS. The city's licence portal holds no liquor licences, and the State of Minnesota's lookup answers an automated search with a bot check,
// which this project does not touch. The council's public Legistar web API (`webapi.legistar.com/v1/duluth-mn`) has the yearly renewal resolution, and it
// attaches the whole list as an .xlsx workbook: one section per licence category (a header row that ends "Licensee Name" with "DBA" beside it), and below it a row
// per licence: licensee, trade name (DBA) and, on a few rows, an address note. There is no licence number, no lot number and no expiry beyond the renewal cycle.
//
// THE WORKBOOK. An .xlsx is a zip of XML. Node has `node:zlib` and no zip reader, and the project takes no new dependency for 18 kB, so `readZip` below reads the
// central directory (stored and deflated entries, checksum checked, size limited) and the XML is read by a careful text scan: shared strings, inline strings,
// cell references. The rules are pinned by test/liquor-licences.test.ts on a synthetic workbook.
//
// No clock, no Math.random, no I/O: the same bytes give the same rows.
import { crc32, inflateRawSync } from 'node:zlib';
import { z } from 'zod';

// ---- the Legistar requests ------------------------------------------------------------------------------------------------------

/** The council's public Legistar web API for the City of Duluth. */
export const LEGISTAR_BASE = 'https://webapi.legistar.com/v1/duluth-mn';
/** The host that serves a matter's attachments; an attachment address on any other host is not taken. */
export const LEGISTAR_FILE_HOST = 'duluth-mn.legistar1.com';
/** The change feed lists the liquor-titled council matters from this day on (a fixed day, so the capture reads no clock). */
export const MATTERS_SINCE = '2025-01-01';
/** The ONLY fields asked of a matter: what the bake reads. Legistar's own matter record also carries staff e-mail addresses, which are never requested. */
export const MATTER_FIELDS = Object.freeze(['MatterId', 'MatterFile', 'MatterTitle', 'MatterTypeName', 'MatterStatusName', 'MatterIntroDate']);
/** The ONLY fields asked of an attachment. */
export const ATTACHMENT_FIELDS = Object.freeze(['MatterAttachmentId', 'MatterAttachmentName', 'MatterAttachmentHyperlink', 'MatterAttachmentIsHyperlink']);
/** Legistar answers at most this many records to one request; an answer that long may be cut short. */
export const MATTERS_LIMIT = 1000;

// The OData names keep their `$`; only the values are percent-encoded.
const query = (path, params) =>
  `${LEGISTAR_BASE}${path}?${Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')}`;

/** The request that finds the yearly renewal resolution: matters titled with "LIQUOR LICENSE RENEWALS", newest first. The newest one that qualifies is picked by `pickRenewalMatter`. */
export const renewalSearchUrl = () =>
  query('/matters', {
    $filter: "substringof('LIQUOR LICENSE RENEWALS',MatterTitle)",
    $select: MATTER_FIELDS.join(','),
    $orderby: 'MatterIntroDate desc,MatterId desc',
    $top: '20',
  });

/** The request for the attachments of one matter. */
export function attachmentsUrl(matterId) {
  if (!Number.isInteger(matterId) || matterId <= 0) throw new Error(`a matter id is a positive whole number, got ${JSON.stringify(matterId)}`);
  return query(`/matters/${matterId}/attachments`, { $select: ATTACHMENT_FIELDS.join(',') });
}

/** The request for every liquor-titled matter since `MATTERS_SINCE`, newest first (new applications, transfers, temporary licences, expansions, the yearly list). */
export const mattersSinceUrl = () =>
  query('/matters', {
    $filter: `substringof('LIQUOR',MatterTitle) and MatterIntroDate ge datetime'${MATTERS_SINCE}'`,
    $select: MATTER_FIELDS.join(','),
    $orderby: 'MatterIntroDate desc,MatterId desc',
    $top: String(MATTERS_LIMIT),
  });

const collapse = (s) => s.replace(/\s+/g, ' ').trim();
/** A matter title is written over several lines (a title, the applicant, an address); it is kept on one line. */
export const normaliseTitle = (s) => collapse(s);

function readJson(text, what) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what}: the answer is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
}

function check(schema, value, what) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const keys = value && typeof value === 'object' && !Array.isArray(value) ? `[${Object.keys(value).join(', ')}]` : Array.isArray(value) ? 'a list' : typeof value;
    throw new Error(`${what} is not what the script expects (observed: ${keys}):\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

const Day = z.iso.date({ error: 'a date is YYYY-MM-DD' });

/**
 * One matter as the web API answers when asked for `MATTER_FIELDS` only. Strict: any other field (the council keeps a staff e-mail address on a matter) fails the capture.
 *
 * @displayName Legistar matter answer
 * @strategicPurpose The repository is public, so the capture keeps six named fields of a council matter and refuses an answer that brings another.
 * @tacticalObjective Declares the six fields of one matter (id, file number, title, type, status, introduction date) with the date as the day it was introduced.
 */
const RawMatter = z.strictObject({
  MatterId: z.int().positive(),
  MatterFile: z.string().nullable(),
  MatterTitle: z.string().min(1),
  MatterTypeName: z.string().nullable(),
  MatterStatusName: z.string().nullable(),
  MatterIntroDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T/, { error: 'a matter introduction date starts with YYYY-MM-DDT' }),
});

/**
 * A council matter as the cache keeps it.
 *
 * @displayName Council liquor matter
 * @strategicPurpose Lets the change feed list the council's liquor decisions of the last 90 days and lets a matter that names a business and a street address place that business on a lot.
 * @tacticalObjective One matter: its Legistar id, file number, introduction day, title on one line, type and status.
 */
export const MatterSchema = z.strictObject({
  id: z.int().positive(),
  file: z.string(),
  date: Day,
  title: z.string().min(1),
  type: z.string(),
  status: z.string(),
});

/** The matters of an answer, in the order the server gave them, each reduced to the fields the cache keeps. */
export function parseMatters(text) {
  const raw = check(z.array(RawMatter), readJson(text, 'the matters answer'), 'the matters answer');
  return raw.map((m) =>
    check(
      MatterSchema,
      { id: m.MatterId, file: m.MatterFile ?? '', date: m.MatterIntroDate.slice(0, 10), title: normaliseTitle(m.MatterTitle), type: m.MatterTypeName ?? '', status: m.MatterStatusName ?? '' },
      'a matter',
    ),
  );
}

const RENEWAL_TITLE = /LIQUOR\s+LICENSE\s+RENEWALS/i;

/**
 * The yearly renewal resolution: the newest matter of type Resolution whose title is a liquor licence renewal; a tie of dates goes to the higher matter id.
 * Found by its title and never by a fixed id, so next year's list is found without a code change. Null when none qualifies. (The same list is also an agenda
 * item with a similar title; only the resolution carries the attachment.)
 */
export function pickRenewalMatter(matters) {
  const found = matters.filter((m) => m.type === 'Resolution' && RENEWAL_TITLE.test(m.title));
  found.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  return found[0] ?? null;
}

const RawAttachment = z.strictObject({
  MatterAttachmentId: z.int().positive(),
  MatterAttachmentName: z.string().nullable(),
  MatterAttachmentHyperlink: z.string().nullable(),
  MatterAttachmentIsHyperlink: z.boolean(),
});

/** The attachments of a matter, reduced to `{ id, name, url }` (the file name and the address the council stores it at). */
export function parseAttachments(text) {
  return check(z.array(RawAttachment), readJson(text, 'the attachments answer'), 'the attachments answer').map((a) => ({
    id: a.MatterAttachmentId,
    name: a.MatterAttachmentName ?? '',
    url: a.MatterAttachmentHyperlink ?? '',
  }));
}

/** The workbook among the attachments: the first whose address is https on the Legistar file host and ends in .xlsx. Null when there is none. */
export function pickWorkbook(attachments) {
  for (const a of attachments) {
    let u;
    try {
      u = new URL(a.url);
    } catch {
      continue;
    }
    if (u.protocol === 'https:' && u.hostname === LEGISTAR_FILE_HOST && /\.xlsx$/i.test(u.pathname)) return { id: a.id, name: a.name, url: a.url };
  }
  return null;
}

// ---- the zip --------------------------------------------------------------------------------------------------------------------

const DEFAULT_MAX_ENTRY_BYTES = 16_000_000;
const MAX_ENTRIES = 500;
const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;

/**
 * Read a zip archive (an .xlsx is one) into a map from entry name to its bytes. Stored (0) and deflated (8) entries are read; the checksum of each is checked; an
 * encrypted entry, an entry of another method, a zip64 archive, a truncated archive and an entry over `maxEntryBytes` are refused with a plain message. The central
 * directory is read, not the local headers alone, because an entry written with a data descriptor states its sizes only there.
 */
export function readZip(bytes, { maxEntryBytes = DEFAULT_MAX_ENTRY_BYTES } = {}) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bad = (why) => new Error(`the file is not a readable zip archive: ${why}`);
  // The end-of-central-directory record is within the last 64 kB + 22 bytes.
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === SIG_END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw bad('no end-of-directory record');
  const count = buf.readUInt16LE(end + 10);
  const dirSize = buf.readUInt32LE(end + 12);
  const dirAt = buf.readUInt32LE(end + 16);
  if (count === 0xffff || dirSize === 0xffffffff || dirAt === 0xffffffff) throw bad('zip64 archives are not read');
  if (count > MAX_ENTRIES) throw bad(`${count} entries is more than the ${MAX_ENTRIES} this reader accepts`);
  if (dirAt + dirSize > buf.length) throw bad('the directory runs past the end of the file');
  const entries = new Map();
  let at = dirAt;
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== SIG_CENTRAL) throw bad('a directory entry is damaged');
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const packed = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if ((flags & 1) !== 0) throw new Error(`the zip entry ${name} is encrypted`);
    if (size > maxEntryBytes) throw new Error(`the zip entry ${name} says it is ${size} bytes, over the limit of ${maxEntryBytes}`);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== SIG_LOCAL) throw bad(`the entry ${name} has no local header`);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (dataAt + packed > buf.length) throw bad(`the entry ${name} runs past the end of the file`);
    const body = buf.subarray(dataAt, dataAt + packed);
    let data;
    if (method === 0) data = body;
    else if (method === 8) {
      try {
        data = inflateRawSync(body, { maxOutputLength: maxEntryBytes });
      } catch (err) {
        throw new Error(`the zip entry ${name} could not be inflated within the limit of ${maxEntryBytes} bytes (${err instanceof Error ? err.message : String(err)})`);
      }
    } else throw new Error(`the zip entry ${name} uses compression method ${method}, which this reader does not read`);
    if (data.length !== size) throw bad(`the entry ${name} is ${data.length} bytes, the directory says ${size}`);
    if (crc32(data) !== crc) throw new Error(`the zip entry ${name} fails its checksum`);
    entries.set(name, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return entries;
}

// ---- the workbook ---------------------------------------------------------------------------------------------------------------

const text = (entries, name) => {
  const e = entries.get(name);
  return e === undefined ? null : new TextDecoder('utf-8').decode(e);
};

/** XML character references and the `_xHHHH_` escape a spreadsheet writes for a character XML cannot hold. */
function decodeXml(s) {
  return s
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[n])
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

/** The text of the `<t>` elements of one string item (rich-text runs joined, phonetic runs left out). */
function runsText(xml) {
  const cleaned = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').replace(/<phoneticPr\b[^>]*\/>/g, '');
  let out = '';
  for (const m of cleaned.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += decodeXml(m[1] ?? '');
  return out;
}

function sharedStrings(xml) {
  if (xml === null) return [];
  const out = [];
  for (const m of xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) out.push(runsText(m[1] ?? ''));
  return out;
}

/** The part name of the workbook's first worksheet, following `<sheet r:id>` through the workbook relationships; the conventional name when the workbook has no such list. */
function firstSheetPart(entries) {
  const wb = text(entries, 'xl/workbook.xml');
  const rels = text(entries, 'xl/_rels/workbook.xml.rels');
  if (wb !== null && rels !== null) {
    const sheet = /<sheet\b[^>]*>/.exec(wb)?.[0];
    const id = sheet === undefined ? undefined : /\br:id="([^"]+)"/.exec(sheet)?.[1];
    if (id !== undefined) {
      for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
        if (new RegExp(`\\bId="${id}"`).test(m[0])) {
          const target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
          if (target !== undefined) return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
        }
      }
    }
  }
  return entries.has('xl/worksheets/sheet1.xml') ? 'xl/worksheets/sheet1.xml' : null;
}

/**
 * The cells of the workbook's first worksheet, row by row: `[{ row, cells: { A: 'text', B: ... } }]` in row order. A cell holds its text (shared string, inline
 * string, formula string, number or flag as written); an empty cell is left out, and so is a row with no cell. Throws a plain message for a workbook with no worksheet.
 */
export function sheetRows(bytes) {
  const entries = readZip(bytes);
  const part = firstSheetPart(entries);
  const sheet = part === null ? null : text(entries, part);
  if (sheet === null) throw new Error('the workbook has no worksheet this reader can find (xl/workbook.xml, its relationships and xl/worksheets/*.xml)');
  const strings = sharedStrings(text(entries, 'xl/sharedStrings.xml'));
  const rows = new Map();
  for (const m of sheet.matchAll(/<c\b([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = m[1];
    const ref = /\br="([A-Z]+)(\d+)"/.exec(attrs);
    if (ref === null || m[2] === '/>') continue;
    const type = /\bt="(\w+)"/.exec(attrs)?.[1];
    const inner = m[3] ?? '';
    let value;
    if (type === 'inlineStr') value = runsText(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? '');
    else {
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      if (v === undefined) value = '';
      else if (type === 's') {
        const s = strings[Number(v)];
        if (s === undefined) throw new Error(`the cell ${ref[1]}${ref[2]} points at shared string ${v}, which the workbook does not have`);
        value = s;
      } else value = decodeXml(v);
    }
    if (value === '') continue;
    const row = Number(ref[2]);
    const cells = rows.get(row) ?? {};
    cells[ref[1]] = value;
    rows.set(row, cells);
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, cells]) => ({ row, cells }));
}

/** `On Sale Intoxicating Licensee Name` (also the typo `Liecensee`) to `On Sale Intoxicating`. */
const categoryOf = (header) => collapse(header).replace(/\s*\bLi\w*see\s+Name\s*$/i, '');

/**
 * The licences of a sheet. The layout the council uses: a section header row (the category name followed by "Licensee Name" in column A, "DBA" in column B), then
 * one row per licence (A licensee, B trade name, C an address note on some), a blank row, the next section. A title row above the first section is skipped. A layout that
 * differs (a data row before any section header, a filled cell beyond column C, a row with a trade name and no licensee) stops with a message naming the sheet row,
 * so a changed workbook never yields a quietly wrong list. Returns `{ licences: [{ category, licensee, tradeName, addressNote, row }], categories }`.
 */
export function licencesFromRows(rows) {
  const licences = [];
  const categories = [];
  let category = null;
  for (const { row, cells } of rows) {
    const a = collapse(cells.A ?? '');
    const b = collapse(cells.B ?? '');
    const c = collapse(cells.C ?? '');
    const far = Object.keys(cells).find((col) => col > 'C' || col.length > 1);
    if (b.toUpperCase() === 'DBA' && a !== '') {
      category = categoryOf(a);
      if (category === '') throw new Error(`sheet row ${row}: a section header with no category name`);
      if (!categories.includes(category)) categories.push(category);
      continue;
    }
    if (a === '' && b === '' && c === '') continue;
    if (far !== undefined) throw new Error(`sheet row ${row}: a filled cell in column ${far}, which this reader does not know (the council's layout has changed)`);
    if (a === '') throw new Error(`sheet row ${row}: text with no licensee name in column A`);
    if (category === null) {
      if (b === '' && c === '') continue; // the title row above the first section
      throw new Error(`sheet row ${row}: a licence row before any section header (the council's layout has changed)`);
    }
    licences.push({ category, licensee: a, tradeName: b, addressNote: c, row });
  }
  if (categories.length === 0) throw new Error('the sheet has no section header (a row with "DBA" in column B)');
  if (licences.length === 0) throw new Error('the sheet has section headers and no licence rows');
  return { licences, categories };
}

/** The workbook's licences: `sheetRows` then `licencesFromRows`. */
export const parseWorkbook = (bytes) => licencesFromRows(sheetRows(bytes));

// ---- the cache file -------------------------------------------------------------------------------------------------------------

export const LIQUOR_FORMAT = 'duluth-liquor-licences';

/**
 * The cache file of the council liquor list: the renewal matter it came from, the licences, and the liquor-titled matters since 2025.
 *
 * @displayName Council liquor licence list
 * @strategicPurpose The only public, machine-readable list of liquor licences in Duluth is the council's yearly renewal attachment, so the bake reads this pinned copy and never the council's site.
 * @tacticalObjective Format `duluth-liquor-licences` version 1: the renewal matter (id, file number, day, title), the attachment, the category names, one record per licence (category, licensee, trade name, address note, sheet row) and the liquor-titled council matters since the fixed day.
 */
export const LiquorFileSchema = z
  .strictObject({
    format: z.literal(LIQUOR_FORMAT),
    version: z.literal(1),
    matter: z.strictObject({ id: z.int().positive(), file: z.string().min(1), date: Day, title: z.string().min(1) }),
    attachment: z.strictObject({ id: z.int().positive(), name: z.string() }),
    categories: z.array(z.string().min(1)).min(1),
    licences: z
      .array(z.strictObject({ category: z.string().min(1), licensee: z.string().min(1), tradeName: z.string(), addressNote: z.string(), row: z.int().positive() }))
      .min(1, { error: 'the list holds no licence' }),
    mattersSince: Day,
    matters: z.array(MatterSchema),
  })
  .superRefine((f, ctx) => {
    const known = new Set(f.categories);
    const stray = f.licences.filter((l) => !known.has(l.category)).length;
    if (stray > 0) ctx.addIssue({ code: 'custom', message: `${stray} licences are in a category the list does not name` });
  });

/** The text of the cache file: one licence and one matter to a line, so a re-capture differs by line. */
export function serialiseLiquorFile(file) {
  const v = check(LiquorFileSchema, file, 'the liquor licence file');
  const lines = (list) => (list.length === 0 ? '[]' : `[\n${list.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]`);
  return [
    '{',
    `  "format": ${JSON.stringify(v.format)},`,
    `  "version": ${v.version},`,
    `  "matter": ${JSON.stringify(v.matter)},`,
    `  "attachment": ${JSON.stringify(v.attachment)},`,
    `  "categories": ${JSON.stringify(v.categories)},`,
    `  "licences": ${lines(v.licences)},`,
    `  "mattersSince": ${JSON.stringify(v.mattersSince)},`,
    `  "matters": ${lines(v.matters)}`,
    '}',
    '',
  ].join('\n');
}

/** The boundary parse of the cache file. */
export function parseLiquorFile(fileText) {
  return check(LiquorFileSchema, readJson(fileText, 'data/cache/liquor-licences.json'), 'data/cache/liquor-licences.json');
}

// ---- the capture's pure steps (scripts/capture-liquor-licences.mjs, now a wrapper over the updater; `finishLiquor` is the registry's assembly) ----

/** Fewer licences than this means the workbook's layout or the matter changed: nothing is pinned. */
export const MIN_LICENCES = 50;

/**
 * Where the pieces are among the answers of the chained plan (the renewal search, the attachments of each matter tried, the workbook, the liquor
 * matters): the newest renewal resolution that has a workbook, trying at most `maxTried` matters, as the capture and the plan both walk it. Returns the
 * matter, the workbook's attachment and the positions of the workbook's and the liquor matters' answers. Throws when no matter qualifies.
 */
export function readRenewalChain(answers, maxTried) {
  const remaining = parseMatters(answers[0] ?? '');
  let at = 1;
  let matter = null;
  let attachment = null;
  for (let tried = 0; tried < maxTried; tried++) {
    matter = pickRenewalMatter(remaining);
    if (matter === null) break;
    remaining.splice(remaining.indexOf(matter), 1);
    attachment = pickWorkbook(parseAttachments(answers[at] ?? ''));
    at++;
    if (attachment !== null) break;
  }
  if (matter === null || attachment === null) throw new Error('no liquor licence renewal resolution with a workbook was found');
  return { matter, attachment, workbookAt: at, mattersAt: at + 1 };
}

/**
 * The finish function of the registry source `liquor-council-list` with its floor of licences: it walks the chain of answers, reads the workbook from the
 * STAGED BYTES of its answer (`bodies`: an .xlsx is binary, so its text is empty), reads the liquor matters and writes the cache file the capture wrote.
 * `minLicences` is a parameter so a test with a small workbook can lower the floor.
 */
export function makeFinishLiquor({ minLicences }) {
  return (answers, { source, bodies }) => {
    const chain = readRenewalChain(answers, source.request.maxTried);
    const bytes = bodies?.[chain.workbookAt];
    if (bytes === undefined) throw new Error('the workbook answer was not staged');
    let parsed;
    try {
      parsed = parseWorkbook(bytes);
    } catch (err) {
      throw new Error(`the workbook could not be read: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (parsed.licences.length < minLicences) throw new Error(`only ${parsed.licences.length} licences were read from the workbook; expected at least ${minLicences}`);
    const matters = parseMatters(answers[chain.mattersAt] ?? '');
    if (matters.length >= source.request.listLimit) throw new Error(`the service answered ${matters.length} matters, its limit; the list may be cut short`);
    const text = serialiseLiquorFile({
      format: LIQUOR_FORMAT,
      version: 1,
      matter: { id: chain.matter.id, file: chain.matter.file, date: chain.matter.date, title: chain.matter.title },
      attachment: { id: chain.attachment.id, name: chain.attachment.name },
      categories: parsed.categories,
      licences: parsed.licences,
      mattersSince: MATTERS_SINCE,
      matters,
    });
    return { text, records: parsed.licences.length };
  };
}

/** The registry's `finish` for `liquor-council-list`. */
export const finishLiquor = makeFinishLiquor({ minLicences: MIN_LICENCES });
