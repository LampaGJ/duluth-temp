// @pocTriage: not a throwaway. This is the source reader behind scripts/lib/schema-registry.mjs: it finds the top-level declarations of a
// source file, reads the TSDoc block above each one, finds the Zod schemas among them, and reads the `@manipulation` header of a script.
// Pure functions of a string: no file access, no clock, no network.
//
// WHY A TEXT SCAN. The `typescript` dev dependency is version 7 (the native compiler), and it ships no synchronous JavaScript syntax-tree API
// that a Vitest test can call. The scan is exact for this repository because the source is formatted with one rule that it relies on: a
// top-level statement starts in column 0 and everything inside it is indented, or closes with a `}`, `)` or `]` in column 0. test/schema-registry.test.ts
// pins the scan on small fixtures, and the generator cross-checks it against the file (`declaredNames` must find every `export const` line).

/** @typedef {{ name: string, exported: boolean, keyword: string, line: number, endLine: number, text: string, doc: Doc | null }} Declaration */
/** @typedef {{ startLine: number, endLine: number, description: string, tags: Record<string, string> }} Doc */

/** Orders two strings by code point, so the output never depends on a locale. */
export const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const DECL_START = /^(export\s+)?(?:(const|let|var)|(async\s+function|function)|(class))\s+([A-Za-z_$][\w$]*)/;
// A column-0 line that continues the statement above it instead of starting a new one.
const CONTINUES = /^[})\]]|^\.|^[?:|&]\s/;

