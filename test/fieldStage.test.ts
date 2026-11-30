import { describe, expect, it } from 'vitest';
import { FIELD_STRENGTH, HOOD_FIELD_GLSL, HOOD_STAGE, makeHoodUniforms } from '../src/scene/hoodOverlay';

describe('the field in the neighborhood ground stage', () => {
  it('starts off, so a page without the outer grid looks as before', () => {
    const u = makeHoodUniforms();
    expect(u.uFieldOn.value).toBe(0);
    expect(u.uFieldMap.value).toBeNull();
  });

  it('samples the field texture in world x and z, keeps it off water and under the area fills', () => {
    const body = HOOD_STAGE.fragmentBody;
    expect(HOOD_STAGE.fragmentDecl).toContain('uniform sampler2D uFieldMap;');
    expect(body).toContain('fieldAt(vHoodWorld.xz)');
    const fieldBranch = body.slice(body.indexOf('fieldA > 0.003'));
    expect(fieldBranch).toMatch(/amount \*= 1\.0 - water/);
    // The field's weight is the shared sum's second part, which holds it under every real fill (hoodOverlay.ts, HOOD_FIELD_GLSL).
    expect(fieldBranch).toContain('float amount = share.y;');
    expect(HOOD_FIELD_GLSL).toContain('HOOD_FIELD_STRENGTH * fieldA * (1.0 - filled)');
    expect(fieldBranch).toContain('hoodTint(');
  });

  it('keeps the relief readable: the field tints at most as strongly as an area fill', () => {
    expect(FIELD_STRENGTH).toBeGreaterThan(0.3);
    expect(FIELD_STRENGTH).toBeLessThanOrEqual(0.85);
  });
});
