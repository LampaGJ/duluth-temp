// @pocTriage: not a throwaway. This is the engine behind scripts/build-schema-registry.mjs: it reads the source under src/ and scripts/, finds every
// Zod schema that is a boundary and every capture or bake script, reads the three TSDoc tags above each schema (`@displayName`,
// `@strategicPurpose`, `@tacticalObjective`) and the `@manipulation` header of each script, resolves who produces and who consumes each entry,
// and renders ONE manifest (docs/schema-registry.json) and a human-readable page (docs/schema-registry.md) from the same data.
// No clock, no network, no randomness, no read of a git-ignored folder. The source reader is scripts/lib/schema-registry-scan.mjs; the
// project-specific rules (kinds, the files a schema describes) are scripts/lib/schema-registry-config.mjs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { KIND_MEANING, KIND_RULES, KINDS, NODE_SCRIPT, ARTIFACTS, EXTRA_PINNED, OUTPUT, SCAN, SIDECAR_DIR } from './schema-registry-config.mjs';
import { blankComments, byCodePoint, findSchemas, hostsIn, importBindings, localImports, parseManipulationHeader, pathsNamedIn, scanDeclarations, splitBoundaries } from './schema-registry-scan.mjs';

export const TAGS = ['displayName', 'strategicPurpose', 'tacticalObjective'];
export { KINDS, OUTPUT };

const SCHEMA_VERSION = 1;
const BUILDS_SCHEMA = /\bz\.(?:object|strictObject|looseObject|array|record|tuple|union|discriminatedUnion|literal|enum|string|number|int|boolean)\b/;

// An import line, a re-export line and a type derived from a schema (`z.infer<typeof X>`) name a schema without using it.
const IMPORT_OR_REEXPORT = /(?:^|\n)\s*(?:import|export)\s[^;]*?\bfrom\s*['"][^'"]+['"]/g;
const TYPE_DERIVATION = /\bz\.(?:infer|input|output)<\s*typeof\s+[A-Za-z_$][\w$.]*\s*>/g;
const blankKeepingNewlines = (m) => m.replace(/[^\n]/g, ' ');

const sorted = (list, key = (x) => x) => [...list].sort((a, b) => byCodePoint(key(a), key(b)));
const uniqueSorted = (list) => sorted([...new Set(list)]);

// ---- reading the tree --------------------------------------------------------------------------------------------------------
function walk(root, dir, ext, skip) {
  const out = [];
  for (const e of readdirSync(posix.join(root, dir), { withFileTypes: true })) {
    const rel = posix.join(dir, e.name);
    if (e.isDirectory()) {
      if (!skip.some((s) => `${rel}/`.startsWith(s))) out.push(...walk(root, rel, ext, skip));
    } else if (e.name.endsWith(ext) && !e.name.endsWith(`.d${ext}`) && !skip.some((s) => rel.startsWith(s))) out.push(rel);
  }
  return out;
}

/** Repo-relative ignored directories from .gitignore (`data/cache/`): the generator never looks inside them. */
function ignoredDirs(root) {
  const path = posix.join(root, '.gitignore');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.endsWith('/') && !l.startsWith('#'));
}

/** The scanned file a relative import names (a specifier may omit the extension, as the page's own files do), or null. */
const resolveImport = (from, spec, known) => {
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  return [base, `${base}.ts`, `${base}.mjs`, `${base}/index.ts`].find((c) => known.has(c)) ?? null;
};

// ---- the tag text ------------------------------------------------------------------------------------------------------------
function annotationOf(decl) {
  const tags = {};
  for (const t of TAGS) tags[t] = decl.doc?.tags[t] ? decl.doc.tags[t] : null;
  const missing = TAGS.filter((t) => tags[t] === null);
  return { tags, missing, hasDoc: decl.doc !== null };
}

const kindOf = (path, name) => {
  const rule = KIND_RULES.find((r) => r.path.test(path) && (r.name === undefined || r.name.test(name)));
  return rule ? rule.kind : 'module contract';
};

