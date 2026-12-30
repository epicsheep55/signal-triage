import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, GUIDE, layers } from '../dist/engine.js';
import { scenario, scenarios } from '../dist/scenarios.js';
import { clock, parseTrace, validateTrace, timeAt, TraceError } from '../dist/trace.js';

function inspect(id, window) {
  return analyze(scenario(id), window);
}

describe('incident interpretation', () => {
  it('attributes a London lookup failure only to DNS and compares simultaneous controls', () => {
    const a = inspect('checkout');
    const [dns] = a.findings;
    assert.equal(a.rows.length, 540);
    assert.equal(a.failures, 28);
    assert.equal(dns.kind, 'dns');
    assert.equal(dns.support, 'Strong');
    assert.deepEqual(dns.sites, ['London']);
    assert.equal(dns.peerChecks.healthyOtherSites, 72);
    assert.equal(dns.peerChecks.healthySameSite, 8);
    assert.deepEqual(a.path.dns, { attempted: 540, failed: 28 });
    assert.deepEqual(a.path.tcp, { attempted: 512, failed: 0 });
    assert.deepEqual(a.path.http, { attempted: 512, failed: 0 });
    assert.equal(a.verifiedAt, 35);
    assert.equal(a.state, 'recovered');
  });
  it('detects lease pressure only when utilization supports it', () => {
    const t = scenario('leases');
    assert.equal(analyze(t).findings[0].title, 'DHCP pool pressure likely');
    for (const s of t.samples) s.poolPct = null;
    const a = analyze(t);
    assert.equal(a.findings[0].title, GUIDE.dhcp.title);
    assert.match(a.findings[0].caveats.join(' '), /insufficient/);
    assert.equal(a.rows.find(r => r.kind === 'dhcp').elapsedMs, null);
  });
  it('keeps a connection refusal distinct from a service response', () => {
    const tcp = inspect('connect');
    assert.equal(tcp.findings[0].kind, 'tcp');
    assert.equal(tcp.path.http.failed, 0);
    assert.equal(tcp.state, 'active');
    const http = inspect('upstream');
    assert.equal(http.findings[0].kind, 'server');
    assert.equal(http.findings[0].peerChecks.simultaneousSites, 3);
    assert.equal(http.state, 'verifying');
    assert.equal(http.cleanTicks, 2);
    assert.equal(http.verifiedAt, null);
  });
  it('ties wireless suspicion to timeout, loss and signal strength on the same observation', () => {
    const t = scenario('wireless');
    const a = analyze(t);
    assert.equal(a.findings.length, 1);
    assert.equal(a.findings[0].kind, 'wifi');
    assert.equal(a.findings[0].support, 'Moderate');
    const failure = t.samples.find(s => s.dns?.status === 'timeout');
    failure.lossPct = 19;
    assert.equal(analyze(t).findings.at(-1).kind, 'dns');
    failure.lossPct = 20;
    failure.rssiDbm = -75;
    assert.equal(analyze(t).findings.length, 1);
    failure.rssiDbm = -74;
    assert.equal(analyze(t).findings.at(-1).kind, 'dns');
    failure.rssiDbm = -82;
    failure.dns.status = 'nxdomain';
    assert.equal(analyze(t).findings.at(-1).kind, 'dns');
  });
  it('orders competing signatures by prevalence and avoids single-cause certainty', () => {
    const a = inspect('mixed');
    assert.deepEqual(a.findings.map(f => [f.kind, f.count]), [
      ['dns', 36], ['server', 30], ['tcp', 6], ['response', 3],
    ]);
    assert.ok(a.findings.every(f => f.support !== 'Strong' && f.caveats.some(line => line.includes('different signatures'))));
    assert.equal(a.state, 'recovered');
    assert.equal(a.verifiedAt, 57);
  });
  it('requires affected clients to return, even when every other site is green', () => {
    const a = inspect('gaps');
    assert.equal(a.expected - a.rows.length, 28);
    assert.equal(a.state, 'incomplete');
    assert.equal(a.findings[0].kind, 'wait');
    assert.equal(a.cleanTicks, 0);
    assert.equal(a.verifiedAt, null);
    assert.equal(a.buckets[29].p95Ms, null);
  });
  it('resets recovery after missing data or a recurring failure', () => {
    const t = scenario('checkout');
    t.samples = t.samples.filter(s => !(s.tick === 56 && s.client === 'LON-01'));
    assert.equal(analyze(t, { from: 0, to: 57 }).state, 'incomplete');
    assert.equal(analyze(t, { from: 0, to: 59 }).state, 'verifying');
    assert.equal(analyze(t).verifiedAt, 59);
    t.samples.find(s => s.tick === 59 && s.client === 'LON-02').http.status = 503;
    assert.equal(analyze(t).state, 'active');
    assert.equal(analyze(t).verifiedAt, null);
  });
  it('reports clear only when healthy observations cover the selected window', () => {
    assert.equal(inspect('baseline').state, 'clear');
    const t = scenario('baseline');
    t.samples.pop();
    assert.equal(analyze(t).state, 'incomplete');
    t.samples = [];
    const a = analyze(t);
    assert.equal(a.successRate, null);
    assert.equal(a.p95Ms, null);
    assert.equal(a.state, 'unknown');
  });
});

