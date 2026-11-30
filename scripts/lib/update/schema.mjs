// @pocTriage: not a throwaway. The strict shape of the data updater's source registry (issue #58, item source-registry): every source, every host.
// Pure: no clock, no network, no file access. `registry.mjs` parses its own data with `RegistrySchema` at load, so a registry that drifts from this
// shape stops the first script that imports it.
import { z } from 'zod';

/** The kinds of fetch the updater knows. The spec's eight, plus three this project's real sources need (see `KIND_NOTES`). */
export const SOURCE_KINDS = Object.freeze(['document', 'paged', 'counted-paged', 'keyword-fanout', 'overpass', 'tiles', 'engine-query', 'browser-live', 'chained', 'derived', 'authored']);

/** Why each kind beyond the spec's eight exists. */
export const KIND_NOTES = Object.freeze({
  chained: 'the council liquor list: the address of the second and third request is read from the answer to the first (the newest renewal resolution, then its workbook)',
  derived: 'an index block whose data this project bakes from other sources (property table, paper lanes): no request, rebuilt by its bake',
  authored: 'an index block whose data a person or a model wrote under data/authored/: no request, never edited, a change is a new version file',
});

/** The cadence classes, lightest schedule first. */
export const CADENCE_CLASSES = Object.freeze(['now', 'hourly', 'daily', 'weekly', 'quarterly', 'manual']);

const Text = z.string().min(1);
const Path = z.string().regex(/^(?:data|public|src|scripts|test|docs)\/[^\s]+$/, { error: 'a repository path, relative to the root' });
const Url = z.string().regex(/^(?:https|s3):\/\/[^\s]+$/, { error: 'an https (or s3) address' });
const Pairs = z.array(z.tuple([Text, z.string()]));
const Method = z.enum(['GET', 'POST']);

/**
 * One host the updater talks to: courtesy rules declared once and shared by every source on it.
 *
 * @displayName Updater host declaration
 * @strategicPurpose Courtesy to publishers is a rule: one place says how fast, how often and with which headers this project may ask a host, so no source can be faster than its host allows.
 * @tacticalObjective Declares the base address, the minimum interval between requests, the per-run budget and its unit, the statuses that stop at once, the statuses asked again and how, the headers every request carries, and the concurrency.
 */
export const HostSchema = z.strictObject({
  baseUrl: Url,
  minIntervalMs: z.int().nonnegative(),
  budgetPerRun: z.int().positive(),
  budgetUnit: z.enum(['requests', 'points']),
  stopStatuses: z.array(z.int().min(100).max(599)).min(1),
  /** `any-failure`: the scripts on this host ask any failed request once more (a timeout, a 5xx, an error body); a list: only these statuses. */
  transientStatuses: z.union([z.literal('any-failure'), z.array(z.int().min(100).max(599))]),
  retry: z.strictObject({ attempts: z.int().min(1).max(3), waitMs: z.int().nonnegative() }),
  headers: z.record(z.string(), z.string()),
  concurrency: z.int().min(1),
  note: z.string().nullable(),
});

const ArcgisQuery = z.strictObject({
  name: Text,
  url: Url,
  params: Pairs,
  /** `search-params`: `URLSearchParams` encoding, as `capture-parcels.mjs` and `capture-tax-forfeit.mjs` send; `raw`: `k=v` joined with `&`, the values written already encoded. */
  encoding: z.enum(['search-params', 'raw']),
  /** `offset`: ArcGIS resultOffset paging; `next-link`: follow the answer's `pagination.next`; `none`: one request. */
  paging: z.enum(['offset', 'next-link', 'none']),
  /** Where the two paging parameters go in the parameter list (null: at the end). */
  pagingAt: z.int().nonnegative().nullable(),
});

const DocumentRequest = z.strictObject({
  kind: z.literal('document'),
  requests: z.array(z.strictObject({ method: Method, url: Url, body: z.string().nullable() })),
});

