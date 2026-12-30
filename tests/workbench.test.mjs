import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { scenario, scenarios } from '../dist/scenarios.js';
import { analyze } from '../dist/engine.js';
import { parseTrace } from '../dist/trace.js';
import { formatMs, formatRate, markdown, toReport } from '../dist/report.js';
import { health, impact, peakIndex, tickAt } from '../dist/chart.js';
import { html } from '../dist/ui.js';
import {
  assessment, defaultFilters, evidence, filterEntries, headline, intervalTable, reasoning,
  sampleDetail, timeline, windowForm,
} from '../dist/workbench.js';

const trace = scenario('checkout');
const a = analyze(trace);
const reset = { client: '', site: '', result: '', layer: '', page: 0 };

describe('interval and client drill-down', () => {
  it('preserves case-sensitive site and client identifiers in filter labels', () => {
    const t = parseTrace(JSON.stringify({
      ...trace, ticks: 3,
      clients: [{ id: 'dc-1', site: 'lab', link: 'wired' }, { id: 'Dc-1', site: 'Lab', link: 'wired' }],
      samples: [],
    }));
    const result = analyze(t);
    const ui = evidence(t, result, defaultFilters(result)).value;
    for (const label of ['dc-1', 'Dc-1', 'lab', 'Lab']) {
      assert.match(ui, new RegExp(`<option value="${label}"[^>]*>${label}</option>`));
    }
    assert.match(ui, />Failed<\/option>/);
    assert.match(ui, />DNS<\/option>/);
    assert.equal(filterEntries(t, result, { ...reset, site: 'lab', client: 'Dc-1' }).length, 0);
  });
  it('uses the selected date in the headline and the original date in the window picker', () => {
    const t = { ...trace, startUtc: '2026-12-31T23:59:50Z', intervalSeconds: 5 };
    const overnight = analyze(t, { from: 0, to: 6 });
    const after = analyze(t, { from: 2, to: 6 });
    assert.match(headline(t, overnight, 'test').value, /23:59:50 – 00:00:20 \+1d UTC/);
    const title = headline(t, after, 'test').value;
    assert.match(title, /1 Jan 2027/);
    assert.match(title, /00:00:00 – 00:00:20 UTC/);
    assert.doesNotMatch(title, /\+1d/);
    const picker = windowForm(t, after).value;
    assert.match(picker, /value="2" selected>00:00:00 \+1d/);
    assert.match(picker, /value="6" selected>00:00:20 \+1d/);
  });
  it('shows all available checks when a selected window has no failures', () => {
    const t = scenario('baseline');
    const result = analyze(t);
    const ui = evidence(t, result, defaultFilters(result)).value;
    assert.match(ui, /1–12 of 540 expected checks/);
    assert.doesNotMatch(ui, /No checks match/);
    const clear = analyze(trace, { from: 35, to: 42 });
    assert.equal(filterEntries(trace, clear, defaultFilters(clear)).length, 63);
    assert.equal(filterEntries(trace, a, defaultFilters(a)).length, a.failures);
  });
  it('maps the entire chart to valid buckets, including edges and a one-interval window', () => {
    assert.equal(tickAt(-0.2, 60), 0);
    assert.equal(tickAt(0, 60), 0);
    assert.equal(tickAt(0.50, 60), 30);
    assert.equal(tickAt(1, 60), 59);
    assert.equal(tickAt(0.79, 1), 0);
    assert.equal(peakIndex(a), 26);
    const clipped = analyze(trace, { from: 21, to: 27 });
    assert.equal(peakIndex(clipped), 5);
  });
  it('filters by client, first failing stage, binary outcome and missing checks', () => {
    const select = change => filterEntries(trace, a, { ...reset, ...change });
    assert.equal(select({}).length, 540);
    assert.equal(select({ site: 'Berlin', result: 'failed' }).length, 0);
    assert.equal(select({ result: 'passed' }).length, 512);
    assert.equal(select({ layer: 'dns' }).length, 28);
    assert.equal(select({ layer: 'tcp' }).length, 0);
    assert.equal(select({ client: 'LON-01', layer: 'dns' }).length, 12);
    const gaps = scenario('gaps');
    const entries = filterEntries(gaps, analyze(gaps), { ...reset, result: 'missing' });
    assert.equal(entries.length, 28);
    assert.ok(entries.every(e => e.row === undefined));
  });
  it('renders consistent labels, per-stage details and evidence without leaking invalid values', () => {
    for (const entry of scenarios) {
      const t = scenario(entry.id);
      for (const selection of [{ from: 0, to: 60 }, { from: 29, to: 30 }]) {
        const result = analyze(t, selection);
        const parts = [
          headline(t, result, entry.title), health(t, result), impact(t, result, new Set(['London'])),
          assessment(t, result, 0), timeline(t, result), reasoning(t, result),
          intervalTable(t, result, selection.from, ''), sampleDetail(t, result, selection.from, 'LON-01'),
          evidence(t, result, reset), windowForm(t, result),
        ];
        for (const part of parts) {
          assert.doesNotMatch(part.value, /NaN|undefined|Infinity|\[object Object\]/);
        }
      }
    }
    assert.match(health(trace, a).value, /94\.8%/);
    assert.match(sampleDetail(trace, a, 26, 'LON-01').value, /Skipped/);
    assert.match(assessment(trace, a, 0).value, /DNS resolution failure/);
    assert.match(timeline(trace, a).value, /09:35/);
  });
  it('escapes plain values and keeps explicitly composed components intact', () => {
    const tag = html`<b>${'<value "x" & y>'}</b>`;
    assert.equal(html`<p>${[tag, tag]}</p>`.value,
      '<p><b>&lt;value &quot;x&quot; &amp; y&gt;</b><b>&lt;value &quot;x&quot; &amp; y&gt;</b></p>');
  });
});

