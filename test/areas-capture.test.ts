import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAirportFile, parseAuthoredAreas, parseOverpassAirport, parseTigerAreas, reducedAirportText } from '../scripts/lib/areas.mjs';
import { definitionStreetNames, parseDistrictDefinition, parseStreetFile, streetQuery } from '../scripts/lib/districts.mjs';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';

// The boundary of the area captures: each response or authored file is parsed with a strict schema before anything is written.

const ring = [
  [-92.1, 46.78],
  [-92.09, 46.78],
  [-92.09, 46.79],
  [-92.1, 46.78],
];
const tiger = (props: unknown, geometry: unknown = { type: 'Polygon', coordinates: [ring] }) => ({ type: 'Feature', properties: props, geometry });
const collection = (features: unknown[], extra: object = {}) => JSON.stringify({ type: 'FeatureCollection', features, ...extra });

describe('TIGERweb area boundary', () => {
  it('accepts a polygon with a name and a GEOID only', () => {
    const out = parseTigerAreas(collection([tiger({ NAME: 'Proctor city', GEOID: '2752630' })]));
    expect(out.features[0]?.properties.GEOID).toBe('2752630');
  });
  it('refuses any other attribute, an empty answer and a truncated one', () => {
    expect(() => parseTigerAreas(collection([tiger({ NAME: 'Proctor city', GEOID: '2752630', AREALAND: 5 })]))).toThrow();
    expect(() => parseTigerAreas(collection([]))).toThrow();
    expect(() => parseTigerAreas(collection([tiger({ NAME: 'Proctor city', GEOID: '2752630' })], { exceededTransferLimit: true }))).toThrow(/truncated/);
    expect(() => parseTigerAreas(collection([tiger({ NAME: '', GEOID: '2752630' })]))).toThrow();
    expect(() => parseTigerAreas(collection([tiger({ NAME: 'X', GEOID: 'abc' })]))).toThrow();
  });
});

const way = (over: object = {}, tags: object = { aeroway: 'aerodrome', iata: 'DLH', icao: 'KDLH', name: 'Duluth International Airport', wikidata: 'Q3277758' }) => ({
  type: 'way',
  id: 300587367,
  bounds: { minlat: 46.78, minlon: -92.1, maxlat: 46.79, maxlon: -92.09 },
  geometry: ring.map(([lon, lat]) => ({ lat, lon })),
  tags,
  ...over,
});
const overpass = (elements: unknown[], extra: object = {}) =>
  JSON.stringify({ version: 0.6, generator: 'Overpass API', osm3s: { timestamp_osm_base: '2026-11-29T18:32:34Z', copyright: 'ODbL' }, elements, ...extra });

describe('OpenStreetMap airport boundary', () => {
  it('reduces the answer to its way, dropping the header that carries the database time', () => {
    const parsed = parseOverpassAirport(overpass([way()]));
    expect(parsed.databaseSnapshot).toBe('2026-11-29T18:32:34Z');
    const text = reducedAirportText(parsed.elements);
    expect(text).not.toMatch(/timestamp|generator|osm3s/);
    expect(parseAirportFile(text).elements).toHaveLength(1);
  });
  it('refuses a tag it does not know (an email would be one), a remark, no way, two ways and an open ring', () => {
    expect(() => parseOverpassAirport(overpass([way({}, { aeroway: 'aerodrome', name: 'X', email: 'a@b.c' })]))).toThrow();
    expect(() => parseOverpassAirport(overpass([way()], { remark: 'runtime error' }))).toThrow(/partial/);
    expect(() => parseOverpassAirport(overpass([]))).toThrow();
    expect(() => parseOverpassAirport(overpass([way(), way()]))).toThrow();
    expect(() => parseOverpassAirport(overpass([way({ geometry: ring.slice(0, 3).map(([lon, lat]) => ({ lat, lon })) })]))).toThrow();
  });
  it('refuses user, uid, changeset or timestamp fields on an element', () => {
    expect(() => parseOverpassAirport(overpass([way({ user: 'someone', uid: 4, changeset: 9, timestamp: 'x' })]))).toThrow();
  });
});

const authored = (over: object = {}) =>
  JSON.stringify({
    type: 'FeatureCollection',
    format: 'duluth-authored-areas',
    version: 1,
    author: 'claude-sonnet-5-5 (2026-11-29)',
    date: '2026-11-29',
    features: [{ type: 'Feature', properties: { key: 'miller-hill', name: 'Miller Hill', note: 'edges on US 53 and Trinity Road' }, geometry: { type: 'Polygon', coordinates: [ring] } }],
    ...over,
  });

describe('authored areas file', () => {
  it('accepts a named polygon with its note, author and date', () => {
    expect(parseAuthoredAreas(authored()).features[0]?.properties.key).toBe('miller-hill');
  });
  it('refuses a missing author, a bad date, a missing note and a duplicate key', () => {
    expect(() => parseAuthoredAreas(authored({ author: undefined }))).toThrow();
    expect(() => parseAuthoredAreas(authored({ date: '29/11/2026' }))).toThrow();
    const f = JSON.parse(authored()).features[0];
    expect(() => parseAuthoredAreas(authored({ features: [{ ...f, properties: { key: 'a', name: 'A' } }] }))).toThrow();
    expect(() => parseAuthoredAreas(authored({ features: [f, f] }))).toThrow(/duplicate/);
  });
});

// The street capture asks for the names the authored district definition uses (scripts/capture-areas.mjs derives the list from it every run).
describe('the street list of the areas capture', () => {
  const root = join(__dirname, '..');
  const names = definitionStreetNames(parseDistrictDefinition(readFileSync(join(root, 'data', 'authored', 'areas-v3.json'), 'utf8')));
  const manifest = parseInputsManifest(readFileSync(join(root, 'data', 'raw', 'areas-inputs.json'), 'utf8'), 'data/raw/areas-inputs.json', 'duluth-areas-inputs');
  const entry = manifest.files.find((f) => f.file === 'data/raw/areas-streets-osm.json');
  const DROPPED = 'North 17th Avenue West';

  it('is what the pinned capture asked for, less the one street areas-v3.json no longer uses', () => {
    expect(entry?.query).toBeDefined();
    expect(entry?.box).toBeDefined();
    // The pinned query is byte for byte the query of the definition's names plus the dropped street, in the script's own wording.
    expect(streetQuery([...names, DROPPED], entry!.box!)).toBe(entry!.query);
    expect(names).not.toContain(DROPPED);
  });

  it('holds, in the street file the updater pinned from a fresh capture, no way of the dropped street and a way for every name of the definition (the older manifest entry above is the capture before it)', () => {
    const ways = parseStreetFile(readFileSync(join(root, 'data', 'raw', 'areas-streets-osm.json'), 'utf8')).elements;
    const have = new Set(ways.map((w: { tags: { name: string } }) => w.tags.name));
    expect(ways.filter((w: { tags: { name: string } }) => w.tags.name === DROPPED).length).toBe(0);
    expect(names.filter((n) => !have.has(n))).toEqual([]);
    expect([...have].filter((n) => !names.includes(n as string))).toEqual([]);
  });
});
