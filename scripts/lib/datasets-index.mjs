// @pocTriage: not a throwaway. The renderer of docs/datasets.md (issue #58, item datasets-index-from-registry): the index the Duluth data agent reads first is
// generated from the source registry, the hosts table, the committed capture manifests and the dependency graph, plus the hand-written notes beside the
// registry (scripts/lib/update/registry-notes.mjs) and the hand-written frame (scripts/lib/datasets-index.template.md).
//
// THE SPLIT, per label of a block (fifteen labels, always in this order):
//   GENERATED from the registry, the hosts, the manifests and the graph (the head of the line):
//     Key, Publisher, Source, Access, Count, Fields kept, Freshness, Terms, In this repo.
//     Where a head is not the whole line, the notes' `additions` text for that label follows it, verbatim from the old hand-written index: facts the registry
//     cannot say (a count made from a git-ignored cache, a helper library, a test file). A head that is empty (a live feed has no manifest) leaves the line
//     to its addition alone.
//   HAND-WRITTEN, kept as prose in the notes file, never touched here:
//     What it is for here, Unit of record, Field notes, Join keys, Coverage, Limits.
//     (`Unit of record` is a sixth hand label: the registry does not hold it, so it cannot be generated.)
//   The front matter, TL;DR, "How to read this index", the join map, the group headings, "Not available or not used" and the closing table of raw files and
//   seams stay hand-written in the template (the closing table could be generated only with the seam nodes of docs/contract-seams.json; it is checked against the
//   registry by test/datasets-index.test.ts instead).
//
// PURE. No clock, no network and no random source. Every file is read through the injected `readText(path)` (a repository path, relative to the root; null when
// absent); the CLI's reader refuses a git-ignored path, so the index is the same on every checkout, and a clean one in particular. Dates are added by calendar
// arithmetic on the manifest's own date.

/** The fifteen labels of a block, in order. */
export const BLOCK_LABELS = Object.freeze([
  'Key',
  'What it is for here',
  'Publisher',
  'Source',
  'Access',
  'Unit of record',
  'Count',
  'Fields kept',
  'Field notes',
  'Join keys',
  'Coverage',
  'Freshness',
  'Terms',
  'In this repo',
  'Limits',
]);

/** The hand-written labels and the note field of the notes file that holds each. */
export const HAND_LABELS = Object.freeze({
  'What it is for here': 'whatItIsFor',
  'Unit of record': 'unitOfRecord',
  'Field notes': 'fieldNotes',
  'Join keys': 'joinKeys',
  Coverage: 'coverage',
  Limits: 'limits',
});

/** The generated labels and the key of the `additions` object that holds the verbatim hand-written remainder of each. */
export const GENERATED_LABELS = Object.freeze({
  Publisher: 'publisher',
  Source: 'source',
  Access: 'access',
  Count: 'count',
  'Fields kept': 'fieldsKept',
  Freshness: 'freshness',
  Terms: 'terms',
  'In this repo': 'inThisRepo',
});

/** The marker line of the template that the blocks of a range of registry keys replace: `<!-- datasets-index:blocks from=<key> to=<key> -->`. */
export const MARKER = /^<!-- datasets-index:blocks from=([a-z0-9-]+) to=([a-z0-9-]+) -->$/;

