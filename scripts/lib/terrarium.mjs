// Terrarium elevation decoding, shared by scripts/build-terrain.mjs and scripts/build-trees.mjs.
// The page decodes the same encoding in src/scene/terrain.ts (`decodeTerrarium`).

/** Elevation in metres from one Terrarium pixel: R*256 + G + B/256 - 32768. */
export function terrariumMetres(r, g, b) {
  return r * 256 + g + b / 256 - 32768;
}
