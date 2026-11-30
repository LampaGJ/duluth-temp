import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { InputsManifestSchema, parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';

// Issue #55: the county lot records and the city rental roster are a local CACHE of public sources, not part of the repository. Two checks keep
// it that way: the derived files that carry names are git-ignored, and the manifests that ARE committed hold no personal free text.

const root = join(__dirname, '..');
const textOf = (rel: string) => readFileSync(join(root, rel), 'utf8');

/** The ignore rules of the repository's .gitignore: one rule per non-comment line. Plain paths and `dir/` rules are enough here. */
const ignoreRules = textOf('.gitignore')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l !== '' && !l.startsWith('#'));
/** True when a rule names the file, or names a directory that holds it. A pattern with a wildcard or a negation would need a real matcher: none is allowed for these paths. */
const ignored = (path: string) => ignoreRules.some((rule) => rule === path || (rule.endsWith('/') && path.startsWith(rule)));

describe('the derived property files that carry names are git-ignored', () => {
  const NAME_BEARING = ['public/property/parcels.json', 'public/property/parcels-table.json', 'public/property/building-parcels.bin'];
  it.each(NAME_BEARING)('%s', (file) => {
    expect(ignored(file)).toBe(true);
  });

  it('does not ignore the whole folder, so the line and way files stay trackable', () => {
    const trackable = ['ways.json', 'trails.json', 'streams.json', 'parks.json', 'paper-lanes.json'].map((f) => `public/property/${f}`);
    expect(trackable.filter(ignored)).toEqual([]);
    expect(ignoreRules.filter((r) => /^\/?public\/(property\/?\*?)?$/.test(r))).toEqual([]);
  });

  it('keeps the raw captures in the ignored cache folder', () => {
    expect(ignored('data/cache/parcels-stlouis.ndjson')).toBe(true);
    expect(ignored('data/cache/rental-licences.json')).toBe(true);
  });

  it('says in a comment that these files are a cache rebuilt by npm run refresh:property', () => {
    const lines = textOf('.gitignore').split('\n');
    const at = lines.findIndex((l) => l.trim() === 'public/property/parcels.json');
    const comment = lines
      .slice(Math.max(0, at - 4), at)
      .filter((l) => l.startsWith('#'))
      .join(' ');
    expect(comment).toContain('npm run refresh:property');
  });
});

/** A plain probe of the kind a person's record holds. A schema field is free text when it takes this string as it stands. */
const PROBE = 'Jane Q. Public, 123 Main St, Duluth MN 55802';

type AnySchema = { def: { type: string; innerType?: AnySchema; element?: AnySchema }; shape?: Record<string, AnySchema>; safeParse(v: unknown): { success: boolean } };

/** The dotted names of every free-text field a schema declares: strings (and lists of strings) with no URL, date, pattern or enum shape. */
function freeTextFields(schema: AnySchema, prefix = ''): string[] {
  const t = schema.def.type;
  if (t === 'optional' && schema.def.innerType) return freeTextFields(schema.def.innerType, prefix);
  if (t === 'array' && schema.def.element) return freeTextFields(schema.def.element, prefix);
  if (t === 'object' && schema.shape) return Object.entries(schema.shape).flatMap(([k, v]) => freeTextFields(v, prefix === '' ? k : `${prefix}.${k}`));
  return t === 'string' && schema.safeParse(PROBE).success ? [prefix] : [];
}

const optionFor = (format: string) => {
  const option = (InputsManifestSchema as unknown as { options: (AnySchema & { shape: { format: { value: string } } })[] }).options.find((o) => o.shape.format.value === format);
  if (!option) throw new Error(`no manifest schema for ${format}`);
  return option;
};

/**
 * The only free-text fields the two committed manifests may declare. Each describes the publisher, the request or the data layer, never a party to
 * a record: `source`/`credit`/`licence` name the publisher, `query`/`outFields`/`request` are the request as sent, `userAgent` is the fixed client
 * string. A new free-text field fails this test until someone decides it holds no name, address or value.
 */
const ALLOWED_FREE_TEXT = ['credit', 'licence', 'outFields', 'query', 'request', 'source', 'userAgent'];

describe('the two property manifests hold no personal free text', () => {
  // Both manifests are the updater's form since their real runs of 2026-11-30.
  const cases = [
    ['data/raw/parcels-inputs.json', 'duluth-updater-inputs'],
    ['data/raw/rental-licences-inputs.json', 'duluth-updater-inputs'],
  ] as const;
  // Every form a property source manifest may have, for the schema-level check (the old lot form stays readable).
  const formats = ['duluth-parcels-inputs', 'duluth-updater-inputs', 'duluth-rental-licences-inputs'] as const;

  it.each(cases)('%s parses with its strict schema and is marked as an uncommitted cache', (file, format) => {
    const manifest = parseInputsManifest(textOf(file), file, format) as unknown as { committed?: boolean; file: string };
    // The old form says `committed: false`; the updater form has no such field, so the pinned file's folder must be ignored instead.
    if (format === 'duluth-updater-inputs') expect(ignored(manifest.file)).toBe(true);
    else expect(manifest.committed).toBe(false);
    expect(manifest.file.startsWith('data/cache/')).toBe(true);
  });

  it.each(cases)('the %s schema is strict, so an extra field fails the parse', (file, format) => {
    const extra = { ...JSON.parse(textOf(file)), ownerName: 'Jane Q. Public' };
    expect(() => parseInputsManifest(JSON.stringify(extra), file, format)).toThrow();
  });

  it.each(formats)('the %s schema declares no free-text field beyond the allowed list', (format) => {
    const fields = freeTextFields(optionFor(format));
    expect(fields.filter((f) => !ALLOWED_FREE_TEXT.includes(f))).toEqual([]);
    // The probe must find something, or the check proves nothing (a zero from a broken instrument).
    expect(fields).toContain('credit');
    if (format !== 'duluth-updater-inputs') expect(fields).toContain(format === 'duluth-parcels-inputs' ? 'query' : 'request');
  });
});