// ---- files named in a header, matched against the files a schema describes ----------------------------------------------------
function mentionsFile(text, pattern) {
  if (text === null || pattern.startsWith('localStorage ')) return false;
  if (pattern.endsWith('/*')) return text.includes(pattern.slice(0, -1));
  if (text.includes(pattern)) return true;
  const base = pattern.slice(pattern.lastIndexOf('/') + 1);
  const re = new RegExp(`(?:^|[^\\w.-])${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  return re.test(text);
}

function checkArtifactPatterns(root, ignored) {
  const bad = [];
  for (const [id, patterns] of Object.entries(ARTIFACTS)) {
    for (const p of patterns) {
      if (p.startsWith('localStorage ') || ignored.some((d) => p.startsWith(d))) continue;
      const target = p.endsWith('/*') ? p.slice(0, -2) : p;
      if (!existsSync(posix.join(root, target))) bad.push(`${id}: ${p}`);
    }
  }
  if (bad.length > 0) {
    throw new Error(`scripts/lib/schema-registry-config.mjs ARTIFACTS names a file the repository does not hold:\n  ${bad.join('\n  ')}`);
  }
}

// ---- pinned code hashes ------------------------------------------------------------------------------------------------------
function pinnedFiles(root) {
  const pins = new Map();
  const add = (file, sidecar) => pins.set(file, uniqueSorted([...(pins.get(file) ?? []), sidecar]));
  const dir = posix.join(root, SIDECAR_DIR);
  for (const name of sorted(readdirSync(dir).filter((n) => n.endsWith('.json')))) {
    const sidecar = `${SIDECAR_DIR}/${name}`;
    const json = JSON.parse(readFileSync(posix.join(dir, name), 'utf8'));
    if (json && typeof json === 'object' && json.code && typeof json.code === 'object') for (const f of Object.keys(json.code)) add(f, sidecar);
  }
  for (const [sidecar, files] of Object.entries(EXTRA_PINNED)) for (const f of files) add(f, sidecar);
  return pins;
}

// ---- the build ---------------------------------------------------------------------------------------------------------------
export function buildSchemaRegistry(root) {
  const ignored = ignoredDirs(root);
  checkArtifactPatterns(root, ignored);

  const paths = sorted(SCAN.dirs.flatMap(([dir, ext]) => walk(root, dir, ext, SCAN.skip)));
  const known = new Set(paths);
  const source = new Map(paths.map((p) => [p, readFileSync(posix.join(root, p), 'utf8')]));
  const blank = new Map(paths.map((p) => [p, blankComments(source.get(p))]));
  const decls = new Map(paths.map((p) => [p, scanDeclarations(source.get(p))]));
  const { schemas, builders } = findSchemas(decls);

  // Boundary schemas, building blocks, and the schema-building functions that are boundaries of their own.
  const boundaryDecls = [];
  const blocks = [];
  const schemaRanges = new Map();
  for (const p of paths) {
    const names = schemas.get(p);
    const { boundaries, blocks: b } = splitBoundaries(decls.get(p), names);
    const found = [...boundaries];
    for (const d of decls.get(p)) {
      const isFn = d.keyword.includes('function') && /Schema$/.test(d.name) && BUILDS_SCHEMA.test(blankComments(d.text));
      if (isFn) found.push(d);
    }
    for (const d of sorted(found, (x) => x.line)) boundaryDecls.push({ path: p, decl: d });
    for (const x of b) blocks.push({ path: p, decl: x.decl, usedBy: x.usedBy });
    schemaRanges.set(
      p,
      decls
        .get(p)
        .filter((d) => names.has(d.name) || builders.get(p).has(d.name) || found.includes(d))
        .map((d) => [d.line, d.endLine]),
    );
  }

  // Where each name is written in code (comments blanked), outside the declarations of schemas: that is a use, not a part of a shape.
  const uses = new Map();
  for (const p of paths) {
    const index = new Map();
    const code = blank.get(p).replace(IMPORT_OR_REEXPORT, blankKeepingNewlines).replace(TYPE_DERIVATION, blankKeepingNewlines);
    code.split('\n').forEach((line, i) => {
      if (schemaRanges.get(p).some(([a, b]) => i + 1 >= a && i + 1 <= b)) return;
      for (const m of line.matchAll(/[A-Za-z_$][\w$]*/g)) {
        if (!index.has(m[0])) index.set(m[0], new Set());
        index.get(m[0]).add(i + 1);
      }
    });
    uses.set(p, index);
  }
  const consumerFiles = paths.filter((p) => !SCAN.notConsumers.some((re) => re.test(p)));

  // The scripts that are manipulation nodes. Which schemas a script reaches is found by following names: a script uses the names it writes
  // outside schema declarations; a name is an import binding (follow it into the file it came from) or a top-level declaration of the same
  // file (follow the names its text uses); the walk stops at a schema boundary and records it. A file that only re-exports (page-schemas.mjs)
  // has no declaration to walk into, so its name is matched to the one boundary schema that carries it.
  const nodeScripts = paths.filter((p) => NODE_SCRIPT.test(p));
  const bindings = new Map();
  for (const p of paths) {
    const m = new Map();
    for (const ib of importBindings(source.get(p))) {
      const t = resolveImport(p, ib.spec, known);
      if (t !== null) for (const n of ib.names) m.set(n.local, { file: t, name: n.imported });
    }
    bindings.set(p, m);
  }
  const declByName = new Map(paths.map((p) => [p, new Map(decls.get(p).map((d) => [d.name, d]))]));
  const boundaryIds = new Set(boundaryDecls.map((b) => `${b.path}#${b.decl.name}`));
  const boundaryByName = new Map();
  for (const b of boundaryDecls) boundaryByName.set(b.decl.name, [...(boundaryByName.get(b.decl.name) ?? []), `${b.path}#${b.decl.name}`]);
  const tokenCache = new Map();
  const tokensOf = (file, d) => {
    const key = `${file}\u0000${d.name}`;
    if (!tokenCache.has(key)) tokenCache.set(key, uniqueSorted([...blankComments(d.text).matchAll(/[A-Za-z_$][\w$]*/g)].map((m) => m[0])));
    return tokenCache.get(key);
  };
  const reachedSchemas = (script) => {
    const found = new Set();
    const seen = new Set();
    const visit = (file, name) => {
      const key = `${file}\u0000${name}`;
      if (seen.has(key)) return;
      seen.add(key);
      const d = declByName.get(file).get(name);
      if (d !== undefined) {
        if (boundaryIds.has(`${file}#${name}`)) found.add(`${file}#${name}`);
        else for (const tok of tokensOf(file, d)) visit(file, tok);
        return;
      }
      const b = bindings.get(file).get(name);
      if (b === undefined) return;
      if (declByName.get(b.file).has(b.name)) visit(b.file, b.name);
      else if (boundaryByName.get(b.name)?.length === 1) found.add(boundaryByName.get(b.name)[0]);
    };
    for (const tok of uses.get(script).keys()) visit(script, tok);
    return found;
  };
  /** The names `file` can call the schema `path#name` by: its own name in its own file, and any local name an import gives it. */
  const localNames = (file, path, name) => {
    const names = new Set(file === path ? [name] : []);
    for (const [local, b] of bindings.get(file)) if (b.file === path && b.name === name) names.add(local);
    return names;
  };
  const reach = new Map(nodeScripts.map((script) => [script, reachedSchemas(script)]));
  const importsOf = (script) =>
    uniqueSorted(
      localImports(source.get(script))
        .map((spec) => resolveImport(script, spec, known))
        .filter((t) => t !== null),
    );

  const pins = pinnedFiles(root);
  const idOf = (path, name) => `${path}#${name}`;
  const pinNote = (path) => (pins.has(path) ? `annotation deferred: file hash is pinned by a baked sidecar (${pins.get(path).join(', ')}); ` : '');

  // ---- manipulation nodes
  const nodes = nodeScripts.map((script) => {
    const header = parseManipulationHeader(source.get(script));
    const name = header?.name ?? script.slice('scripts/'.length, -'.mjs'.length);
    const missing = header === null ? ['@manipulation header'] : ['in', 'out', 'effect'].filter((k) => !header[k]);
    return {
      script,
      id: `manipulation:${name}`,
      header,
      name,
      missing,
      writes: header?.out ? pathsNamedIn(header.out) : [],
      reads: header?.in ? pathsNamedIn(header.in) : [],
    };
  });

  // ---- schema entries
  const entries = [];
  for (const { path, decl } of boundaryDecls) {
    const a = annotationOf(decl);
    const id = idOf(path, decl.name);
    const kind = kindOf(path, decl.name);
    const files = ARTIFACTS[id] ?? [];

    const produced = [];
    const consumed = [];
    // by name: a node whose header names the schema, or whose code (or the library code it imports) uses it
    for (const n of nodes) {
      const inText = n.header?.in ?? null;
      const outText = n.header?.out ?? null;
      const word = new RegExp(`(?:^|[^\\w$])${decl.name.replace(/\$/g, '\\$')}(?![\\w$])`);
      const inOut = outText !== null && word.test(outText);
      const inIn = inText !== null && word.test(inText);
      const inCode = reach.get(n.script).has(id);
      if (inOut) produced.push({ ref: n.id, via: 'named in header out' });
      if (inIn) consumed.push({ ref: n.id, via: 'named in header in' });
      else if (inCode && !inOut) consumed.push({ ref: n.id, via: 'used in code (by import)' });
      // by file: a node whose header names a file this schema describes
      for (const f of files) {
        if (mentionsFile(outText, f)) produced.push({ ref: n.id, via: `writes ${f}` });
        if (mentionsFile(inText, f)) consumed.push({ ref: n.id, via: `reads ${f}` });
      }
    }
    // by import: a module of the page or of the scripts that uses the schema (its own file, or a file that imports it by name)
    const users = consumerFiles.filter((f) => !NODE_SCRIPT.test(f) && [...localNames(f, path, decl.name)].some((l) => uses.get(f).has(l)));
    for (const f of users) consumed.push({ ref: f, via: 'uses it in code' });
    // by composition: another boundary schema that extends or contains this one
    for (const other of boundaryDecls) {
      if (other.decl === decl) continue;
      const names = localNames(other.path, path, decl.name);
      if (names.size > 0 && [...names].some((l) => tokensOf(other.path, other.decl).includes(l))) {
        consumed.push({ ref: idOf(other.path, other.decl.name), via: 'extended or contained by it' });
      }
    }
    // outside the repository: the feed whose address is written in the page's source file that fetches and parses the response
    if (kind === 'external response') {
      for (const f of users.filter((u) => u.startsWith('src/') && u !== path)) {
        for (const h of hostsIn(source.get(f))) produced.push({ ref: `external:${h}`, via: `address in ${f}` });
      }
    }

    entries.push({
      id,
      kind,
      name: decl.name,
      exported: decl.exported,
      path,
      line: decl.line,
      annotated: a.missing.length === 0,
      displayName: a.tags.displayName,
      strategicPurpose: a.tags.strategicPurpose,
      tacticalObjective: a.tags.tacticalObjective,
      description: decl.doc?.description || null,
      files,
      producedBy: dedupe(produced),
      consumedBy: dedupe(consumed),
      _missing: a.missing,
      _hasDoc: a.hasDoc,
    });
  }

  // ---- manipulation entries
  const schemaEntries = [...entries];
  for (const n of nodes) {
    const schemaIds = schemaEntries.filter((e) => e.producedBy.some((x) => x.ref === n.id) || e.consumedBy.some((x) => x.ref === n.id));
    entries.push({
      id: n.id,
      kind: 'manipulation node',
      name: n.name,
      exported: false,
      path: n.script,
      line: n.header?.line ?? 1,
      annotated: n.missing.length === 0,
      in: n.header?.in ?? null,
      out: n.header?.out ?? null,
      effect: n.header?.effect ?? null,
      effectKind: n.header?.effectKind ?? null,
      reads: n.reads,
      writes: n.writes,
      imports: importsOf(n.script),
      producesSchemas: uniqueSorted(schemaIds.filter((e) => e.producedBy.some((x) => x.ref === n.id)).map((e) => e.id)),
      consumesSchemas: uniqueSorted(schemaIds.filter((e) => e.consumedBy.some((x) => x.ref === n.id)).map((e) => e.id)),
      _missing: n.missing,
      _hasDoc: n.header !== null,
    });
  }
  const sortedEntries = sorted(entries, (e) => e.id);

  // ---- gaps
  const gaps = [];
  for (const e of sortedEntries) {
    if (e.annotated) continue;
    const what =
      e.kind === 'manipulation node'
        ? e._hasDoc
          ? `the @manipulation header lacks ${e._missing.join(', ')}`
          : 'no @manipulation header'
        : e._hasDoc
          ? `the TSDoc block lacks ${e._missing.map((t) => `@${t}`).join(', ')}`
          : 'no TSDoc block directly above the declaration';
    gaps.push({ id: e.id, kind: e.kind, path: e.path, line: e.line, reason: `${pinNote(e.path)}${what}` });
  }

  // ---- building blocks (parts of a bigger shape: listed, never silently dropped)
  const buildingBlocks = sorted(
    blocks.map((b) => ({ id: idOf(b.path, b.decl.name), path: b.path, line: b.decl.line, name: b.decl.name, partOf: uniqueSorted(b.usedBy) })),
    (b) => b.id,
  );

  // ---- coverage
  const byKind = {};
  for (const k of KINDS) {
    const list = sortedEntries.filter((e) => e.kind === k);
    byKind[k] = { total: list.length, annotated: list.filter((e) => e.annotated).length, gaps: list.filter((e) => !e.annotated).length };
  }
  const total = sortedEntries.length;
  const annotated = sortedEntries.filter((e) => e.annotated).length;
  const coverage = { total, annotated, gaps: total - annotated, percent: total === 0 ? 100 : Math.round((annotated * 1000) / total) / 10, buildingBlocks: buildingBlocks.length, byKind };

  // ---- the files that carry data between entries
  const fileRows = new Map();
  for (const e of sortedEntries)
    for (const f of e.files ?? []) {
      if (!fileRows.has(f)) fileRows.set(f, { file: f, schemas: [], writtenBy: [], readBy: [] });
      const row = fileRows.get(f);
      row.schemas.push(e.id);
      for (const p of e.producedBy) if (p.ref.startsWith('manipulation:') && p.via.includes(`writes ${f}`)) row.writtenBy.push(p.ref);
      for (const c of e.consumedBy) if (c.ref.startsWith('manipulation:') && c.via.includes(`reads ${f}`)) row.readBy.push(c.ref);
    }
  const flow = sorted(
    [...fileRows.values()].map((r) => ({ file: r.file, schemas: uniqueSorted(r.schemas), writtenBy: uniqueSorted(r.writtenBy), readBy: uniqueSorted(r.readBy) })),
    (r) => r.file,
  );

  const pinned = sorted(
    [...pins.entries()].filter(([f]) => sortedEntries.some((e) => e.path === f)).map(([file, sidecars]) => ({ file, sidecars })),
    (p) => p.file,
  );

  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    generatedBy: 'scripts/build-schema-registry.mjs',
    about:
      'The schema and artifact registry: one entry per data-artifact boundary (a Zod schema that is exported, tagged, or the root of a parse) and one per capture or bake script. ' +
      'The text of each entry is copied from the source: the three TSDoc tags above a schema, the @manipulation header of a script. Nothing in this file is edited by hand; ' +
      'a wrong value is fixed in the source and the file is generated again.',
    sources: { scanned: SCAN.dirs.map(([d, e]) => `${d}/**/*${e}`), skipped: SCAN.skip },
    coverage,
    gaps,
    pinnedCodeFiles: pinned,
    buildingBlocks,
    flow,
    entries: sortedEntries.map(strip),
  };
  const json = `${JSON.stringify(manifest, null, 2)}\n`;
  return { manifest, json, markdown: renderMarkdown(manifest) };
}

