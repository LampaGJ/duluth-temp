// @pocTriage: not a throwaway. This is the engine behind scripts/build-contract-seams.mjs: it resolves every citation of the register
// (scripts/lib/contract-seams-register.mjs) to a real `path:line`, builds the manifest, runs the determinism sweep, lays out the
// Sankey with the vendored d3-sankey (scripts/vendor/, run in a sandbox) and renders the HTML. No clock, no network, no randomness.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { DESCRIBES, EXTRA_NULL_SEARCHES, GROUPS, INSTANCES, NEEDS_FROM_OTHERS, NODES, NOT_APPLICABLE, OBSERVATIONS, RANKING, SEARCHES_RUN } from './contract-seams-register.mjs';

export const SEAM_KINDS = [
  '1-artifact-contract',
  '2-module-boundary',
  '3-external-source-response',
  '4-http-response-shape',
  '5-ui-type-mirror',
  '6-database-row-shape',
  '7-inter-tool-file-handoff',
  '8-llm-subagent-output',
  '9-config-and-environment',
];
const SEAM_TITLES = {
  '1-artifact-contract': 'Artifact contracts',
  '2-module-boundary': 'Module boundaries',
  '3-external-source-response': 'External source responses',
  '4-http-response-shape': 'HTTP response shapes',
  '5-ui-type-mirror': 'UI type mirrors',
  '6-database-row-shape': 'Database row shapes',
  '7-inter-tool-file-handoff': 'Inter-tool file handoffs',
  '8-llm-subagent-output': 'LLM and subagent output',
  '9-config-and-environment': 'Configuration and environment',
};
export const STATUSES = ['gated', 'derived', 'soft-gate', 'input-only', 'output-only', 'no-schema', 'unknown-instrument', 'gap', 'not-applicable'];
const DUPLICATION = new Set(['5-ui-type-mirror', '6-database-row-shape']);
const COVERED = new Set(['gated', 'derived']);
const UNOBSERVED = 'No run of this survey counted items at this seam: the generator reads files and runs no feed, capture or bake, so the link is drawn at the minimum width and hatched.';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ---- citations -------------------------------------------------------------------------------------------------------------
function makeResolver(root) {
  const cache = new Map();
  const used = new Set();
  const linesOf = (path) => {
    if (!cache.has(path)) cache.set(path, readFileSync(join(root, path), 'utf8').split('\n'));
    return cache.get(path);
  };
  const resolve = (cite) => {
    used.add(cite.path);
    const lines = linesOf(cite.path);
    let seen = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(cite.anchor)) {
        seen += 1;
        if (seen === cite.nth) return `${cite.path}:${i + 1}`;
      }
    }
    throw new Error(`citation not found: ${cite.path} has no line ${cite.nth} holding ${JSON.stringify(cite.anchor)}. The code moved or changed: update scripts/lib/contract-seams-register.mjs.`);
  };
  return { resolve, used, linesOf };
}

