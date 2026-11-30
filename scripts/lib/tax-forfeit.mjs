// The county's tax records for Duluth lots, as the St. Louis County "Parcels" layer (layer 7 of the Open_Data MapServer) answers them: the two queries, the strict
// feature schemas and the cache file's form. Shared by scripts/capture-tax-forfeit.mjs and the tests. No clock, no Math.random, no I/O.
//
// Two small queries, each paged by OBJECTID with the layer's own paging (2,000 a page), no geometry, and only the fields named here:
//   forfeited  the lots whose Ownership is Tax Forfeit (PRCL_NBR, Ownership)
//   tax        the lots marked delinquent (DELINQUENT = Y) or with a projected forfeiture year (PRJ_FORF_YR) (PRCL_NBR, DELINQUENT, PRJ_FORF_YR)
// Duluth lot numbers start with 010-. The layer's own field list was read first (its description lists these four fields).
import { z } from 'zod';

export const FORFEIT_LAYER_URL = 'https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Open_Data/MapServer/7';
export const FORFEIT_PAGE_SIZE = 2000;

export const FORFEIT_WHERE = "Ownership='Tax Forfeit' AND PRCL_NBR like '010-%'";
export const FORFEIT_FIELDS = ['PRCL_NBR', 'Ownership'];
export const TAX_WHERE = "PRCL_NBR like '010-%' AND (DELINQUENT='Y' OR PRJ_FORF_YR IS NOT NULL)";
export const TAX_FIELDS = ['PRCL_NBR', 'DELINQUENT', 'PRJ_FORF_YR'];

const query = (where, fields, offset) => ({
  where,
  outFields: fields.join(','),
  returnGeometry: 'false',
  orderByFields: 'OBJECTID',
  resultOffset: String(offset),
  resultRecordCount: String(FORFEIT_PAGE_SIZE),
  f: 'json',
});

/** The query parameters of one page of the forfeited lots (offset: the records to skip). */
export const forfeitQuery = (offset) => query(FORFEIT_WHERE, FORFEIT_FIELDS, offset);
/** The query parameters of one page of the delinquent or projected-forfeiture lots. */
export const taxQuery = (offset) => query(TAX_WHERE, TAX_FIELDS, offset);

const PinText = z.string().regex(/^\d{3}-/, { error: 'a lot number starts with the three-digit tax district' });

/**
 * A forfeit feature as the service returns it: strict on both levels, so an attribute nobody asked for fails the capture.
 *
 * @displayName County tax forfeit lot
 * @strategicPurpose A lot the county lists as tax forfeit land is marked county-held on the map, so the record must carry a real lot number and that ownership and nothing else.
 * @tacticalObjective One feature with the attributes `PRCL_NBR` (a lot number starting with the three-digit tax district) and `Ownership` (the text `Tax Forfeit`).
 */
export const ForfeitFeatureSchema = z.strictObject({ attributes: z.strictObject({ PRCL_NBR: PinText, Ownership: z.literal('Tax Forfeit') }) });
/**
 * A tax feature: the delinquent flag (null when the county has none) and the projected forfeiture year (null when none).
 *
 * @displayName County tax mark on a lot
 * @strategicPurpose The delinquent and projected-forfeiture flags of a lot come from this record, and an attribute nobody asked for must fail the capture.
 * @tacticalObjective One feature with `PRCL_NBR` (lot number), `DELINQUENT` (text or null) and `PRJ_FORF_YR` (integer year or null), each as the service returned it.
 */
export const TaxFeatureSchema = z.strictObject({ attributes: z.strictObject({ PRCL_NBR: PinText, DELINQUENT: z.string().nullable(), PRJ_FORF_YR: z.int().nullable() }) });

/**
 * One answer of the layer's query operation: the features, and whether more follow. The envelope's other keys (field lists, aliases) are not kept.
 *
 * @displayName County tax layer answer page
 * @strategicPurpose The capture pages through the layer until the service stops saying more follow, so the envelope's list and its transfer-limit flag must be read, not assumed.
 * @tacticalObjective Checks that `features` is an array and reads the optional `exceededTransferLimit` flag; the features are checked one by one with their own schemas.
 */
export const FeaturePageSchema = z.looseObject({ features: z.array(z.unknown()), exceededTransferLimit: z.boolean().optional() });

/**
 * The cache file data/cache/tax-forfeit.json: `{ forfeited: [{ PRCL_NBR, Ownership }], tax: [{ PRCL_NBR, DELINQUENT, PRJ_FORF_YR }] }`, each in OBJECTID
 * order, each record as the service returned it.
 *
 * @displayName County tax records cache file
 * @strategicPurpose The bake reads the county's tax records from one pinned file, and a file that does not fit must stop the bake instead of leaving every lot unmarked.
 * @tacticalObjective Holds two lists in service order: the forfeited lots (`PRCL_NBR`, `Ownership`) and the delinquent or projected-forfeiture lots (`PRCL_NBR`, `DELINQUENT`, `PRJ_FORF_YR`).
 */