const PagedRequest = z.strictObject({
  kind: z.literal('paged'),
  pageSize: z.int().positive(),
  maxPages: z.int().positive(),
  /** When a query is finished: `short-page` (an empty page, or fewer than asked and no exceededTransferLimit), `no-transfer-limit` (the page does not say exceededTransferLimit). */
  stopRule: z.enum(['short-page', 'no-transfer-limit']),
  queries: z.array(ArcgisQuery).min(1),
});

const CountedPagedRequest = z.strictObject({
  kind: z.literal('counted-paged'),
  /** `arcgis-ids`: an ids-only query, then offset pages checked id by id; `arcgis-count`: a count-only query, then offset pages; `arcgis-id-ranges`: an ids-only query, then one request per range of ids (a layer without pagination); `portal`: the city portal's criteria, then numbered search pages. */
  mode: z.enum(['arcgis-ids', 'arcgis-count', 'arcgis-id-ranges', 'portal']),
  url: Url,
  params: Pairs,
  countParams: Pairs,
  encoding: z.enum(['search-params', 'raw']),
  idField: Text,
  pageSize: z.int().positive(),
  maxPages: z.int().positive(),
  /** Portal mode: the paths of the two calls and the lib function that builds the search body. */
  portal: z.strictObject({ criteriaPath: Text, searchPath: Text, body: z.enum(['rental-roster']), keep: z.enum(['rental']) }).nullable(),
});

const KeywordFanoutRequest = z.strictObject({
  kind: z.literal('keyword-fanout'),
  url: Url,
  criteriaPath: Text,
  searchPath: Text,
  /** The key of `CITY_SOURCES` in scripts/lib/city-records.mjs: its body builder, sort key and keep rule. */
  citySource: z.enum(['inspections', 'permits']),
  filterModule: z.int().positive(),
  keywords: z.array(Text).min(1),
  pageSize: z.int().positive(),
  maxPagesPerKeyword: z.int().positive(),
});

const OverpassRequest = z.strictObject({
  kind: z.literal('overpass'),
  servers: z.array(Url).min(1),
  query: Text,
  /** Where the query text lives today: a literal in the capture script, a lib builder, or built from an authored file. */
  queryFrom: z.enum(['script', 'lib', 'authored']),
  timeoutMs: z.int().positive(),
  /** When true the engine asks the next server once a server's own tries failed (never after a refusal or a bot check); absent: the first server only. */
  rotate: z.boolean().optional(),
});

const TilesRequest = z.strictObject({
  kind: z.literal('tiles'),
  urlTemplate: Text,
  tileSize: z.int().positive(),
  crops: z.array(z.strictObject({ name: Text, zoom: z.int().min(0).max(20), originPx: z.strictObject({ x: z.int(), y: z.int() }), width: z.int().positive(), height: z.int().positive() })).min(1),
});

const EngineRequest = z.strictObject({
  kind: z.literal('engine-query'),
  engine: z.enum(['duckdb', 'pdal']),
  text: Text,
  /** The file the engine writes its answer to, relative to the repository root (a scratch name): the runner reads it as the batch body and removes it. null: the answer is the engine's standard output. */
  output: Path.nullable().default(null),
});

const BrowserLiveRequest = z.strictObject({
  kind: z.literal('browser-live'),
  /** Fixed addresses, in the order the page asks them. Empty when the address is built per station or per grid. */
  urls: z.array(Url),
  /** The address pattern, for the documentation and the generated browser module. */
  urlPattern: Text,
  /** Parameters every address carries (the grids: what is asked besides the coordinates). */
  params: Pairs,
  /** One request per inventory station (`nws`), or one request naming every inventory station (`iem`). */
  perStation: z.enum(['nws', 'iem']).nullable(),
  /** Grid points per request (Open-Meteo counts one per point), or null. */
  points: z.int().positive().nullable(),
  /** How often an open, visible page asks; null when it asks on demand (a click). */
  everyMs: z.int().positive().nullable(),
  timeoutMs: z.int().positive(),
  /** Statuses besides 200 the page reads as an answer, not a failure (NWS: 404, no data for the station; CO-OPS: 400, an error envelope). The engine stages them like a 200. */
  acceptStatuses: z.array(z.int().min(100).max(599)).default([]),
});

