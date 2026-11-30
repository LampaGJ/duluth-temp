import { crc32, deflateRawSync } from 'node:zlib';

// A tiny zip and .xlsx writer for the liquor-licence tests. The real council workbook is NOT committed (its document properties name a staff member and a
// local folder), so the tests build a small synthetic workbook of the same layout here, from nothing but strings.

const enc = new TextEncoder();
const u16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

export interface ZipFile {
  name: string;
  data: string | Uint8Array;
  /** `stored` writes the bytes as they are (method 0); the default is deflate (method 8). */
  stored?: boolean;
  /** A wrong checksum, to test the reader's check. */
  badCrc?: boolean;
  /** Sets the encryption flag. */
  encrypted?: boolean;
}

/** A zip archive with a central directory, as Excel writes one. */
export function zip(files: ZipFile[]): Uint8Array {
  const parts: number[] = [];
  const central: number[] = [];
  for (const f of files) {
    const raw = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const body = f.stored ? raw : new Uint8Array(deflateRawSync(raw));
    const crc = crc32(raw) ^ (f.badCrc ? 1 : 0);
    const name = enc.encode(f.name);
    const flags = f.encrypted ? 1 : 0;
    const method = f.stored ? 0 : 8;
    const offset = parts.length;
    parts.push(
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(flags),
      ...u16(method),
      ...u16(0),
      ...u16(0x21),
      ...u32(crc),
      ...u32(body.length),
      ...u32(raw.length),
      ...u16(name.length),
      ...u16(0),
      ...name,
      ...body,
    );
    central.push(
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(flags),
      ...u16(method),
      ...u16(0),
      ...u16(0x21),
      ...u32(crc),
      ...u32(body.length),
      ...u32(raw.length),
      ...u16(name.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...name,
    );
  }
  const end = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(central.length), ...u32(parts.length), ...u16(0)];
  return Uint8Array.from([...parts, ...central, ...end]);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A cell of a synthetic sheet: a text (shared string), an inline string, a number, or nothing (an empty styled cell). */
export type Cell = string | { inline: string } | number | null;

export interface WorkbookOptions {
  /** Rows by sheet row number; each is `{ A: cell, B: cell, ... }`. */
  rows: { row: number; cells: Record<string, Cell> }[];
  /** List a throwaway sheet FIRST in workbook.xml (it is the file sheet2.xml), so a reader that follows the workbook order reads it, and one that guesses sheet1.xml reads the data. */
  secondSheet?: boolean;
  /** Stored instead of deflated entries. */
  stored?: boolean;
}

/** A minimal .xlsx: [Content_Types].xml, workbook, rels, one worksheet, shared strings. */
export function workbook(opts: WorkbookOptions): Uint8Array {
  const shared: string[] = [];
  const sharedIndex = (s: string) => {
    const at = shared.indexOf(s);
    if (at >= 0) return at;
    shared.push(s);
    return shared.length - 1;
  };
  const rowXml = opts.rows
    .map(({ row, cells }) => {
      const cs = Object.entries(cells)
        .map(([col, c]) => {
          const ref = `${col}${row}`;
          if (c === null) return `<c r="${ref}" s="2"/>`;
          if (typeof c === 'number') return `<c r="${ref}"><v>${c}</v></c>`;
          if (typeof c === 'string') return `<c r="${ref}" t="s"><v>${sharedIndex(c)}</v></c>`;
          return `<c r="${ref}" t="inlineStr"><is><t>${esc(c.inline)}</t></is></c>`;
        })
        .join('');
      return `<row r="${row}">${cs}</row>`;
    })
    .join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:D200"/><sheetData>${rowXml}</sheetData></worksheet>`;
  const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`;
  const emptySheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>not this sheet</t></is></c></row></sheetData></worksheet>`;
  const sheets = opts.secondSheet ? '<sheet name="Other" sheetId="2" r:id="rId2"/><sheet name="Sheet1" sheetId="1" r:id="rId1"/>' : '<sheet name="Sheet1" sheetId="1" r:id="rId1"/>';
  const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets}</sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`;
  const stored = opts.stored;
  const files: ZipFile[] = [
    { name: '[Content_Types].xml', data: types, stored },
    { name: 'xl/workbook.xml', data: wb, stored },
    { name: 'xl/_rels/workbook.xml.rels', data: rels, stored },
    { name: 'xl/worksheets/sheet1.xml', data: sheet, stored },
    { name: 'xl/worksheets/sheet2.xml', data: emptySheet, stored },
    { name: 'xl/sharedStrings.xml', data: sst, stored },
  ];
  return zip(files);
}