export const TaxForfeitFileSchema = z.strictObject({ forfeited: z.array(ForfeitFeatureSchema.shape.attributes), tax: z.array(TaxFeatureSchema.shape.attributes) });

/** Parse the cache file's JSON. Returns `{ forfeited: [{ pin }], tax: [attributes as returned] }`; throws when a record does not fit. */
export function parseTaxForfeitFile(raw) {
  const parsed = TaxForfeitFileSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`the tax record file does not fit its schema:\n${z.prettifyError(parsed.error)}`);
  return { forfeited: parsed.data.forfeited.map((a) => ({ pin: a.PRCL_NBR })), tax: parsed.data.tax };
}

// ---- the capture's pure steps (scripts/capture-tax-forfeit.mjs, now a wrapper over the updater; `finishTaxForfeit` is the registry's assembly) ----

/** Fewer forfeited lots than this means the query lost its filter or the service changed: nothing is pinned. */
export const MIN_FORFEITED = 500;

/**
 * One answer page of one query: parsed as a feature page, each feature with that query's strict schema. Returns the attributes in the order served,
 * the number of features, and whether the service says more follow. An error body, a missing features list and a feature that does not fit all throw
 * with `label` (the query and the page) in the message.
 */
export function parseTaxPage(text, schema, label) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`${label}: the answer is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  if (raw !== null && typeof raw === 'object' && raw.error) throw new Error(`${label}: the service answered with an error: ${JSON.stringify(raw.error).slice(0, 200)}`);
  const page = FeaturePageSchema.safeParse(raw);
  if (!page.success) throw new Error(`${label} is not a feature page:\n${z.prettifyError(page.error)}`);
  const attributes = [];
  for (const [i, f] of page.data.features.entries()) {
    const parsed = schema.safeParse(f);
    if (!parsed.success) throw new Error(`${label} feature ${i + 1} does not fit its strict schema:\n${z.prettifyError(parsed.error)}`);
    attributes.push(parsed.data.attributes);
  }
  return { attributes, count: page.data.features.length, more: page.data.exceededTransferLimit === true };
}

/** The cache file's text: one compact JSON object `{ forfeited, tax }`, each list in service order, checked against its schema before it is returned. */
export function serialiseTaxForfeit({ forfeited, tax }) {
  const body = JSON.stringify({ forfeited, tax });
  parseTaxForfeitFile(JSON.parse(body));
  return body;
}

const QUERY_SCHEMAS = { forfeited: ForfeitFeatureSchema, tax: TaxFeatureSchema };

/**
 * The finish function of the registry source `tax-forfeit-county` with its floor of forfeited lots: it takes the answers of the plan in order (the
 * forfeited pages, then the tax pages), cuts them into the two queries by the same short-page rule the plan walks, parses every feature with its strict
 * schema and writes the file the capture script wrote. `minForfeited` is a parameter so a test with a small recording can lower the floor.
 */
export function makeFinishTaxForfeit({ minForfeited }) {
  return (answers, { source }) => {
    const { queries, pageSize } = source.request;
    const groups = {};
    let at = 0;
    for (const q of queries) {
      const schema = QUERY_SCHEMAS[q.name];
      if (schema === undefined) throw new Error(`${source.key} has a query named ${q.name}, which this finish function does not know (${Object.keys(QUERY_SCHEMAS).join(', ')})`);
      groups[q.name] = [];
      for (let page = 1; ; page++) {
        const text = answers[at++];
        if (text === undefined) throw new Error(`${q.name} page ${page} is missing from the answers`);
        const read = parseTaxPage(text, schema, `${q.name} page ${page}`);
        groups[q.name].push(...read.attributes);
        if (read.count === 0 || (read.count < pageSize && !read.more)) break;
      }
    }
    if (at !== answers.length) throw new Error(`${answers.length - at} answers are left over after the last page of the last query`);
    const { forfeited, tax } = groups;
    if (forfeited.length < minForfeited) throw new Error(`only ${forfeited.length} tax forfeit lots came back; expected at least ${minForfeited}`);
    return { text: serialiseTaxForfeit({ forfeited, tax }), records: forfeited.length + tax.length };
  };
}

/** The registry's `finish` for `tax-forfeit-county`. */
export const finishTaxForfeit = makeFinishTaxForfeit({ minForfeited: MIN_FORFEITED });

/** The county writes 3000 on one lot as a placeholder: a projected year is read only between these years, else it counts as none. */
const PROJECTED_YEAR_RANGE = [2000, 2100];
const projectedYear = (y) => (y !== null && y >= PROJECTED_YEAR_RANGE[0] && y <= PROJECTED_YEAR_RANGE[1] ? y : 0);

/** The tax list as the status rule takes it: `{ pin, delinquent, projectedYear }` (0 when the county has no projected year, or a placeholder such as 3000). */
export const taxRecords = (parsed) => parsed.tax.map((a) => ({ pin: a.PRCL_NBR, delinquent: a.DELINQUENT === 'Y', projectedYear: projectedYear(a.PRJ_FORF_YR) }));
