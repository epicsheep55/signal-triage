import { clock, timeAt } from './trace.js';
import type { Trace } from './trace.js';
import { GUIDE, layers, REQUIRED_CLEAN_TICKS } from './engine.js';
import type { Analysis, Finding, Observation } from './engine.js';
import { amount, findingScope, formatMs, recoveryText, span } from './report.js';
import { html, icon, inputLabel, passCell, status } from './ui.js';
import type { Icon } from './ui.js';
import { peakIndex } from './chart.js';
import { scenarios } from './scenarios.js';

export type View = 'Overview' | 'Evidence' | 'Method';
export const PAGE_SIZE = 12;
export interface Filters {
  client: string;
  result: string;
  site: string;
  layer: string;
  page: number;
}

export function defaultFilters(a: Analysis): Filters {
  return { client: '', site: '', layer: '', result: a.failures ? 'failed' : '', page: 0 };
}

export function header(view: View) {
  const tabs: View[] = ['Overview', 'Evidence', 'Method'];
  return html`<div class="wrap top-row">
    <div class="brand"><img src="./mark.svg" width="34" height="34" alt="">Signal Triage</div>
    <nav aria-label="Workspace">
      ${tabs.map(t => html`<button data-action="view" data-tab="${t}" aria-current="${t === view ? 'page' : 'false'}">${t}</button>`)}
    </nav>
    <div class="utilities">
      <span class="private" title="This workbench reads local traces only.">${icon('lock', 14)}Local only</span>
      <button class="btn" data-action="import" aria-label="Import trace">${icon('import', 16)}<span>Import</span></button>
      <button class="btn primary" data-action="export" aria-label="Export report">${icon('export', 17)}<span>Export<span class="long-label"> report</span></span></button>
    </div>
  </div>`;
}

