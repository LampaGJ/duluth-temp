/** Types for scripts/lib/fixtures.mjs, so the unit tests can import it. */
export const FIXTURE_NAMES: readonly string[];
/** Throws when the page could not read `value` as the fixture `name` (or when `name` has no schema); returns nothing on success. */
export function assertFixtureReadable(name: string, value: unknown): void;
/** Throws when the fixture manifest does not fit its schema. */
export function assertFixtureManifest(value: unknown): void;
export interface FixtureManifest {
  capturedOn: string;
  windCapturedOn: string;
  note: string;
  files: string[];
}
/** Parse the text of test/fixtures/manifest.json; throws when it is not JSON or does not fit. */
export function parseFixtureManifest(text: string): FixtureManifest;
