import { describe, expect, it } from 'vitest';
import {
  OPEN_SPACE_LAYERS,
  openSpaceBaseUrl,
  openSpaceCountUrl,
  openSpacePageUrl,
  parseOpenSpaceCount,
  parseOpenSpaceFile,
  parseOpenSpacePage,
  serialiseOpenSpace,
  type OpenSpaceKey,
} from '../scripts/lib/openspace-capture.mjs';

const KEYS = Object.keys(OPEN_SPACE_LAYERS) as OpenSpaceKey[];

const polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-92.1, 46.8],
      [-92.1, 46.81],
      [-92.09, 46.81],
      [-92.1, 46.8],
    ],
  ],
};
const row = (extra: Record<string, unknown> = {}) => ({
  type: 'Feature',
  geometry: polygon,
  properties: { ROAD_JURIS: 'City', ROW_STATUS: 'Active', ROW_TYPE: 'platted alley', FILE_NUM: '12', ...extra },
});
const page = (features: unknown[], more = false) =>
  JSON.stringify({ type: 'FeatureCollection', ...(more ? { exceededTransferLimit: true, properties: { exceededTransferLimit: true } } : {}), features });

describe('the open-space requests', () => {
  it('ask for the layer fields by name, never everything, always the box and WGS84', () => {
    const wrong: string[] = [];
    for (const key of KEYS) {
      const url = openSpaceBaseUrl(key);
      const asked = /outFields=([^&]+)/.exec(url)?.[1];
      if (asked !== OPEN_SPACE_LAYERS[key].fields.join(',')) wrong.push(`${key}: outFields ${asked}`);
      if (url.includes('*') || /created_user|last_edited_user/i.test(url)) wrong.push(`${key}: asks for more than the bake reads`);
      if (!url.includes('geometry=-92.45,46.6,-91.85,46.95') || !url.includes('outSR=4326') || !url.includes('orderByFields=OBJECTID')) wrong.push(`${key}: box, outSR or order missing`);
    }
    expect(wrong).toEqual([]);
  });

  it('never ask a layer for an editor field, and name the paging in the page request only', () => {
    expect(OPEN_SPACE_LAYERS.parks.fields).toEqual(['PARK_NAME', 'PARK_TYPE', 'DISTRICT', 'ACRES']);
    expect(openSpaceBaseUrl('rowActive')).not.toContain('resultOffset');
    expect(openSpacePageUrl('rowActive', 2000)).toContain('resultOffset=2000&resultRecordCount=2000');
    expect(openSpaceCountUrl('centrelines')).toContain('returnCountOnly=true');
  });

  it('narrow the active right-of-way to the Active status', () => {
    expect(decodeURIComponent(openSpaceBaseUrl('rowActive'))).toContain("ROW_STATUS='Active'");
  });
});

describe('the open-space response gate', () => {
  it('accepts a page and reports whether the server has another', () => {
    expect(parseOpenSpacePage(page([row()]), 'rowActive')).toMatchObject({ more: false });
    expect(parseOpenSpacePage(page([row()], true), 'rowActive').more).toBe(true);
  });

  it('refuses an attribute the request did not ask for, naming it (an editor account must never reach this repository)', () => {
    expect(() => parseOpenSpacePage(page([row({ created_user: 'someone' })]), 'rowActive')).toThrow(/created_user|unrecognized/i);
  });

  it('refuses a missing field, a body that is not JSON and an error answer', () => {
    expect(() => parseOpenSpacePage(page([{ type: 'Feature', geometry: polygon, properties: { ROAD_JURIS: 'City' } }]), 'rowActive')).toThrow(/rowActive|Road/);
    expect(() => parseOpenSpacePage('<html>', 'parks')).toThrow(/not JSON/);
    expect(() => parseOpenSpacePage(JSON.stringify({ error: { code: 400, message: 'Invalid query' } }), 'parks')).toThrow(/error/);
  });

  it('keeps a degenerate ring the county layer holds (the bake drops and counts it), and refuses a geometry of the wrong kind', () => {
    const degenerate = {
      ...row(),
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-92.1, 46.8],
            [-92.1, 46.81],
          ],
        ],
      },
    };
    expect(parseOpenSpacePage(page([degenerate]), 'rowActive').features).toHaveLength(1);
    const line = {
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-92.1, 46.8],
          [-92.1, 46.81],
        ],
      },
      properties: { ROAD_JURIS: null, ROW_STATUS: 'Active', ROW_TYPE: null, FILE_NUM: null },
    };
    expect(() => parseOpenSpacePage(page([line]), 'rowActive')).toThrow();
  });

  it('reads a centreline page and a park page with their own fields', () => {
    const centre = {
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-92.1, 46.8],
          [-92.1, 46.81],
        ],
      },
      properties: { FeatureType: 'Thoroughfare', SURF_TYPE: 'Bituminous' },
    };
    expect(parseOpenSpacePage(page([centre]), 'centrelines').features).toHaveLength(1);
    const park = { type: 'Feature', geometry: polygon, properties: { PARK_NAME: 'Hartley Park', PARK_TYPE: null, DISTRICT: '5', ACRES: 676.4 } };
    expect(parseOpenSpacePage(page([park]), 'parks').features).toHaveLength(1);
    expect(() => parseOpenSpacePage(page([{ ...park, properties: { ...park.properties, PARK_NAME: '' } }]), 'parks')).toThrow(/name/);
  });
});

describe('the pinned file', () => {
  it('serialises the same features to the same bytes, and reads them back', () => {
    const features = parseOpenSpacePage(page([row(), row({ FILE_NUM: '13' })]), 'rowActive').features;
    const a = serialiseOpenSpace(features);
    expect(serialiseOpenSpace(features).equals(a)).toBe(true);
    expect(parseOpenSpaceFile(a.toString('utf8'), 'rowActive')).toEqual(features);
  });

  it('refuses a pinned file that says it is truncated', () => {
    expect(() => parseOpenSpaceFile(page([row()], true), 'rowActive')).toThrow(/truncated/);
  });

  it('reads a count answer and refuses anything else', () => {
    expect(parseOpenSpaceCount('{"count":5077}', 'rowActive')).toBe(5077);
    expect(() => parseOpenSpaceCount('{"count":"many"}', 'rowActive')).toThrow(/count/);
    expect(() => parseOpenSpaceCount('{"count":3,"extra":1}', 'rowActive')).toThrow(/count/);
  });
});
