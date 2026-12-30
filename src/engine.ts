import type { Client, Sample, Trace } from './trace.js';

export const REQUIRED_CLEAN_TICKS = 3;
export const WIFI_THRESHOLDS = { signalDbm: -75, lossPct: 20 };
export const HIGH_POOL_PCT = 95;

export type Layer = 'dhcp' | 'dns' | 'tcp' | 'http';
export type Kind = 'wifi' | 'dhcp' | 'dns' | 'tcp' | 'server' | 'response' | 'wait';
export type State = 'active' | 'verifying' | 'recovered' | 'clear' | 'incomplete' | 'unknown';
export type Support = 'Strong' | 'Moderate' | 'Limited';

interface Advice {
  title: string;
  detail: string;
  action: string;
  caution: string;
}

export const GUIDE: Record<Kind, Advice> = {
  dns: {
    title: 'DNS resolution failure',
    detail: 'Clients could not resolve the service name. Connection and HTTP checks were skipped.',
    action: 'Compare resolver logs with the affected sites and time window. Check for record changes and upstream delays.',
    caution: 'A failed lookup alone cannot distinguish a resolver outage from a path problem or an invalid record.',
  },
  dhcp: {
    title: 'DHCP lease failure',
    detail: 'Clients had no usable lease. No downstream stages ran on those checks.',
    action: 'Review lease consumption, relay health and address assignment history for the affected segment.',
    caution: 'Pool pressure is a clue. Lease failures may also involve a relay, server availability or configuration.',
  },
  tcp: {
    title: 'TCP connection failure',
    detail: 'Name resolution succeeded but clients could not open a connection to the service.',
    action: 'Compare connection refusals and timeouts with listener health, routing events and deployment logs.',
    caution: 'Connection failures do not identify which device or service interrupted the path.',
  },
  wifi: {
    title: 'Wi-Fi impairment suspected',
    detail: 'A timeout coincided with a weak wireless signal and substantial packet loss on the same client.',
    action: 'Compare access point and roaming events with healthy peers before escalating to the service owner.',
    caution: 'The radio symptoms are correlated with timeouts. They do not prove a wireless root cause.',
  },
  server: {
    title: 'HTTP service errors',
    detail: 'The service path returned a 5xx response after DNS and TCP succeeded.',
    action: 'Check gateway and application logs for this interval. Compare error codes with deployment events.',
    caution: 'A 5xx response can come from an intermediary or the application. The trace does not identify the origin.',
  },
  response: {
    title: 'Unexpected HTTP response',
    detail: 'The service responded outside the expected 2xx range with a redirect or client error.',
    action: 'Check the expected response, route and access policy with the service owner.',
    caution: 'An expected redirect or access check can look like a failed journey under a 2xx-only contract.',
  },
  wait: {
    title: 'HTTP response timeout',
    detail: 'DNS and TCP succeeded but an HTTP response did not arrive within the recorded wait.',
    action: 'Review server response times, client timeout budgets and upstream dependency logs.',
    caution: 'The recorded wait cannot distinguish a slow response from a stalled path after TCP connected.',
  },
};

export const STATE_LABEL: Record<State, string> = {
  active: 'Active at cutoff',
  verifying: 'Verifying recovery',
  recovered: 'Recovered',
  clear: 'No observed failures',
  incomplete: 'Coverage gap',
  unknown: 'No observations',
};

export interface Window {
  from: number; // inclusive tick
  to: number;   // exclusive tick
}

export interface Observation {
  sample: Sample;
  source: Client;
  firstFailure: Layer | null;
  kind: Kind | null;
  elapsedMs: number | null;
}

export interface Bucket {
  tick: number;
  rows: Observation[];
  failed: number;
  p95Ms: number | null;
}

export interface Finding {
  kind: Kind;
  title: string;
  detail: string;
  action: string;
  caution: string;
  count: number;
  clients: string[];
  sites: string[];
  first: number;
  last: number;
  support: Support;
  reasons: string[];
  caveats: string[];
  peerChecks: {
    sameSite: number;
    otherSites: number;
    healthySameSite: number;
    healthyOtherSites: number;
    simultaneousSites: number;
  };
}

export interface Analysis {
  window: Window;
  rows: Observation[];
  buckets: Bucket[];
  expected: number;
  failures: number;
  affected: string[];
  affectedSites: string[];
  successRate: number | null;
  p95Ms: number | null;
  state: State;
  firstFailure: number | null;
  lastFailure: number | null;
  cleanTicks: number;
  verifiedAt: number | null;
  findings: Finding[];
  path: Record<Layer, { attempted: number; failed: number }>;
}

export const layers: readonly Layer[] = ['dhcp', 'dns', 'tcp', 'http'];

