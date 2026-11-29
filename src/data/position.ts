// Position check: a station whose reported position is probably a default, not where it stands.
// Pure; nothing here reads the clock or the network.
//
// Two clauses mark a station as "position not set" (`Station.positionNotSet`):
//   (a) its coordinates equal a known default point to 4 decimals (`DEFAULT_POINTS`);
//   (b) two or more CITIZEN stations with DIFFERENT names share exactly the same coordinates to 5 decimals.
//       Then every one of those citizen stations is suspect, because at most one can stand there. The name
//       stands in for the owner: the feeds strip owner details, and a station's name is its owner's label
//       for it. The same name at one point is one station seen twice, not a clash.
//       An agency (government or research) station is never marked by clause (b): its position is surveyed.
//       Live data showed why: an airport's agency station and the citizen feed's copy of the same airport
//       (for example "Duluth International Airport" and "KDLH") carry different names at one real point,
//       and a citizen station beside an agency station is that duplicate feed, not a second owner.

import type { Operator, SourceId, SourceReport, Station } from '../contract';

/** A point that geocoders and weather apps hand out when a person never entered where the station stands. */
export interface DefaultPoint {
  lat: number;
  lon: number;
  /** Why this point is known to be a default. */
  why: string;
}

/**
 * Known default points. Add a point only when more than one station is seen at it, or when it is
 * the geocoded centre of a town. Compared to 4 decimals (about 11 metres).
 */
export const DEFAULT_POINTS: readonly DefaultPoint[] = [
  { lat: 46.7867, lon: -92.1005, why: 'The geocoded centre of Duluth, Minnesota, which an unset station falls back to.' },
];

const to4 = (v: number): number => Math.round(v * 1e4);
const to5 = (v: number): number => Math.round(v * 1e5);

/** True when the coordinates equal a known default point to 4 decimals. */
export function isDefaultPoint(lat: number, lon: number): boolean {
  return DEFAULT_POINTS.some((p) => to4(p.lat) === to4(lat) && to4(p.lon) === to4(lon));
}

/** Which clause caught a station. A station caught by both is labelled `default-point`. */
export type PositionClause = 'default-point' | 'shared-point';

const nameKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The stations whose position is not set, by key, with the clause that caught each. Stations are
 * judged together because clause (b) compares them with each other.
 */
export function classifyPositions(
  stations: readonly { key: string; name: string; lat: number; lon: number; operator: Operator }[],
): Map<string, PositionClause> {
  const out = new Map<string, PositionClause>();
  const byPoint = new Map<string, { key: string; name: string }[]>(); // citizen stations only
  for (const s of stations) {
    if (isDefaultPoint(s.lat, s.lon)) out.set(s.key, 'default-point');
    if (s.operator !== 'citizen') continue;
    const id = `${to5(s.lat)},${to5(s.lon)}`;
    const group = byPoint.get(id);
    if (group) group.push(s);
    else byPoint.set(id, [s]);
  }
  for (const group of byPoint.values()) {
    if (new Set(group.map((s) => nameKey(s.name))).size < 2) continue;
    for (const s of group) if (!out.has(s.key)) out.set(s.key, 'shared-point');
  }
  return out;
}

/**
 * The reports with `positionCounts` added to each source that reports a station whose position is not set.
 * A station counts for a source when one of that source's readings of it carries the station's own coordinates
 * (to 5 decimals), so a source that places the station somewhere else is not blamed. A source with no such
 * station is returned as it was (no `positionCounts` property), so existing whole-report comparisons keep holding.
 */
export function withPositionCounts(reports: readonly SourceReport[], stations: readonly Station[]): SourceReport[] {
  const counts = new Map<SourceId, number>();
  for (const s of stations) {
    if (!s.positionNotSet) continue;
    const sources = new Set<SourceId>();
    for (const r of s.readings) if (to5(r.lat) === to5(s.lat) && to5(r.lon) === to5(s.lon)) sources.add(r.source);
    for (const id of sources) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return reports.map((r) => {
    const notSet = counts.get(r.source) ?? 0;
    return notSet > 0 ? { ...r, positionCounts: { notSet } } : r;
  });
}
