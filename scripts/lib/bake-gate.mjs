// The two ends of the bake boundary, written once so the seven bakes do not each invent a message.
//   input  : `parseTerrainSidecar` reads an elevation sidecar (public/terrain/duluth.json, duluth-outer.json) with the page's own schema;
//   output : `assertPageCanRead` parses the text a bake is about to write with the page's own schema for that file, and throws before
//            anything is written when the page could not read it. The defect then stops the code that made it, not the page that loads it.
// The schemas come from src/ through scripts/lib/page-schemas.mjs; nothing here declares a shape of its own except the one the page does not
// carry (the sha256 of the elevation PNG, which the bakes check and the page ignores). Nothing here returns an empty value for a body it
// did not understand: every failure throws, and says which top-level keys arrived.
import { z } from 'zod';

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, { error: 'a sha256 is 64 lowercase hex digits' });

const observedKeys = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? `[${Object.keys(value).join(', ')}]` : Array.isArray(value) ? 'an array' : typeof value);

function readJson(text, what) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what} is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
}

/**
 * Parse the text of a baked file the bake is ABOUT TO WRITE with the page's schema. Returns nothing on success: the bake writes its own bytes,
 * never the parsed value (the page schemas drop unknown keys, and the committed file keeps them). Throws, naming `what` and the keys that
 * arrived, when the page could not read the file.
 */
export function assertPageCanRead(schema, text, what) {
  const value = readJson(text, `STOP: ${what} was not written: the text the bake produced`);
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`STOP: ${what} was not written: the page could not read it (observed top-level keys: ${observedKeys(value)}):\n${z.prettifyError(parsed.error)}`);
  }
}

/**
 * Parse an elevation sidecar the bake READS with the page's terrain schema (`TerrainJsonSchema`, or `OuterTerrainJsonSchema` for the outer
 * pair). The page schema drops the PNG's hash, which the bakes check, so it is parsed beside it and returned with it.
 */
export function parseTerrainSidecar(schema, text, what) {
  const value = readJson(text, what);
  const parsed = schema.safeParse(value);
  const sha = z.object({ outputSha256: Sha256 }).safeParse(value);
  if (!parsed.success || !sha.success) {
    const issues = [parsed.success ? null : z.prettifyError(parsed.error), sha.success ? null : z.prettifyError(sha.error)].filter((s) => s !== null);
    throw new Error(`${what} does not fit the page's terrain schema (observed top-level keys: ${observedKeys(value)}):\n${issues.join('\n')}`);
  }
  return { ...parsed.data, outputSha256: sha.data.outputSha256 };
}
