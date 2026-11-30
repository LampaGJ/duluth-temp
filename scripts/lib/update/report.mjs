// @pocTriage: not a throwaway. The run report of the data updater (issue #58, item run-report): one machine-readable record per run and a short summary
// a person reads. Pure: `buildReport` and `summaryText` take facts and return values; the CLI (scripts/update.mjs) writes the file, prints the summary,
// appends it to the job summary in a workflow, and adds the one `timing` block from its injected clock. Nothing here reads a clock, so the report
// without `timing` is the same for the same run.
import { REFRESH_SOURCES, sourceLine } from '../cache-policy.mjs';

/**
 * The plain line for one freshness decision. A property source of REFRESH_SOURCES prints exactly the line `npm run refresh:property` prints for it
 * (`sourceLine` of scripts/lib/cache-policy.mjs, with its label), so the two commands cannot be read as disagreeing.
 */
export function decisionLine(source, decision) {
  const refresh = REFRESH_SOURCES.find((r) => r.key === source.refreshKey);
  if (refresh && (decision.state === 'fresh' || decision.state === 'due')) {
    const reason = decision.state === 'fresh' ? 'fresh' : decision.reason === 'upstream-of-forced-bake' ? 'forced' : decision.reason;
    return sourceLine({ label: refresh.label, reason, capturedOn: decision.capturedOn, ageDays: decision.ageDays, expiresOn: decision.freshUntil });
  }
  const when = decision.capturedOn === null ? 'no capture recorded' : `captured ${decision.capturedOn}`;
  switch (decision.state) {
    case 'fresh':
      return `${source.key}: ${when}, fresh until ${decision.freshUntil}`;
    case 'due':
      return `${source.key}: ${when}, due (${decision.reason})`;
    case 'shared':
      return `${source.key}: ${decision.note}`;
    default:
      return `${source.key}: ${decision.state}${decision.due ? ' (forced)' : ''}${decision.note ? `: ${decision.note}` : ''}`;
  }
}

