/**
 * A trace is one synthetic service journey, observed on a fixed UTC grid.
 * A missing sample, a skipped stage and a failed check have different meanings.
 */
export interface Client {
  id: string;
  site: string;
  link: 'wired' | 'wifi';
}

export type DnsResult = 'ok' | 'timeout' | 'servfail' | 'nxdomain';
export type TcpResult = 'ok' | 'timeout' | 'refused';
export interface Step<T> {
  status: T;
  ms: number;
}

export interface Sample {
  tick: number;
  client: string;
  rssiDbm: number | null;
  lossPct: number | null;
  poolPct: number | null;
  dhcp: 'bound' | 'no_offer' | 'expired';
  dns: Step<DnsResult> | null;
  tcp: Step<TcpResult> | null;
  http: Step<number | 'timeout'> | null;
}

export interface Trace {
  version: 1;
  title: string;
  service: string;
  startUtc: string;
  intervalSeconds: number;
  ticks: number;
  clients: Client[];
  samples: Sample[];
}

export const MAX_TRACE_BYTES = 2 * 1024 * 1024;
const MAX_CLIENTS = 18;
const MAX_TICKS = 120;

export class TraceError extends Error {
  constructor(public readonly path: string, reason: string) {
    super(`${path} · ${reason}`);
    this.name = 'TraceError';
  }
}

function fail(path: string, reason: string): never {
  throw new TraceError(path, reason);
}

function object(value: unknown, path: string, fields: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(path, 'Expected an object.');
  }
  const keys = fields.split(' ');
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) fail(`${path}.${key}`, 'Required field is missing.');
  }
  if (Object.keys(value).length > keys.length) {
    fail(path, 'Unexpected fields. Compare this record with the sample trace.');
  }
  return value as Record<string, unknown>;
}

function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(path, `Expected a whole number from ${min} to ${max}.`);
  }
  return value;
}

function choice<const T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (!allowed.some(item => item === value)) fail(path, `Expected one of ${allowed.join(', ')}.`);
  return value as T;
}

function label(value: unknown, path: string, max: number, short = false): string {
  const pattern = short ? /^[a-zA-Z0-9][a-zA-Z0-9-]*$/ : /^[a-zA-Z0-9][a-zA-Z0-9 ,.'()-]*$/;
  if (typeof value !== 'string' || value.length > max || value.trim() !== value || !pattern.test(value)) {
    fail(path, `Expected a label of 1–${max} characters${short ? ' (letters, numbers, hyphens)' : ''}.`);
  }
  return value;
}

function utc(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString() !== value.slice(0, -1) + '.000Z'
  ) {
    fail('trace.startUtc', 'Use a valid UTC timestamp such as 2026-05-21T09:00:00Z.');
  }
  return value;
}

function getClient(value: unknown, index: number): Client {
  const path = `trace.clients[${index}]`;
  const row = object(value, path, 'id site link');
  return {
    id: label(row.id, path + '.id', 16, true),
    site: label(row.site, path + '.site', 22),
    link: choice(row.link, path + '.link', ['wired', 'wifi']),
  };
}

function step<T>(value: unknown, path: string, reached: boolean, status: (s: unknown, p: string) => T): Step<T> | null {
  if (!reached) {
    if (value !== null) fail(path, 'Use null when a previous stage failed.');
    return null;
  }
  const row = object(value, path, 'status ms');
  return {
    status: status(row.status, path + '.status'),
    ms: integer(row.ms, path + '.ms', 0, 60_000),
  };
}