const ChainedRequest = z.strictObject({
  kind: z.literal('chained'),
  chain: z.enum(['legistar-liquor']),
  firstUrl: Url,
  lastUrl: Url,
  maxTried: z.int().positive(),
  listLimit: z.int().positive(),
});

const DerivedRequest = z.strictObject({ kind: z.literal('derived'), from: z.array(Text).min(1) });
const AuthoredRequest = z.strictObject({ kind: z.literal('authored'), file: Path });

const Request = z.discriminatedUnion('kind', [
  DocumentRequest,
  PagedRequest,
  CountedPagedRequest,
  KeywordFanoutRequest,
  OverpassRequest,
  TilesRequest,
  EngineRequest,
  BrowserLiveRequest,
  ChainedRequest,
  DerivedRequest,
  AuthoredRequest,
]);

const Freshness = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('days'), value: z.int().nonnegative() }),
  z.strictObject({ unit: z.literal('minutes'), value: z.int().nonnegative() }),
  z.strictObject({ unit: z.literal('manual') }),
]);

/**
 * How the assembler (./assemble.mjs) turns a source's staged answers into the pinned file. Declared only for a source the updater fetches itself.
 * - `records`: where the records are: `features` (each page's `features`, a feature's `attributes` or `properties`; an id-list or count answer is
 *   skipped), `portal` (the portal's `Result.EntityResults`, de-duplicated and kept by the plan's `keptRecords`), `overpass-elements`, `json-array`
 *   (the last answer is a JSON array), `tiles` (one record per staged tile: its label, byte count and sha256).
 * - `schema`: the strict Zod schema each raw record (a whole feature, a portal record, an element) must fit, by export name and file; null for tiles.
 * - `fields`: the fields kept, in this order (null: every field as returned). `sortBy`: the code-unit (or numeric) sort keys, in order.
 * - `shape`: `array` (one JSON array), `groups` (an object of arrays, one per paged query name), `ndjson` (one record per line), `store` (a source whose
 *   pinned form is a folder of files: with `records` `tiles`, each staged tile body becomes `<output folder>/<z>/<x>/<y>.png` after its size is checked, and
 *   the manifest (format `duluth-tile-store-inputs`) lists every tile's z/x/y, bytes and sha256; the source's one output is the folder).
 */
const Assembly = z.strictObject({
  records: z.enum(['features', 'portal', 'overpass-elements', 'json-array', 'tiles']),
  schema: z.strictObject({ name: Text, path: Path }).nullable(),
  fields: z.array(Text).nullable(),
  sortBy: z.array(Text),
  shape: z.enum(['array', 'groups', 'ndjson', 'store']),
  /**
   * `finish` (optional): the export `name` of `path`, a pure function `(answers: string[], { source, date, bodies }) => { text, records }` (`bodies`: the staged bytes of each answer, for a binary one) that turns the staged
   * answers' texts (every request of the plan, in order) into the pinned file's text and its record count. It owns the strict parse, the reduction
   * and the formatting, so a source whose pinned file keeps its capture's own shape (a FeatureCollection in server order, a header line and one
   * record per line) is written by the capture's own functions, and the bytes are the capture's. The plan, its completeness rule, the manifest and
   * the atomic pin stay the assembler's; `records`, `fields`, `sortBy` and `shape` are not read for such a source. `schema` then names the file
   * whose hash the manifest records (the file that holds `finish`).
   * A source with several outputs (the lines and the census places: one answer per file) returns the first output's text as `text` and the others as
   * `files: [{ path, text }]`, one per further output, in the registry's order; the manifest records the first output as `file` and the others as
   * `alsoPinned`, and all of them are pinned together or not at all.
   */
  finish: z.strictObject({ name: Text, path: Path }).nullable().default(null),
});

