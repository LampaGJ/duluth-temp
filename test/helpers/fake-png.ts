/**
 * The bytes of a PNG header: the eight-byte signature, an IHDR chunk of the given size, then filler that depends on `seed`. It is what the updater checks of a tile
 * (that the answer is a PNG, and of the tile size), not an image anything can decode; two seeds give two different files.
 */
export function fakePng(seed: number, size = 256): Uint8Array {
  const out = new Uint8Array(33 + 64);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(out.buffer);
  view.setUint32(16, size);
  view.setUint32(20, size);
  out[24] = 8; // bit depth
  out[25] = 2; // colour type: RGB
  for (let i = 33; i < out.length; i++) out[i] = (seed * 31 + i) % 251;
  return out;
}