describe('window boundaries and invariants', () => {
  it('does not read future outcomes or carry incidents into a later healthy segment', () => {
    assert.equal(inspect('checkout', { from: 0, to: 21 }).state, 'clear');
    assert.equal(inspect('checkout', { from: 0, to: 33 }).state, 'active');
    assert.equal(inspect('checkout', { from: 0, to: 35 }).state, 'verifying');
    assert.equal(inspect('checkout', { from: 0, to: 36 }).state, 'recovered');
    assert.equal(inspect('checkout', { from: 33, to: 60 }).state, 'clear');
    assert.equal(inspect('checkout', { from: 21, to: 22 }).findings[0].support, 'Limited');
  });
  it('rejects invalid windows', () => {
    for (const [from, to] of [[-1, 2], [1.5, 7], [0, 61], [1, 1], [35, 10]]) {
      assert.throws(() => inspect('baseline', { from, to }), RangeError);
    }
  });
  it('uses the nearest rank p95 for observed durations', () => {
    const t = scenario('baseline');
    t.samples = t.samples.slice(0, 20);
    t.samples.forEach((s, i) => { s.dns.ms = 1; s.tcp.ms = 1; s.http.ms = i + 1; });
    assert.equal(analyze(t).p95Ms, 21);
  });
  it('preserves counts across 96 independently analyzed windows', () => {
    for (const entry of scenarios) {
      const t = scenario(entry.id);
      const before = JSON.stringify(t);
      for (let from = 0; from < 60; from += 5) {
        const a = analyze(t, { from, to: Math.min(60, from + 14) });
        assert.equal(a.failures, a.findings.reduce((n, f) => n + f.count, 0));
        assert.equal(a.failures, a.buckets.reduce((n, b) => n + b.failed, 0));
        assert.equal(a.failures, layers.reduce((n, l) => n + a.path[l].failed, 0));
        assert.ok(a.rows.length <= a.expected);
        assert.equal(a.path.dhcp.attempted, a.rows.length);
        for (let i = 1; i < layers.length; i++) {
          const previous = a.path[layers[i - 1]];
          assert.equal(a.path[layers[i]].attempted, previous.attempted - previous.failed);
        }
      }
      assert.equal(JSON.stringify(t), before);
    }
  });
});

describe('trace validation', () => {
  test('accepts a UTF-8 BOM and out-of-order records and sorts deterministically', () => {
    const t = scenario('baseline');
    const reversed = { ...t, samples: [...t.samples].reverse() };
    assert.deepEqual(parseTrace('\uFEFF' + JSON.stringify(reversed)), t);
  });
  test('rejects oversized JSON, invalid shapes and inconsistent journeys with field paths', () => {
    assert.throws(() => parseTrace('['), TraceError);
    assert.throws(() => parseTrace(' '.repeat(2_097_153)), /2 MiB/);
    for (const [change, path] of [
      [t => { t.version = 2; }, 'trace.version'],
      [t => { t.title = '<mark>bad</mark>'; }, 'trace.title'],
      [t => { t.samples[0].client = 'absent'; }, 'trace.samples[0].client'],
      [t => { t.clients[0].id = t.clients[1].id; }, 'trace.clients'],
      [t => { t.samples[0] = t.samples[1]; }, 'trace.samples[1]'],
      [t => { t.startUtc = '2026-02-30T13:00:00Z'; }, 'trace.startUtc'],
      [t => { t.samples[0].dns.status = 'timeout'; }, 'trace.samples[0].tcp'],
      [t => { t.samples[0].http.ms = -1; }, 'trace.samples[0].http.ms'],
      [t => { t.samples[0].http.status = 700; }, 'trace.samples[0].http.status'],
      [t => { t.samples[0].rssiDbm = -45; }, 'trace.samples[0].rssiDbm'],
      [t => { delete t.samples[0].tcp; }, 'trace.samples[0].tcp'],
      [t => { t.samples[0].unexpected = 'field'; }, 'trace.samples[0]'],
      [t => { t.samples[0].tick = 70; }, 'trace.samples[0].tick'],
      [t => { t.intervalSeconds = 0; }, 'trace.intervalSeconds'],
    ]) {
      const value = scenario('baseline');
      change(value);
      assert.throws(() => validateTrace(value), error => error instanceof TraceError && error.path === path, path);
    }
  });
  test('resolves timestamps in UTC across midnight and always displays seconds at high frequency', () => {
    const t = scenario('baseline');
    t.startUtc = '2026-12-31T23:59:50Z';
    t.intervalSeconds = 5;
    assert.equal(timeAt(t, 2), '2027-01-01T00:00:00Z');
    assert.equal(clock(t, 3), '00:00:05');
  });
});
