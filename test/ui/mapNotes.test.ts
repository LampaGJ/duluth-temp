// A map part that failed to load must end in words the reader can see (issue #54, gaps 5 and 6, and the outer Ambient box).
import { describe, expect, it } from 'vitest';
import { airportNote, mapNotes, outerAmbientNote, outerTerrainNote } from '../../src/ui/mapNotes';

describe('mapNotes', () => {
  it('says nothing while nothing has failed', () => {
    expect(mapNotes({ outerTerrainNote: null, airportNote: null })).toEqual([]);
  });

  it('says in plain words that the land outside the inner map could not be drawn, with the reason', () => {
    const note = outerTerrainNote('terrain metadata duluth-outer.json is not valid');
    expect(note).toMatch(/land outside the inner map could not be drawn/);
    expect(note).toContain('duluth-outer.json is not valid');
    expect(note).toMatch(/\.$/);
  });

  it('says in plain words that the airports could not be drawn, and that the rest of the map is not affected', () => {
    const note = airportNote('airports: HTTP 404');
    expect(note).toMatch(/airports could not be drawn/);
    expect(note).toContain('HTTP 404');
    expect(note).toMatch(/rest of the map/);
  });

  it('lists the failures that exist, outer land first', () => {
    const both = mapNotes({ outerTerrainNote: outerTerrainNote('x'), airportNote: airportNote('y') });
    expect(both).toHaveLength(2);
    expect(both[0]).toMatch(/land outside/);
    expect(both[1]).toMatch(/airports/);
    expect(mapNotes({ outerTerrainNote: null, airportNote: airportNote('y') })).toHaveLength(1);
  });

  it('names the outer Ambient box as the part that failed, so the reader knows the inner map is unaffected', () => {
    const note = outerAmbientNote('The answer no longer has the expected shape: all 12 records were refused (first problem: info: Invalid input).');
    expect(note).toMatch(/outer/i);
    expect(note).toContain('all 12 records were refused');
    expect(note).toMatch(/inner map/);
  });
});
