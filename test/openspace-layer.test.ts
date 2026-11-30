import { describe, expect, it } from 'vitest';
import { applyGroundStages, stageKey } from '../src/scene/groundStages';
import { LANE_COLOURS, OPEN_SPACE_RIBBON_MARKER, closedRingKm, laneFillHalfKm, laneKind } from '../src/scene/openSpace';
import { LANE_CLASSES, quantaToWorldKm } from '../src/scene/openSpaceData';
import { OPEN_SPACE_BLOCK_BEGIN, OPEN_SPACE_BLOCK_END, OPEN_SPACE_SHADER_MARKER, OPEN_SPACE_STAGE, makeOpenSpaceUniforms, openSpaceBlockHasError, parkLakeY } from '../src/scene/openSpaceOverlay';
import { LAYER_CHIPS } from '../src/ui/chrome';
import { mapNotes, paperLanesNote, parksNote } from '../src/ui/mapNotes';
import { OPEN_SPACE_CHIPS, openSpaceKeyLines, openSpaceShaderFailed, shouldLoad, withFailure, withStatus } from '../src/ui/openSpaceUi';
import { createAppStore, type OpenSpaceState } from '../src/ui/state';
import type { Controls } from '../src/ui/controls';
import { MeshBasicMaterial } from 'three';

const fresh = (): OpenSpaceState => ({ parks: 'idle', paperLanes: 'idle', notes: [], laneNote: null, laneCount: null });

describe('the draping helpers', () => {
  it('turn a flat ring in quanta into world km with the grid centre as the origin, closed on itself', () => {
    // a 2 x 2 pixel square at the north-west corner of a 10 x 10 grid, 0.05 km a pixel, 8 quanta a pixel
    const ring = [0, 0, 16, 0, 16, 16, 0, 16];
    const p = closedRingKm(ring, 8, 10, 10, 0.05);
    expect(p.x).toHaveLength(5);
    expect([p.x[0], p.z[0]]).toEqual([p.x[4], p.z[4]]);
    expect(p.x[0]).toBeCloseTo(-0.25, 9);
    expect(p.x[1]).toBeCloseTo(-0.15, 9);
    expect(quantaToWorldKm(ring, 8, 10, 10, 0.05).x).toHaveLength(4);
  });

  it('give the shader one kind number per lane class, and a colour for each', () => {
    expect(LANE_CLASSES.map(laneKind)).toEqual([0, 1, 2]);
    for (const c of LANE_CLASSES) expect(LANE_COLOURS[c]).toHaveLength(3);
  });

  it('keep the fill a little narrower than the lane, and never thinner than a metre', () => {
    expect(laneFillHalfKm(6)).toBeCloseTo(0.0027, 6);
    expect(laneFillHalfKm(0.2)).toBeCloseTo(0.00045, 6);
  });

  it('mark the ribbon program so a failed compile is routed to these layers', () => {
    expect(OPEN_SPACE_RIBBON_MARKER).toMatch(/open-space/);
  });
});

describe('the park tint ground stage', () => {
  it('is a ground stage of its own: the cache key names it, and every part of it carries the marker and its block lines', () => {
    const u = makeOpenSpaceUniforms();
    expect(stageKey({ forest: null, hood: null, space: u }, 'inner')).toBe('duluth-space-inner');
    expect(stageKey({ forest: null, hood: null }, 'inner')).toBe('duluth-plain');
    for (const part of [OPEN_SPACE_STAGE.vertexDecl, OPEN_SPACE_STAGE.vertexBody, OPEN_SPACE_STAGE.fragmentDecl, OPEN_SPACE_STAGE.fragmentBody]) {
      expect(part).toContain(OPEN_SPACE_BLOCK_BEGIN);
      expect(part).toContain(OPEN_SPACE_BLOCK_END);
    }
    expect(OPEN_SPACE_STAGE.fragmentDecl).toContain(`#define ${OPEN_SPACE_SHADER_MARKER}`);
  });

  it('patches the ground material only when asked, and adds its uniforms', () => {
    const material = new MeshBasicMaterial();
    const u = makeOpenSpaceUniforms();
    applyGroundStages(material, { forest: null, hood: null, space: u }, 'inner');
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\n#include <project_vertex>',
      fragmentShader: '#include <common>\n#include <map_fragment>\n#include <fog_fragment>',
    };
    (material.onBeforeCompile as (s: typeof shader) => void)(shader);
    expect(Object.keys(shader.uniforms)).toEqual(['uSpaceMap', 'uSpaceOn', 'uSpaceOrigin', 'uSpaceSpan', 'uSpaceLakeY']);
    expect(shader.fragmentShader).toContain('uSpaceMap');
  });

  it('keeps the tint off the lake: the world height of the lake level plus a margin, at the exaggeration', () => {
    expect(parkLakeY(183.5, 1)).toBeCloseTo(0.1841, 6);
    expect(parkLakeY(183.5, 5)).toBeCloseTo(0.9205, 6);
  });

  it('tells its own compile failure from another stage by the failing line (the weather stage and the forest stage are other blocks)', () => {
    const source = ['void main() {', OPEN_SPACE_BLOCK_BEGIN, 'int a = b;', OPEN_SPACE_BLOCK_END, 'int c = d;', '}'].join('\n');
    expect(openSpaceBlockHasError(source, 'ERROR: 0:3: undeclared identifier')).toBe(true);
    expect(openSpaceBlockHasError(source, 'ERROR: 0:5: undeclared identifier')).toBe(false);
    expect(openSpaceBlockHasError(source, 'link error with no line')).toBeNull();
    expect(openSpaceBlockHasError(source, 'ERROR: 0:99: beyond the source')).toBeNull();
  });
});