function classify(sample: Sample, source: Client): Pick<Observation, 'firstFailure' | 'kind'> {
  if (sample.dhcp !== 'bound') return { firstFailure: 'dhcp', kind: 'dhcp' };

  const weakWifi = source.link === 'wifi' &&
    sample.rssiDbm !== null && sample.rssiDbm <= WIFI_THRESHOLDS.signalDbm &&
    sample.lossPct !== null && sample.lossPct >= WIFI_THRESHOLDS.lossPct;

  if (sample.dns?.status !== 'ok') {
    return { firstFailure: 'dns', kind: weakWifi && sample.dns?.status === 'timeout' ? 'wifi' : 'dns' };
  }
  if (sample.tcp?.status !== 'ok') {
    return { firstFailure: 'tcp', kind: weakWifi && sample.tcp?.status === 'timeout' ? 'wifi' : 'tcp' };
  }
  const code = sample.http?.status;
  if (code === 'timeout' || code === undefined) return { firstFailure: 'http', kind: weakWifi ? 'wifi' : 'wait' };
  if (code >= 500) return { firstFailure: 'http', kind: 'server' };
  if (code >= 300) return { firstFailure: 'http', kind: 'response' };
  return { firstFailure: null, kind: null };
}

function observe(sample: Sample, source: Client): Observation {
  return {
    sample,
    source,
    ...classify(sample, source),
    elapsedMs: sample.dns === null ? null : sample.dns.ms + (sample.tcp?.ms ?? 0) + (sample.http?.ms ?? 0),
  };
}

function percentile95(rows: Observation[]): number | null {
  const times = rows.map(r => r.elapsedMs).filter((time): time is number => time !== null);
  times.sort((a, b) => a - b);
  return times[Math.ceil(times.length * 0.95) - 1] ?? null;
}

function distinct(items: string[]): string[] {
  return [...new Set(items)].sort();
}

function relationship(group: Observation[], buckets: Bucket[]) {
  const byTick = new Map<number, Set<string>>();
  for (const row of group) {
    const sites = byTick.get(row.sample.tick) ?? new Set<string>();
    sites.add(row.source.site);
    byTick.set(row.sample.tick, sites);
  }

  const peers = { sameSite: 0, otherSites: 0, healthySameSite: 0, healthyOtherSites: 0, simultaneousSites: 1 };
  const members = new Set(group);
  for (const bucket of buckets) {
    const sites = byTick.get(bucket.tick);
    if (!sites) continue;
    peers.simultaneousSites = Math.max(peers.simultaneousSites, sites.size);
    for (const row of bucket.rows) {
      if (members.has(row)) continue;
      if (sites.has(row.source.site)) {
        peers.sameSite++;
        if (row.kind === null) peers.healthySameSite++;
      } else {
        peers.otherSites++;
        if (row.kind === null) peers.healthyOtherSites++;
      }
    }
  }
  return peers;
}

export function failureLabel(row: Observation): string {
  if (row.firstFailure === 'dhcp') return row.sample.dhcp === 'no_offer' ? 'No offer' : 'Expired';
  if (!row.firstFailure) return 'Passed';
  const status = row.sample[row.firstFailure]?.status;
  if (typeof status === 'number') return `HTTP ${status}`;
  if (status === 'servfail' || status === 'nxdomain') return status.toUpperCase();
  return status === 'refused' ? 'Refused' : 'Timeout';
}

function summarize(kind: Kind, group: Observation[], buckets: Bucket[], missing: number, failures: number): Finding {
  // Called only for nonempty groups, always in chronological order.
  const clients = distinct(group.map(r => r.source.id));
  const sites = distinct(group.map(r => r.source.site));
  const ticks = new Set(group.map(r => r.sample.tick));
  const peers = relationship(group, buckets);
  const reasons: string[] = [];
  const caveats: string[] = [];
  const advice = GUIDE[kind];
  const breakdown = new Map<string, number>();
  for (const row of group) {
    const label = failureLabel(row);
    breakdown.set(label, (breakdown.get(label) ?? 0) + 1);
  }
  const errors = [...breakdown.entries()].sort((a, b) => b[1] - a[1]);
  reasons.push(errors.slice(0, 3).map(([label, count]) => `${count} × ${label}`).join(' · ') +
    (errors.length > 3 ? ` · ${errors.length - 3} more types` : ''));

  let title = advice.title;
  if (kind === 'dhcp') {
    const pressure = group.filter(r => (r.sample.poolPct ?? 0) >= HIGH_POOL_PCT).length;
    if (pressure > 0) reasons.push(`Pool use reached ${HIGH_POOL_PCT}% or more on ${pressure} of ${group.length} failed lease checks.`);
    if (pressure >= 2 && pressure / group.length >= 0.75) title = 'DHCP pool pressure likely';
    else caveats.push('Lease telemetry is insufficient to attribute these failures to pool pressure.');
  }
  if (kind === 'wifi') {
    reasons.push(`Signal ≤ ${WIFI_THRESHOLDS.signalDbm} dBm and loss ≥ ${WIFI_THRESHOLDS.lossPct}% on each affected check.`);
  }
  if (peers.simultaneousSites > 1) {
    reasons.push(`Up to ${peers.simultaneousSites} sites showed this signature in the same interval.`);
  } else if (sites.length > 1) {
    caveats.push('Affected sites failed at different times. A shared incident is unconfirmed.');
  }
  if (peers.sameSite > 0 && peers.healthySameSite > 0) {
    reasons.push(`${peers.healthySameSite}/${peers.sameSite} other checks at affected sites passed at the same time.`);
  }
  if (peers.otherSites > 0) {
    reasons.push(`${peers.healthyOtherSites}/${peers.otherSites} checks at other sites passed during those intervals.`);
  } else if (peers.sameSite === 0 && sites.length === 1) {
    caveats.push('No simultaneous peer checks are available to narrow the scope.');
  }
  if (failures > group.length) {
    caveats.push(`${failures - group.length} other failed checks have different signatures. Review them separately.`);
  }
  if (missing > 0) caveats.push(`${missing} expected checks are missing in the selected window.`);
  if (ticks.size === 1) caveats.push('Only one interval provides evidence for this pattern.');
  if (clients.length === 1) caveats.push('Only one client showed this signature.');

  // Support measures diversity and repeatability of the observed symptom, never a probability of root cause.
  let support: Support = 'Limited';
  if (ticks.size >= 2 && (clients.length >= 2 || peers.healthySameSite > 0)) support = 'Moderate';
  if (ticks.size >= 3 && clients.length >= 2 && !missing && failures === group.length &&
      (peers.simultaneousSites >= 2 || peers.healthyOtherSites > 0 || peers.healthySameSite > 0) &&
      kind !== 'wifi' && kind !== 'wait') support = 'Strong';
  return {
    ...advice, title, kind, count: group.length, clients, sites,
    first: group[0]!.sample.tick,
    last: group[group.length - 1]!.sample.tick,
    support, reasons, caveats, peerChecks: peers,
  };
}

