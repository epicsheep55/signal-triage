import { REQUIRED_CLEAN_TICKS, STATE_LABEL, analyze, layers } from './engine.js';
import type { Analysis, Finding, Window } from './engine.js';
import { clock, timeAt } from './trace.js';
import type { Trace } from './trace.js';

/** Round the raw counts once. Reserve 0% and 100% for exact outcomes. */
export function formatRate(observed: number, failures: number): string {
  if (observed === 0) return '—';
  const passed = observed - failures;
  if (passed === 0) return '0%';
  if (failures === 0) return '100%';
  if (passed * 1000 < observed) return '<0.1%';
  if (failures * 1000 < observed) return '>99.9%';
  const tenths = Math.round(passed * 1000 / observed);
  return `${Math.floor(tenths / 10)}.${tenths % 10}%`;
}

export function formatMs(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('en-US') + ' ms';
}

export function amount(n: number, singular: string, plural = singular + 's'): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

export function span(trace: Trace, first: number, last: number): string {
  return first === last ? clock(trace, first) : `${clock(trace, first)}–${clock(trace, last)}`;
}

export function recoveryText(trace: Trace, a: Analysis): string {
  const streak = `${a.cleanTicks} of ${REQUIRED_CLEAN_TICKS} consecutive clear intervals`;
  switch (a.state) {
    case 'active': return 'A failed check remains in the last recorded interval.';
    case 'verifying': return `${streak} observed for every affected client.`;
    case 'recovered': return `All affected clients passed ${REQUIRED_CLEAN_TICKS} consecutive checks by ${clock(trace, a.verifiedAt!)} UTC and stayed clear through the cutoff.`;
    case 'unknown': return 'The selected window has no observations. No service state can be inferred.';
    case 'incomplete': return a.failures
      ? 'At least one affected client is missing at the cutoff. Recovery cannot be verified.'
      : 'Observed checks passed, but missing samples prevent a complete assessment.';
    case 'clear': return 'Every expected check in this window returned an HTTP 2xx response.';
  }
}

export function findingScope(finding: Finding): string {
  const scope = finding.sites.length === 1 ? finding.sites[0] : amount(finding.sites.length, 'site');
  return `${scope} · ${amount(finding.clients.length, 'client')}`;
}

export function toReport(trace: Trace, window?: Window) {
  const a = analyze(trace, window);
  return {
    reportVersion: 1,
    trace: { title: trace.title, service: trace.service, intervalSeconds: trace.intervalSeconds },
    window: { ...a.window, startUtc: timeAt(trace, a.window.from), endExclusiveUtc: timeAt(trace, a.window.to) },
    observed: a.rows.length,
    expected: a.expected,
    failures: a.failures,
    successRatePct: a.successRate === null ? null : Number(a.successRate.toFixed(3)),
    p95ElapsedMs: a.p95Ms,
    affectedClients: a.affected,
    affectedSites: a.affectedSites,
    state: a.state,
    firstFailureUtc: a.firstFailure === null ? null : timeAt(trace, a.firstFailure),
    lastFailureUtc: a.lastFailure === null ? null : timeAt(trace, a.lastFailure),
    verifiedAtUtc: a.verifiedAt === null ? null : timeAt(trace, a.verifiedAt),
    endingCleanTicks: a.lastFailure === null ? null : a.cleanTicks,
    recovery: recoveryText(trace, a),
    path: a.path,
    findings: a.findings.map(f => ({ ...f, firstUtc: timeAt(trace, f.first), lastUtc: timeAt(trace, f.last) })),
    scopeNote: 'Based on supplied samples only. Evidence strength describes repeated symptoms, not root-cause certainty.',
  };
}

export function markdown(trace: Trace, window?: Window): string {
  const r = toReport(trace, window);
  const lines = [
    `# ${trace.title}`, '',
    `**${trace.service}** · ${STATE_LABEL[r.state]}`, '',
    `Window from ${r.window.startUtc} up to but excluding ${r.window.endExclusiveUtc}. One interval every ${trace.intervalSeconds} seconds.`, '',
    '## Impact', '',
    `- ${r.failures} failed out of ${r.observed} observed checks (${r.expected - r.observed} missing).`,
    `- Successful checks · ${formatRate(r.observed, r.failures)}`,
    `- P95 elapsed across timed journeys · ${formatMs(r.p95ElapsedMs)}`,
    `- Affected clients · ${r.affectedClients.join(', ') || 'None observed'}`,
    `- Affected sites · ${r.affectedSites.join(', ') || 'None observed'}`,
    ...(r.firstFailureUtc ? [`- First and last failed checks · ${r.firstFailureUtc} and ${r.lastFailureUtc}`] : []),
    '', r.recovery, '',
    '## Stage accounting', '',
    '| Stage | Attempted | Failed | Skipped |',
    '| --- | ---: | ---: | ---: |',
    ...layers.map(l => `| ${l.toUpperCase()} | ${r.path[l].attempted} | ${r.path[l].failed} | ${r.observed - r.path[l].attempted} |`),
    '',
  ];

  for (const f of r.findings) {
    lines.push(`## ${f.title}`, '',
      `${f.support} evidence · ${f.count} of ${r.failures} failures · ${findingScope(f)}`, '',
      `First observed ${f.firstUtc}. Last observed ${f.lastUtc}.`, '',
      `Clients · ${f.clients.join(', ')}`, '',
      f.detail, '',
      ...f.reasons.map(text => '- ' + text), '',
      '**Limits**', '',
      ...[f.caution, ...f.caveats].map(text => '- ' + text), '',
      '**Next check**', '', f.action, '');
  }
  lines.push('---', '', r.scopeNote, '',
    'Elapsed time sums measured DNS, TCP and HTTP durations, including timeouts. Checks without a timed stage are excluded. Missing observations are excluded from the success rate.', '');
  return lines.join('\n');
}