function getSample(value: unknown, index: number, clients: Map<string, Client>, ticks: number): Sample {
  const p = `trace.samples[${index}]`;
  const row = object(value, p, 'tick client rssiDbm lossPct poolPct dhcp dns tcp http');
  const tick = integer(row.tick, p + '.tick', 0, ticks - 1);
  const client = label(row.client, p + '.client', 16, true);
  const source = clients.get(client);
  if (!source) fail(p + '.client', 'Unknown client identifier.');
  if (source.link === 'wired' && row.rssiDbm !== null) fail(p + '.rssiDbm', 'Use null for wired clients.');

  const dhcp = choice(row.dhcp, p + '.dhcp', ['bound', 'no_offer', 'expired']);
  const dns = step(row.dns, p + '.dns', dhcp === 'bound', (s, field) =>
    choice(s, field, ['ok', 'timeout', 'servfail', 'nxdomain']));
  const tcp = step(row.tcp, p + '.tcp', dns?.status === 'ok', (s, field) =>
    choice(s, field, ['ok', 'timeout', 'refused']));
  const http = step(row.http, p + '.http', tcp?.status === 'ok', (s, field) =>
    s === 'timeout' ? 'timeout' as const : integer(s, field, 200, 599));

  return {
    tick, client, dhcp, dns, tcp, http,
    rssiDbm: row.rssiDbm === null ? null : integer(row.rssiDbm, p + '.rssiDbm', -120, -1),
    lossPct: row.lossPct === null ? null : integer(row.lossPct, p + '.lossPct', 0, 100),
    poolPct: row.poolPct === null ? null : integer(row.poolPct, p + '.poolPct', 0, 100),
  };
}

export function validateTrace(value: unknown): Trace {
  const obj = object(value, 'trace', 'version title service startUtc intervalSeconds ticks clients samples');
  if (obj.version !== 1) fail('trace.version', 'Only version 1 is supported.');
  const ticks = integer(obj.ticks, 'trace.ticks', 3, MAX_TICKS);
  if (!Array.isArray(obj.clients) || obj.clients.length < 1 || obj.clients.length > MAX_CLIENTS) {
    fail('trace.clients', `Expected 1–${MAX_CLIENTS} clients.`);
  }
  const clients = obj.clients.map(getClient);
  const lookup = new Map(clients.map(c => [c.id, c]));
  if (lookup.size !== clients.length) fail('trace.clients', 'Client identifiers must be unique.');
  if (!Array.isArray(obj.samples) || obj.samples.length > ticks * clients.length) {
    fail('trace.samples', 'Expected an array with at most one observation per client per tick.');
  }
  const seen = new Set<string>();
  const samples = obj.samples.map((row, i) => {
    const sample = getSample(row, i, lookup, ticks);
    const key = `${sample.client}:${sample.tick}`;
    if (seen.has(key)) fail(`trace.samples[${i}]`, 'Duplicate client and tick.');
    seen.add(key);
    return sample;
  });

  return {
    version: 1,
    title: label(obj.title, 'trace.title', 64),
    service: label(obj.service, 'trace.service', 40, true),
    startUtc: utc(obj.startUtc),
    intervalSeconds: integer(obj.intervalSeconds, 'trace.intervalSeconds', 5, 300),
    ticks,
    clients,
    samples: samples.sort((a, b) => a.tick - b.tick || a.client.localeCompare(b.client, 'en')),
  };
}

export function parseTrace(text: string): Trace {
  if (text.length > MAX_TRACE_BYTES || new TextEncoder().encode(text).length > MAX_TRACE_BYTES) {
    fail('trace', 'The trace exceeds 2 MiB.');
  }
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    fail('trace', 'Expected one JSON object. Check for missing quotes, brackets or trailing commas.');
  }
  return validateTrace(value);
}

export function timeAt(trace: Trace, tick: number): string {
  return new Date(Date.parse(trace.startUtc) + tick * trace.intervalSeconds * 1000).toISOString().replace('.000Z', 'Z');
}

export function clock(trace: Trace, tick: number): string {
  const seconds = trace.intervalSeconds % 60 !== 0 || trace.startUtc.slice(17, 19) !== '00';
  return timeAt(trace, tick).slice(11, seconds ? 19 : 16);
}
