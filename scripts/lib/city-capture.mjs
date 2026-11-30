// The offline half of the three city portal capture scripts (scripts/capture-rental-licences.mjs, scripts/capture-inspections.mjs and
// scripts/capture-demolition-permits.mjs): `--verify-only` checks the cache file already on disk and pins it in the source's manifest. The fetching half is
// gone from these scripts: the sources are fetched through the data updater (issue #58), which owns the paging, the pacing and the retry rule of the portal
// (the `duluth-portal` host of scripts/lib/update/hosts.mjs, which carries scripts/lib/portal-retry.mjs); the parse, keep and serialise steps are
// `finishRentalLicences` (scripts/lib/rental-roster.mjs) and `finishCityRecords` (scripts/lib/city-records.mjs). This file makes no request and reads no clock:
// the date is the `--date` argument.
//
// The manifest `--verify-only` writes is still the OLD per-capture form (`duluth-rental-licences-inputs`, ...) with provenance `pinned-existing`, as the
// scripts wrote it. It never replaces a manifest already in the updater's form: that run stops with exit 1 and writes nothing, with or without `--update`.
// A manifest on disk in the old form is read for the "same bytes?" check (scripts/lib/property-manifests.mjs).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITY_SOURCES, cityRequestText, keepRecord, parseCityFile, recordCounts, uniqueCaseIds } from './city-records.mjs';
import { USER_AGENT, captureArgs, sha256 } from './capture.mjs';
import { serialiseInputsManifest } from './inputs-manifest.mjs';
import { readPropertyPin } from './property-manifests.mjs';
import { ROSTER_BASE_URL, ROSTER_REQUEST_TEXT, isRental, parseRosterFile, uniqueCaseIds as rosterUniqueCaseIds } from './rental-roster.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const LICENCE = 'not stated by the portal; public records of the city';

/**
 * What `--verify-only` needs to know of each of the three sources, by registry key: where the cache file and the manifest are, the old manifest form, the
 * credit and licence text the manifest records, how to parse the cache file, which records belong in it, and the manifest to write.
 */
export const VERIFY_SPECS = {
  'rental-licences-city': {
    cacheRel: 'data/cache/rental-licences.json',
    manifestRel: 'data/raw/rental-licences-inputs.json',
    format: 'duluth-rental-licences-inputs',
    credit: 'City of Duluth, MN (licence portal, rental licences)',
    licence: LICENCE,
    label: 'rental licence',
    what: 'the roster',
    parse: (raw) => parseRosterFile(raw),
    keep: (rec) => isRental(rec),
    unique: (rows) => rosterUniqueCaseIds(rows),
    notKept: (count, rel) => `${count} records in ${rel} are not rental licences`,
    manifest: ({ provenance, date, rows, bytes, sha, spec }) => ({
      format: spec.format,
      version: 1,
      source: 'City of Duluth licence portal (Tyler EnerGov self service): rental licences',
      baseUrl: ROSTER_BASE_URL,
      provenance,
      request: ROSTER_REQUEST_TEXT,
      userAgent: USER_AGENT,
      capturedOn: date,
      file: spec.cacheRel,
      committed: false,
      rows: rows.length,
      uniqueCaseIds: rosterUniqueCaseIds(rows),
      bytes: bytes.length,
      sha256: sha,
      credit: spec.credit,
      licence: spec.licence,
    }),
  },
  'inspections-city': citySpec('inspections', {
    cacheRel: 'data/cache/inspections.json',
    manifestRel: 'data/raw/inspections-inputs.json',
    format: 'duluth-inspections-inputs',
    sourceText: 'City of Duluth licence and permit portal (Tyler EnerGov self service): code and life-safety inspections',
    credit: 'City of Duluth, MN (licence and permit portal, inspections)',
  }),
  'demolition-permits-city': citySpec('permits', {
    cacheRel: 'data/cache/demolition-permits.json',
    manifestRel: 'data/raw/demolition-permits-inputs.json',
    format: 'duluth-demolition-permits-inputs',
    sourceText: 'City of Duluth licence and permit portal (Tyler EnerGov self service): wrecking and demolition permits',
    credit: 'City of Duluth, MN (licence and permit portal, wrecking and demolition permits)',
  }),
};

