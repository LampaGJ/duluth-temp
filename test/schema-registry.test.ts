import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSchemaRegistry, KINDS, OUTPUT, TAGS } from '../scripts/lib/schema-registry.mjs';
import { blankComments, declaredNames, docAbove, findSchemas, importBindings, parseManipulationHeader, pathsNamedIn, scanDeclarations, splitBoundaries } from '../scripts/lib/schema-registry-scan.mjs';

// The schema and artifact registry (docs/schema-registry.json and .md) is generated from the source by scripts/build-schema-registry.mjs.
// The first group pins the source reader on small fixtures. The second builds the registry in memory and checks it. The last two tests are the
// staleness gate: they fail when a committed file differs from what the current source produces. Fix a stale file by running
// `node scripts/build-schema-registry.mjs`. `npm test` runs in the Pages workflow before every deploy, so a stale registry cannot ship.

const root = join(__dirname, '..');
const built = buildSchemaRegistry(root);
const m = built.manifest;

const walk = (dir: string, ext: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === 'vendor' ? [] : walk(rel, ext);
    return e.name.endsWith(ext) && !e.name.endsWith(`.d${ext}`) ? [rel] : [];
  });

describe('the source reader', () => {
  const sample = [
    '/** A line comment. */',
    'const NotATag = 1;',
    '',
    '/**',
    ' * The first sentence,',
    ' * continued here.',
    ' *',
    ' * @displayName  A  name',
    ' * @strategicPurpose Because of a reason that',
    ' *   runs over two lines.',
    ' * @tacticalObjective Does a thing.',
    ' */',
    'export const FooSchema = z.object({',
    '  a: z.string(),',
    '});',
    '',
    '// not a doc',
    'const BarSchema = FooSchema.extend({ b: z.int() });',
    'const parsed = FooSchema.parse(1);',
    'export function f() {',
    '  return 1;',
    '}',
  ].join('\n');

  it('reads the three tags, joins a wrapped tag and squashes white space', () => {
    const decls = scanDeclarations(sample);
    const foo = decls.find((d) => d.name === 'FooSchema');
    expect(foo?.doc?.tags).toEqual({
      displayName: 'A name',
      strategicPurpose: 'Because of a reason that runs over two lines.',
      tacticalObjective: 'Does a thing.',
    });
    expect(foo?.doc?.description).toBe('The first sentence, continued here.');
    expect([foo?.line, foo?.endLine, foo?.exported]).toEqual([13, 15, true]);
  });

  it('attaches a block only when it ends on the line just above the declaration', () => {
    const decls = scanDeclarations(sample);
    expect(decls.find((d) => d.name === 'NotATag')?.doc?.description).toBe('A line comment.');
    expect(decls.find((d) => d.name === 'BarSchema')?.doc).toBeNull(); // a `//` line sits between
    expect(docAbove(['/** x */', '', 'const a = 1;'], 3)).toBeNull(); // a blank line sits between
  });

  it('finds the schemas: a z. root or a known schema extended, never a parse result or a function', () => {
    const { schemas, builders } = findSchemas(new Map([['f.ts', scanDeclarations(sample)]]));
    expect([...(schemas.get('f.ts') ?? [])].sort()).toEqual(['BarSchema', 'FooSchema']);
    expect(builders.get('f.ts')?.size).toBe(0);
  });

  it('makes a non-exported schema that another shape uses a building block, and one nothing uses a boundary', () => {
    const text = ['const Part = z.string();', 'const Whole = z.object({ part: Part });', 'const Root = z.object({ n: z.number() });', 'export function use() {', '  return Root.parse(1);', '}'].join(
      '\n',
    );
    const decls = scanDeclarations(text);
    const { schemas } = findSchemas(new Map([['f.mjs', decls]]));
    const split = splitBoundaries(decls, schemas.get('f.mjs') as Set<string>);
    expect(split.boundaries.map((d) => d.name)).toEqual(['Whole', 'Root']);
    expect(split.blocks.map((b) => b.decl.name)).toEqual(['Part']);
  });

  it('blanks comments but keeps the line numbers, and leaves a URL in a string alone', () => {
    const out = blankComments("const a = 1; // note about Foo\n/* Foo\nBar */\nconst u = 'https://x.test/a';");
    expect(out.split('\n')).toHaveLength(4);
    expect(/Foo|Bar|note/.test(out)).toBe(false);
    expect(out.includes("'https://x.test/a'")).toBe(true);
  });

  it('parses a @manipulation header with wrapped fields and reads the effect kind', () => {
    const header = parseManipulationHeader(
      [
        '#!/usr/bin/env node',
        '// @manipulation build-x',
        '//   in:     a.json',
        '//           and b.json',
        '//   out:    c.json',
        '//   effect: reduces (drops d)',
        '// @pocTriage: not a throwaway.',
      ].join('\n'),
    );
    expect(header).toMatchObject({ name: 'build-x', in: 'a.json and b.json', out: 'c.json', effect: 'reduces (drops d)', effectKind: 'reduces', line: 2 });
    expect(parseManipulationHeader('// nothing here')).toBeNull();
  });

  it('names the repository paths in a header and the names an import binds', () => {
    expect(pathsNamedIn('reads data/raw/a.json, public/terrain/b.png (see src/geo.ts) and lines-x.json')).toEqual(['data/raw/a.json', 'public/terrain/b.png', 'src/geo.ts']);
    expect(importBindings("import { a, b as c, type T } from './x.mjs';\nimport type { U } from './u';\nimport z from 'zod';")).toEqual([
      {
        spec: './x.mjs',
        names: [
          { imported: 'a', local: 'a' },
          { imported: 'b', local: 'c' },
        ],
      },
    ]);
  });

  it('agrees with a plain line search on the exported names of every scanned file', () => {
    const files = [...walk('src', '.ts'), ...walk('scripts', '.mjs')];
    let offenders = 0;
    for (const f of files) {
      const text = readFileSync(join(root, f), 'utf8');
      const scanned = scanDeclarations(text)
        .filter((d) => d.exported)
        .map((d) => d.name);
      if (JSON.stringify(scanned) !== JSON.stringify(declaredNames(text))) offenders += 1;
    }
    expect(files.length).toBeGreaterThan(100);
    expect(offenders).toBe(0);
  });
});