const strip = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith('_')));

/** One item per `ref`, with every reason it was found, sorted. */
function dedupe(list) {
  const byRef = new Map();
  for (const x of list) byRef.set(x.ref, [...(byRef.get(x.ref) ?? []), x.via]);
  return sorted(
    [...byRef.entries()].map(([ref, via]) => ({ ref, via: uniqueSorted(via) })),
    (r) => r.ref,
  );
}

// ---- the human-readable page -------------------------------------------------------------------------------------------------
const cell = (s) => (s === null || s === undefined || s === '' ? '-' : String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '));
const refs = (list) => (list.length === 0 ? '-' : [...new Set(list.map((r) => r.ref))].map((r) => `\`${r}\``).join(', '));
const where = (e) => `\`${e.path}:${e.line}\``;

function table(head, rows) {
  return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
}

function renderMarkdown(m) {
  const out = [];
  out.push('# Schema and artifact registry', '');
  out.push(
    'Generated by `node scripts/build-schema-registry.mjs` from the source. Do not edit this page or `docs/schema-registry.json`: a wrong value is fixed in the TSDoc tags above the schema (or the `@manipulation` header of the script) and the files are generated again. `npm test` fails when either file is stale.',
    '',
  );
  out.push(
    `${m.coverage.annotated} of ${m.coverage.total} entries are fully annotated (${m.coverage.percent.toFixed(1)} percent). ${m.coverage.gaps === 0 ? 'There are no gaps.' : `${m.coverage.gaps} are gaps, listed first.`} ` +
      `${m.coverage.buildingBlocks} smaller schemas are parts of a bigger shape and are listed at the end.`,
    '',
  );
  out.push('Each schema entry has three tags, written in the source above the declaration:', '');
  out.push('- `@displayName`: a human-legible name for the role the schema plays.', '- `@strategicPurpose`: why it exists.', '- `@tacticalObjective`: what it does at its boundary.', '');
  out.push('Each script entry copies the `in`, `out` and `effect` lines of its `@manipulation` header.', '');

  out.push('## Coverage', '');
  out.push(
    table(
      ['Kind', 'Entries', 'Annotated', 'Gaps'],
      Object.entries(m.coverage.byKind).map(([k, v]) => [k, v.total, v.annotated, v.gaps]),
    ),
    '',
  );

  out.push('## Gaps', '');
  if (m.gaps.length === 0) out.push('None: every entry carries all three tags (or the three header fields).', '');
  else
    out.push(
      table(
        ['Entry', 'Kind', 'Where', 'Reason'],
        m.gaps.map((g) => [`\`${g.id}\``, g.kind, `\`${g.path}:${g.line}\``, g.reason]),
      ),
      '',
    );

  for (const kind of KINDS) {
    const list = m.entries.filter((e) => e.kind === kind);
    if (list.length === 0) continue;
    out.push(`## ${kind[0].toUpperCase()}${kind.slice(1)}`, '', KIND_MEANING[kind], '');
    if (kind === 'manipulation node') {
      out.push(
        table(
          ['Script', 'In', 'Out', 'Effect', 'Where'],
          list.map((e) => [`\`${e.name}\``, e.in, e.out, e.effect, where(e)]),
        ),
        '',
      );
    } else {
      out.push(
        table(
          ['Name', 'Display name', 'Strategic purpose', 'Tactical objective', 'Produced by', 'Consumed by', 'Where'],
          list.map((e) => [`\`${e.name}\``, e.displayName, e.strategicPurpose, e.tacticalObjective, refs(e.producedBy), refs(e.consumedBy), where(e)]),
        ),
        '',
      );
    }
  }

  out.push('## Files that carry data between entries', '');
  out.push(
    table(
      ['File', 'Described by', 'Written by', 'Read by'],
      m.flow.map((r) => [`\`${r.file}\``, r.schemas.map((s) => `\`${s}\``).join(', '), r.writtenBy.map((s) => `\`${s}\``).join(', '), r.readBy.map((s) => `\`${s}\``).join(', ')]),
    ),
    '',
  );

  out.push('## Smaller schemas (parts of a bigger shape)', '');
  out.push('These have no tags of their own: each is a piece of the schema named in the last column, and that schema carries the annotation.', '');
  out.push(
    table(
      ['Schema', 'Where', 'Part of'],
      m.buildingBlocks.map((b) => [`\`${b.name}\``, `\`${b.path}:${b.line}\``, b.partOf.map((s) => `\`${s}\``).join(', ')]),
    ),
    '',
  );
  return `${out.join('\n')}\n`;
}
