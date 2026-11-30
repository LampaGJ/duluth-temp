import { describe, expect, it } from 'vitest';
import { createTerrainFrame } from '../src/geo';
import {
  HOOD_FIELD_GLSL,
  HOOD_SPRITE_BODY,
  HOOD_SPRITE_DECL,
  HOOD_SPRITE_FIELD_BODY,
  HOOD_SPRITE_FIELD_DECL,
  HOOD_STAGE,
  FIELD_STRENGTH,
  fillPaint,
} from '../src/scene/hoodOverlay';
import { TreeLayer, type TreeGridInput } from '../src/scene/trees';

// The sum that tints land with the area fill and the continuous field is written once (hoodOverlay.ts). The ground's neighborhood
// stage and the tree sprites both include that snippet, so the two cannot drift apart. These tests look at the shader sources.

const meta = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 40, height: 30, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: 183.5 };
const grid = (): TreeGridInput => ({
  meta,
  heights: new Float32Array(40 * 30).fill(250),
  shade: new Float32Array(40 * 30).fill(0.7),
  rgba: new Uint8Array(40 * 30 * 4),
  coverLevels: 16,
  heightStepM: 1,
});

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

describe('the shared tint sum', () => {
  it('is one snippet that holds the field sampler, the edge fade and the weights', () => {
    expect(HOOD_FIELD_GLSL).toContain('vec4 fieldAt(vec2 p)');
    expect(HOOD_FIELD_GLSL).toContain('float hoodEdge(vec2 p)');
    expect(HOOD_FIELD_GLSL).toContain('vec2 hoodFieldShare(float hoodA, float fieldA, vec2 p)');
    expect(HOOD_FIELD_GLSL).toContain('(1.0 - filled)');
    expect(HOOD_FIELD_GLSL).toContain('uniform sampler2D uFieldMap;');
  });

  it('is part of the ground stage, which calls it instead of writing the sum again', () => {
    expect(HOOD_STAGE.fragmentDecl).toContain(HOOD_FIELD_GLSL);
    expect(HOOD_STAGE.fragmentBody).toContain('hoodFieldShare(h.a, fieldA, vHoodWorld.xz)');
    expect(HOOD_STAGE.fragmentBody).not.toContain('smoothstep(HOOD_NO_DATA_ALPHA');
    expect(HOOD_STAGE.fragmentBody).not.toContain('HOOD_FIELD_STRENGTH');
  });

  it('is part of the tree shader, which uses the same snippet and the same sprite body', () => {
    const vs = new TreeLayer(createTerrainFrame(meta), grid(), 5, true).material.vertexShader;
    expect(vs).toContain(HOOD_FIELD_GLSL);
    expect(vs).toContain(HOOD_SPRITE_FIELD_BODY);
    expect(vs).toContain(HOOD_SPRITE_FIELD_DECL);
    // The copies this replaces are gone from the tree shader.
    expect(vs).not.toContain('treeFieldAt');
    expect(vs).not.toContain('treeHoodEdge');
    expect(count(vs, 'vec4 fieldAt(vec2 p)')).toBe(1);
    expect(count(vs, 'uniform sampler2D uFieldMap;')).toBe(1);
  });

  it('is declared once, in hoodOverlay.ts: no other source file writes the field sampler out again', () => {
    expect(count(HOOD_STAGE.fragmentDecl, 'vec4 fieldAt(vec2 p)')).toBe(1);
    expect(count(HOOD_SPRITE_FIELD_DECL, 'vec4 fieldAt(vec2 p)')).toBe(1);
  });

  it('is kept out of the plain sprite helpers the buildings use (they have no field)', () => {
    expect(HOOD_SPRITE_DECL).not.toContain('fieldAt');
    expect(HOOD_SPRITE_BODY).not.toContain('fieldAt');
    expect(HOOD_SPRITE_FIELD_DECL).toContain(HOOD_SPRITE_DECL);
  });

  it('keeps the strengths the mirrors use', () => {
    expect(HOOD_FIELD_GLSL).toContain(`HOOD_FIELD_STRENGTH = ${FIELD_STRENGTH}`);
    expect(fillPaint([0.08, 0.08, 0.08], [0.5, 0.5, 0.5])[0]).toBeGreaterThan(0);
  });
});