/**
 * The degraded-feed guard of a source (./hooks.mjs): a new capture that loses more than `maxLossShare` of a collection's keyed records, empties a
 * collection, or empties a group that had records, is refused. `collections` name where the records are in the pinned JSON (`path`, a top-level key,
 * or `$` for a pinned array or ndjson file)
 * and how each is keyed (`key`: fields joined) and grouped (`groupBy`, printed with `groupLabel`).
 */
const Guard = z.strictObject({
  maxLossShare: z.number().min(0).max(1),
  noun: Text,
  collections: z.array(z.strictObject({ name: Text, path: Text, key: z.array(Text).min(1), groupBy: Text.nullable(), groupLabel: Text.nullable() })).min(1),
});

/**
 * What the bulk-route probe found for one source and what was decided. The probe asks, before any capture is written, whether the publisher serves the
 * data in fewer, larger requests (a bulk file, a larger page, a query by state instead of by network). `found` is the route in one sentence ("none" when
 * there is none); `reason` is why it is or is not used. `adopted`: the source's request uses the route (a test checks that it really does);
 * `not-adopted`: a route exists and the request does not use it; `none-found`: the probe looked and there is none; `not-probed`: the probe did not query this
 * source (derived, authored, manual, or read from the registry only), and `probedOn` is then the day the registry was read.
 */
const BulkRoute = z.strictObject({
  probedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'a day, YYYY-MM-DD' }),
  found: Text,
  decision: z.enum(['adopted', 'not-adopted', 'none-found', 'not-probed']),
  reason: Text,
});

/**
 * One data source: everything the updater, the tests and the index need to know about it, declared once.
 *
 * @displayName Updater source declaration
 * @strategicPurpose A source's address, fields, cadence, pacing and terms used to be spread over a script, a manifest, a workflow and three documents; one strict declaration per source stops them drifting apart.
 * @tacticalObjective Declares the key, publisher, kind, cadence class, freshness interval, hosts, budget, request parameters, the response schemas by name and path, the fields kept, the outputs and whether each is committed or a cache, the manifest and its form, the capture script, the bakes and page files that read it, terms and credit.
 */
export const SourceSchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: Text,
  publisher: Text,
  kind: z.enum(SOURCE_KINDS),
  cadence: z.enum(CADENCE_CLASSES),
  freshness: Freshness,
  /** Host names in the registry's `hosts` table; every request of the source goes to one of them. */
  hosts: z.array(Text),
  /** Requests (or, on Open-Meteo, points) one full fetch of this source may use. */
  budget: z.int().nonnegative(),
  request: Request,
  /** The strict schemas that parse what this source answers or what its pinned file holds, by declaration name and file (referenced, never copied). */
  schemas: z.array(z.strictObject({ name: Text, path: Path })),
  fieldsKept: z.array(Text),
  outputs: z.array(z.strictObject({ path: Path, store: z.enum(['committed', 'cache']) })),
  manifest: z.strictObject({ path: Path, form: z.string().nullable() }).nullable(),
  /** The script that captures it today (null for the browser feeds, derived and authored data). */
  capture: Path.nullable(),
  /** Bake scripts that read its output. */
  bakes: z.array(Path),
  /** Other code that reads it (the page's fetcher, a check script). */
  readBy: z.array(Path),
  /** The source whose single request also returns this one (the Overpass ways answer carries the streams): this entry makes no request of its own. */
  fetchedWith: z.string().nullable(),
  /** The key of this source in REFRESH_SOURCES (scripts/lib/cache-policy.mjs), or null. */
  refreshKey: z.string().nullable(),
  terms: Text,
  credit: Text,
  note: z.string().nullable(),
  /** The result of the bulk-route probe for this source (see `BulkRoute`); required, so a new source cannot be written before the probe is run. */
  bulkRoute: BulkRoute,
  /** True once the source is fetched through the fetch engine (scripts/update.mjs); false: the updater delegates to `capture` as a child process. */
  viaUpdater: z.boolean().default(false),
  /** The assembly rule; required for a source with `viaUpdater` true. */
  assembly: Assembly.nullable().default(null),
  /** The degraded-feed guard, or null. */
  guard: Guard.nullable().default(null),
  /** The change hook by reference: the export `name` of `path`, which `runBy` (a bake) calls today. The updater reports it; it does not call it. */
  changeHook: z.strictObject({ path: Path, name: Text, runBy: Path }).nullable().default(null),
  /**
   * A source a routine refresh must never run (scripts/update.mjs refuses it unless `--only <key> --force` names it): why not, the exact command a
   * maintainer runs by hand, and what they check afterwards. Only a `manual` cadence source carries one; null for every other source.
   */
  manual: z.strictObject({ reason: Text, command: Text, check: Text }).nullable().default(null),
  /**
   * A source on hold for a decision of the maintainer: no run fetches it, however it is selected or forced (`--only` naming it is refused, exit 2), and it never
   * makes a run fail. `reason` says why. Lifting the hold is an edit of this entry (remove the field).
   */
  hold: z.strictObject({ reason: Text }).nullable().default(null),
});

