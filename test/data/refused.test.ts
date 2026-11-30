// A feed whose answer changed shape must not read as a feed that found nothing (issue #54, gaps 2 to 4).
// Each case feeds a source its real fixture with one field renamed upstream, and asserts what the reader sees:
// a report with status `error` and a plain message, or an `ok` report whose counts carry the refused records.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { SourceCounts } from '../../src/contract';
import { combineAmbient } from '../../src/data/snapshot';
import { getInventory } from '../../src/data/stationInventory';
import { parseAmbient, parseAmbientOuter } from '../../src/data/sources/ambient';
import { COOPS_STATIONS, parseCoops } from '../../src/data/sources/coops';
import { emptyCounts, gateRefusals, newTally, tallyRecord } from '../../src/data/sources/common';
import { parseIem } from '../../src/data/sources/iem';
import { parseNws, type NwsProbe } from '../../src/data/sources/nws';
import { parseUsgs } from '../../src/data/sources/usgs';
import { sourceCountsLine } from '../../src/ui/summary';
import ambient from '../fixtures/ambient-devices.json';
import coopsAir from '../fixtures/coops-air.json';
import coopsWater from '../fixtures/coops-water.json';
import iem from '../fixtures/iem-currents.json';
import nwsObs from '../fixtures/nws-observations.json';
import usgs from '../fixtures/usgs-iv.json';

const NOW = new Date('2026-11-28T17:00:00Z');
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const copy = (x: unknown): Loose => structuredClone(x) as Loose;
const inv = getInventory();
const obs = nwsObs.observations as Record<string, Loose>;

/** The message must name what happened: the shape changed, and how many records were refused. */
const SHAPE_MESSAGE = /no longer has the expected shape/;

describe('gateRefusals (the shared rule)', () => {
  const Schema = z.object({ a: z.number() });
  const tallyOf = (inputs: unknown[]) => {
    const tally = newTally();
    for (const input of inputs) tallyRecord(tally, Schema.safeParse(input));
    return tally;
  };

  it('does nothing when no record arrived: an empty answer is a real answer', () => {
    const counts = emptyCounts();
    expect(gateRefusals('usgs', NOW, counts, tallyOf([]), 0)).toBeNull();
    expect('refused' in counts).toBe(false);
  });

  it('does nothing when every record was accepted, and adds no refused count', () => {
    const counts = emptyCounts();
    expect(gateRefusals('usgs', NOW, counts, tallyOf([{ a: 1 }, { a: 2 }]), 2)).toBeNull();
    expect('refused' in counts).toBe(false);
  });

  it('keeps the feed ok when only some records were refused, and carries the count', () => {
    const counts = emptyCounts();
    expect(gateRefusals('usgs', NOW, counts, tallyOf([{ a: 1 }, { b: 2 }, { a: 'x' }]), 3)).toBeNull();
    expect(counts.refused).toBe(2);
  });

  it('returns an error report when every record was refused, naming how many and the first problem', () => {
    const report = gateRefusals('ambient', NOW, emptyCounts(), tallyOf([{ b: 1 }, { b: 2 }, { b: 3 }]), 3);
    expect(report?.status).toBe('error');
    expect(report?.error).toMatch(SHAPE_MESSAGE);
    expect(report?.error).toContain('all 3 records were refused');
    expect(report?.error).toContain('a:'); // the path of the first problem
    expect(report?.error).toMatch(/\.$/);
    expect(report?.readings).toEqual([]);
    expect(report?.counts.stationsInArea).toBe(3);
  });

  it('says it plainly when the one record that arrived was refused', () => {
    const report = gateRefusals('ambient', NOW, emptyCounts(), tallyOf([{ b: 1 }]), 1);
    expect(report?.error).toContain('its only record was refused');
  });
});

