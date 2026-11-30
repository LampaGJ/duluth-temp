// @pocTriage: not a throwaway. The query engine runners of the data updater (issue #58, item migrate-heavy-sources): the one function the engine calls for an
// `engine-query` request (./engine.mjs `runEngine`). It runs the engine as a child process and returns the answer as bytes; the engine stages those bytes as one
// batch and journals their hash. Everything that touches a process or a file is passed in (`exec`, `readFile`, `removeFile`), so a test needs neither DuckDB nor
// a disk; `nodeEngineRunner` below is the real wiring scripts/update.mjs uses. No clock, no network of its own (DuckDB does its own reads from the public bucket).
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

/** The largest standard output or error text read back from the child process. */
const MAX_BUFFER = 64 * 1024 * 1024;

/**
 * `({ engine, text, output }) => Promise<{ body: Uint8Array }>`. Only DuckDB has a command here. With `output` (a file the SQL writes, relative to `root`) the
 * answer is that file's bytes; without it, the engine's standard output. A file left by an earlier failed run is removed first, and the file is removed again
 * after a failure and after it is read, so no partial output survives and none is ever mistaken for a whole one. Throws, naming what the engine said.
 */
export function createEngineRunner({ root, exec, readFile, removeFile }) {
  return async ({ engine, text, output }) => {
    if (engine !== 'duckdb') throw new Error(`no runner for the ${engine} engine here`);
    if (output !== null) removeFile(output);
    let stdout;
    try {
      ({ stdout } = await exec('duckdb', ['-c', text], { cwd: root, maxBuffer: MAX_BUFFER }));
    } catch (err) {
      if (output !== null) removeFile(output);
      const said = String(err?.stderr ?? '').trim() || (err instanceof Error ? err.message : String(err));
      throw new Error(`duckdb failed: ${said}`);
    }
    if (output === null) return { body: new TextEncoder().encode(String(stdout)) };
    const body = readFile(output);
    removeFile(output);
    if (body === null) throw new Error(`duckdb wrote no output file ${output}`);
    return { body };
  };
}

/** The runner on the real process and the real files under `root`. */
export function nodeEngineRunner(root) {
  const run = promisify(execFile);
  const at = (rel) => join(root, rel);
  return createEngineRunner({
    root,
    exec: (file, args, options) => run(file, args, { ...options, encoding: 'utf8' }),
    readFile: (rel) => (existsSync(at(rel)) ? new Uint8Array(readFileSync(at(rel))) : null),
    removeFile: (rel) => rmSync(at(rel), { force: true }),
  });
}