// ---- determinism sweep (the hazards of reproducible-data-manipulation.md) ----------------------------------------------------
/** Line numbers of `localeCompare(` calls with no second (locale) argument. */
function localeCompareHits(text) {
  const hits = [];
  const re = /localeCompare\(/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let depth = 1;
    let topComma = false;
    let quote = null;
    for (let i = re.lastIndex; i < text.length && depth > 0; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') quote = ch;
      else if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
      else if (ch === ',' && depth === 1) topComma = true;
    }
    if (!topComma) hits.push(text.slice(0, m.index).split('\n').length);
  }
  return hits;
}
const lineHits = (text, re) => {
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (re.test(line)) out.push(i + 1);
  });
  return out;
};
export const HAZARD_PATTERNS = {
  'date-now': { command: 'grep -a -n -E "Date\\.now\\(\\)"', find: (t) => lineHits(t, /Date\.now\(\)/) },
  'new-date-argless': { command: 'grep -a -n -E "new Date\\(\\)"', find: (t) => lineHits(t, /new Date\(\)/) },
  'math-random': { command: 'grep -a -n -E "Math\\.random\\("', find: (t) => lineHits(t, /Math\.random\(/) },
  'locale-sensitive-sort': { command: 'scan of every localeCompare( call for a second (locale) argument', find: localeCompareHits },
  'mid-transform-network-fetch': { command: 'grep -a -n -E "\\bfetch\\(|fetchBytes\\(|spawnSync\\("', find: (t) => lineHits(t, /\bfetch\(|fetchBytes\(|spawnSync\(/) },
  'inline-model-call': { command: 'grep -a -n -i -E "anthropic|openai|messages\\.create"', find: (t) => lineHits(t, /anthropic|openai|messages\.create/i) },
  'concurrency-present': { command: 'grep -a -n -E "Promise\\.(all|allSettled|race)\\("', find: (t) => lineHits(t, /Promise\.(all|allSettled|race)\(/), informational: true },
};
const CONTROL_FIXTURE = [
  'const a = Date.now();',
  'const b = new Date();',
  'const c = Math.random();',
  "const d = ['x'].sort((p, q) => p.localeCompare(q));",
  "const e = await fetch('x');",
  'const f = client.messages.create({});',
  'await Promise.all([]);',
].join('\n');
const HAZARD_NOTES = {
  'date-now|scripts/build-canopy.mjs': 'Heartbeat and console lines only (elapsed seconds and the progress file under reports/.progress); the value is not written into any baked file.',
  'new-date-argless|scripts/build-canopy.mjs': 'The `ts` field of the progress heartbeat line (reports/.progress), not a baked file.',
  'mid-transform-network-fetch|scripts/build-imagery.mjs': 'The bake fetches the photo in the same step that writes it; the sidecar records the sha256 but nothing is pinned beforehand.',
  'mid-transform-network-fetch|scripts/build-canopy.mjs': 'The bake reads the lidar and the footprint index live; the output is pinned afterwards, not the input.',
};

function importedLibs(text) {
  const out = [];
  const re = /from '\.\/lib\/([A-Za-z0-9-]+\.mjs)'/g;
  let m;
  while ((m = re.exec(text)) !== null) out.push(`scripts/lib/${m[1]}`);
  return out;
}

function sweepNode(node, resolver, root) {
  const script = node.module;
  const files = [script, ...importedLibs(readFileSync(join(root, script), 'utf8'))];
  const perPattern = [];
  const hazards = [];
  for (const [construct, def] of Object.entries(HAZARD_PATTERNS)) {
    let matches = 0;
    const sites = [];
    for (const f of files) {
      resolver.used.add(f);
      const hits = def.find(readFileSync(join(root, f), 'utf8'));
      matches += hits.length;
      for (const line of hits) sites.push(`${f}:${line}`);
    }
    perPattern.push({ construct, command: def.command, files, matches, sites });
    const fetchIsCapture = construct === 'mid-transform-network-fetch' && node.captureFetch === true;
    if (matches > 0 && !def.informational && !fetchIsCapture) {
      for (const site of sites) {
        const file = site.slice(0, site.lastIndexOf(':'));
        const note = HAZARD_NOTES[`${construct}|${file}`];
        hazards.push({ construct, citation: site, ...(note ? { note } : {}) });
      }
    }
  }
  return { perPattern, hazards };
}

// ---- Sankey layout in a sandbox ------------------------------------------------------------------------------------------
function loadD3(root) {
  const ctx = vm.createContext({});
  for (const f of ['d3-array', 'd3-path', 'd3-shape', 'd3-sankey']) {
    vm.runInContext(readFileSync(join(root, 'scripts', 'vendor', `${f}.min.js`), 'utf8'), ctx, { filename: `${f}.min.js` });
  }
  return ctx.d3;
}
function findCycle(nodes, links) {
  const next = new Map(nodes.map((n) => [n, []]));
  for (const l of links) next.get(l.source).push(l.target);
  const state = new Map();
  const stack = [];
  let cycle = null;
  const visit = (n) => {
    if (cycle) return;
    state.set(n, 1);
    stack.push(n);
    for (const t of next.get(n)) {
      if (state.get(t) === 1) cycle = [...stack.slice(stack.indexOf(t)), t];
      else if (!state.has(t)) visit(t);
    }
    stack.pop();
    state.set(n, 2);
  };
  for (const n of nodes) if (!state.has(n) && !cycle) visit(n);
  return cycle;
}

// ---- the manifest ------------------------------------------------------------------------------------------------------------
export function buildContractSeams(root) {
  const resolver = makeResolver(root);
  const { resolve } = resolver;
  const nodeById = new Map(NODES.map((n) => [n.id, n]));
  const need = (id) => {
    if (!nodeById.has(id)) throw new Error(`register names an unknown node: ${id}`);
    return nodeById.get(id);
  };

  // nodes
  const sweeps = new Map();
  const nodes = NODES.map((n) => {
    if (n.kind === 'module') return { kind: 'module', id: n.id, module: n.module, group: n.group };
    const sweep = sweepNode(n, resolver, root);
    sweeps.set(n.id, sweep);
    return {
      kind: 'manipulation',
      id: n.id,
      module: n.module,
      group: n.group,
      citation: resolve(n.cite),
      inSchema: n.inSchema,
      outSchema: n.outSchema,
      effect: n.effect,
      ...(n.effectDeclared ? { effectDeclared: n.effectDeclared } : {}),
      replay: {
        status: 'unverified',
        reason: `No replay was run: this survey executes no capture or bake (they write into data/raw and public/terrain in a working tree other agents edit, and captures need the network). Where the record is kept: ${n.replayKept}`,
      },
      hazards: sweep.hazards,
    };
  });

  // links, seam register
  const links = [];
  const register = [];
  const instanceLinks = new Map();
  const sideOut = (side, inst) => {
    const link = {
      id: '',
      source: '',
      target: '',
      seam: inst.kind,
      status: side.status,
      direction: 'input',
      citation: resolve(side.cite),
    };
    if (side.status === 'gated' || side.status === 'soft-gate') {
      if (!side.schema || !side.parse || !side.fail) throw new Error(`${inst.id}: a ${side.status} side needs schema, parse and fail`);
      link.schemaName = side.schema;
      link.parseSite = resolve(side.parse);
      link.failureBranch = resolve(side.fail);
    }
    if (side.status === 'derived' && side.derivedFrom) link.derivedFrom = resolve(side.derivedFrom);
    if (side.schemaCite) link.schemaDeclaration = resolve(side.schemaCite);
    if (side.escalation) link.escalation = resolve(side.escalation);
    if (side.ci) link.ciBackstop = resolve(side.ci);
    link.volume = { observed: false, reason: UNOBSERVED };
    link.note = side.note;
    return link;
  };
  for (const inst of INSTANCES) {
    need(inst.emitter);
    need(inst.consumer);
    if (inst.carrier) need(inst.carrier);
    const ids = [];
    const entry = {
      id: inst.id,
      seam: inst.kind,
      title: inst.title,
      emitter: inst.emitter,
      consumer: inst.consumer,
      carrier: inst.carrier ?? null,
      emitter_gate: { state: inst.em.state, status: inst.em.status, note: inst.em.note },
      consumer_gate: { state: inst.co.state, status: inst.co.status, note: inst.co.note },
      failure: inst.failure,
      lands: inst.lands,
      links: ids,
    };
    if (inst.em.cite) {
      const l = sideOut(inst.em, inst);
      l.id = `${inst.id}.out`;
      l.source = inst.emitter;
      l.target = inst.carrier ?? inst.consumer;
      l.direction = 'output';
      l.instance = inst.id;
      l.side = 'emitter';
      l.owner = inst.emitter;
      links.push(l);
      ids.push(l.id);
      entry.emitter_gate.citation = l.citation;
      if (l.parseSite) entry.emitter_gate.parseSite = l.parseSite;
      if (l.failureBranch) entry.emitter_gate.failureBranch = l.failureBranch;
      if (l.ciBackstop) entry.emitter_gate.ciBackstop = l.ciBackstop;
    }
    if (inst.co.cite) {
      const l = sideOut(inst.co, inst);
      l.id = `${inst.id}.in`;
      l.source = inst.carrier ?? inst.emitter;
      l.target = inst.consumer;
      l.direction = 'input';
      l.instance = inst.id;
      l.side = 'consumer';
      l.owner = inst.consumer;
      links.push(l);
      ids.push(l.id);
      entry.consumer_gate.citation = l.citation;
      if (l.parseSite) entry.consumer_gate.parseSite = l.parseSite;
      if (l.failureBranch) entry.consumer_gate.failureBranch = l.failureBranch;
      if (l.escalation) entry.consumer_gate.escalation = l.escalation;
      if (l.ciBackstop) entry.consumer_gate.ciBackstop = l.ciBackstop;
    }
    if (inst.parity) {
      entry.parity = {
        left: { title: inst.parity.left.title, citation: resolve(inst.parity.left.cite) },
        right: { title: inst.parity.right.title, citation: resolve(inst.parity.right.cite) },
        ...(inst.parity.copies ? { copies: inst.parity.copies.map(resolve) } : {}),
        rows: inst.parity.rows.map(([field, left, right, drift]) => ({ field, left, right, drift })),
      };
    }
    instanceLinks.set(inst.id, ids);
    register.push(entry);
  }
  for (const l of links) {
    need(l.source);
    need(l.target);
  }

  // Cycles: stock d3-sankey throws on one, so a node that both receives and sends inside a cycle is split into a send half and a
  // receive half before layout. (Today: src/data receives the feeds and the inventory, and sends its schemas to the capture script
  // that writes the inventory it then reads.)
  const splits = [];
  for (let guard = 0; guard < 8; guard++) {
    const flow = links.filter((l) => !DUPLICATION.has(l.seam));
    const cycle = findCycle([...new Set(flow.flatMap((l) => [l.source, l.target]))], flow);
    if (!cycle) break;
    const pick = cycle.slice(0, -1).find((id) => flow.some((l) => l.source === id) && flow.some((l) => l.target === id));
    if (!pick) throw new Error(`cycle ${cycle.join(' -> ')} has no node to split`);
    splits.push(pick);
    for (const l of links) {
      if (l.source === pick) l.source = `${pick}:send`;
      if (l.target === pick) l.target = `${pick}:receive`;
    }
    const at = nodes.findIndex((n) => n.id === pick);
    const base = nodes[at];
    nodes.splice(
      at,
      1,
      { kind: 'module', id: `${pick}:send`, module: `${base.module} [send half]`, group: base.group, splitRole: 'send', splitFrom: pick },
      { kind: 'module', id: `${pick}:receive`, module: `${base.module} [receive half]`, group: base.group, splitRole: 'receive', splitFrom: pick },
    );
  }

  // seams
  const seams = SEAM_KINDS.map((kind) => {
    const mine = links.filter((l) => l.seam === kind);
    const instanceCount = INSTANCES.filter((i) => i.kind === kind).length;
    if (instanceCount === 0) {
      const na = NOT_APPLICABLE[kind];
      if (!na) throw new Error(`seam ${kind} has no instance and no not-applicable record`);
      return { seam: kind, disposition: 'not-applicable', reason: na.reason, searchesRun: na.searches.map((s) => s.query) };
    }
    const real = mine.filter((l) => l.status !== 'not-applicable');
    const covered = real.filter((l) => COVERED.has(l.status)).length;
    const disposition = real.length === 0 ? 'gap' : covered === real.length ? (real.every((l) => l.status === 'derived') ? 'derived' : 'gated') : covered === 0 ? 'gap' : 'mixed';
    return { seam: kind, disposition, instanceCount, searchesRun: SEARCHES_RUN[kind] };
  });

  // ranked gaps
  const linkById = new Map(links.map((l) => [l.id, l]));
  const ranked = [];
  const rankedIds = new Set();
  for (const [key, rationale] of RANKING) {
    const [id, forced] = key.split('@');
    const inst = register.find((r) => r.id === id);
    if (!inst) throw new Error(`ranking names an unknown instance: ${id}`);
    const ids = instanceLinks.get(id);
    const weak = ids.map((x) => linkById.get(x)).filter((l) => !COVERED.has(l.status) && l.status !== 'not-applicable');
    const pick = forced
      ? weak.find((l) => l.direction === (forced === 'in' ? 'input' : 'output'))
      : (weak.find((l) => l.direction === 'output' && inst.emitter_gate.state === 'not covered') ?? weak[0]);
    if (!pick) throw new Error(`ranking names ${key}, which has no non-verified link`);
    if (rankedIds.has(pick.id)) throw new Error(`ranking lists ${pick.id} twice`);
    rankedIds.add(pick.id);
    ranked.push({ linkId: pick.id, rank: ranked.length + 1, rationale });
  }
  const order = { 'soft-gate': 0, gap: 1, 'no-schema': 2, 'unknown-instrument': 3, 'input-only': 4, 'output-only': 4 };
  const rest = links
    .filter((l) => !COVERED.has(l.status) && l.status !== 'not-applicable' && !rankedIds.has(l.id))
    .sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || (a.id < b.id ? -1 : 1));
  for (const l of rest)
    ranked.push({ linkId: l.id, rank: ranked.length + 1, rationale: `Listed for completeness (${l.status}); see the note on the link and the ranked entry for the same family above it.` });

  // roll-up and coverage
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const l of links) byStatus[l.status] += 1;
  const nonVerified = Object.fromEntries(Object.entries(byStatus).filter(([s, n]) => !COVERED.has(s) && n > 0));
  const rollup = {
    totalLinks: links.length,
    nonGatedNonDerived: Object.values(nonVerified).reduce((a, b) => a + b, 0),
    byStatus: nonVerified,
    gated: byStatus.gated,
    derived: byStatus.derived,
  };
  const side = (which) => {
    const apply = INSTANCES.filter((i) => !DUPLICATION.has(i.kind) && i[which].state !== 'not applicable');
    return {
      applicable: apply.length,
      covered: apply.filter((i) => i[which].state === 'covered').length,
      softGate: apply.filter((i) => i[which].status === 'soft-gate').length,
      notCovered: apply.filter((i) => i[which].state === 'not covered' && i[which].status !== 'soft-gate').length,
      notApplicable: INSTANCES.filter((i) => !DUPLICATION.has(i.kind)).length - apply.length,
    };
  };
  const coverage = {
    instances: INSTANCES.length,
    foreignDataInstances: INSTANCES.filter((i) => !DUPLICATION.has(i.kind)).length,
    duplicationInstances: INSTANCES.filter((i) => DUPLICATION.has(i.kind)).length,
    duplicationDerived: INSTANCES.filter((i) => DUPLICATION.has(i.kind) && i.co.status === 'derived').length,
    consumer_gate: side('co'),
    emitter_gate: side('em'),
  };
  const perKind = SEAM_KINDS.map((kind) => {
    const mine = INSTANCES.filter((i) => i.kind === kind);
    const row = { seam: kind, instances: mine.length };
    for (const [key, which] of [
      ['consumer_gate', 'co'],
      ['emitter_gate', 'em'],
    ]) {
      const apply = mine.filter((i) => i[which].state !== 'not applicable');
      row[key] = { applicable: apply.length, covered: apply.filter((i) => i[which].state === 'covered').length };
    }
    return row;
  });
  coverage.perSeamKind = perKind;

  // null searches
  const nullSearches = [];
  for (const [kind, na] of Object.entries(NOT_APPLICABLE)) for (const s of na.searches) nullSearches.push({ seam: kind, query: s.query, wouldHaveMatched: s.wouldHaveMatched, resultCount: s.count });
  for (const s of EXTRA_NULL_SEARCHES) nullSearches.push({ ...s, resultCount: 0 });

  // templated families
  const templatedFamilies = buildFamilies(root, resolver);

  // instrument integrity: binary files are expected and enumerated; text files are NUL-scanned
  const instrumentIntegrity = BINARY_FILES.map((f) => {
    const bytes = readFileSync(join(root, f));
    if (!bytes.includes(0)) throw new Error(`${f} is listed as binary but holds no NUL byte`);
    return {
      file: f,
      flaggedBy:
        '`file --mime-encoding` reported `binary` (the survey also ran `grep -IL .`, which printed nothing for the whole tracked set, including these files: the grep on the survey machine is ugrep, whose -I does not list binary files, so that instrument was broken and `file` was used instead)',
      resolution: 'resolved-binary',
      note: 'An image or a record file, read by a loader, never swept as source. Correctly excluded from the text sweeps.',
    };
  });

  // source set and hash
  const sweepFiles = [...resolver.used].sort();
  for (const f of sweepFiles) {
    if (f.endsWith('.png') || f.endsWith('.jpg') || f.endsWith('.bin')) continue;
    if (readFileSync(join(root, f)).includes(0)) throw new Error(`${f} holds a NUL byte: grep may skip it`);
  }
  const hash = sha256(sweepFiles.map((f) => `${f}\0${sha256(readFileSync(join(root, f)))}\n`).join(''));

  const manifest = {
    schemaVersion: 3,
    generatedAt: DESCRIBES.generatedAt,
    project: { name: DESCRIBES.project, root: DESCRIBES.root },
    sourceSet: { algorithm: 'sha256', hash, fileCount: sweepFiles.length, files: sweepFiles },
    nodes,
    links,
    seams,
    rankedGaps: ranked,
    nullSearches: nullSearches.map(({ seam, query, wouldHaveMatched }) => ({ seam, query, wouldHaveMatched })),
    templatedFamilies,
    instrumentIntegrity,
    describes: { commit: DESCRIBES.commit, date: DESCRIBES.date, workingTree: DESCRIBES.workingTreeNote },
    gateRule:
      'This is a static page with no process exit code. A parse counts as `gated` when its failure stops the data reaching the consumer and ends in a state the reader can see (a report with status `error`, a switch turned off with a reason, a status line, a fallback message). A failure that only reaches console.warn or an unread flag, and a per-record parse that counts the bad record and raises an error only if every record failed, is `soft-gate`. In the scripts the plain rule applies: an uncaught throw or a non-zero process.exit.',
    rollup,
    coverage,
    seamRegister: register,
    nullSearchCounts: nullSearches.map(({ seam, query, resultCount }) => ({ seam, query, resultCount })),
    determinismSweep: {
      note: 'Each manipulation node was swept for the banned determinism hazards over its own script and the ./lib files it imports. The control row runs the identical patterns against a fixture holding one hazard of each kind.',
      control: Object.entries(HAZARD_PATTERNS).map(([construct, def]) => ({ construct, matchesInFixture: def.find(CONTROL_FIXTURE).length })),
      nodes: [...sweeps.entries()].map(([id, s]) => ({ node: id, patterns: s.perPattern.map((p) => ({ construct: p.construct, command: p.command, matches: p.matches })) })),
    },
    observations: OBSERVATIONS.map((o) => ({ rank: o.rank, text: o.text, citation: resolve(o.cite), changedAnyStatus: false })),
    needsFromOthers: NEEDS_FROM_OTHERS,
    sankey: sankeyPlan(links, nodes, splits),
  };
  // second pass: any citation the plan or renderer added
  const out = { manifest };
  out.json = `${JSON.stringify(manifest, null, 2)}\n`;
  out.html = renderHtml(manifest, root);
  return out;
}

// ---- families ------------------------------------------------------------------------------------------------------------------
/** The binary files of the tracked set (11), found with `file --mime-encoding` on 2026-11-30. */
const BINARY_FILES = [
  'data/raw/canopy-inner.png',
  'data/raw/canopy-outer.png',
  'public/terrain/duluth-buildings.bin',
  'public/terrain/duluth-canopy.png',
  'public/terrain/duluth-outer-canopy.png',
  'public/terrain/duluth-outer-photo.jpg',
  'public/terrain/duluth-outer.png',
  'public/terrain/duluth-photo.jpg',
  'public/terrain/duluth.png',
];
function buildFamilies(root, resolver) {
  const present = (rel) => existsSync(join(root, rel));
  const families = [];
  const loaders = [
    ['terrain/${name}.json + .png  (loadBakedGrid)', ['duluth', 'duluth-outer'], ['json', 'png']],
    ['terrain/${name}.json + .jpg  (loadPhoto)', ['duluth-photo', 'duluth-outer-photo'], ['json', 'jpg']],
    ['terrain/${name}.json + header.png.file  (loadCanopyMap)', ['duluth-canopy', 'duluth-outer-canopy'], ['json', 'png']],
  ];
  const terrain = { family: 'public/terrain files named by the page loaders', pattern: 'public/terrain/${name}.{json,png|jpg}', instances: [] };
  for (const [label, names, exts] of loaders) {
    for (const n of names)
      for (const e of exts) {
        const rel = `public/terrain/${n}.${e}`;
        terrain.instances.push(present(rel) ? { present: true, path: rel } : { present: false, pattern: label, reason: `predicted by the loader call for "${n}"; not on disk` });
      }
  }
  for (const rel of [
    'public/terrain/duluth-neighborhoods.json',
    'public/terrain/duluth-lines.json',
    'public/terrain/duluth-airports.json',
    'public/terrain/duluth-buildings.json',
    'public/terrain/duluth-buildings.bin',
  ]) {
    terrain.instances.push(present(rel) ? { present: true, path: rel } : { present: false, pattern: 'fixed name in its loader', reason: 'not on disk' });
  }
  families.push(terrain);

  const manifests = { family: 'raw-input manifests', pattern: 'data/raw/${source}-inputs.json', instances: [] };
  for (const s of ['neighborhoods', 'areas', 'lines', 'buildings', 'airports', 'canopy']) {
    const rel = `data/raw/${s}-inputs.json`;
    manifests.instances.push(
      present(rel) ? { present: true, path: rel } : { present: false, pattern: 'data/raw/${source}-inputs.json', reason: `${s} has a capture or bake script that names it; not on disk` },
    );
  }
  families.push(manifests);

  const fixDir = join(root, 'test', 'fixtures');
  const captureText = readFileSync(join(root, 'scripts', 'lib', 'fixtures-assemble.mjs'), 'utf8');
  resolver.used.add('scripts/lib/fixtures-assemble.mjs');
  const predicted = [...captureText.matchAll(/write\(\s*'([A-Za-z0-9-]+\.json)'/g)].map((m) => m[1]);
  const onDisk = readdirSync(fixDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const fixtures = { family: 'test fixtures written by capture-fixtures', pattern: 'test/fixtures/${feed}[-wind].json', instances: [] };
  for (const f of onDisk) fixtures.instances.push({ present: true, path: `test/fixtures/${f}` });
  for (const f of [...new Set(predicted)].sort())
    if (!onDisk.includes(f))
      fixtures.instances.push({ present: false, pattern: "write('<name>.json') in scripts/lib/fixtures-assemble.mjs", reason: `${f} is named by a literal write() call and is not on disk` });
  families.push(fixtures);

  const authored = { family: 'authored district definitions', pattern: 'data/authored/areas-v${n}.{json,geojson}', instances: [] };
  const buildText = readFileSync(join(root, 'scripts', 'build-neighborhoods.mjs'), 'utf8');
  const capText = readFileSync(join(root, 'scripts', 'capture-areas.mjs'), 'utf8');
  const bakeNames = /const AUTHORED_FILE = '([^']+)'/.exec(buildText)?.[1];
  const capNames = /const DISTRICT_FILE = '([^']+)'/.exec(capText)?.[1];
  for (const f of readdirSync(join(root, 'data', 'authored')).sort()) authored.instances.push({ present: true, path: `data/authored/${f}` });
  for (const [who, name] of [
    ['scripts/build-neighborhoods.mjs AUTHORED_FILE', bakeNames],
    ['scripts/capture-areas.mjs DISTRICT_FILE', capNames],
  ]) {
    if (name && !present(name)) authored.instances.push({ present: false, pattern: who, reason: `${name} is named by ${who} and is not on disk` });
  }
  authored.readBy = { 'scripts/build-neighborhoods.mjs': bakeNames ?? 'not found', 'scripts/capture-areas.mjs': capNames ?? 'not found' };
  families.push(authored);
  resolver.used.add('scripts/build-neighborhoods.mjs');
  resolver.used.add('scripts/capture-areas.mjs');

  const cache = { family: 'capture cache of the buildings capture', pattern: 'data/cache/buildings-overture.ndjson[.tmp]', instances: [] };
  // The query and its scratch file are the capture's own, in scripts/lib/buildings-capture.mjs (scripts/capture-buildings.mjs is a thin entry point to the updater).
  const capBuild = readFileSync(join(root, 'scripts', 'lib', 'buildings-capture.mjs'), 'utf8');
  resolver.used.add('scripts/lib/buildings-capture.mjs');
  const tmpRel = /export const BUILDINGS_TMP = '([^']+)'/.exec(capBuild)?.[1];
  if (!tmpRel?.endsWith('.tmp')) throw new Error('scripts/lib/buildings-capture.mjs no longer names BUILDINGS_TMP');
  const cacheRel = tmpRel.slice(0, -'.tmp'.length);
  for (const rel of [cacheRel, tmpRel]) {
    // data/cache/ is git-ignored: the file exists on a machine that ran the buildings capture and never in CI. The disk is
    // therefore NOT consulted here, or the manifest would differ between checkouts and the staleness gate would fail in CI.
    cache.instances.push({
      present: false,
      pattern: rel.endsWith('.tmp') ? 'BUILDINGS_TMP in scripts/lib/buildings-capture.mjs' : 'BUILDINGS_TMP without its .tmp in scripts/lib/buildings-capture.mjs',
      reason: rel.endsWith('.tmp')
        ? 'the scratch file DuckDB writes: the engine runner reads and removes it, and the updater pins its bytes as the cache file when the capture finishes, so it is absent after a clean run'
        : 'never committed (data/cache/ is git-ignored); whether it is on disk depends on the machine, so the manifest does not record it. Run the buildings capture to make it',
    });
  }
  families.push(cache);
  return families;
}

