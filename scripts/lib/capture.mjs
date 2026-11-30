// Shared by the fetch engine (the User-Agent), scripts/lib/city-capture.mjs (the arguments) and the capture tests. No capture script fetches through it any more: every source is fetched by the updater.
// Nothing here reads the clock; the capture date is the `--date` argument.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

/** Sent with every request; carries no personal details. */
export const USER_AGENT = 'duluth-temp-map/0.1 (static demo)';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** `--date YYYY-MM-DD` (required) and `--update`. Exits 2 with the usage line when the date is missing or malformed. */
export function captureArgs(argv, usage) {
  const at = argv.indexOf('--date');
  const date = at >= 0 ? argv[at + 1] : undefined;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    console.error(usage);
    process.exit(2);
  }
  return { date, update: argv.includes('--update') };
}

/** GET (or POST with a form body) and return the raw bytes. Throws on a non-2xx answer. */
export async function fetchBytes(url, { method = 'GET', body, timeoutMs = 90000 } = {}) {
  const headers = { 'User-Agent': USER_AGENT };
  if (body !== undefined) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Compare fetched bytes with the committed file. Returns `{ state: 'new' | 'same' | 'differs', committedSha256 }`.
 * The caller stops, before writing anything, when any file `differs` and `--update` was not passed.
 */
export function comparePinned(path, bytes) {
  if (!existsSync(path)) return { state: 'new', committedSha256: null };
  const committed = readFileSync(path);
  return { state: committed.equals(bytes) ? 'same' : 'differs', committedSha256: sha256(committed) };
}
