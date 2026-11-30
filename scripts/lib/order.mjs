// A total order that does not depend on the machine: UTF-16 code units, never the locale-aware string compare (whose answer depends on the
// locale and the ICU build). A bake or a capture that writes a sorted list into a pinned file sorts it with these.

/** -1, 0 or 1 by UTF-16 code units. */
export const compareCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The sort key of one lidar chunk record `{ grid, chunk: { x0, y0 }, resource }` in data/raw/canopy-inputs.json. */
export const chunkKey = (c) => `${c.grid}${c.chunk.y0}${c.chunk.x0}${c.resource}`;

/** Compare two lidar chunk records by `chunkKey`, in code-unit order. */
export const byChunk = (a, b) => compareCodeUnits(chunkKey(a), chunkKey(b));
