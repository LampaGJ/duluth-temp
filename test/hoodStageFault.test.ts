import { describe, expect, it } from 'vitest';
import { HOOD_BLOCK_BEGIN, HOOD_BLOCK_END, HOOD_SPRITE_BODY, HOOD_STAGE, hoodBlockHasError } from '../src/scene/hoodOverlay';
import { hoodFailureNote } from '../src/scene/pinVisibility';

// A ground program holds several stages (forest, weather, neighborhood). A compile log rarely names the stage, so the failing line
// number is looked up in the source: inside the neighborhood block's markers, the neighborhood stage is at fault.

const SOURCE = ['void a() {', HOOD_BLOCK_BEGIN, 'float h = 1.0;', 'float g = 2.0;', HOOD_BLOCK_END, 'void b() {}', HOOD_BLOCK_BEGIN, 'int z;', HOOD_BLOCK_END].join('\n');

describe('hoodBlockHasError', () => {
  it('is true when the first failing line is inside a neighborhood block', () => {
    expect(hoodBlockHasError(SOURCE, "ERROR: 0:3: ';' : syntax error")).toBe(true);
    expect(hoodBlockHasError(SOURCE, "ERROR: 0:4: 'x' : undeclared identifier")).toBe(true);
    expect(hoodBlockHasError(SOURCE, "ERROR: 0:8: 'x' : undeclared identifier")).toBe(true);
  });

  it('is false when the first failing line is outside every block (another stage, or three itself)', () => {
    expect(hoodBlockHasError(SOURCE, "ERROR: 0:1: 'x' : syntax error")).toBe(false);
    expect(hoodBlockHasError(SOURCE, "ERROR: 0:6: 'x' : syntax error")).toBe(false);
  });

  it('judges by the first error line of the log', () => {
    expect(hoodBlockHasError(SOURCE, "ERROR: 0:6: 'x' : a\nERROR: 0:3: 'y' : b")).toBe(false);
    expect(hoodBlockHasError(SOURCE, "ERROR: 0:3: 'x' : a\nERROR: 0:6: 'y' : b")).toBe(true);
  });

  it('is null when the log names no line, so the caller falls back to its other evidence', () => {
    expect(hoodBlockHasError(SOURCE, '')).toBeNull();
    expect(hoodBlockHasError(SOURCE, 'Fragment shader is not compiled.')).toBeNull();
    expect(hoodBlockHasError('', "ERROR: 0:3: ';' : syntax error")).toBeNull();
    expect(hoodBlockHasError(SOURCE, "ERROR: 0:99: ';' : syntax error")).toBeNull();
  });

  it('every chunk of the stage sits between the markers, so a line in it is found', () => {
    const chunks = [HOOD_STAGE.vertexDecl, HOOD_STAGE.vertexBody, HOOD_STAGE.fragmentDecl, HOOD_STAGE.fragmentBody];
    const bad = chunks.filter((c) => !c.trim().startsWith(HOOD_BLOCK_BEGIN) || !c.trim().endsWith(HOOD_BLOCK_END));
    expect(bad).toEqual([]);
    // The sprites' shared code is not a ground stage: no markers there.
    expect(HOOD_SPRITE_BODY).not.toContain(HOOD_BLOCK_BEGIN);
  });

  it('finds a failure injected into the real fragment body', () => {
    const before = '#include <common>\nvoid main() {\n';
    const lines = (before + HOOD_STAGE.fragmentBody).split('\n');
    const at = lines.findIndex((l) => l.includes('float nearW')) + 1;
    expect(at).toBeGreaterThan(0);
    expect(hoodBlockHasError(lines.join('\n'), `ERROR: 0:${at}: ';' : syntax error`)).toBe(true);
  });
});

describe('hoodFailureNote', () => {
  it('says nothing while both work', () => {
    expect(hoodFailureNote({ fills: true, flags: true })).toBeNull();
  });

  it('names what stopped, in plain words', () => {
    expect(hoodFailureNote({ fills: false, flags: true })).toBe('The neighborhood colours could not be drawn on this device. The flags and averages still show.');
    expect(hoodFailureNote({ fills: true, flags: false })).toBe('The neighborhood flags could not be drawn on this device. The ground colours stay, and the single readings are back on the map.');
    expect(hoodFailureNote({ fills: false, flags: false })).toBe('The neighborhood colours and flags could not be drawn on this device. The single readings are back on the map.');
  });
});
