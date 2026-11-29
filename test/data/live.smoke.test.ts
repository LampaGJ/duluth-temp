// A real-network smoke run. Skipped unless LIVE=1:
//   LIVE=1 npx vitest run test/data/live.smoke.test.ts
import { describe, expect, it } from 'vitest';
import { loadModelField, loadPointEstimate, loadSnapshot } from '../../src/data';

// The project has no Node type definitions; this is the only Node global the file reads.
declare const process: { env: Record<string, string | undefined> };

describe.skipIf(process.env.LIVE !== '1')('live data layer', () => {
  it('loads a snapshot from the five real sources', async () => {
    const snap = await loadSnapshot();
    console.log(`generatedAt ${snap.generatedAt}`);
    for (const s of snap.sources) {
      const c = s.counts;
      console.log(
        `${s.source.padEnd(8)} ${s.status.padEnd(5)} area=${c.stationsInArea} readings=${s.readings.length} ` +
          `withoutTemp=${c.withoutTemperature} unreachable=${c.unreachable} expired=${c.expired}` +
          (s.error ? ` error="${s.error}"` : ''),
      );
      if (s.windCounts) console.log(`         wind ${JSON.stringify(s.windCounts)}`);
    }
    console.log(`stations with wind ${snap.stations.filter((s) => s.wind).length} of ${snap.stations.length}`);
    const stale = snap.stations.filter((s) => s.stale).length;
    const suspect = snap.stations.filter((s) => s.suspect);
    console.log(`merged stations=${snap.stations.length} stale=${stale} suspect=${suspect.length}`);
    for (const s of suspect) console.log(`  suspect: ${s.key} ${s.name} ${s.headline.tempC} C`);
    console.log(`summary ${JSON.stringify(snap.summary)}`);
    expect(snap.sources.map((s) => s.source)).toEqual(['nws', 'iem', 'ambient', 'coops', 'usgs']);
    expect(snap.stations.length).toBeGreaterThan(0);
  }, 60_000);

  it('loads the model grid and a point estimate', async () => {
    const field = await loadModelField();
    console.log(
      `model field ${field.cols}x${field.rows} validAt ${field.validAt} ` +
        `min ${Math.min(...field.tempC)} max ${Math.max(...field.tempC)}`,
    );
    expect(field.tempC).toHaveLength(143);
    console.log(
      `model wind ${field.wind ? `speed ${Math.min(...field.wind.speedMs)}..${Math.max(...field.wind.speedMs)} m/s` : 'none'}`,
    );
    const point = await loadPointEstimate(46.7867, -92.1005);
    console.log(`point estimate ${JSON.stringify(point)}`);
    expect(typeof point.tempC).toBe('number');
  }, 60_000);
});