// ---- Sankey ----------------------------------------------------------------------------------------------------------------------
function sankeyPlan(links, nodes, splits) {
  const flow = links.filter((l) => !DUPLICATION.has(l.seam));
  const ids = [...new Set(flow.flatMap((l) => [l.source, l.target]))];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    note: 'Foreign-data seams only (1, 2, 3, 7, 8, 9). Seams 5 and 6 are duplications and live in the parity view. Every link is unobserved: width is the minimum-width epsilon, drawn hatched.',
    linkIds: flow.map((l) => l.id),
    nodeIds: ids.filter((i) => byId.has(i)),
    excludedLinkIds: links.filter((l) => DUPLICATION.has(l.seam)).map((l) => l.id),
    epsilonValue: 1,
    splitNodes: splits.length,
    splitFrom: splits,
  };
}

function layoutSankey(manifest, root) {
  const d3 = loadD3(root);
  const plan = manifest.sankey;
  const byId = new Map(manifest.nodes.map((n) => [n.id, n]));
  const W = 1700;
  const H = 1150;
  const nodes = plan.nodeIds.map((id) => ({ id }));
  const links = plan.linkIds.map((id) => {
    const l = manifest.links.find((x) => x.id === id);
    return { id, source: l.source, target: l.target, value: plan.epsilonValue, status: l.status, seam: l.seam };
  });
  for (const l of links) if (!(l.value > 0)) throw new Error(`link ${l.id} has no positive value`);
  const cycle = findCycle(plan.nodeIds, links);
  if (cycle) throw new Error(`the graph has a cycle: ${cycle.join(' -> ')}; split the node into a send and a receive node before layout`);
  const layout = d3
    .sankey()
    .nodeId((d) => d.id)
    .nodeAlign(d3.sankeyJustify)
    .nodeWidth(14)
    .nodePadding(14)
    .extent([
      [300, 14],
      [W - 300, H - 14],
    ])
    .iterations(48);
  const graph = layout({ nodes, links });
  const path = d3.sankeyLinkHorizontal();
  const r = (n) => Math.round(n * 100) / 100;
  return {
    W,
    H,
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      x0: r(n.x0),
      x1: r(n.x1),
      y0: r(n.y0),
      y1: r(n.y1),
      depth: n.depth,
      module: byId.get(n.id).module,
      kind: byId.get(n.id).kind,
      group: byId.get(n.id).group,
    })),
    links: graph.links.map((l) => ({ id: l.id, d: path(l).replace(/-?\d+\.\d+/g, (m) => String(r(Number(m)))), width: Math.max(r(l.width), 1.5), status: l.status, seam: l.seam })),
  };
}