describe('Ambient: a device field renamed upstream', () => {
  const renamed = () => {
    const body = copy(ambient);
    for (const d of body.data) {
      d.lastData = { temp_f: d.lastData.tempf, dateutc: d.lastData.dateutc };
      delete d.info; // the allow-listed `info` block is gone in every device
    }
    return body;
  };

  it('is an error, not an ok feed with zero readings (inner box)', () => {
    const report = parseAmbient(renamed(), NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(SHAPE_MESSAGE);
    expect(report.error).toContain(`all ${ambient.data.length} records were refused`);
    expect(report.readings).toEqual([]);
  });

  it('is an error for the outer box too', () => {
    const report = parseAmbientOuter(renamed(), NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(SHAPE_MESSAGE);
  });

  it('stays ok with a refused count when one device in the answer is broken', () => {
    const body = copy(ambient);
    body.data.push({ _id: 'x', info: {} });
    const report = parseAmbient(body, NOW);
    expect(report.status).toBe('ok');
    expect(report.counts.refused).toBe(1);
    expect(report.readings).toHaveLength(4);
  });

  it('adds no refused count to a healthy answer', () => {
    expect('refused' in parseAmbient(copy(ambient), NOW).counts).toBe(false);
  });

  it('keeps an empty device list ok', () => {
    expect(parseAmbient({ data: [] }, NOW).status).toBe('ok');
  });
});

describe('USGS: a series field renamed upstream', () => {
  it('is an error when every series fails its schema', () => {
    const body = copy(usgs);
    body.value.timeSeries.push(structuredClone(body.value.timeSeries[0]), structuredClone(body.value.timeSeries[0]));
    for (const ts of body.value.timeSeries) {
      ts.siteInfo = ts.sourceInfo; // `sourceInfo` renamed
      delete ts.sourceInfo;
    }
    const report = parseUsgs(body, NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(SHAPE_MESSAGE);
    expect(report.error).toContain('all 3 records were refused');
  });

  it('stays ok with a refused count when one series is broken', () => {
    const body = copy(usgs);
    body.value.timeSeries.push({ sourceInfo: {} });
    const report = parseUsgs(body, NOW);
    expect(report.status).toBe('ok');
    expect(report.counts.refused).toBe(1);
    expect(report.readings).toHaveLength(1);
  });

  it('keeps an empty timeSeries list ok: no active gauges is a real answer', () => {
    const report = parseUsgs({ value: { timeSeries: [] } }, NOW);
    expect(report.status).toBe('ok');
    expect('refused' in report.counts).toBe(false);
  });
});

describe('NWS: a field renamed upstream', () => {
  const ids = ['KDLH', 'AR992', 'MN046'];
  const station = (id: string) => {
    const s = inv.nws.find((x) => x.id === id);
    if (!s) throw new Error(`fixture station ${id} is not in the inventory`);
    return s;
  };
  const renamedBody = (id: string): Loose => {
    const body = copy(obs[id]);
    body.properties.temp = body.properties.temperature; // `temperature` renamed
    delete body.properties.temperature;
    return body;
  };
  const probe = (id: string, json: unknown): NwsProbe => ({ station: station(id), outcome: { kind: 'ok', json } });
  const missing = (id: string): NwsProbe => ({ station: station(id), outcome: { kind: 'missing' } });

  it('is an error when every answer that arrived is refused, and the known 404s are not counted as refused', () => {
    const probes = [...ids.map((id) => probe(id, renamedBody(id))), missing('A4038'), missing('A4039')];
    const report = parseNws(probes, NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(SHAPE_MESSAGE);
    expect(report.error).toContain('all 3 records were refused');
  });

  it('does not call a feed with only 404s a shape break', () => {
    const report = parseNws([missing('A4038'), missing('A4039')], NOW);
    expect(report.status).toBe('error');
    expect(report.error).not.toMatch(SHAPE_MESSAGE);
  });

  it('stays ok when the 404s are many and the answers that arrived are good', () => {
    const report = parseNws([probe('KDLH', obs.KDLH), missing('A4038'), missing('A4039')], NOW);
    expect(report.status).toBe('ok');
    expect('refused' in report.counts).toBe(false);
  });

  it('stays ok with a refused count when some answers are refused and some are good (a partial break)', () => {
    const report = parseNws([probe('KDLH', obs.KDLH), probe('AR992', renamedBody('AR992')), probe('MN046', renamedBody('MN046'))], NOW);
    expect(report.status).toBe('ok');
    expect(report.counts.refused).toBe(2);
    expect(report.readings.map((r) => r.stationId)).toEqual(['KDLH']);
  });
});

describe('IEM: a row field renamed upstream', () => {
  const inventory = inv.iem;

  it('is an error when every row fails its schema, naming the count', () => {
    const body = copy(iem);
    for (const row of body.data) {
      row.temp_f = row.tmpf; // `tmpf` renamed
      delete row.tmpf;
    }
    const report = parseIem(body, inventory, NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(SHAPE_MESSAGE);
    expect(report.error).toContain(`all ${iem.data.length} records were refused`);
  });

  it('stays ok with a refused count when one row is broken', () => {
    const body = copy(iem);
    body.data.push({ station: 'MN080', network: 'MN_RWIS' });
    const report = parseIem(body, inventory, NOW);
    expect(report.status).toBe('ok');
    expect(report.counts.refused).toBe(1);
  });

  it('keeps the old wording for an answer that held none of the stations asked for', () => {
    const report = parseIem({ data: [] }, inventory, NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(/none of the \d+ stations/);
  });
});

describe('CO-OPS: a field renamed upstream', () => {
  const station = COOPS_STATIONS[0];
  const ok = (json: unknown) => ({ kind: 'ok', json }) as const;
  const renamed = (body: unknown): Loose => {
    const b = copy(body);
    b.readings = b.data; // `data` renamed
    delete b.data;
    return b;
  };

  it('is an error when every product answer is refused', () => {
    const report = parseCoops(
      [
        { station, product: 'air', outcome: ok(renamed(coopsAir)) },
        { station, product: 'water', outcome: ok(renamed(coopsWater)) },
      ],
      NOW,
    );
    expect(report.status).toBe('error');
    expect(report.error).toMatch(SHAPE_MESSAGE);
    expect(report.error).toContain('all 2 records were refused');
  });

  it('stays ok with a refused count when one product is refused and the other answers', () => {
    const report = parseCoops(
      [
        { station, product: 'air', outcome: ok(renamed(coopsAir)) },
        { station, product: 'water', outcome: ok(coopsWater) },
      ],
      NOW,
    );
    expect(report.status).toBe('ok');
    expect(report.counts.refused).toBe(1);
    expect(report.readings.map((r) => r.kind)).toEqual(['water']);
  });

  it('does not call a failed request a shape break', () => {
    const failed = { kind: 'failed', error: 'The request timed out after 20 seconds.' } as const;
    const report = parseCoops(
      [
        { station, product: 'air', outcome: failed },
        { station, product: 'water', outcome: failed },
      ],
      NOW,
    );
    expect(report.status).toBe('error');
    expect(report.error).toBe('The request timed out after 20 seconds.');
  });
});

describe('combining the inner and outer Ambient reports', () => {
  const report = (refused: number | undefined) => {
    const base = parseAmbient(copy(ambient), NOW);
    return { ...base, counts: { ...base.counts, ...(refused === undefined ? {} : { refused }) } };
  };

  it('adds the refused counts of both boxes', () => {
    expect(combineAmbient(report(2), report(3)).counts.refused).toBe(5);
    expect(combineAmbient(report(undefined), report(3)).counts.refused).toBe(3);
  });

  it('adds the four older counts as before and invents no refused count', () => {
    const inner = report(undefined);
    const outer = report(undefined);
    const combined = combineAmbient(inner, outer);
    expect('refused' in combined.counts).toBe(false);
    expect(combined.counts.stationsInArea).toBe(inner.counts.stationsInArea + outer.counts.stationsInArea);
  });
});

describe('the Sources panel line', () => {
  const line = (counts: Partial<SourceCounts>) =>
    sourceCountsLine({ status: 'ok', readings: [], counts: { ...emptyCounts(), ...counts } });

  it('shows the refused count when there is one', () => {
    expect(line({ refused: 3 })).toBe('0 readings · 0 without temperature · 0 unreachable · 0 expired · 3 refused (unexpected shape)');
  });

  it('leaves the line as it was when nothing was refused', () => {
    expect(line({})).toBe('0 readings · 0 without temperature · 0 unreachable · 0 expired');
  });
});
