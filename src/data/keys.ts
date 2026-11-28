// Station keys: the same physical station appears in several sources under different ids
// and slightly different coordinates, so the merge joins on a canonical id, never on distance.
import type { SourceId } from '../contract';

/** CO-OPS gauge id to its NWS location id. Add a row here when a gauge is added to the CO-OPS list. */
const COOPS_ALIASES: Readonly<Record<string, string>> = {
  '9099064': 'DULM5',
};

/**
 * The cross-source key for one station id.
 *
 * - `nws` and `iem` share one namespace (NWS location ids). A 4-character NWS id `K???` loses
 *   its K (NWS `KDLH` is IEM `DLH`), and a leading `COOP` or `NDBC` prefix is removed from NWS ids.
 *   IEM ids are already in that form, so they pass through unchanged.
 * - `coops` ids go through the alias table; an unknown gauge stays in its own `coops:` namespace.
 * - `ambient` and `usgs` ids stay in their own namespaces.
 */
export function canonicalStationKey(source: SourceId, id: string): string {
  switch (source) {
    case 'nws': {
      if (/^K[A-Z0-9]{3}$/.test(id)) return id.slice(1);
      if (id.startsWith('COOP')) return id.slice(4);
      if (id.startsWith('NDBC')) return id.slice(4);
      return id;
    }
    case 'iem':
      return id;
    case 'coops':
      return COOPS_ALIASES[id] ?? `coops:${id}`;
    case 'ambient':
      return `ambient:${id}`;
    case 'usgs':
      return `usgs:${id}`;
  }
}
