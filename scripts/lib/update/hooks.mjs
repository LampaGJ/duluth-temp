// @pocTriage: not a throwaway. The change and guard hooks of the data updater (issue #58, item change-and-guard-hooks). Pure: no clock, no file, no
// network. scripts/update.mjs runs the guard on the previous and the new pinned value BEFORE it pins, so a refused capture leaves the previous file.
//
// THE GUARD. A source may declare `guard` in the registry (./schema.mjs): collections of keyed records, an allowed loss share and optional groups.
// A new capture is refused when a collection drops to zero, loses more than the share of its keys, or a group that had records has none. This is the
// rule of scripts/lib/inventory-diff.mjs written once for any source; the station inventory's registry entry declares it (20 percent, NWS and IEM, IEM
// grouped by network), and test/update-hooks.test.ts shows the same verdict and reasons on the cases of that module's test. The module itself stays:
// scripts/check-inventory-change.mjs and the inventory workflow still call it.
//
// THE CHANGE HOOK. A source may name a hook by reference (`changeHook`: an export of a lib file and the bake that calls it today). The property table's
// hook is `diffLotTables` of scripts/lib/property-changes.mjs, which scripts/build-property.mjs calls; nothing here calls it, so its behaviour is unchanged.

/** Code-unit order, never locale order. */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const keyOf = (fields) => (rec) => fields.map((f) => String(rec?.[f] ?? '')).join('|');
/** The list at a top-level key of the pinned value; `$` is the value itself (a pinned array or ndjson file). Anything else missing reads as empty. */
const listAt = (value, path) => {
  if (path === '$') return Array.isArray(value) ? value : [];
  return value !== null && typeof value === 'object' && Array.isArray(value[path]) ? value[path] : [];
};

/** `{ before, after, added, removed, changed }` over two keyed lists (unique keys; `changed`: same key, different record). */
function compareKeyed(oldList, newList, key) {
  const before = new Map(oldList.map((r) => [key(r), JSON.stringify(r)]));
  const after = new Map(newList.map((r) => [key(r), JSON.stringify(r)]));
  let added = 0;
  let changed = 0;
  for (const [k, v] of after) {
    if (!before.has(k)) added++;
    else if (before.get(k) !== v) changed++;
  }
  const removed = [...before.keys()].filter((k) => !after.has(k)).length;
  return { before: before.size, after: after.size, added, removed, changed };
}

function groups(list, groupBy, key) {
  const out = new Map();
  for (const r of list) {
    const g = String(r?.[groupBy] ?? '');
    const keys = out.get(g);
    if (keys) keys.add(key(r));
    else out.set(g, new Set([key(r)]));
  }
  return out;
}

/**
 * The guard verdict for replacing `previous` with `next` (the parsed pinned values; `previous` null for a first capture):
 * `{ accept, reasons, collections: { [name]: counts }, groups: { [collection]: { [group]: { before, after } } } }`.
 */
export function guardCapture(guard, previous, next) {
  const reasons = [];
  const collections = {};
  const grouped = {};
  for (const c of guard.collections) {
    const key = keyOf(c.key);
    const counts = compareKeyed(previous === null ? [] : listAt(previous, c.path), listAt(next, c.path), key);
    collections[c.name] = counts;
    if (previous === null) continue;
    if (counts.after === 0) reasons.push(`${c.name} dropped to zero ${guard.noun} (it had ${counts.before})`);
    else if (counts.removed > counts.before * guard.maxLossShare)
      reasons.push(`${c.name} lost ${counts.removed} of ${counts.before} ${guard.noun} (more than ${Math.round(guard.maxLossShare * 100)} percent)`);
  }
  for (const c of guard.collections) {
    if (c.groupBy === null) continue;
    const key = keyOf(c.key);
    const oldGroups = groups(previous === null ? [] : listAt(previous, c.path), c.groupBy, key);
    const newGroups = groups(listAt(next, c.path), c.groupBy, key);
    const out = {};
    for (const name of [...new Set([...oldGroups.keys(), ...newGroups.keys()])].sort(compare)) {
      const before = oldGroups.get(name)?.size ?? 0;
      const after = newGroups.get(name)?.size ?? 0;
      out[name] = { before, after };
      if (previous !== null && before > 0 && after === 0) reasons.push(`${c.groupLabel ?? c.name} ${name} dropped to zero ${guard.noun} (it had ${before})`);
    }
    grouped[c.name] = out;
  }
  return { accept: reasons.length === 0, reasons, collections, groups: grouped };
}

/**
 * The change hook a source names, resolved through `load(path)` (an injected `import`), or null when it names none. Throws when the module does not
 * export a function of that name, so a renamed hook stops the run instead of reporting no changes.
 */
export async function resolveChangeHook(source, load) {
  if (source.changeHook === null) return null;
  const mod = await load(source.changeHook.path);
  const fn = mod[source.changeHook.name];
  if (typeof fn !== 'function') throw new Error(`${source.key}: ${source.changeHook.path} exports no function ${source.changeHook.name}`);
  return fn;
}