/**
 * The whole registry: the hosts table and the sources, cross-checked.
 *
 * @displayName Updater source registry
 * @strategicPurpose One declaration of every source and host is what the request planner, the freshness policy and the dependency graph read, so a source cannot be fetched, scheduled or baked by rules that disagree.
 * @tacticalObjective Holds `hosts` (name to host declaration) and `sources` (in index order); refuses a duplicate key, a request whose kind differs from its source's kind, an unknown host name, and a `fetchedWith` that names no source.
 */
export const RegistrySchema = z
  .strictObject({
    hosts: z.record(z.string().regex(/^[a-z0-9-]+$/), HostSchema),
    sources: z.array(SourceSchema).min(1),
  })
  .superRefine((reg, ctx) => {
    const keys = new Set();
    for (const [i, s] of reg.sources.entries()) {
      if (keys.has(s.key)) ctx.addIssue({ code: 'custom', path: ['sources', i, 'key'], message: `the key ${s.key} is declared twice` });
      keys.add(s.key);
      if (s.request.kind !== s.kind) ctx.addIssue({ code: 'custom', path: ['sources', i, 'request', 'kind'], message: `${s.key}: the request is ${s.request.kind}, the source is ${s.kind}` });
      for (const h of s.hosts) if (!(h in reg.hosts)) ctx.addIssue({ code: 'custom', path: ['sources', i, 'hosts'], message: `${s.key}: no host named ${h}` });
      if (s.viaUpdater && (s.assembly === null || s.manifest === null || s.outputs.length < 1 || (s.outputs.length > 1 && s.assembly.finish === null)))
        ctx.addIssue({
          code: 'custom',
          path: ['sources', i, 'viaUpdater'],
          message: `${s.key}: a source the updater fetches needs an assembly rule, a manifest and one output (several outputs only with a finish function that returns the further files)`,
        });
      if (s.manual !== null && s.cadence !== 'manual')
        ctx.addIssue({ code: 'custom', path: ['sources', i, 'manual'], message: `${s.key}: only a source with the manual cadence carries a manual run` });
    }
    for (const [i, s] of reg.sources.entries())
      if (s.fetchedWith !== null && !keys.has(s.fetchedWith)) ctx.addIssue({ code: 'custom', path: ['sources', i, 'fetchedWith'], message: `${s.key}: no source named ${s.fetchedWith}` });
  });

/** Parse a registry value; throws with every problem named. */
export function parseRegistry(value) {
  const parsed = RegistrySchema.safeParse(value);
  if (!parsed.success) throw new Error(`the source registry does not fit its schema:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