/** The verify specification of an inspection or permit source (`citySource`: the key of CITY_SOURCES). */
function citySpec(citySource, { cacheRel, manifestRel, format, sourceText, credit }) {
  const city = CITY_SOURCES[citySource];
  return {
    cacheRel,
    manifestRel,
    format,
    credit,
    licence: LICENCE,
    label: city.label,
    what: 'the records',
    parse: (raw) => parseCityFile(citySource, raw),
    keep: (rec) => keepRecord(citySource, rec),
    unique: (rows) => uniqueCaseIds(rows),
    notKept: (count, rel) => `${count} records in ${rel} are not of a kept ${city.label} type`,
    manifest: ({ provenance, date, rows, bytes, sha, spec }) => ({
      format: spec.format,
      version: 1,
      source: sourceText,
      baseUrl: ROSTER_BASE_URL,
      provenance,
      request: cityRequestText(citySource),
      keywords: city.keywords,
      userAgent: USER_AGENT,
      capturedOn: date,
      file: spec.cacheRel,
      committed: false,
      rows: rows.length,
      uniqueCaseIds: uniqueCaseIds(rows),
      types: recordCounts(rows),
      bytes: bytes.length,
      sha256: sha,
      credit: spec.credit,
      licence: spec.licence,
    }),
  };
}

/**
 * `--verify-only` of one source, offline: parse the cache file under `root` with the source's schema, check that every record is of a kept type with a unique
 * CaseId, and pin it in the manifest (provenance `pinned-existing`). If the bytes differ from the pinned manifest the run stops, writing nothing, unless
 * `update`. Returns the exit code: 0, or 1 for everything the old scripts stopped on. `log` and `error` receive the lines the scripts printed.
 */
export function verifyCachedRecords({ root = REPO_ROOT, date, update, spec, log = console.log, error = console.error }) {
  const cachePath = join(root, spec.cacheRel);
  const manifestPath = join(root, spec.manifestRel);
  try {
    if (!existsSync(cachePath)) throw new Error(`${spec.cacheRel} is missing; nothing to verify`);
    const bytes = readFileSync(cachePath);
    const rows = spec.parse(JSON.parse(bytes.toString('utf8')));
    const notKept = rows.filter((r) => !spec.keep(r)).length;
    if (notKept > 0) throw new Error(`STOP: ${spec.notKept(notKept, spec.cacheRel)}`);
    if (spec.unique(rows) !== rows.length) throw new Error(`STOP: ${spec.cacheRel} holds ${rows.length} records but ${spec.unique(rows)} unique CaseIds`);
    log(`verified ${rows.length} ${spec.label} records in ${spec.cacheRel} (unique CaseIds ${spec.unique(rows)})`);
    const sha = sha256(bytes);
    log(`${rows.length} ${spec.label} records, ${bytes.length} bytes, sha256 ${sha}`);
    if (existsSync(manifestPath)) {
      const key = Object.keys(VERIFY_SPECS).find((k) => VERIFY_SPECS[k] === spec);
      const committed = readPropertyPin(readFileSync(manifestPath, 'utf8'), key, { what: spec.manifestRel });
      // `--verify-only` writes the OLD form, so it must never replace the updater's manifest (not even with --update): that would undo the migration of this source.
      if (committed.form === 'updater')
        throw new Error(
          `STOP: ${spec.manifestRel} is the manifest the updater wrote, and --verify-only writes the old form. Nothing was written. To re-pin this source run: node scripts/update.mjs --date ${date} --only ${key} --force`,
        );
      if (committed.sha256 !== sha && !update)
        throw new Error(
          `STOP: ${spec.what} now ${spec.what === 'the roster' ? 'has' : 'have'} different bytes than ${spec.manifestRel} records (committed sha256 ${committed.sha256}, new ${sha}). Nothing was written. Pass --update to re-pin.`,
        );
    }
    const text = serialiseInputsManifest(spec.manifest({ provenance: 'pinned-existing', date, rows, bytes, sha, spec }), spec.manifestRel);
    mkdirSync(join(root, 'data', 'raw'), { recursive: true });
    writeFileSync(manifestPath, text);
    log(`wrote ${spec.manifestRel}`);
    return 0;
  } catch (err) {
    error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

/** The body of a capture script's `--verify-only`: read `--date` and `--update` from `argv` (exit 2 with `usage` when the date is missing), then verify `key`. */
export function verifyPortalCache(key, argv, usage) {
  const { date, update } = captureArgs(argv, usage);
  const spec = VERIFY_SPECS[key];
  if (spec === undefined) throw new Error(`${key} is not a portal source`);
  return verifyCachedRecords({ date, update, spec });
}
