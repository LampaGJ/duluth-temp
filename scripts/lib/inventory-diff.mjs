// Compares two station inventories (src/data/inventory.json) and says whether the newer one may replace the older.
//
// Pure: no file, clock or network access. The caller parses both inventories with InventorySchema first
// (scripts/check-inventory-change.mjs does), so this file reads only the fields the schema guarantees.
//
// Why it exists: the scheduled capture (.github/workflows/inventory.yml) commits to `main`, and a partial outage
// at NWS or IEM returns a short list with no error. A short list must not empty the public map, so a change that
// loses more than MAX_LOSS_FRACTION of a network's stations, or leaves a network with none, is refused.

/** A change is refused when more than this share of the old stations is gone (20 percent exactly is accepted). */
export const MAX_LOSS_FRACTION = 0.2;

/** Code-unit order, never locale order, so the report is the same on every machine. */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** One station key per list entry. An IEM id repeats across networks, so its key carries the network. */
const nwsKey = (s) => s.id;
const iemKey = (s) => `${s.id}|${s.network}`;

function compareKeys(oldKeys, newKeys) {
  const before = new Set(oldKeys);
  const after = new Set(newKeys);
  return {
    before: before.size,
    after: after.size,
    added: [...after].filter((k) => !before.has(k)).sort(compare),
    removed: [...before].filter((k) => !after.has(k)).sort(compare),
  };
}

/** Station keys per IEM network name. */
function byIemNetwork(list) {
  const groups = new Map();
  for (const s of list) {
    const keys = groups.get(s.network);
    if (keys) keys.push(iemKey(s));
    else groups.set(s.network, [iemKey(s)]);
  }
  return groups;
}

/**
 * @param {{ nws: Array<{ id: string }>, iem: Array<{ id: string, network: string }> }} oldInv the committed inventory
 * @param {{ nws: Array<{ id: string }>, iem: Array<{ id: string, network: string }> }} newInv the fresh capture
 * @param {{ maxLossFraction?: number }} [options]
 */
export function diffInventory(oldInv, newInv, options = {}) {
  const maxLoss = options.maxLossFraction ?? MAX_LOSS_FRACTION;
  const nws = compareKeys(oldInv.nws.map(nwsKey), newInv.nws.map(nwsKey));
  const iem = compareKeys(oldInv.iem.map(iemKey), newInv.iem.map(iemKey));

  const oldGroups = byIemNetwork(oldInv.iem);
  const newGroups = byIemNetwork(newInv.iem);
  const iemNetworks = {};
  for (const name of [...new Set([...oldGroups.keys(), ...newGroups.keys()])].sort(compare)) {
    iemNetworks[name] = compareKeys(oldGroups.get(name) ?? [], newGroups.get(name) ?? []);
  }

  const reasons = [];
  for (const [label, net] of [
    ['NWS', nws],
    ['IEM', iem],
  ]) {
    if (net.after === 0) reasons.push(`${label} dropped to zero stations (it had ${net.before})`);
    else if (net.removed.length > net.before * maxLoss) {
      reasons.push(`${label} lost ${net.removed.length} of ${net.before} stations (more than ${Math.round(maxLoss * 100)} percent)`);
    }
  }
  // A whole IEM network can vanish while the IEM total stays inside the limit (a small network, a large total).
  for (const [name, net] of Object.entries(iemNetworks)) {
    if (net.before > 0 && net.after === 0) reasons.push(`IEM network ${name} dropped to zero stations (it had ${net.before})`);
  }

  return { networks: { nws, iem }, iemNetworks, verdict: { accept: reasons.length === 0, reasons } };
}

const LIST_LIMIT = 25;
const idList = (label, ids) => {
  if (ids.length === 0) return [];
  const shown = ids.slice(0, LIST_LIMIT).join(', ');
  return [`${label}: ${shown}${ids.length > LIST_LIMIT ? `, and ${ids.length - LIST_LIMIT} more` : ''}`];
};

/** Plain text for a log and a commit message. The first line is always the one-line `counts:` summary. */
export function formatDiff(diff) {
  const { nws, iem } = diff.networks;
  const part = (label, n) => `${label} +${n.added.length} -${n.removed.length} (${n.before} -> ${n.after})`;
  const lines = [`counts: ${part('NWS', nws)}, ${part('IEM', iem)}`];
  lines.push(`verdict: ${diff.verdict.accept ? 'accepted' : 'refused'}`);
  for (const reason of diff.verdict.reasons) lines.push(`reason: ${reason}`);
  lines.push(...idList('NWS added', nws.added), ...idList('NWS removed', nws.removed));
  lines.push(...idList('IEM added', iem.added), ...idList('IEM removed', iem.removed));
  return lines.join('\n');
}