describe('the registry', () => {
  const schemaEntries = m.entries.filter((e) => e.kind !== 'manipulation node');
  const nodeEntries = m.entries.filter((e) => e.kind === 'manipulation node');

  it('has unique ids, sorted, and a kind from the declared list', () => {
    const ids = m.entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(m.entries.filter((e) => !KINDS.includes(e.kind)).length).toBe(0);
  });

  it('gives every schema all three tags, or lists it in gaps with a reason', () => {
    const gapIds = new Set(m.gaps.map((g) => g.id));
    const incomplete = schemaEntries.filter((e) => TAGS.some((t) => !e[t]));
    const unlisted = incomplete.filter((e) => !gapIds.has(e.id)).length;
    const listedButComplete = schemaEntries.filter((e) => !TAGS.some((t) => !e[t]) && gapIds.has(e.id)).length;
    const noReason = m.gaps.filter((g) => g.reason.trim() === '').length;
    expect(unlisted).toBe(0);
    expect(listedButComplete).toBe(0);
    expect(noReason).toBe(0);
  });

  it('gives every capture and bake script its in, out and effect, or lists it in gaps', () => {
    const gapIds = new Set(m.gaps.map((g) => g.id));
    const incomplete = nodeEntries.filter((e) => !e.in || !e.out || !e.effect);
    expect(incomplete.filter((e) => !gapIds.has(e.id)).length).toBe(0);
    expect(nodeEntries.filter((e) => e.in && e.out && e.effect && gapIds.has(e.id)).length).toBe(0);
    expect(nodeEntries.filter((e) => e.effectKind === null).length).toBe(0); // every effect begins reduces, preserves or expands
  });

  it('keeps the coverage block equal to the entries', () => {
    const annotated = m.entries.filter((e) => e.annotated).length;
    expect(m.coverage.total).toBe(m.entries.length);
    expect(m.coverage.annotated).toBe(annotated);
    expect(m.coverage.gaps).toBe(m.gaps.length);
    expect(m.coverage.total - m.coverage.annotated).toBe(m.gaps.length);
    expect(Object.values(m.coverage.byKind).reduce((s, k) => s + k.total, 0)).toBe(m.coverage.total);
    expect(m.gaps.every((g) => m.entries.some((e) => e.id === g.id && !e.annotated))).toBe(true);
  });

  it('covers every exported schema of src/ and scripts/lib/ and every capture and bake script (found by a separate search)', () => {
    const ids = new Set(m.entries.map((e) => e.id));
    const expected: string[] = [];
    for (const f of [...walk('src', '.ts'), ...walk('scripts/lib', '.mjs')]) {
      for (const line of readFileSync(join(root, f), 'utf8').split('\n')) {
        const name = /^export const (\w+)\s*=\s*(?:z\.|\w+Schema\.(?:extend|pick|omit))/.exec(line)?.[1];
        if (name !== undefined) expected.push(`${f}#${name}`);
      }
    }
    for (const f of readdirSync(join(root, 'scripts'))) {
      if (/^(?:capture|build)-.+\.mjs$/.test(f)) expected.push(`manipulation:${f.slice(0, -4)}`);
    }
    const missing = expected.filter((id) => !ids.has(id)).length;
    expect(expected.length).toBeGreaterThan(40);
    expect(missing).toBe(0);
  });

  it('reads no file from a git-ignored folder: no entry sits in one', () => {
    const ignored = readFileSync(join(root, '.gitignore'), 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.endsWith('/'));
    const inIgnored = m.entries.filter((e) => ignored.some((dir) => e.path.startsWith(dir))).length;
    const pinnedInIgnored = m.pinnedCodeFiles.filter((p) => ignored.some((dir) => p.file.startsWith(dir))).length;
    expect(ignored.length).toBeGreaterThan(0);
    expect(inIgnored).toBe(0);
    expect(pinnedInIgnored).toBe(0);
  });

  it('points every entry at a line that exists and every flow reference at a real entry', () => {
    const lines = (p: string): number => readFileSync(join(root, p), 'utf8').split('\n').length;
    const badLine = m.entries.filter((e) => !existsSync(join(root, e.path)) || e.line < 1 || e.line > lines(e.path)).length;
    const ids = new Set(m.entries.map((e) => e.id));
    let dangling = 0;
    for (const e of m.entries) {
      for (const ref of [...(e.producesSchemas ?? []), ...(e.consumesSchemas ?? [])]) if (!ids.has(ref)) dangling += 1;
      for (const r of [...(e.producedBy ?? []), ...(e.consumedBy ?? [])]) {
        if (r.ref.startsWith('manipulation:') || r.ref.includes('#')) {
          if (!ids.has(r.ref)) dangling += 1;
        } else if (!r.ref.startsWith('external:') && !existsSync(join(root, r.ref))) dangling += 1;
      }
    }
    for (const row of m.flow) for (const ref of [...row.schemas, ...row.writtenBy, ...row.readBy]) if (!ids.has(ref)) dangling += 1;
    expect(badLine).toBe(0);
    expect(dangling).toBe(0);
  });

  it('records, for every pinned code file that still has a gap, why annotation was deferred and which sidecar pins it', () => {
    const pinned = new Map(m.pinnedCodeFiles.map((p) => [p.file, p.sidecars]));
    const offenders = m.gaps.filter(
      (g) => pinned.has(g.path) && !(g.reason.startsWith('annotation deferred: file hash is pinned by a baked sidecar (') && pinned.get(g.path)?.every((s) => g.reason.includes(s))),
    ).length;
    expect(offenders).toBe(0);
    expect(m.pinnedCodeFiles.every((p) => p.sidecars.length > 0)).toBe(true);
  });

  it('is built from the source alone: two builds are byte for byte the same, with no clock and no machine path', () => {
    const again = buildSchemaRegistry(root);
    expect(again.json === built.json).toBe(true);
    expect(again.markdown === built.markdown).toBe(true);
    expect(built.json.includes(root)).toBe(false);
    expect(/\b20\d\d-\d\d-\d\dT\d\d:\d\d/.test(built.json)).toBe(false);
  });

  it('puts the gaps before the tables of entries on the human-readable page', () => {
    const md = built.markdown;
    const gapsAt = md.indexOf('\n## Gaps\n');
    const firstKindAt = Math.min(...KINDS.map((k) => md.indexOf(`\n## ${k[0]?.toUpperCase()}${k.slice(1)}\n`)).filter((i) => i >= 0));
    expect(gapsAt).toBeGreaterThan(0);
    expect(gapsAt).toBeLessThan(firstKindAt);
    expect(md.includes(`${m.coverage.annotated} of ${m.coverage.total} entries are fully annotated`)).toBe(true);
  });
});

describe('staleness (regenerate and diff)', () => {
  it(`${OUTPUT.json} is what the current source produces`, () => {
    const committed = readFileSync(join(root, OUTPUT.json), 'utf8');
    const same = committed === built.json;
    if (!same) console.error(`${OUTPUT.json} is stale: run \`node scripts/build-schema-registry.mjs\``);
    expect(same).toBe(true);
  });

  it(`${OUTPUT.markdown} is what the current source produces`, () => {
    const committed = readFileSync(join(root, OUTPUT.markdown), 'utf8');
    const same = committed === built.markdown;
    if (!same) console.error(`${OUTPUT.markdown} is stale: run \`node scripts/build-schema-registry.mjs\``);
    expect(same).toBe(true);
  });
});