// ---- HTML ------------------------------------------------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const statusLabel = (s) => s;

const CSS = `
:root{--bg:#fbfaf7;--fg:#1d2230;--muted:#5d6577;--line:#d8d4ca;--card:#ffffff;--gated:#1f7a4d;--derived:#16807f;--soft-gate:#d98a00;--input-only:#7a5bb5;--output-only:#9b4f96;--no-schema:#b8472f;--unknown-instrument:#6b6b6b;--gap:#c0262d;--not-applicable:#8a93a6}
@media (prefers-color-scheme:dark){:root{--bg:#14171f;--fg:#e6e8ee;--muted:#9aa3b5;--line:#2f3544;--card:#1b1f2a;--gated:#52c98a;--derived:#4fc3c2;--soft-gate:#ffb938;--input-only:#a58be0;--output-only:#d58bcf;--no-schema:#ff8566;--unknown-instrument:#a0a0a0;--gap:#ff6b72;--not-applicable:#7b8499}}
*{box-sizing:border-box}
body{margin:0;padding:24px 28px 60px;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
h1{font-size:1.5rem;margin:0 0 4px}h2{font-size:1.15rem;margin:34px 0 8px;border-bottom:1px solid var(--line);padding-bottom:4px}h3{font-size:1rem;margin:20px 0 6px}
p,li{max-width:92ch}.muted{color:var(--muted)}code{font:12.5px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace}
.lead{font-size:1.05rem;padding:12px 14px;border:1px solid var(--line);background:var(--card);border-radius:6px;max-width:none}
table{border-collapse:collapse;width:100%;font-size:13px;background:var(--card)}th,td{border:1px solid var(--line);padding:4px 7px;text-align:left;vertical-align:top}th{background:var(--bg)}
.chip{display:inline-block;margin:1px 3px 1px 0;padding:0 7px;border-radius:9px;border:1px solid currentColor;font-size:12px;white-space:nowrap}
.s-gated{color:var(--gated)}.s-derived{color:var(--derived)}.s-soft-gate{color:var(--soft-gate)}.s-input-only{color:var(--input-only)}.s-output-only{color:var(--output-only)}.s-no-schema{color:var(--no-schema)}.s-unknown-instrument{color:var(--unknown-instrument)}.s-gap{color:var(--gap)}.s-not-applicable{color:var(--not-applicable)}
svg{width:100%;height:auto;background:var(--card);border:1px solid var(--line);border-radius:6px}
svg text{fill:currentColor;font-size:12px;paint-order:stroke;stroke:var(--card);stroke-width:3px}
svg .node{fill:currentColor;opacity:.75}svg .node.man{opacity:1}
svg .lk{fill:none;stroke:currentColor;opacity:.55}svg .lk.hatch{opacity:.9}
.legend span{margin-right:14px;white-space:nowrap}.sw{display:inline-block;width:22px;height:8px;margin-right:5px;vertical-align:middle;background:currentColor}
.sw.soft{background:repeating-linear-gradient(45deg,currentColor 0 3px,transparent 3px 6px)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}.diff{background:color-mix(in srgb,var(--soft-gate) 22%,transparent)}
details{margin:6px 0}summary{cursor:pointer}.num{font-variant-numeric:tabular-nums}
`;