function recovery(buckets: Bucket[], affected: string[], last: number | null, expected: number, actual: number) {
  let state: State;
  let cleanTicks = 0;
  let verifiedAt: number | null = null;
  if (last === null) {
    state = !actual ? 'unknown' : actual !== expected ? 'incomplete' : 'clear';
  } else {
    // A gap in any impacted client resets the streak. Require the streak to extend to the cutoff.
    const impacted = new Set(affected);
    for (const bucket of buckets) {
      if (bucket.tick <= last) continue;
      const seen = bucket.rows.filter(r => impacted.has(r.source.id) && r.kind === null).length;
      if (seen === affected.length) {
        cleanTicks++;
        if (cleanTicks === REQUIRED_CLEAN_TICKS) verifiedAt = bucket.tick;
      } else {
        cleanTicks = 0;
        verifiedAt = null;
      }
    }
    if (last === buckets[buckets.length - 1]!.tick) state = 'active';
    else if (verifiedAt !== null) state = 'recovered';
    else if (cleanTicks === 0) state = 'incomplete';
    else state = 'verifying';
  }
  return { state, cleanTicks, verifiedAt };
}

/** Pure analysis. The trace must pass validateTrace() before this function is called. */
export function analyze(trace: Trace, window: Window = { from: 0, to: trace.ticks }): Analysis {
  const { from, to } = window;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > trace.ticks || from >= to) {
    throw new RangeError('Choose a nonempty, half-open time window within the recorded trace.');
  }
  const clients = new Map(trace.clients.map(c => [c.id, c]));
  const rows = trace.samples.filter(s => s.tick >= from && s.tick < to)
    .map(s => observe(s, clients.get(s.client)!));
  const buckets = Array.from({ length: to - from }, (_, i): Bucket =>
    ({ tick: from + i, rows: [], p95Ms: null, failed: 0 }));
  const path = {
    dhcp: { attempted: 0, failed: 0 }, dns: { attempted: 0, failed: 0 },
    tcp: { attempted: 0, failed: 0 }, http: { attempted: 0, failed: 0 },
  };
  const groups = new Map<Kind, Observation[]>();
  for (const row of rows) {
    const bucket = buckets[row.sample.tick - from]!;
    bucket.rows.push(row);
    for (const layer of layers) {
      if (row.sample[layer] !== null) path[layer].attempted++;
    }
    if (row.kind && row.firstFailure) {
      path[row.firstFailure].failed++;
      bucket.failed++;
      const group = groups.get(row.kind) ?? [];
      group.push(row);
      groups.set(row.kind, group);
    }
  }
  for (const bucket of buckets) bucket.p95Ms = percentile95(bucket.rows);
  const failed = rows.filter(r => r.firstFailure);
  const affected = distinct(failed.map(r => r.source.id));
  const affectedSites = distinct(failed.map(r => r.source.site));
  const expected = trace.clients.length * (to - from);
  const firstFailure = failed[0]?.sample.tick ?? null;
  const lastFailure = failed[failed.length - 1]?.sample.tick ?? null;
  const findings = [...groups.entries()].map(([kind, group]) =>
    summarize(kind, group, buckets, expected - rows.length, failed.length))
    .sort((a, b) => b.count - a.count || b.last - a.last || a.kind.localeCompare(b.kind, 'en'));

  return {
    window: { from, to }, rows, buckets, expected, failures: failed.length, affected, affectedSites,
    p95Ms: percentile95(rows),
    successRate: rows.length ? (rows.length - failed.length) * 100 / rows.length : null,
    firstFailure, lastFailure, findings, path,
    ...recovery(buckets, affected, lastFailure, expected, rows.length),
  };
}
