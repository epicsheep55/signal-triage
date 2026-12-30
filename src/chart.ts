import { clock } from './trace.js';
import type { Trace } from './trace.js';
import type { Analysis, Bucket, Observation } from './engine.js';
import { amount, formatMs, formatRate } from './report.js';
import { html, icon } from './ui.js';

const WIDTH = 1000;
const HEIGHT = 220;
const rounded = (value: number) => Math.round(value * 10) / 10;

export function tickAt(position: number, length: number): number {
  return Math.max(0, Math.min(length - 1, Math.floor(position * length)));
}

export function axisMarks(trace: Trace, a: Analysis) {
  const count = a.buckets.length;
  const steps = [6, 4, 2].find(k => count >= k && count % k === 0) ?? Math.min(2, count);
  return Array.from({ length: steps + 1 }, (_, i) => {
    const step = Math.floor(i * count / steps);
    return html`<span class="time-label ${i === 0 ? 'start' : i === steps ? 'end' : i % 2 && steps > 2 ? 'minor' : ''}"
      style="left:${100 * step / count}%">${clock(trace, a.window.from + step)}</span>`;
  });
}

function yLabel(ms: number) {
  if (ms >= 1000) return (ms / 1000).toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + ' s';
  return ms + ' ms';
}

function lineSegments(buckets: Bucket[], scale: number) {
  const runs: [number, number][][] = [];
  let segment: [number, number][] = [];
  for (const [i, bucket] of buckets.entries()) {
    if (bucket.p95Ms === null) {
      if (segment.length) runs.push(segment);
      segment = [];
      continue;
    }
    const x = rounded((i + 0.5) * WIDTH / buckets.length);
    const y = rounded(HEIGHT - (bucket.p95Ms / scale) * HEIGHT);
    segment.push([x, y]);
  }
  if (segment.length) runs.push(segment);
  return runs.map(run => {
    const first = run[0]!;
    if (run.length === 1) {
      return html`<path d="M${first[0] - 3},${first[1]}h6" stroke="var(--cyan)" stroke-width="4" vector-effect="non-scaling-stroke" stroke-linecap="round"/>`;
    }
    const path = 'M' + run.map(([x, y]) => `${x},${y}`).join(' L');
    return html`<path d="${path} V${HEIGHT} H${first[0]} Z" fill="url(#area)"/>
      <path d="${path}" stroke="var(--cyan)" fill="none" stroke-width="2.4"
        stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  });
}

export function peakIndex(a: Analysis) {
  let peak = 0;
  for (const [index, bucket] of a.buckets.entries()) {
    const best = a.buckets[peak]!;
    if (bucket.failed > best.failed || (bucket.failed === best.failed && (bucket.p95Ms ?? -1) > (best.p95Ms ?? -1))) peak = index;
  }
  return peak;
}

export function tooltipLabel(trace: Trace, bucket: Bucket) {
  return `${clock(trace, bucket.tick)} UTC. ${amount(bucket.rows.length, 'observation')}. ${bucket.failed} failed. P95 elapsed ${formatMs(bucket.p95Ms)}.`;
}

export function health(trace: Trace, a: Analysis) {
  const peakTime = Math.max(0, ...a.buckets.map(b => b.p95Ms ?? 0));
  const unit = [25, 50, 100, 150, 200, 250, 350, 500, 750, 1000, 1250, 1500, 2500, 5000, 10000, 25000, 50000, 100000]
    .find(step => step * 4 >= peakTime * 1.03) ?? 100_000;
  const scale = unit * 4;
  const countScale = 4 * Math.max(1, Math.ceil(Math.max(...a.buckets.map(b => b.failed)) / 4));
  const secondary = [0, 1, 2, 3, 4].map(i => html`
    <div class="h-grid" style="top:${i * 25}%">
      <span class="y-left">${yLabel(unit * (4 - i))}</span><span class="y-right">${countScale * (4 - i) / 4}</span>
    </div>`);
  const w = WIDTH / a.buckets.length;
  const barW = Math.min(w * 0.57, 33);
  const bars = a.buckets.map((b, i) => {
    const x = (i + 0.5) * w - barW / 2;
    const h = b.failed / countScale * HEIGHT;
    return b.failed ? html`<rect x="${rounded(x)}" y="${rounded(HEIGHT - h)}" width="${rounded(barW)}" height="${rounded(h)}" rx="2" fill="url(#bar)"/>` : null;
  });
  const index = peakIndex(a);
  const peak = a.buckets[index]!;
  return html`<section class="card health" aria-label="Service health">
    <div class="section-title">
      <h2>${icon('activity', 21)}Service health</h2>
      <button class="icon-btn small" data-action="definitions" aria-label="How metrics are calculated" title="How metrics are calculated">${icon('info', 17)}</button>
    </div>
    <div class="metrics">
      <div><span>Success rate</span><strong>${formatRate(a.rows.length, a.failures)}</strong></div>
      <div><span>P95 elapsed</span><strong>${a.p95Ms === null ? '—' : a.p95Ms.toLocaleString('en-US')}${a.p95Ms !== null && html`<small>ms</small>`}</strong></div>
      <div><span>Failed checks</span><strong class="${a.failures ? 'failed-text' : ''}">${a.failures}<small>/ ${a.rows.length}</small></strong></div>
      <div><span>Affected clients</span><strong>${a.affected.length}<small>/ ${trace.clients.length}</small></strong></div>
    </div>
    <div class="legend chart-legend">
      <button data-action="series" data-series="latency" aria-pressed="true"><i class="line"></i>P95 elapsed</button>
      <button data-action="series" data-series="failures" aria-pressed="true"><i class="bar"></i>Failures</button>
      <span id="chart-note">Select a time to inspect</span>
    </div>
    <div class="axis-frame">
      <div id="main-plot" class="plot" data-plot data-scale="${scale}" tabindex="0" role="slider"
        aria-label="Interval detail. Use arrow keys to move and Enter to inspect."
        aria-valuemin="0" aria-valuemax="${a.buckets.length - 1}" aria-valuenow="${index}"
        aria-valuetext="${tooltipLabel(trace, peak)}">
        ${secondary}
        <svg class="trend" aria-hidden="true" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none">
          <defs>
            <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
              <stop stop-color="var(--cyan)" stop-opacity=".24"/><stop offset="1" stop-color="var(--cyan)" stop-opacity=".015"/>
            </linearGradient>
            <linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">
              <stop stop-color="var(--amber)" stop-opacity=".96"/><stop offset="1" stop-color="var(--amber)" stop-opacity=".45"/>
            </linearGradient>
          </defs>
          <g class="bar-series">${bars}</g>
          <g class="line-series">${lineSegments(a.buckets, scale)}</g>
        </svg>
        <div class="time-labels">${axisMarks(trace, a)}</div>
        <div class="marker" data-marker hidden><span></span></div>
        <div class="chart-tip" data-tip hidden></div>
      </div>
    </div>
    ${!a.rows.length ? html`<p class="notice">No observations in this window. Try a wider range.</p>` : ''}
  </section>`;
}

function strip(trace: Trace, a: Analysis, rows: Observation[][], expected: number, name: string, site: string, client: string) {
  const total = rows.flat().length;
  const failed = rows.flat().filter(r => r.kind).length;
  const segments = rows.map(group => {
    const count = group.filter(r => r.kind).length;
    const state = count > 0 ? (count === expected ? 'bad' : 'partial') : group.length < expected ? 'gap' : 'pass';
    return html`<i class="${state}" data-failed="${count}" data-seen="${group.length}"></i>`;
  });
  return html`<div class="strip" role="slider" tabindex="0" data-plot data-site="${site}" data-client="${client}"
    aria-label="${name} interval. Use arrow keys and Enter to inspect."
    aria-valuemin="0" aria-valuemax="${a.buckets.length - 1}" aria-valuenow="0"
    aria-valuetext="${clock(trace, a.window.from)}, ${rows[0]!.filter(r => r.kind).length} failed.">
    ${segments}<div class="marker" data-marker hidden></div><div class="chart-tip" data-tip hidden></div>
  </div>
  <span class="site-count ${failed ? 'failed-text' : ''}">${failed}<small> / ${total}</small></span>`;
}

export function impact(trace: Trace, a: Analysis, expanded: Set<string>) {
  const sites = [...new Set(trace.clients.map(c => c.site))];
  return html`<section class="card impact" aria-label="Impact by site">
    <div class="section-title"><h2>${icon('sites', 18)}Impact by site</h2>
      <button class="text-btn" data-action="toggle-all">${expanded.size === sites.length ? 'Collapse all' : 'Expand all'}</button>
    </div>
    <div class="legend"><span><i class="key pass"></i>Passed</span><span><i class="key partial"></i>Partial failure</span>
      <span><i class="key bad"></i>Failed</span><span><i class="key gap"></i>Missing</span>
      <span class="count-label">Failed / seen</span>
    </div>
    <div class="matrix">
      ${sites.map((site, n) => {
        const clients = trace.clients.filter(c => c.site === site);
        const open = expanded.has(site);
        const siteRows = a.buckets.map(b => b.rows.filter(r => r.source.site === site));
        return html`<div class="site-group">
          <div class="matrix-row">
            <button id="site-${n}" class="site-name" data-action="site" data-site="${site}" aria-expanded="${String(open)}">
              ${icon(open ? 'down' : 'right', 15)}<span>${site}</span><small>${clients.length}</small>
            </button>
            ${strip(trace, a, siteRows, clients.length, site, site, '')}
          </div>
          ${open && clients.map(c => html`<div class="matrix-row child">
            <span class="site-name" title="${c.id} · ${c.link}">${icon(c.link, 14)}<span>${c.id}</span></span>
            ${strip(trace, a, siteRows.map(group => group.filter(r => r.source.id === c.id)), 1, c.id, site, c.id)}
          </div>`)}
        </div>`;
      })}
      <div class="matrix-row matrix-axis"><div class="time-labels">${axisMarks(trace, a)}</div></div>
    </div>
  </section>`;
}