export function headline(trace: Trace, a: Analysis, source: string) {
  const sites = new Set(trace.clients.map(c => c.site));
  const end = a.window.to;
  const start = a.window.from;
  const full = start === 0 && end === trace.ticks;
  const date = new Date(timeAt(trace, start)).toLocaleDateString('en-GB', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
  const presets = [...new Set([Math.ceil(trace.ticks / 4), Math.ceil(trace.ticks / 2)])];
  return html`<div class="heading">
    <div class="intro">
      <div class="headline">
        <h1><button data-action="cases" aria-haspopup="dialog" title="Switch trace">${trace.title}${icon('down', 22)}</button></h1>
        ${status(a.state)}
      </div>
      <div class="subtitle">
        <button data-action="cases">${icon('case', 15)}${source}${icon('down', 13)}</button>
        <span>${icon('service', 15)}${trace.service}</span>
        <span>${icon('pin', 15)}${amount(sites.size, 'site')} · ${amount(trace.clients.length, 'client')}</span>
      </div>
    </div>
    <div class="period">
      <div class="quick-range">
        ${presets.map(size => {
          const sec = trace.intervalSeconds * size;
          return html`<button data-action="range" data-size="${size}" aria-pressed="${String(start === trace.ticks - size && end === trace.ticks)}"
            title="Last ${size} intervals">${sec % 60 === 0 ? sec / 60 + 'm' : sec + 's'}</button>`;
        })}
        <button data-action="range" data-size="${trace.ticks}" aria-pressed="${String(full)}">Full</button>
      </div>
      <button class="btn time-range" data-action="window" aria-haspopup="dialog">${icon('clock', 16)}${clock(trace, start)} – ${inputLabel(trace, end, start)} UTC ${icon('down', 15)}</button>
      <span class="date-note">${date} · ${amount(trace.intervalSeconds, 'second')} per interval</span>
    </div>
  </div>`;
}

function support(f: Finding) {
  return html`<span class="support ${f.support.toLowerCase()}"><i><b></b><b></b><b></b></i>${f.support} evidence</span>`;
}

export function pathView(a: Analysis) {
  const icons = { dhcp: 'nodes', dns: 'globe', tcp: 'arrows', http: 'terminal' } as const;
  return html`<div class="path">
    ${layers.map(l => {
      const { failed, attempted } = a.path[l];
      const note = attempted === 0 ? 'No data' : failed ? `${failed} failed` : `${attempted} passed`;
      return html`<button data-action="layer" data-layer="${l}" class="${attempted ? failed ? 'bad' : 'pass' : 'skip'}"
         title="Inspect ${l.toUpperCase()} · ${attempted} attempted · ${a.rows.length - attempted} skipped">
         <i>${icon(icons[l], 19)}</i>
         <strong>${l.toUpperCase()}</strong>
         <small>${note}</small>
      </button>`;
    })}
  </div>`;
}

export function assessment(trace: Trace, a: Analysis, current: number) {
  const f = a.findings[current];
  const missing = a.expected - a.rows.length;
  const scope = f && html`<div class="scope">${findingScope(f)} · ${span(trace, f.first, f.last)} UTC</div>`;
  const text = !f ? recoveryText(trace, a) : f.detail;
  return html`<section class="card assessment">
    <div class="section-title">
      <h2>${icon('target', 21)}Assessment</h2>
      ${f ? support(f) : html`<span class="muted">${a.rows.length} / ${a.expected} seen</span>`}
    </div>
    ${a.findings.length > 1 && html`<div class="alternate">
      <button class="text-btn" data-action="next-finding">Pattern ${current + 1} of ${a.findings.length} · ${f?.count} failures ${icon('right', 15)}</button>
    </div>`}
    <h3>${f?.title ?? (a.state === 'clear' ? 'Healthy service path' : 'Insufficient observations')}</h3>
    ${scope}
    <p>${text}</p>
    ${pathView(a)}
    ${missing > 0 && html`<p class="coverage-callout">${icon('alert', 16)}${missing} of ${a.expected} checks missing</p>`}
    <div class="next-block">
      <strong>${icon('arrow', 16)}Next check</strong>
      <p>${f?.action ?? (missing ? 'Recover the missing observation records before drawing conclusions.' : 'Compare this window with a reported incident to identify the first changed stage.')}</p>
    </div>
    <button class="detail-link" data-action="reasoning">${icon('list', 17)}View evidence and limits ${icon('right', 16)}</button>
  </section>`;
}

export function timeline(trace: Trace, a: Analysis) {
  const events: { tick: number; label: string; note: string; tone: string; glyph: Icon }[] = [];
  const add = (tick: number, label: string, note: string, tone: string, glyph: Icon) => events.push({ tick, label, note, tone, glyph });
  if (a.firstFailure !== null && a.lastFailure !== null) {
    const first = a.rows.find(r => r.kind)!;
    add(a.firstFailure, 'First failure', `${first.source.id} · ${first.firstFailure?.toUpperCase()}`, 'bad', 'alert');
    const peak = a.buckets[peakIndex(a)]!;
    if (peak.tick > a.firstFailure || peak.failed > 1) {
      add(peak.tick, 'Peak impact', `${amount(peak.failed, 'client')} failed · P95 ${formatMs(peak.p95Ms)}`, 'bad', 'activity');
    }
    if (a.lastFailure > a.firstFailure && peak.tick !== a.lastFailure) {
      const last = a.buckets[a.lastFailure - a.window.from]!;
      add(a.lastFailure, 'Last failure', amount(last.failed, 'failed check'), 'bad', 'history');
    }
    if (a.verifiedAt !== null) {
      add(a.verifiedAt, 'Recovery verified', `${REQUIRED_CLEAN_TICKS} consecutive passes per affected client`, 'good', 'check');
    } else if (a.state !== 'active') {
      add(a.window.to - 1, a.state === 'incomplete' ? 'Coverage gap' : 'Verifying recovery',
        a.state === 'incomplete' ? 'Missing affected client data' : `${a.cleanTicks} of ${REQUIRED_CLEAN_TICKS} clear intervals`, 'neutral', 'clock');
    }
  } else {
    add(a.window.from, 'Window start', `${a.rows.length} of ${a.expected} checks present`, 'neutral', 'clock');
    if (a.window.to - a.window.from > 1) {
      add(a.window.to - 1, 'Last interval', a.state === 'clear' ? 'All clients passed' : 'Insufficient coverage', a.state === 'clear' ? 'good' : 'neutral', a.state === 'clear' ? 'check' : 'info');
    }
  }
  return html`<section class="card timeline">
    <div class="section-title"><h2>${icon('history', 20)}Incident timeline</h2><span class="muted">UTC</span></div>
    <ol>${events.map(event => html`<li class="${event.tone}">
      <button data-action="inspect" data-tick="${event.tick}">
        <i>${icon(event.glyph, 13)}</i>
        <span><strong>${event.label}</strong><small>${event.note}</small></span>
        <time>${clock(trace, event.tick)}</time>
      </button>
    </li>`)}</ol>
  </section>`;
}

export function reasoning(trace: Trace, a: Analysis) {
  return html`<div class="copy">
    <p>${recoveryText(trace, a)}</p>
    ${a.findings.map(f => html`<div class="rule">
      <div class="section-title"><h3>${f.title}</h3>${support(f)}</div>
      <p>${f.count} of ${a.failures} failures · ${findingScope(f)} · ${span(trace, f.first, f.last)} UTC</p>
      <p>${f.detail}</p>
      <h4>Observed</h4><ul>${f.reasons.map(text => html`<li>${text}</li>`)}</ul>
      <h4>Limits and alternatives</h4><ul>${[f.caution, ...f.caveats].map(text => html`<li>${text}</li>`)}</ul>
      <h4>Next check</h4><p>${f.action}</p>
    </div>`)}
    ${stageTable(a)}
    <div class="dialog-actions"><button class="btn primary" data-action="view" data-tab="Evidence">Inspect checks ${icon('arrow', 16)}</button></div>
  </div>`;
}

function stageTable(a: Analysis) {
  return html`<div class="table-scroll"><table><thead><tr><th>Stage</th><th>Attempted</th><th>Failed</th><th>Skipped</th></tr></thead>
    <tbody>${layers.map(layer => html`<tr><td>${layer.toUpperCase()}</td><td>${a.path[layer].attempted}</td><td>${a.path[layer].failed}</td><td>${a.rows.length - a.path[layer].attempted}</td></tr>`)}</tbody></table></div>`;
}

export function method() {
  return html`<section class="card copy method">
    <div class="section-title"><h2>${icon('book')}How to read the evidence</h2><button class="text-btn" data-action="definitions">Metric definitions ${icon('right', 15)}</button></div>
    <p class="lead">Each check follows one journey from a lease to an HTTP response. The first failed step stops the journey. A missing record means the outcome is unknown.</p>
    <div class="method-grid">
      <div><h3>1 · Locate the break</h3><p>Count the first failing layer only. Service success means an HTTP 2xx response. A weak wireless signal (≤ −75 dBm) and packet loss (≥ 20%) together can suggest a local issue during a timeout.</p></div>
      <div><h3>2 · Compare peers</h3><p>Compare each pattern with other clients at exactly the same ticks. A peer that passed five minutes later cannot establish that its site was healthy at incident time.</p></div>
      <div><h3>3 · Check the limits</h3><p>Evidence strength reflects repeated symptoms across clients. A single tick remains limited. Gaps or competing signatures cap support at moderate. The labels are qualitative and never establish a root cause.</p></div>
      <div><h3>4 · Confirm recovery</h3><p>Every affected client must pass all three consecutive intervals at the end of the window. A missing result resets that streak. A new failure restarts the evaluation.</p></div>
    </div>
    <h3>Pattern reference</h3>
    ${Object.values(GUIDE).map(rule => html`<details><summary>${rule.title}</summary>
      <p>${rule.detail}</p><p>${rule.caution}</p><p>${rule.action}</p></details>`)}
    <p class="footnote">All built-in cases use synthetic data. The workbench reads the trace in memory and performs no network diagnostics.</p>
  </section>`;
}

export function definitions() {
  return html`<div class="copy">
    <h3>Success rate</h3><p>Checks with an HTTP 2xx response divided by observed checks. A missing record stays outside this denominator.</p>
    <h3>P95 elapsed</h3><p>The nearest-rank 95th percentile of DNS + TCP + HTTP durations. This includes recorded timeouts. DHCP failures have no timed stage and stay outside this metric. The top value covers the whole selection. The line is per interval.</p>
    <h3>Failed checks</h3><p>Each observation can fail once. Later steps are skipped. The amber bars use the right-hand scale, one count per interval.</p>
    <h3>Affected clients</h3><p>Distinct clients with at least one observed failure. The denominator includes every client registered in this trace.</p>
    <h3>Impact by site</h3><p>Each segment is one interval. A striped segment means a subset of expected clients failed. Grey gaps mean some or all observations are missing and none failed. Select a segment to see the raw checks.</p>
    <h3>Time range</h3><p>UTC windows include the start and exclude the end. Only observed outcomes within that range affect the assessment.</p>
  </div>`;
}

export function chooseCase(selected: string) {
  return html`<p class="muted">Choose a one-hour synthetic trace. Switching cases resets the current time window and filters.</p>
    <div class="case-list">${scenarios.map((entry, i) => html`
      <button data-action="case" data-id="${entry.id}" aria-pressed="${String(selected === entry.id)}">
        <span class="index">${String(i + 1).padStart(2, '0')}</span>
        <span><strong>${entry.title}</strong><small>${entry.summary}</small></span>
        ${icon(selected === entry.id ? 'check' : 'right', 17)}
      </button>`)}</div>`;
}

export function windowForm(trace: Trace, a: Analysis) {
  const choices = (start: number, selected: number) => Array.from({ length: trace.ticks }, (_, i) => html`
    <option value="${i + start}" ${i + start === selected && 'selected'}>${inputLabel(trace, i + start)}</option>`);
  return html`<form id="range-form">
    <p class="muted">Recalculate all findings using just this part of the trace. Times are UTC.</p>
    <div class="fields">
      <label>From, inclusive<select id="window-from">${choices(0, a.window.from)}</select></label>
      <label>To, exclusive<select id="window-to">${choices(1, a.window.to)}</select></label>
    </div>
    <p class="error" id="form-error" role="alert"></p>
    <div class="dialog-actions"><button type="button" class="btn" data-action="range" data-size="${trace.ticks}">Full trace</button>
    <button class="btn primary" type="submit">Apply window</button></div>
  </form>`;
}

type EvidenceEntry = { client: string; site: string; tick: number; row: Observation | undefined };

function allEntries(trace: Trace, a: Analysis): EvidenceEntry[] {
  return a.buckets.flatMap(bucket => {
    const lookup = new Map(bucket.rows.map(row => [row.source.id, row]));
    return trace.clients.map(c => ({
      tick: bucket.tick, site: c.site, client: c.id, row: lookup.get(c.id),
    }));
  });
}

export function filterEntries(trace: Trace, a: Analysis, filters: Filters) {
  const entries = allEntries(trace, a);
  return entries.filter(e => {
    if (filters.site && e.site !== filters.site) return false;
    if (filters.client && e.client !== filters.client) return false;
    if (filters.layer && e.row?.firstFailure !== filters.layer) return false;
    if (filters.result === 'failed') return Boolean(e.row?.kind);
    if (filters.result === 'passed') return e.row?.kind === null;
    if (filters.result === 'missing') return !e.row;
    return true;
  });
}

function observationTable(trace: Trace, entries: EvidenceEntry[], full: boolean) {
  const format = (row: Observation, layer: 'dns' | 'tcp' | 'http') => {
    const datum = row.sample[layer];
    if (!datum) return '—';
    if (datum.status === 'ok') return formatMs(datum.ms);
    return String(datum.status).toUpperCase();
  };
  return html`<div class="table-scroll" tabindex="0" role="region" aria-label="Observation table">
    <table><thead><tr>${full && html`<th>UTC</th>`}<th>Client</th>${full && html`<th>Site</th>`}
      <th>Result</th><th>First failure</th>
      ${full && html`<th>DNS</th><th>TCP</th><th>HTTP</th>`}<th>Elapsed</th><th><span class="sr-only">Detail</span></th>
    </tr></thead>
    <tbody>${entries.map(({ tick, client, site, row }) => html`<tr>
      ${full && html`<td class="numeric">${clock(trace, tick)}</td>`}
      <td><button class="client-link" data-action="sample" data-tick="${tick}" data-client="${client}">${client}</button></td>
      ${full && html`<td>${site}</td>`}
      <td>${passCell(row)}</td>
      <td>${row?.firstFailure?.toUpperCase() ?? '—'}</td>
      ${full && (row ? html`<td>${format(row, 'dns')}</td><td>${format(row, 'tcp')}</td><td>${format(row, 'http')}</td>` : html`<td colspan="3">No record</td>`)}
      <td class="numeric">${formatMs(row?.elapsedMs ?? null)}</td>
      <td><button class="icon-btn small" data-action="sample" data-tick="${tick}" data-client="${client}" aria-label="Inspect ${client} at ${clock(trace, tick)}">${icon('right', 16)}</button></td>
    </tr>`)}</tbody></table>
  </div>`;
}

export function evidence(trace: Trace, a: Analysis, filters: Filters) {
  const optionLabel = (name: string, value: string) => {
    if (name === 'layer') return value.toUpperCase();
    if (name === 'result') return value.charAt(0).toUpperCase() + value.slice(1);
    return value;
  };
  const select = (name: string, selected: string, title: string, options: string[]) => html`
    <label>${title}<select id="filter-${name}" data-filter="${name}">
      <option value="">Any ${title.toLowerCase()}</option>
      ${options.map(value => html`<option value="${value}" ${value === selected && 'selected'}>${optionLabel(name, value)}</option>`)}
    </select></label>`;
  const entries = filterEntries(trace, a, filters);
  const offset = filters.page * PAGE_SIZE;
  const sites = [...new Set(trace.clients.map(c => c.site))];
  const clients = trace.clients.filter(c => !filters.site || filters.site === c.site).map(c => c.id);
  return html`<section class="card evidence">
    <div class="section-title"><h2>${icon('list', 20)}Check evidence</h2>
      <button class="text-btn" data-action="reset-filters">${icon('reset', 15)}Reset filters</button>
    </div>
    <div class="filters">
      ${select('result', filters.result, 'Result', ['failed', 'passed', 'missing'])}
      ${select('site', filters.site, 'Site', sites)}
      ${select('client', filters.client, 'Client', clients)}
      ${select('layer', filters.layer, 'First failure', [...layers])}
    </div>
    ${entries.length ? observationTable(trace, entries.slice(offset, offset + PAGE_SIZE), true) :
      html`<div class="empty">${icon('search', 26)}<h3>No checks match these filters</h3><p>Try another time window or reset filters.</p></div>`}
    <div class="pager">
      <span role="status">${entries.length ? offset + 1 : 0}–${Math.min(entries.length, offset + PAGE_SIZE)} of ${entries.length} expected checks</span>
      <button class="btn" data-action="prev-page" ${filters.page === 0 && 'disabled'}>${icon('left', 16)}Previous</button>
      <button class="btn" data-action="next-page" ${offset + PAGE_SIZE >= entries.length && 'disabled'}>Next${icon('right', 16)}</button>
    </div>
  </section>`;
}

export function intervalTable(trace: Trace, a: Analysis, tick: number, site: string) {
  const entries = allEntries(trace, a).filter(e => e.tick === tick && (!site || e.site === site));
  const failed = entries.filter(e => e.row?.kind).length;
  const missing = entries.filter(e => !e.row).length;
  return html`<div class="copy">
    <p>${site || 'All sites'} · ${entries.length - missing - failed} passed · ${failed} failed · ${missing} missing</p>
    ${observationTable(trace, entries, false)}
    <div class="dialog-actions">
      <button class="btn" data-action="inspect" data-site="${site}" data-tick="${tick - 1}" ${tick === a.window.from && 'disabled'}>${icon('left', 16)}Earlier</button>
      <button class="btn" data-action="inspect" data-site="${site}" data-tick="${tick + 1}" ${tick + 1 === a.window.to && 'disabled'}>Later${icon('right', 16)}</button>
    </div>
  </div>`;
}

export function sampleDetail(trace: Trace, a: Analysis, tick: number, id: string) {
  const row = a.buckets[tick - a.window.from]?.rows.find(r => r.source.id === id);
  const back = html`<button class="text-btn" data-action="inspect" data-tick="${tick}">${icon('left', 15)}All checks at ${clock(trace, tick)} UTC</button>`;
  if (!row) return html`${back}<p class="empty">No record for this client and interval. A missing check provides no evidence of service success or failure.</p>`;
  const s = row.sample;
  return html`<div class="copy">
    ${back}
    <p>${row.source.site} · ${row.source.link === 'wifi' ? 'Wi-Fi' : 'Wired'} · ${passCell(row)} · ${formatMs(row.elapsedMs)} elapsed</p>
    <div class="table-scroll"><table><thead><tr><th>Stage</th><th>Outcome</th><th>Duration</th></tr></thead>
      <tbody>${layers.map(l => {
        const value = s[l];
        const result = typeof value === 'string' ? value : value?.status ?? 'Skipped';
        return html`<tr class="${row.firstFailure === l ? 'failed-text' : ''}"><td>${l.toUpperCase()}</td>
          <td>${String(result).replace('_', ' ')}</td><td>${formatMs(!value || typeof value === 'string' ? null : value.ms)}</td></tr>`;
      })}</tbody></table></div>
    <div class="signals">
      <span>Signal<strong>${s.rssiDbm === null ? '—' : s.rssiDbm + ' dBm'}</strong></span>
      <span>Loss<strong>${s.lossPct === null ? '—' : s.lossPct + '%'}</strong></span>
      <span>Pool use<strong>${s.poolPct === null ? '—' : s.poolPct + '%'}</strong></span>
    </div>
    ${row.kind && html`<p>${GUIDE[row.kind].detail}</p><p class="muted">${GUIDE[row.kind].caution}</p>`}
    <details><summary>Raw sample</summary><pre>${JSON.stringify(s, null, 2)}</pre></details>
  </div>`;
}
