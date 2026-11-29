/**
 * The three.js side of the field texture (outerField.ts builds the bytes): one RGBA texture over the disc's world square,
 * linearly filtered (no blocks), handed to the neighborhood stage's uniforms that the inner ground and the outer disc share.
 */

import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat, UnsignedByteType } from 'three';
import type { FieldTexels } from './outerField';
import type { HoodUniforms } from './hoodOverlay';

/** Put the field on the shared uniforms (or take it off with null). Returns the texture now in use; the old one is disposed. */
export function setFieldTexture(u: HoodUniforms, texels: FieldTexels | null, radiusKm: number): DataTexture | null {
  const old = u.uFieldMap.value;
  if (!texels) {
    u.uFieldOn.value = 0;
    u.uFieldMap.value = null;
    old?.dispose();
    return null;
  }
  const tex = new DataTexture(texels.rgba, texels.n, texels.n, RGBAFormat, UnsignedByteType);
  // sRGB bytes decoded in the shader, like the overlay canvas; row 0 is world z = -R (v = 0), no flip.
  tex.colorSpace = NoColorSpace;
  tex.flipY = false;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  u.uFieldMap.value = tex;
  u.uFieldOrigin.value.set(-radiusKm, -radiusKm);
  u.uFieldSpan.value.set(2 * radiusKm, 2 * radiusKm);
  u.uFieldOn.value = 1;
  if (old && old !== tex) old.dispose();
  return tex;
}