function chips(counts) {
  return Object.entries(counts)
    .map(([s, n]) => `<span class="chip s-${s}">${esc(statusLabel(s))} ${n}</span>`)
    .join('');
}
const cellFor = (items) => {
  const counts = {};
  for (const s of items) counts[s] = (counts[s] ?? 0) + 1;
  const ordered = Object.fromEntries(STATUSES.filter((s) => counts[s]).map((s) => [s, counts[s]]));
  return chips(ordered);
};

function renderHtml(manifest, root) {
  const lay = layoutSankey(manifest, root);
  const nodeById = new Map(NODES.map((n) => [n.id, n]));
  const lead = Object.entries(manifest.rollup.byStatus)
    .map(([s, n]) => `${s} ${n}`)
    .join(', ');
  const cov = manifest.coverage;
  const fmt = (g) => `${g.covered} of ${g.applicable}`;
  const kindTitle = (k) => `${k.split('-')[0]}. ${SEAM_TITLES[k]}`;

  // Sankey
  const svgLinks = lay.links
    .map(
      (l) =>
        `<path class="lk s-${l.status}" d="${l.d}" stroke-width="${l.width}"><title>${esc(l.id)} (${l.status})</title></path><path class="lk hatch s-${l.status}" d="${l.d}" stroke-width="${l.width}" stroke-dasharray="2 4"/>`,
    )
    .join('\n');
  const svgNodes = lay.nodes
    .map((n) => {
      const left = n.depth !== 0;
      const tx = left ? n.x1 + 6 : n.x0 - 6;
      const anchor = left ? 'start' : 'end';
      return `<g><rect class="node ${n.kind === 'manipulation' ? 'man' : ''}" x="${n.x0}" y="${n.y0}" width="${n.x1 - n.x0}" height="${Math.max(n.y1 - n.y0, 2)}"><title>${esc(n.module)} (${esc(n.group)})</title></rect><text x="${tx}" y="${(n.y0 + n.y1) / 2 + 4}" text-anchor="${anchor}">${esc(short(n.module, 46))}</text></g>`;
    })
    .join('\n');

  // matrix
  const groupsUsed = GROUPS.filter((g) => manifest.links.some((l) => nodeById.get(l.owner)?.group === g));
  const matrixRows = manifest.seams
    .map((s) => {
      if (s.disposition === 'not-applicable')
        return `<tr><th>${esc(kindTitle(s.seam))}</th><td colspan="${groupsUsed.length}"><span class="chip s-not-applicable">not-applicable</span> ${esc(s.reason)}</td></tr>`;
      const cells = groupsUsed.map((g) => `<td>${cellFor(manifest.links.filter((l) => l.seam === s.seam && nodeById.get(l.owner).group === g).map((l) => l.status))}</td>`).join('');
      return `<tr><th>${esc(kindTitle(s.seam))}<br><span class="muted">${esc(s.disposition)}, ${s.instanceCount} instances</span></th>${cells}</tr>`;
    })
    .join('\n');

  // parity
  const parity = manifest.seamRegister
    .filter((r) => r.parity)
    .map((r) => {
      const rows = r.parity.rows
        .map((x) => `<tr class="${x.drift ? 'diff' : ''}"><td><code>${esc(x.field)}</code></td><td>${esc(x.left)}</td><td>${esc(x.right)}</td><td>${x.drift ? 'differs' : 'same'}</td></tr>`)
        .join('');
      const copies = r.parity.copies
        ? `<p class="muted">Sites listed beside the right-hand side (${r.parity.copies.length}): ${r.parity.copies.map((c) => `<code>${esc(c)}</code>`).join(', ')}.</p>`
        : '';
      return `<h3>${esc(r.title)}</h3><p class="muted"><code>${esc(r.parity.left.citation)}</code> (${esc(r.parity.left.title)}) against <code>${esc(r.parity.right.citation)}</code> (${esc(r.parity.right.title)}). Emitter: ${esc(r.emitter_gate.status)}; consumer: ${esc(r.consumer_gate.status)}.</p>${copies}<table><tr><th>field</th><th>${esc(r.parity.left.title)}</th><th>${esc(r.parity.right.title)}</th><th>drift</th></tr>${rows}</table><p>${esc(r.consumer_gate.note)}</p>`;
    })
    .join('\n');

  // gap list
  const linkById = new Map(manifest.links.map((l) => [l.id, l]));
  const gapRows = manifest.rankedGaps
    .map((g) => {
      const l = linkById.get(g.linkId);
      return `<tr><td class="num">${g.rank}</td><td><code>${esc(g.linkId)}</code></td><td><span class="chip s-${l.status}">${esc(l.status)}</span></td><td><code>${esc(l.citation)}</code></td><td>${esc(g.rationale)}</td></tr>`;
    })
    .join('\n');
  const soft = manifest.links.filter((l) => l.status === 'soft-gate');
  const softRows = soft
    .map((l) => `<tr><td><code>${esc(l.id)}</code></td><td>${esc(l.schemaName)}</td><td><code>${esc(l.parseSite)}</code></td><td><code>${esc(l.failureBranch)}</code></td><td>${esc(l.note)}</td></tr>`)
    .join('\n');

  // register
  const regByKind = SEAM_KINDS.map((k) => {
    const mine = manifest.seamRegister.filter((r) => r.seam === k);
    if (mine.length === 0) {
      const s = manifest.seams.find((x) => x.seam === k);
      return `<h3>${esc(kindTitle(k))}</h3><p><span class="chip s-not-applicable">not-applicable</span> ${esc(s.reason)}</p><p class="muted">Searches run: ${s.searchesRun.map((q) => `<code>${esc(q)}</code>`).join('; ')} (0 matches).</p>`;
    }
    const rows = mine
      .map((r) => {
        const side = (g, which) =>
          `<span class="chip s-${g.status}">${esc(which)}: ${esc(g.state)} (${esc(g.status)})</span>${g.citation ? `<br><code>${esc(g.citation)}</code>` : ''}${g.parseSite ? `<br>parse <code>${esc(g.parseSite)}</code>` : ''}${g.failureBranch ? `<br>failure <code>${esc(g.failureBranch)}</code>` : ''}${g.ciBackstop ? `<br>CI backstop <code>${esc(g.ciBackstop)}</code>` : ''}`;
        const schema =
          manifest.links.filter((l) => r.links.includes(l.id) && l.schemaName).map((l) => l.schemaName)[0] ??
          manifest.links.filter((l) => r.links.includes(l.id) && l.schemaDeclaration).map((l) => `declared at ${l.schemaDeclaration}`)[0] ??
          'none';
        return `<tr><td><code>${esc(r.id)}</code><br>${esc(r.title)}</td><td>${esc(nodeById.get(r.emitter).module)}<br>&darr;<br>${esc(nodeById.get(r.consumer).module)}</td><td>${esc(schema)}</td><td>${side(r.emitter_gate, 'emitter')}<br>${esc(r.emitter_gate.note)}</td><td>${side(r.consumer_gate, 'consumer')}<br>${esc(r.consumer_gate.note)}</td><td>${esc(r.failure)}</td><td>${esc(r.lands)}</td></tr>`;
      })
      .join('\n');
    return `<h3>${esc(kindTitle(k))} <span class="muted">(${mine.length})</span></h3><table><tr><th>seam</th><th>emitter, consumer</th><th>schema</th><th>emitter gate</th><th>consumer gate</th><th>what a failure looks like</th><th>where the value lands</th></tr>${rows}</table>`;
  }).join('\n');

  // manipulations
  const manRows = manifest.nodes
    .filter((n) => n.kind === 'manipulation')
    .map((n) => {
      const sw = manifest.determinismSweep.nodes.find((x) => x.node === n.id);
      const counts =
        sw.patterns
          .filter((p) => p.matches > 0)
          .map((p) => `${p.construct} ${p.matches}`)
          .join(', ') || 'no hits';
      return `<tr><td><code>${esc(n.module)}</code><br><code>${esc(n.citation)}</code></td><td>${esc(n.inSchema)}</td><td>${esc(n.outSchema)}</td><td>${esc(n.effect)}${n.effectDeclared ? `<br><span class="muted">${esc(n.effectDeclared)}</span>` : ''}</td><td><span class="chip s-gap">unverified</span><br>${esc(n.replay.reason)}</td><td>${esc(counts)}${n.hazards.length ? `<br>${n.hazards.map((h) => `<code>${esc(h.construct)} ${esc(h.citation)}</code>${h.note ? ` ${esc(h.note)}` : ''}`).join('<br>')}` : ''}</td></tr>`;
    })
    .join('\n');
  const controlRows = manifest.determinismSweep.control.map((c) => `<tr><td><code>${esc(c.construct)}</code></td><td class="num">${c.matchesInFixture}</td></tr>`).join('');

  const famRows = manifest.templatedFamilies
    .map(
      (f) =>
        `<tr><td>${esc(f.family)}<br><code>${esc(f.pattern)}</code>${
          f.readBy
            ? `<br>read by: ${Object.entries(f.readBy)
                .map(([k, v]) => `<code>${esc(k)}</code> names <code>${esc(v)}</code>`)
                .join('; ')}`
            : ''
        }</td><td>${f.instances.map((i) => (i.present ? `<code>${esc(i.path)}</code>` : `<span class="chip s-gap">absent</span> ${esc(i.reason)} (<code>${esc(i.pattern)}</code>)`)).join('<br>')}</td></tr>`,
    )
    .join('\n');
  const nullRows = manifest.nullSearchCounts
    .map(
      (s) =>
        `<tr><td>${esc(s.seam)}</td><td><code>${esc(s.query)}</code></td><td class="num">${s.resultCount}</td><td>${esc(manifest.nullSearches.find((x) => x.query === s.query).wouldHaveMatched)}</td></tr>`,
    )
    .join('\n');
  const obsRows = manifest.observations.map((o) => `<li>${esc(o.text)} <code>${esc(o.citation)}</code></li>`).join('\n');
  const needs = manifest.needsFromOthers.map((n) => `<li>${esc(n)}</li>`).join('\n');
  const legend = STATUSES.filter((s) => manifest.links.some((l) => l.status === s))
    .map((s) => `<span class="s-${s}"><i class="sw"></i>${esc(s)}</span>`)
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Duluth temperature map: data-contract seams</title>
<style>${CSS}</style>
</head>
<body>
<h1>Data-contract seams of the Duluth temperature map</h1>
<p class="lead"><strong>${manifest.rollup.nonGatedNonDerived} of ${manifest.rollup.totalLinks} seam entries are not gated or derived: ${esc(lead)}.</strong> ${manifest.rollup.gated} are gated and ${manifest.rollup.derived} derived. Entries are one per producer per direction, so a covered-looking producer cannot hide an ungoverned output.</p>
<p class="muted">Describes <code>${esc(manifest.describes.commit)}</code>, surveyed ${esc(manifest.describes.date)}. ${esc(manifest.describes.workingTree)} Paths are repo-relative. Generated by <code>scripts/build-contract-seams.mjs</code> from <code>scripts/lib/contract-seams-register.mjs</code>; the same data is in <code>docs/contract-seams.json</code>. Source-set sha256 <code>${esc(manifest.sourceSet.hash)}</code> over ${manifest.sourceSet.fileCount} files.</p>


<p>Gates covered, of the gates that apply (an external emitter cannot be gated from here): consumer side ${fmt(cov.consumer_gate)} (plus ${cov.consumer_gate.softGate} soft-gates, which are not counted as covered); emitter side ${fmt(cov.emitter_gate)} (plus ${cov.emitter_gate.softGate} soft-gates). ${cov.instances} seam instances in all (${cov.foreignDataInstances} foreign-data seams, ${cov.duplicationInstances} duplication seams of which ${cov.duplicationDerived} derived).</p>
<p class="muted">${esc(manifest.gateRule)}</p>

<h2>Ranked gaps</h2>
<p class="muted">Worst first, weighted by where the value lands: a committed public file or a request list above a canvas mark above a console line. Observations below changed no status and no number here.</p>
<table><tr><th>rank</th><th>entry</th><th>status</th><th>cite</th><th>why it ranks here</th></tr>
${gapRows}
</table>

<h2>Soft-gates</h2>
<p class="muted">The parse runs; the failure branch counts, replaces with a default or only warns, and the flow carries on. None is counted as gated.</p>
<table><tr><th>entry</th><th>schema</th><th>parse call</th><th>swallowed-failure branch</th><th>note</th></tr>
${softRows}
</table>

<h2>Pipeline view (seams 1, 2, 3, 7, 8, 9)</h2>
<p class="muted">Flow runs left to right: services and the device, then the capture and bake scripts and the files they pin, then the page. Link colour is the gate status. No run counted items, so every link is drawn at the minimum width and hatched; no width is an estimate. ${manifest.sankey.linkIds.length} links, ${manifest.sankey.nodeIds.length} nodes, ${manifest.sankey.splitNodes} split node(s) (${manifest.sankey.splitFrom.length === 0 ? 'the graph has no cycle' : 'split to break a cycle: ' + manifest.sankey.splitFrom.join(', ')}). Dark squares are manipulation nodes (captures and bakes).</p>
<p class="legend">${legend}</p>
<svg viewBox="0 0 ${lay.W} ${lay.H}" role="img" aria-label="Sankey of data-contract seams">
${svgLinks}
${svgNodes}
</svg>

<h2>Coverage matrix</h2>
<p class="muted">Nine seam kinds against the module that owns the gate (the emitter for an output entry, the consumer for an input entry). Every non-gated status is named, not merged.</p>
<table><tr><th>seam kind</th>${groupsUsed.map((g) => `<th>${esc(g)}</th>`).join('')}</tr>
${matrixRows}
</table>

<h2>Parity view (duplication seams 5 and 6)</h2>
<p class="muted">Two declarations of one truth do not flow, so there is no volume here. Seam 6 has nothing to compare (no database).</p>
${parity}

<h2>Every seam, both directions</h2>
${regByKind}

<h2>Manipulation nodes (captures and bakes)</h2>
<p class="muted">No replay was run, so none is reported as reproducible. The replay record column says where the hashes are kept today.</p>
<table><tr><th>script</th><th>in schema</th><th>out schema</th><th>declared effect</th><th>replay</th><th>determinism sweep hits</th></tr>
${manRows}
</table>
<h3>Sweep control</h3>
<p class="muted">The same patterns run against a fixture holding one hazard of each kind (a non-zero count proves the pattern can see it). Concurrency is informational.</p>
<table><tr><th>pattern</th><th>matches in the fixture</th></tr>${controlRows}</table>

<h2>Templated and parameterized files</h2>
<table><tr><th>family</th><th>instances on disk, and any predicted but absent</th></tr>
${famRows}
</table>

<h2>Searches that returned nothing</h2>
<table><tr><th>seam</th><th>search</th><th>matches</th><th>would have matched</th></tr>
${nullRows}
</table>

<h2>Structural observations</h2>
<p class="muted">Observations only. They changed no entry's status and no coverage number.</p>
<ol>${obsRows}</ol>

<h2>Needs from others</h2>
<ul>${needs}</ul>
<p class="muted">Regenerate with <code>node scripts/build-contract-seams.mjs</code>. <code>node scripts/build-contract-seams.mjs --check</code> regenerates in memory and exits 1 when this file or the JSON differs.</p>
</body>
</html>
`;
}
