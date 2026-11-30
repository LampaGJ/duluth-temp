// An extra line layer that failed to load must end in words the reader can see, and the switch must say why (issue #55).
import { describe, expect, it } from 'vitest';
import { extraLineNote, mapNotes } from '../../src/ui/mapNotes';

describe('extraLineNote', () => {
  it('names the layer, gives the reason and says the rest of the map is not affected', () => {
    const note = extraLineNote('trails', 'property/trails.json: HTTP 404');
    expect(note).toMatch(/^The trails could not be drawn/);
    expect(note).toContain('HTTP 404');
    expect(note).toMatch(/rest of the map is not affected\.$/);
    expect(extraLineNote('ways', 'x')).toMatch(/^The alleys and paths could not be drawn/);
    expect(extraLineNote('streams', 'x')).toMatch(/^The streams could not be drawn/);
    expect(extraLineNote('streets', 'property/streets.json: HTTP 404')).toMatch(/^The streets could not be drawn \(property\/streets\.json: HTTP 404\)\. The rest of the map is not affected\.$/);
  });

  it('cuts a long reason to one line', () => {
    const note = extraLineNote('ways', `a\n\n${'b'.repeat(400)}`);
    expect(note).not.toContain('\n');
    expect(note.length).toBeLessThan(260);
  });
});

describe('mapNotes with the extra lines', () => {
  const base = { outerTerrainNote: null, airportNote: null };

  it('says nothing while no extra line layer has failed, and works without the field', () => {
    expect(mapNotes(base)).toEqual([]);
    expect(mapNotes({ ...base, extraLineNotes: {} })).toEqual([]);
  });

  it('lists each failed layer in the order streets, ways, trails, streams, after the older notes', () => {
    const notes = mapNotes({
      ...base,
      airportNote: 'The airports could not be drawn (x). The rest of the map is not affected.',
      extraLineNotes: { streams: extraLineNote('streams', 's'), ways: extraLineNote('ways', 'w'), streets: extraLineNote('streets', 'r') },
    });
    expect(notes).toHaveLength(4);
    expect(notes[0]).toMatch(/airports/);
    expect(notes[1]).toMatch(/streets/);
    expect(notes[2]).toMatch(/alleys and paths/);
    expect(notes[3]).toMatch(/streams/);
  });
});