// A `z.` call that builds a shape. `z.prettifyError`, `z.infer` and the like read a schema and do not count.
const BUILDS_SCHEMA = /\bz\.(?:object|strictObject|looseObject|array|record|tuple|union|discriminatedUnion|intersection|literal|enum|string|number|int|boolean|unknown|iso|coerce|lazy|custom|url|map|set|nullable|optional)\b/;
const PARSE_CALL = /^\(*\s*[A-Za-z_$][\w$]*\s*\.\s*(?:safeParse|parse|safeParseAsync|parseAsync|safeDecode|decode|encode)\s*\(/;

/** Collapses every run of white space to one space and trims the ends. */
export const squash = (s) => s.replace(/\s+/g, ' ').trim();

/**
 * Reads the TSDoc block that ends on the line just above `declLine` (1-based). The block must end with a star-slash on that very line:
 * a comment separated from the declaration by a blank line or another comment does not describe it.
 * @param {string[]} lines
 * @param {number} declLine
 * @returns {Doc | null}
 */
export function docAbove(lines, declLine) {
  const endIdx = declLine - 2;
  if (endIdx < 0 || !lines[endIdx].trimEnd().endsWith('*/')) return null;
  let startIdx = endIdx;
  while (startIdx >= 0 && !lines[startIdx].includes('/*')) startIdx -= 1;
  if (startIdx < 0 || !lines[startIdx].trimStart().startsWith('/**')) return null;
  const body = lines.slice(startIdx, endIdx + 1).map((l, i, all) => {
    let t = l.trim();
    if (i === 0) t = t.replace(/^\/\*\*+/, '');
    if (i === all.length - 1) t = t.replace(/\*+\/\s*$/, '');
    return t.replace(/^\*\s?/, '').trim();
  });
  const tags = {};
  const prose = [];
  let current = null;
  for (const raw of body) {
    const m = /^@([A-Za-z][\w-]*)\b\s*(.*)$/.exec(raw);
    if (m) {
      current = m[1];
      tags[current] = tags[current] === undefined ? m[2] : `${tags[current]} ${m[2]}`;
    } else if (current !== null) {
      tags[current] = `${tags[current]} ${raw}`;
    } else {
      prose.push(raw);
    }
  }
  for (const k of Object.keys(tags)) tags[k] = squash(tags[k]);
  return { startLine: startIdx + 1, endLine: endIdx + 1, description: squash(prose.join(' ')), tags };
}

/**
 * Every top-level declaration of a source file: `const`, `let`, `var`, `function`, `class`, with `export` noted.
 * @param {string} source
 * @returns {Declaration[]}
 */
export function scanDeclarations(source) {
  const lines = source.split('\n');
  const starts = [];
  lines.forEach((line, i) => {
    const m = DECL_START.exec(line);
    if (m) starts.push({ idx: i, exported: m[1] !== undefined, keyword: m[2] ?? m[3] ?? m[4], name: m[5] });
  });
  const out = [];
  for (const s of starts) {
    let end = s.idx;
    for (let j = s.idx + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l === '' || l.startsWith(' ') || l.startsWith('\t') || CONTINUES.test(l)) end = l === '' ? end : j;
      else break;
    }
    out.push({
      name: s.name,
      exported: s.exported,
      keyword: s.keyword.replace(/\s+/g, ' '),
      line: s.idx + 1,
      endLine: end + 1,
      text: lines.slice(s.idx, end + 1).join('\n'),
      doc: docAbove(lines, s.idx + 1),
    });
  }
  return out;
}

/** Names of every line that starts `export const|let|var|function|class` in column 0: the cross-check for the scan. */
export function declaredNames(source) {
  return source
    .split('\n')
    .map((l) => /^export\s+(?:const|let|var|async\s+function|function|class)\s+([A-Za-z_$][\w$]*)/.exec(l)?.[1])
    .filter((n) => n !== undefined);
}

/** Text after the `=` of a declaration, or '' for a function or class. */
export function initializerOf(decl) {
  if (decl.keyword !== 'const' && decl.keyword !== 'let' && decl.keyword !== 'var') return '';
  const head = decl.text.replace(/^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*/, '');
  // skip a type annotation: everything up to the first `=` that is not part of `=>`
  const m = /^(?:\s*:[^=]*?)?\s*=(?!>)\s*([\s\S]*)$/.exec(head);
  return m ? m[1] : '';
}

/** The leading identifier chain root of an expression (`z` for `z.object(...)`, `GridSchema` for `GridSchema.extend(...)`). */
export function rootIdentifier(expr) {
  return /^\(*\s*([A-Za-z_$][\w$]*)/.exec(expr)?.[1] ?? null;
}

/**
 * Which top-level constants of the scanned files are Zod schemas: the root of the initializer is `z`, or a schema already found
 * (`TerrainJsonSchema.extend(...)`). A function whose body returns a `z.` expression is a schema builder, not a schema.
 * @param {Map<string, Declaration[]>} declsByPath
 * @returns {{ schemas: Map<string, Set<string>>, builders: Map<string, Set<string>> }}  by path, then declaration name
 */
export function findSchemas(declsByPath) {
  const schemas = new Map();
  const builders = new Map();
  for (const path of declsByPath.keys()) {
    schemas.set(path, new Set());
    builders.set(path, new Set());
  }
  const knownNames = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [path, decls] of declsByPath) {
      for (const d of decls) {
        if (schemas.get(path).has(d.name) || builders.get(path).has(d.name)) continue;
        const init = initializerOf(d);
        if (init === '') continue;
        const arrow = /^(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*([\s\S]*)$/.exec(init);
        if (arrow !== null) {
          if (rootIdentifier(arrow[1]) === 'z') {
            builders.get(path).add(d.name);
            changed = true;
          }
          continue;
        }
        const root = rootIdentifier(init);
        // `Schema.parse(x)` is a parsed value, not a schema
        if (root !== 'z' && PARSE_CALL.test(init)) continue;
        if (root === 'z' || (root !== null && root !== d.name && knownNames.has(root) && /^\(*\s*[A-Za-z_$][\w$]*\s*\.\s*[A-Za-z]/.test(init))) {
          schemas.get(path).add(d.name);
          knownNames.add(d.name);
          changed = true;
        }
      }
    }
  }
  return { schemas, builders };
}

/**
 * Splits the schemas of one file into boundary schemas and building blocks. A building block is a non-exported schema that carries no
 * `@displayName` and whose name is used inside another declaration that builds a shape with `z.` (a schema, a schema builder, or a
 * function that builds a schema inline): it is a part of that schema's shape, not a boundary of its own. Every other schema is a boundary.
 * @param {Declaration[]} decls  every top-level declaration of the file
 * @param {Set<string>} schemaNames  the names `findSchemas` found in this file
 * @returns {{ boundaries: Declaration[], blocks: { decl: Declaration, usedBy: string[] }[] }}
 */
export function splitBoundaries(decls, schemaNames) {
  const boundaries = [];
  const blocks = [];
  for (const d of decls) {
    if (!schemaNames.has(d.name)) continue;
    if (d.exported || d.doc?.tags.displayName !== undefined) {
      boundaries.push(d);
      continue;
    }
    const word = new RegExp(`\\b${d.name.replace(/\$/g, '\\$')}\\b`);
    const usedBy = decls
      .filter((o) => o !== d && BUILDS_SCHEMA.test(blankComments(o.text)) && word.test(blankComments(o.text)))
      .map((o) => o.name);
    if (usedBy.length > 0) blocks.push({ decl: d, usedBy });
    else boundaries.push(d);
  }
  return { boundaries, blocks };
}

/** Source text with block comments and line comments blanked out (line numbers and columns stay, so a hit maps back to a line). */
export function blankComments(source) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  return source.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[ \t])\/\/[^\n]*/g, (m, lead) => lead + blank(m.slice(lead.length)));
}