/** The requests made per host over the entries' `hosts` (`{ host: count }` each, or null), as one object with the host names in code-unit order. */
function requestsPerHost(sources) {
  const sum = {};
  for (const s of sources) for (const [host, n] of Object.entries(s.hosts ?? {})) sum[host] = (sum[host] ?? 0) + n;
  return Object.fromEntries(Object.entries(sum).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The deterministic report of a run. `sources` are the per-source entries the CLI collected:
 * `{ key, line, state, due, reason, route: 'engine' | 'delegated' | 'none', outcome, requests, hosts, reused, bytes, records, changes, guard, stop, delegated }`.
 */
export function buildReport({ runKey, date, selection, sources, bakes, generators, exitCode, manualSources = [] }) {
  return {
    format: 'duluth-update-report',
    version: 1,
    runKey,
    date,
    selection,
    exitCode,
    totals: {
      sources: sources.length,
      due: sources.filter((s) => s.due).length,
      viaEngine: sources.filter((s) => s.route === 'engine' && s.due).length,
      delegated: sources.filter((s) => s.route === 'delegated' && s.due).length,
      requests: sources.reduce((n, s) => n + (s.requests ?? 0), 0),
      // The requests made per host (counts only, host names in code-unit order): a delegated source's capture script reports none.
      hosts: requestsPerHost(sources),
      bytes: sources.reduce((n, s) => n + (s.bytes ?? 0), 0),
      changed: sources.filter((s) => s.changed).map((s) => s.key),
      // The sources on hold (a registry `hold`): no request, no delegated script, no effect on the exit code.
      held: sources.filter((s) => s.state === 'held').map((s) => s.key),
    },
    sources,
    bakes,
    generators,
    // The sources a routine refresh never runs, with why, the command and what to check (scripts/update.mjs prints them in --plan too).
    manualSources,
  };
}

/**
 * The exit code of a run (docs/specs/data-updater-spec.md, update-command): 4 a schema or completeness failure (an invalid source, a failed delegated
 * capture or a failed bake: the cause is not known to be a publisher stop); 1 a guard refused a change; 3 stopped by a publisher or a budget with work
 * remaining; 0 done or nothing due. The most serious one wins. 2 (usage) is the CLI's own.
 */
export function exitCodeFor(sources, bakes = []) {
  if (sources.some((s) => s.outcome === 'invalid' || s.outcome === 'failed') || bakes.some((b) => b.status === 'failed')) return 4;
  if (sources.some((s) => s.outcome === 'refused')) return 1;
  if (sources.some((s) => s.outcome === 'stopped')) return 3;
  return 0;
}

/** The short readable summary of a report (markdown-friendly plain text: it is printed, and appended to a workflow's job summary). */
export function summaryText(report) {
  const lines = [`update ${report.runKey} (date ${report.date}): exit ${report.exitCode}`];
  const t = report.totals;
  lines.push(
    `${t.sources} sources, ${t.due} due (${t.viaEngine} through the engine, ${t.delegated} delegated), ${t.requests} requests, ${t.bytes} bytes; changed: ${t.changed.length === 0 ? 'none' : t.changed.join(', ')}`,
  );
  const perHost = Object.entries(t.hosts ?? {});
  if (perHost.length > 0) lines.push(`requests per host: ${perHost.map(([host, n]) => `${host} ${n}`).join(', ')}`);
  for (const s of report.sources) {
    if (!s.due) continue;
    const facts = [s.route === 'delegated' ? `delegated to ${s.delegated?.script}` : s.route === 'engine' ? 'via the engine' : 'no fetch'];
    if (s.outcome) facts.push(s.outcome);
    if (s.route === 'engine') facts.push(`${s.requests} requests, ${s.reused} reused`);
    if (s.records !== null && s.records !== undefined) facts.push(`${s.records} records`);
    if (s.bytes) facts.push(`${s.bytes} bytes`);
    if (s.changes)
      facts.push(
        `changes ${Object.entries(s.changes)
          .map(([k, c]) => `${k} +${c.added} -${c.removed} ~${c.changed}`)
          .join(', ')}`,
      );
    if (s.guard) facts.push(`guard ${s.guard.accept ? 'accepted' : `refused: ${s.guard.reasons.join('; ')}`}`);
    lines.push(`- ${s.key}: ${facts.join(', ')}`);
    // One-line facts the source's finish function reported (for example the rows of unlisted networks a state answer held and the capture dropped).
    for (const note of s.notes ?? []) lines.push(`  ${note}`);
    if (s.stop)
      lines.push(`  stopped (${s.stop.code}): ${s.stop.message}${s.stop.remaining ? `; remaining: ${s.stop.remaining.batches ?? 'unknown number of'} batches, next ${s.stop.remaining.next}` : ''}`);
    if (s.error && !s.stop) lines.push(`  ${s.error}`);
  }
  for (const s of report.sources) if (s.state === 'held') lines.push(`held (never run by a class run): ${s.line.startsWith(`${s.key}:`) ? s.line : `${s.key}: ${s.line}`}`);
  for (const b of report.bakes)
    lines.push(`- bake ${b.script}: ${b.status}${b.outputs.length > 0 ? ` (${b.outputs.map((o) => `${o.path} ${o.sha256 === null ? 'absent' : o.sha256.slice(0, 12)}`).join(', ')})` : ''}`);
  for (const g of report.generators) lines.push(`- generated ${g.script}: ${g.status}`);
  if ((report.manualSources ?? []).length > 0) {
    lines.push('manual sources (never run by a routine refresh):');
    for (const m of report.manualSources) lines.push(`- ${m.key}: ${m.reason}`, `  run by hand: ${m.command}`, `  check afterwards: ${m.check}`);
  }
  return `${lines.join('\n')}\n`;
}
