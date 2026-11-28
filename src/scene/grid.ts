/** Mesh sampling helpers. Pure. */

/** Sample indices 0, step, 2*step, ... always ending on the last sample (n - 1). */
export function gridIndices(n: number, step: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += step) out.push(i);
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}

/** The smallest integer step that keeps the vertex count at or under `maxVertices`. */
export function chooseStep(width: number, height: number, maxVertices: number): number {
  let step = 1;
  while (gridIndices(width, step).length * gridIndices(height, step).length > maxVertices) step++;
  return step;
}
