// The property bake's printed report (scripts/build-property.mjs), as pure lines of text. No clock, no I/O: the same facts give the same lines.
//
// The bake runs in a public CI job, so its log is public. By default the report is COUNTS ONLY: rows, lots, owners, matches, statuses, file sizes and hashes.
// It names no owner, mailing address, spelling or licence holder. Two named lists exist for a person at a terminal and appear only with `showOwners`
// (`node scripts/build-property.mjs --show-owners`): the largest owners with their most common licence holder, and the owners that merged the most spellings
// with their mailing addresses.

const pct = (a, b) => `${((100 * a) / b).toFixed(1)}%`;

/**
 * The report's lines. `r`: `basis`; `lots` (`rows`, `lots`, `pieces`, `repeatedLotNumbers`, `noGeometry`, `homesteadY`, `homesteadOther`, `disagreeingLots`,
 * `disagreeingFields`); `owners` (the ranked owners); `buildings` (`records`, `linked`); `counts` (`rentalLicensed`, `rentalStandIn`); `roster` or null (`records`,
 * `dropped`, `counts`); `status` or null (`perStatus`, `demolition`, `flags`, `condemnedOrVacantAlsoLicensed`, `sources`); `changesNote`; `recent` (`window`, `counts`,
 * `kept`, `skipped`); `files` (`name`, `bytes`, `gzip`, `sha256`); `useClasses` (`[name, lots]` pairs, already ordered); `topHolder(rank)` (the most common licence
 * holder of an owner; called only with `showOwners`). Everything is a count or a name of a category: no party name is printed unless `showOwners` is true.
 */
export function reportLines(r, { showOwners = false, showPremises = false } = {}) {
  const lines = [];
  lines.push(`rental basis: ${r.basis}`);
  lines.push(
    `rows ${r.lots.rows}, lots ${r.lots.lots} (distinct lot numbers), pieces ${r.lots.pieces} (further map features of ${r.lots.repeatedLotNumbers} repeated lot numbers); no outline ${r.lots.noGeometry}; owners ${r.owners.length}; homestead flag Y ${r.lots.homesteadY}, other non-empty ${r.lots.homesteadOther}`,
  );
  lines.push(`lots whose pieces disagree ${r.lots.disagreeingLots} ${JSON.stringify(r.lots.disagreeingFields)} (each piece takes its primary row's record)`);
  lines.push(`buildings ${r.buildings.records}; linked to a lot ${r.buildings.linked} (${pct(r.buildings.linked, r.buildings.records)})`);
  lines.push(`rental licensed ${r.counts.rentalLicensed}, stand-in ${r.counts.rentalStandIn} (lots)`);
  if (r.roster !== null) lines.push(`roster: records ${r.roster.records} (dropped ${r.roster.dropped}); counts ${JSON.stringify(r.roster.counts)}`);
  if (r.status !== null) {
    lines.push(
      `status per designation (lots): ${Object.entries(r.status.perStatus)
        .map(([s, n]) => `${s} ${n}`)
        .join(', ')}`,
    );
    lines.push(
      `demolition: by permit ${r.status.demolition.permit}, by licence only ${r.status.demolition.licence}, rebuilt and not marked ${r.status.demolition.rebuiltNotMarked} ${JSON.stringify(r.status.demolition.rebuiltBy)}`,
    );
    lines.push(`flags ${JSON.stringify(r.status.flags)}; condemned or vacant lots with an active rental licence ${r.status.condemnedOrVacantAlsoLicensed}`);
    lines.push(`status sources: ${JSON.stringify(r.status.sources)}`);
  }
  if (r.liquor === null) lines.push('liquor licences: no council list in the cache (nothing was placed)');
  else if (r.liquor !== undefined) {
    const q = r.liquor;
    const placed = q.byMethod.address + q.byMethod['place-name'] + q.byMethod['matter-address'];
    lines.push(
      `liquor licences ${q.licences} (council list ${q.matter.file}, ${q.matter.date}): placed ${placed} (address ${q.byMethod.address}, place-name ${q.byMethod['place-name']}, matter-address ${q.byMethod['matter-address']}; ${q.nearestLot} by the nearest lot), ambiguous ${q.ambiguous}, unmatched ${q.unmatched}`,
    );
    lines.push(`lots with a licence ${q.lots}; named places read ${q.places}; council matters read ${q.councilMatters}`);
    lines.push(`liquor per category (placed of licences): ${q.perCategory.map(([name, total, ok]) => `${name} ${ok} of ${total}`).join('; ')}`);
    if (showPremises) {
      lines.push('the licences that were not placed (method, category, trade name, licensee):');
      for (const n of q.notPlaced) lines.push(`  ${n.method} | ${n.category} | ${n.trade} | ${n.licensee}`);
      lines.push('the licences that were placed (method, pass, name used, trade name, named place, lot address, nearest-lot flag):');
      for (const m of q.matched ?? []) lines.push(`  ${m.method} | ${m.pass} | ${m.via} | ${m.trade} | ${m.placeName} | ${m.where}${m.near ? ' | near' : ''}`);
    }
  }
  lines.push(r.changesNote);
  lines.push(`recent dated records (${r.recent.window.from} to ${r.recent.window.to}): ${JSON.stringify(r.recent.counts)}; kept ${r.recent.kept}; left out ${JSON.stringify(r.recent.skipped)}`);
  for (const f of r.files) lines.push(`public/property/${f.name}: ${f.bytes} bytes, gzip ${f.gzip}, sha256 ${f.sha256}`);
  lines.push(`use classes (lots): ${r.useClasses.map(([c, n]) => `${c}=${n}`).join('; ')}`);
  if (showOwners) {
    lines.push('the 15 largest owners by rental lots (rank, name, rental lots, rental units, rental value, all lots, total value, spellings merged, most common licence holder):');
    r.owners
      .slice(0, 15)
      .forEach((o, i) => lines.push(`  ${i + 1}. ${o.name} | ${o.rentalParcels} | ${o.rentalUnits} | ${o.rentalValue} | ${o.parcels} | ${o.value} | ${o.aliases.length} | ${r.topHolder(i)}`));
    const byAliases = r.owners
      .map((o, i) => ({ i, o }))
      .sort((a, b) => b.o.aliases.length - a.o.aliases.length || a.i - b.i)
      .slice(0, 8);
    lines.push('the owners that merged the most spellings (name, spellings, lots, mailing address):');
    for (const { o } of byAliases) lines.push(`  ${o.name} | ${o.aliases.length} | ${o.parcels} | ${o.mail}`);
  } else {
    lines.push('owner names and mailing addresses are not printed (pass --show-owners to list the largest owners and the most merged spellings)');
  }
  return lines;
}