/** Parses the `@manipulation` header of a script. Returns null when the script has none. */
export function parseManipulationHeader(source) {
  const lines = source.split('\n');
  const at = lines.findIndex((l) => /^\/\/ @manipulation\s+\S/.test(l));
  if (at < 0) return null;
  const name = /^\/\/ @manipulation\s+(\S+)/.exec(lines[at])[1];
  const fields = {};
  let key = null;
  let last = at;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    const k = /^\/\/ {2,4}(in|out|effect):\s*(.*)$/.exec(l);
    if (k) {
      key = k[1];
      fields[key] = k[2];
      last = i;
      continue;
    }
    const cont = /^\/\/ {5,}(\S.*)$/.exec(l);
    if (cont && key !== null) {
      fields[key] = `${fields[key]} ${cont[1]}`;
      last = i;
      continue;
    }
    break;
  }
  for (const f of Object.keys(fields)) fields[f] = squash(fields[f]);
  const effectKind = /^(reduces|preserves|expands)\b/.exec(fields.effect ?? '')?.[1] ?? null;
  return { name, line: at + 1, endLine: last + 1, in: fields.in ?? null, out: fields.out ?? null, effect: fields.effect ?? null, effectKind };
}

/** Repository paths written out in full in a text (`public/terrain/duluth-lines.json`, `data/raw/`), in order of first appearance, no repeats. */
export function pathsNamedIn(text) {
  const seen = new Set();
  const re = /\b(?:public|data|src|test|docs|scripts)\/[A-Za-z0-9_./*<>{}+-]*[A-Za-z0-9_*>}/]/g;
  let m;
  while ((m = re.exec(text)) !== null) seen.add(m[0]);
  return [...seen];
}

/** Local relative imports of a script or module: `./lib/x.mjs` and `../src/y.ts` as written. */
export function localImports(source) {
  const out = [];
  const re = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(source)) !== null) out.push(m[1]);
  const reDyn = /\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
  while ((m = reDyn.exec(source)) !== null) out.push(m[1]);
  return out;
}

/**
 * The names a file imports from its local (relative) imports: `import { a, b as c } from './x.mjs'` gives `{ spec: './x.mjs', names: [{ imported: 'a', local: 'a' }, { imported: 'b', local: 'c' }] }`.
 * A default or namespace import has no name to follow and is returned with `names: []`. A type-only import is skipped.
 */
export function importBindings(source) {
  const code = blankComments(source);
  const out = [];
  const re = /(?:^|\n)\s*import\s+(?!type\b)([^;'"]*?)\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(code)) !== null) {
    const named = /\{([\s\S]*)\}/.exec(m[1]);
    const names = [];
    if (named) {
      for (const part of named[1].split(',')) {
        const t = part.trim();
        if (t === '' || t.startsWith('type ')) continue;
        const as = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(t);
        names.push(as ? { imported: as[1], local: as[2] } : { imported: t, local: t });
      }
    }
    out.push({ spec: m[2], names });
  }
  return out;
}

/** Hosts of the https URLs written as text in a source file's code (comments excluded), no repeats, in order of first appearance. */
export function hostsIn(source) {
  const seen = new Set();
  const re = /https?:\/\/([A-Za-z0-9.-]+)/g;
  let m;
  const code = blankComments(source);
  while ((m = re.exec(code)) !== null) seen.add(m[1].replace(/\.$/, ''));
  return [...seen];
}
