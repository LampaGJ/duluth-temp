/** Types for scripts/lib/despike.mjs, so the unit test can import it. */
export function despikeElevation(
  elev: Float32Array,
  width: number,
  height: number,
  thresholdM: number,
): { source: Int32Array; replaced: number };