/** Group a number's digits in threes with a comma (the index's own style; no locale call, so no locale dependence). */
export function num(n) {
  const s = String(Math.trunc(Math.abs(n)));
  return (n < 0 ? '-' : '') + s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** `YYYY-MM-DD` plus `days` days, by calendar arithmetic in UTC. */
export function addDays(date, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (m === null) throw new Error(`not a YYYY-MM-DD date: ${date}`);
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return t.toISOString().slice(0, 10);
}

const code = (s) => `\`${s}\``;
const list = (items) => items.map(code).join(', ');
const upper = (s) => (s.length === 0 ? s : s[0].toUpperCase() + s.slice(1));
const unique = (items) => [...new Set(items)];
const withoutQuery = (url) => url.split('?')[0];
const seconds = (ms) => `${ms % 1000 === 0 ? ms / 1000 : (ms / 1000).toFixed(1)} s`;

/** The service address of a source as its registry request holds it: no query string, no `/query` operation, in request order, without repeats. */
export function serviceAddresses(source) {
  const r = source.request;
  const raw = (() => {
    switch (r.kind) {
      case 'document':
        return r.requests.map((q) => q.url);
      case 'paged':
        return r.queries.map((q) => q.url);
      case 'counted-paged':
      case 'keyword-fanout':
        return [r.url];
      case 'overpass':
        return r.servers;
      case 'tiles':
        return [r.urlTemplate];
      case 'browser-live':
        return [r.urlPattern];
      case 'chained':
        return [r.firstUrl, r.lastUrl];
      case 'authored':
        return [r.file];
      default:
        return [];
    }
  })();
  return unique(raw.map((u) => (source.request.kind === 'browser-live' ? u : withoutQuery(u).replace(/\/query$/, ''))));
}

/** What the committed manifest of a source says about its capture: `{ capturedOn, records, bytes, sha256, recordWord }`, or null when no manifest is readable. */
export function readCapture(source, readText) {
  if (source.manifest === null) return null;
  const text = readText(source.manifest.path);
  if (text === null) return null;
  const m = JSON.parse(text);
  const first = source.outputs[0]?.path ?? null;
  switch (m.format) {
    case 'duluth-updater-inputs':
      return { capturedOn: m.capturedOn, records: m.records, bytes: m.bytes, sha256: m.sha256, recordWord: 'records' };
    case 'duluth-tile-store-inputs':
      return { capturedOn: m.capturedOn, records: m.tiles.length, bytes: m.bytes, sha256: m.sha256, recordWord: 'tiles' };
    case 'duluth-ways-inputs':
    case 'duluth-areas-inputs': {
      const f = m.files.find((x) => x.file === first);
      if (f === undefined) return { capturedOn: m.capturedOn, records: null, bytes: null, sha256: null, recordWord: 'records' };
      return { capturedOn: m.capturedOn, records: f.features ?? null, bytes: f.bytes ?? null, sha256: f.sha256 ?? null, recordWord: 'features' };
    }
    default:
      if (typeof m.totalPointsRead === 'number') return { capturedOn: m.capturedOn, records: m.totalPointsRead, bytes: null, sha256: null, recordWord: 'points', chunks: m.chunkCount };
      return { capturedOn: m.capturedOn ?? null, records: null, bytes: null, sha256: null, recordWord: 'records' };
  }
}

/** True when `path` is under a git-ignored entry of `.gitignore` (an exact path, or a folder entry ending in a slash). Comment and blank lines are skipped. */
export function ignoredBy(gitignoreText) {
  const entries = gitignoreText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
  return (path) => entries.some((e) => (e.endsWith('/') ? path.startsWith(e) : path === e));
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The generated heads. Each returns the text a label starts with ('' when the registry and manifests have nothing to say).
// ---------------------------------------------------------------------------------------------------------------------------------------------------------

function publisherHead(source) {
  if (source.request.kind === 'derived') return `${source.publisher} (inputs: ${list(source.request.from)})`;
  return source.publisher;
}

/** The service addresses as one list: addresses that differ only in a trailing layer number are one service with its layers (`root`, layers 2, 6 and 9). */
function sourceHead(source) {
  const addresses = serviceAddresses(source);
  if (addresses.length === 0) return '';
  const groups = [];
  for (const a of addresses) {
    const m = /^(.*\/(?:MapServer|FeatureServer))\/(\d+)$/.exec(a);
    if (m === null) {
      groups.push({ root: a, layers: [] });
      continue;
    }
    const g = groups.find((x) => x.root === m[1]);
    if (g) g.layers.push(m[2]);
    else groups.push({ root: m[1], layers: [m[2]] });
  }
  // A browser feed's address pattern can elide a parameter (`current=...`); the registry's own parameter pairs say it in full.
  const unsaid = source.request.kind === 'browser-live' ? source.request.params.filter(([k, v]) => !source.request.urlPattern.includes(`${k}=${v}`)) : [];
  const params = unsaid.length > 0 ? `, with ${unsaid.map(([k, v]) => code(`${k}=${v}`)).join(', ')}` : '';
  return groups
    .map((g) => {
      if (g.layers.length === 0) return code(g.root);
      if (g.layers.length === 1) return code(`${g.root}/${g.layers[0]}`);
      const layers = g.layers.length === 1 ? `layer ${g.layers[0]}` : `layers ${g.layers.slice(0, -1).join(', ')} and ${g.layers[g.layers.length - 1]}`;
      return `${code(g.root)}, ${layers}`;
    })
    .join(' and ')
    .concat(params);
}

function accessHead(source, registry) {
  const r = source.request;
  if (r.kind === 'derived' || r.kind === 'authored') return '';
  const parts = [];
  const mode = 'mode' in r ? ` (${r.mode})` : '';
  parts.push(`Kind ${code(r.kind)}${mode}`);
  if (r.kind === 'browser-live') {
    parts.push(
      r.everyMs === null
        ? 'asked on demand (a click)'
        : `asked every ${r.everyMs % 3_600_000 === 0 ? `${r.everyMs / 3_600_000} hour${r.everyMs === 3_600_000 ? '' : 's'}` : `${r.everyMs / 60_000} minutes`}`,
    );
    parts.push(`${r.timeoutMs / 1000} s timeout`);
    if (r.points !== null) parts.push(`${num(r.points)} grid point${r.points === 1 ? '' : 's'} per request`);
  } else {
    if ('pageSize' in r) parts.push(`page size ${num(r.pageSize)}`);
    for (const h of source.hosts) {
      const host = registry.hosts[h];
      const pace = host.minIntervalMs === 0 ? 'no pause between requests' : `at least ${seconds(host.minIntervalMs)} between requests`;
      const retry = host.retry.attempts > 1 ? `, a failed request asked once more after ${seconds(host.retry.waitMs)}` : ', a failed request not repeated';
      parts.push(`host ${code(h)}: ${host.concurrency === 1 ? 'one request at a time' : `${host.concurrency} at a time`}, ${pace}${retry}, stops at once on ${host.stopStatuses.join(' or ')}`);
    }
    if (source.budget > 0) parts.push(`at most ${num(source.budget)} ${source.hosts.length > 0 ? registry.hosts[source.hosts[0]].budgetUnit : 'requests'} in a full run`);
  }
  parts.push('no key or account');
  return `${parts.join('; ')}`;
}

function countHead(source, capture, inventory) {
  if (source.fetchedWith !== null) return '';
  if (capture !== null && capture.records !== null) {
    if (capture.recordWord === 'points') return `${num(capture.records)} points read in ${num(capture.chunks)} chunks, captured ${capture.capturedOn} (${code(source.manifest.path)})`;
    const word = capture.records === 1 ? capture.recordWord.replace(/s$/, '') : capture.recordWord;
    return `${num(capture.records)} ${word} captured ${capture.capturedOn} (${code(source.manifest.path)})`;
  }
  if (source.key === 'weather-nws' || source.key === 'weather-iem') {
    const rows = inventory[source.key === 'weather-nws' ? 'nws' : 'iem'];
    return `${num(rows.length)} stations in the committed inventory (captured ${inventory.capturedOn}; ${code('src/data/inventory.json')})`;
  }
  if (source.key === 'station-inventory') return `${num(inventory.nws.length)} NWS stations and ${num(inventory.iem.length)} IEM stations, captured ${inventory.capturedOn}`;
  const r = source.request;
  if (r.kind === 'browser-live' && r.points !== null) return `${num(r.points)} point${r.points === 1 ? '' : 's'} per request (${code('points')} of the registry entry)`;
  return '';
}

function fieldsHead(source) {
  if (source.fieldsKept.length === 0) return '';
  // An entry with a space is a description (`records as returned`), not a field name.
  return source.fieldsKept.map((f) => (/\s/.test(f) ? f : code(f))).join(', ');
}

function freshnessHead(source, capture) {
  const f = source.freshness;
  const cadence = source.cadence;
  if (f.unit === 'minutes') {
    const every = source.request.kind === 'browser-live' ? source.request.everyMs : null;
    if (every === null) return `Live, at click time (cadence ${code(cadence)})`;
    return `Live, every ${every % 3_600_000 === 0 ? (every === 3_600_000 ? 'hour' : `${every / 3_600_000} hours`) : `${every / 60_000} minutes`} (cadence ${code(cadence)})`;
  }
  const captured = capture?.capturedOn ?? null;
  if (f.unit === 'days') {
    if (captured === null) return `Declared interval ${f.value} days (cadence ${code(cadence)})`;
    return `Captured ${captured}. Declared interval ${f.value} days (cadence ${code(cadence)}), due again after ${addDays(captured, f.value)}`;
  }
  // manual
  const why = source.kind === 'derived' ? 'no request, rebuilt by its bake' : source.kind === 'authored' ? 'authored once and never edited' : 'a routine run never fetches it';
  return `${captured === null ? '' : `Captured ${captured}. `}Cadence ${code(cadence)}: ${why}`;
}

function termsHead(source) {
  return `${upper(source.terms)}; credit "${source.credit}"`;
}

function inThisRepoHead(source, capture, ctx) {
  const parts = [];
  const npm = source.capture === null ? null : Object.entries(ctx.scripts).find(([name, cmd]) => name.startsWith('capture:') && cmd === `node ${source.capture}`);
  if (source.capture !== null) parts.push(`Capture ${code(source.capture)}${npm ? ` (${code(`npm run ${npm[0]}`)})` : ''}`);
  if (source.viaUpdater) parts.push(`fetched through the updater (${code(`node scripts/update.mjs --only ${source.key}`)})`);
  source.outputs.forEach((o, i) => {
    const where = o.store === 'cache' ? 'git-ignored cache' : 'committed';
    const facts = i === 0 && capture !== null && capture.bytes !== null ? `, ${num(capture.bytes)} bytes, sha256 ${code(capture.sha256)}` : '';
    const verb = source.kind === 'derived' ? 'baked' : source.kind === 'authored' ? 'authored' : 'pinned';
    parts.push(`${verb} ${code(o.path)} (${where}${facts})`);
  });
  if (source.manifest !== null && source.manifest.path !== source.outputs[0]?.path) parts.push(`manifest ${code(source.manifest.path)}`);
  const bakes = source.bakes;
  if (bakes.length > 0) parts.push(`bake ${list(bakes)}`);
  const baked = unique(bakes.flatMap((b) => ctx.graph.bakes[b]?.outputs ?? [])).filter((p) => !source.outputs.some((o) => o.path === p) && !p.startsWith('data/') && !p.startsWith('docs/'));
  if (baked.length > 0) parts.push(`baked ${baked.map((p) => `${code(p)}${ctx.ignored(p) ? ' (git-ignored)' : ''}`).join(', ')}`);
  if (source.readBy.length > 0) parts.push(`read by ${list(source.readBy)}`);
  return parts.join('; ');
}

/**
 * The heads of one source's generated labels: `{ Publisher, Source, Access, Count, 'Fields kept', Freshness, Terms, 'In this repo' }`, each a string.
 * `ctx`: `{ registry, readText, inventory, graph, scripts, ignored }`.
 */
export function generatedHeads(source, ctx) {
  const capture = readCapture(source, ctx.readText);
  return {
    Publisher: publisherHead(source),
    Source: sourceHead(source),
    Access: accessHead(source, ctx.registry),
    Count: countHead(source, capture, ctx.inventory),
    'Fields kept': fieldsHead(source),
    Freshness: freshnessHead(source, capture),
    Terms: termsHead(source),
    'In this repo': inThisRepoHead(source, capture, ctx),
  };
}

/** One generated line: the head, then the addition (which carries its own first separator) or a full stop. An empty head leaves the addition alone. */
export function joinLine(head, addition) {
  if (head === '') {
    if (addition === undefined || addition === '') throw new Error('a label with no generated head needs an addition in the notes');
    return addition;
  }
  return head + (addition === undefined || addition === '' ? '.' : addition);
}

/** The lines of one block, `## <title>`, a blank line and the fifteen labelled lines. */
export function renderBlock(source, ctx) {
  const note = ctx.notes[source.key];
  if (note === undefined) throw new Error(`the notes file has no entry for ${source.key}`);
  const heads = generatedHeads(source, ctx);
  const lines = [`## ${note.heading ?? source.title}`, ''];
  for (const label of BLOCK_LABELS) {
    let value;
    if (label === 'Key') value = source.key;
    else if (label in HAND_LABELS) value = note[HAND_LABELS[label]];
    else value = joinLine(heads[label], note.additions?.[GENERATED_LABELS[label]]);
    lines.push(`- **${label}:** ${value}`);
  }
  return lines.join('\n');
}

/** The whole index: the template with each marker line replaced by the blocks of its range of registry keys, and `{{blockCount}}` by the number of blocks. */
export function renderDatasetsIndex({ registry, notes, template, readText, inventory, graph, scripts, ignored }) {
  const ctx = { registry, notes, readText, inventory, graph, scripts, ignored };
  const keys = registry.sources.map((s) => s.key);
  const used = new Set();
  const out = template.split('\n').map((line) => {
    const m = MARKER.exec(line);
    if (m === null) return line;
    const from = keys.indexOf(m[1]);
    const to = keys.indexOf(m[2]);
    if (from < 0 || to < from) throw new Error(`the marker ${line} names no range of registry keys in order`);
    const slice = registry.sources.slice(from, to + 1);
    for (const s of slice) {
      if (used.has(s.key)) throw new Error(`${s.key} is in two marker ranges of the template`);
      used.add(s.key);
    }
    return slice.map((s) => renderBlock(s, ctx)).join('\n\n');
  });
  const missing = keys.filter((k) => !used.has(k));
  if (missing.length > 0) throw new Error(`no marker range of the template covers: ${missing.join(', ')}`);
  return out.join('\n').replaceAll('{{blockCount}}', String(registry.sources.length));
}