describe('the two switches', () => {
  it('are two chips with new ids and short labels, off at start, and their keys exist in the layers', () => {
    const state = createAppStore().get();
    expect(OPEN_SPACE_CHIPS.map((c) => c.key)).toEqual(['parks', 'paperLanes']);
    for (const c of OPEN_SPACE_CHIPS) {
      expect(c.label.length).toBeLessThanOrEqual(9);
      expect(state.layers[c.key]).toBe(false);
      expect(LAYER_CHIPS.some((o) => o.id === c.id)).toBe(false);
    }
    expect(state.openSpace).toEqual(fresh());
  });

  it('load a layer the first time its switch is on, and only then', () => {
    expect(shouldLoad(true, 'idle')).toBe(true);
    for (const status of ['loading', 'ready', 'failed'] as const) expect(shouldLoad(true, status)).toBe(false);
    expect(shouldLoad(false, 'idle')).toBe(false);
  });

  it('say a failure once, in plain words, and keep the other layer as it was', () => {
    const a = withFailure(fresh(), 'parks', 'HTTP 404');
    expect(a.parks).toBe('failed');
    expect(a.paperLanes).toBe('idle');
    expect(a.notes).toEqual([parksNote('HTTP 404')]);
    expect(withFailure(a, 'parks', 'HTTP 404').notes).toHaveLength(1);
    expect(withFailure(a, 'paperLanes', 'HTTP 500').notes).toEqual([parksNote('HTTP 404'), paperLanesNote('HTTP 500')]);
    expect(withStatus(fresh(), 'paperLanes', 'loading').paperLanes).toBe('loading');
  });

  it('put the failure notes among the map notes', () => {
    const open = withFailure(fresh(), 'paperLanes', 'the file is not valid');
    expect(mapNotes({ outerTerrainNote: null, airportNote: null, openSpace: open })).toEqual([paperLanesNote('the file is not valid')]);
    expect(mapNotes({ outerTerrainNote: null, airportNote: null })).toEqual([]);
    expect(paperLanesNote('x'.repeat(400)).length).toBeLessThan(260);
  });

  it('turn both switches off with the reason when the ribbon shader fails, and only note a failed tint', () => {
    const store = createAppStore();
    store.set({ layers: { ...store.get().layers, parks: true, paperLanes: true } });
    const failed: string[] = [];
    const controls: Controls = { failLayer: (key, reason) => failed.push(`${key}: ${reason}`) };
    openSpaceShaderFailed(store, controls, 'fill', 'ERROR: 0:7');
    expect(failed).toEqual([]);
    expect(store.get().layers.parks).toBe(true);
    expect(store.get().openSpace.notes[0]).toMatch(/park tint/);
    openSpaceShaderFailed(store, controls, 'ribbons', 'ERROR: 0:9');
    expect(failed).toHaveLength(2);
    expect(store.get().layers).toMatchObject({ parks: false, paperLanes: false });
    expect(store.get().openSpace).toMatchObject({ parks: 'failed', paperLanes: 'failed' });
  });
});

describe('the legend', () => {
  const on = (open: Partial<OpenSpaceState>, layers: { parks?: boolean; paperLanes?: boolean }) => {
    const s = createAppStore().get();
    return { layers: { ...s.layers, ...layers }, openSpace: { ...fresh(), ...open } };
  };
  const text = (lines: ReturnType<typeof openSpaceKeyLines>) => lines.map((l) => l.parts.map((p) => p.text ?? `[${p.swatch}]`).join('')).join(' | ');

  it('shows nothing while both layers are off', () => {
    expect(openSpaceKeyLines(on({ parks: 'ready', paperLanes: 'ready', laneNote: 'x' }, {}))).toEqual([]);
  });

  it('says loading while a layer loads', () => {
    expect(text(openSpaceKeyLines(on({ parks: 'loading', paperLanes: 'loading' }, { parks: true, paperLanes: true })))).toBe('Parks: loading… | Paper lanes: loading…');
  });

  it('shows the swatches and the limits note of the lanes once they are drawn', () => {
    const lines = openSpaceKeyLines(on({ parks: 'ready', paperLanes: 'ready', laneNote: 'no built road found here', laneCount: 312 }, { parks: true, paperLanes: true }));
    expect(text(lines)).toBe('[park] park boundary, from the City of Duluth | [street] street [alley] alley [pedestrian] walk: paper lanes (312) | no built road found here');
    expect(lines.filter((l) => l.note)).toHaveLength(1);
  });

  it('shows nothing for a layer that failed (the note is among the map notes)', () => {
    expect(openSpaceKeyLines(on({ parks: 'failed', paperLanes: 'failed' }, { parks: true, paperLanes: true }))).toEqual([]);
  });
});
