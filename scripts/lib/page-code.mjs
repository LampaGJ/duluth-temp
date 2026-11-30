// @pocTriage: not a throwaway. Loads the page's own TypeScript (the address builders and parsers of src/data/) into a script (issue #58, item now-data-through-registry).
// The page's files import each other without an extension, which Node does not resolve, so the loader is Vite's own server-side module loader (`ssrLoadModule`):
// the code a health pass runs is the code the page runs, not a copy of it. Nothing is served and nothing is written; the loader is closed when the run ends.
// Vite is a development dependency of this project, so a script that needs the page's code runs where `npm ci` has run. Reads no clock and makes no request.
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The page modules the live-feed scripts read, by the name `scripts/lib/live-feeds.mjs` and `live-health.mjs` use. */
const MODULES = {
  nws: '/src/data/sources/nws.ts',
  iem: '/src/data/sources/iem.ts',
  ambient: '/src/data/sources/ambient.ts',
  coops: '/src/data/sources/coops.ts',
  usgs: '/src/data/sources/usgs.ts',
  openMeteo: '/src/data/openMeteo.ts',
  outer: '/src/data/outerModel.ts',
  schemas: '/src/data/schemas.ts',
  http: '/src/data/http.ts',
};

/** `{ page, close }`: the modules above, loaded, and the function that closes the loader. */
export async function loadPageCode(root = ROOT) {
  const { createServer } = await import('vite');
  const server = await createServer({
    root,
    configFile: false,
    appType: 'custom',
    logLevel: 'silent',
    clearScreen: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const page = {};
    for (const [name, path] of Object.entries(MODULES)) page[name] = await server.ssrLoadModule(path);
    return { page, close: () => server.close() };
  } catch (err) {
    await server.close();
    throw err;
  }
}
