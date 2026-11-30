// Terrarium elevation decoding, shared by the bakes that read an elevation PNG: scripts/build-terrain.mjs, build-lines.mjs, build-buildings.mjs,
// build-neighborhoods.mjs, build-canopy.mjs and build-canopy-map.mjs.
// The page decodes the same encoding in src/scene/terrain.ts (`decodeTerrarium`).

/** Elevation in metres from one Terrarium pixel: R*256 + G + B/256 - 32768. */
export function terrariumMetres(r, g, b) {
  return r * 256 + g + b / 256 - 32768;
}