describe('handoff contract and CLI', () => {
  const cli = (...args) => spawnSync(process.execPath, ['scripts/report.mjs', ...args], { encoding: 'utf8' });
  it('exports the same time range and stage totals as the screen', () => {
    const report = toReport(trace, { from: 21, to: 33 });
    assert.equal(report.window.startUtc, '2026-05-21T09:21:00Z');
    assert.equal(report.window.endExclusiveUtc, '2026-05-21T09:33:00Z');
    assert.equal(report.state, 'active');
    assert.equal(report.verifiedAtUtc, null);
    assert.equal(report.successRatePct, 74.074);
    assert.equal(report.observed, 108);
    assert.equal(report.path.http.attempted, 80);
    assert.match(markdown(trace), /\| TCP \| 512 \| 0 \| 28 \|/);
    assert.match(markdown(trace), /09:35 UTC/);
    assert.equal(formatRate(0, 0), '—');
    assert.equal(formatMs(null), '—');
    assert.equal(formatRate(100, 0), '100%');
    assert.equal(formatRate(100, 100), '0%');
    assert.equal(formatRate(1000, 1), '99.9%');
    assert.equal(formatRate(1000, 999), '0.1%');
  });
  it('preserves a single contrary outcome in a maximum-size trace', () => {
    const clients = Array.from({ length: 18 }, (_, i) => ({ id: 'C-' + i, link: 'wired', site: 'Lab' }));
    const samples = Array.from({ length: 2160 }, (_, i) => ({
      ...trace.samples[0], client: clients[i % 18].id, tick: Math.floor(i / 18), rssiDbm: null,
    }));
    for (const [passes, label, escaped, jsonRate] of [
      [2159, '>99.9%', '&gt;99.9%', 99.954], [1, '<0.1%', '&lt;0.1%', 0.046],
    ]) {
      const input = parseTrace(JSON.stringify({
        ...trace, ticks: 120, clients, samples: samples.map((s, i) => ({
          ...s, http: { status: i < passes ? 200 : 503, ms: 85 },
        })),
      }));
      assert.equal(toReport(input).successRatePct, jsonRate);
      assert.ok(markdown(input).includes('Successful checks · ' + label));
      assert.ok(health(input, analyze(input)).value.includes('<strong>' + escaped + '</strong>'));
    }
  });
  it('formats the report directly from counts when intermediate rounding would change a digit', () => {
    const input = {
      ...trace, samples: trace.samples.slice(0, 107).map((s, i) => ({
        ...s, http: { status: i < 13 ? 200 : 503, ms: 85 },
      })),
    };
    assert.equal(toReport(input).successRatePct, 12.15);
    assert.match(markdown(input), /Successful checks · 12\.1%/);
    assert.match(health(input, analyze(input)).value, /<strong>12\.1%<\/strong>/);
  });
  it('exports replayable JSON and parses a saved input', () => {
    const full = cli('--case', 'mixed', '--format', 'trace');
    assert.equal(full.status, 0, full.stderr);
    assert.deepEqual(parseTrace(full.stdout), scenario('mixed'));
    const short = cli('examples/london.json', '--format', 'json', '--from', '0', '--to', '4');
    assert.equal(short.status, 0, short.stderr);
    const result = JSON.parse(short.stdout);
    assert.equal(result.expected, 8);
    assert.equal(result.failures, 2);
    assert.equal(result.state, 'verifying');
  });
  it('reports invalid arguments to stderr without emitting a partial report', () => {
    for (const args of [
      ['--case', 'unlisted'], ['--from', '5', '--to', '4'], ['--format', 'trace', '--to', '20'],
      ['--format', 'xlsx'], ['--from', '-7'], ['--case', 'connect', 'examples/london.json'],
      ['--case', 'connect', '--case', 'gaps'], ['--wat'], ['missing-example-759.json'],
    ]) {
      const result = cli(...args);
      assert.equal(result.status, 2);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /Signal Triage/);
    }
  });
});

describe('portable viewer', () => {
  it('embeds a single script with a matching CSP digest and no remote asset references', () => {
    const demo = readFileSync('docs/index.html', 'utf8').replaceAll('\r\n', '\n');
    const scripts = [...demo.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    const body = scripts[0][1];
    const hash = createHash('sha256').update(body).digest('base64');
    assert.ok(demo.includes(`script-src 'sha256-${hash}'`));
    assert.doesNotMatch(demo, /(?:src|href)="https?:|<script src=|<link rel="stylesheet"|\.\/mark\.svg/);
    assert.match(body, /<img src="data:image\/svg\+xml;base64,/);
    assert.doesNotThrow(() => new Script(body));
  });
});
