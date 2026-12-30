import { analyze, STATE_LABEL } from './engine.js';
import { clock, MAX_TRACE_BYTES, parseTrace } from './trace.js';
import type { Trace } from './trace.js';
import { scenario, scenarios } from './scenarios.js';
import { formatMs, markdown, toReport } from './report.js';
import { health, impact, tickAt, tooltipLabel } from './chart.js';
import { el, html, icon, set } from './ui.js';
import type { Markup } from './ui.js';
import {
  assessment, chooseCase, definitions, evidence, header, headline, intervalTable,
  method, reasoning, sampleDetail, timeline, windowForm,
} from './workbench.js';
import type { Filters, View } from './workbench.js';

const panel = el<HTMLDialogElement>('panel');
let currentCase = 'checkout';
let trace = scenario('checkout');
let analysis = analyze(trace);
let view: View = 'Overview';
let expanded = new Set(analysis.affectedSites);
let selectedPattern = 0;
let exportType = 'md';
let importSession = 0;

function defaultFilters(): Filters {
  return { client: '', site: '', layer: '', result: 'failed', page: 0 };
}
let filters = defaultFilters();

function draw() {
  set('header', header(view));
  const n = scenarios.findIndex(entry => entry.id === currentCase);
  const label = n < 0 ? 'Imported trace' : `Demo case ${String(n + 1).padStart(2, '0')}`;
  set('headline', headline(trace, analysis, label));
  drawWorkspace();
  document.title = `${trace.title} · ${view} · Signal Triage`;
}

function drawWorkspace() {
  const a = analysis;
  if (view === 'Method') return set('content', method());
  if (view === 'Evidence') return set('content', evidence(trace, a, filters));
  set('content', html`<div class="overview">
    <div class="left-column">
      ${health(trace, a)}
      <div id="matrix">${impact(trace, a, expanded)}</div>
    </div>
    <div class="right-column">
      <div id="finding">${assessment(trace, a, selectedPattern)}</div>
      ${timeline(trace, a)}
    </div>
  </div>`);
}

function focusSelector(selector: string) {
  document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
}

function changeView(next: View) {
  if (panel.open) panel.close();
  view = next;
  draw();
  focusSelector('nav [aria-current="page"]');
  window.scrollTo(0, 0);
}

function setWindow(from: number, to: number) {
  analysis = analyze(trace, { from, to });
  selectedPattern = 0;
  expanded = new Set(analysis.affectedSites);
  filters = defaultFilters();
  if (panel.open) panel.close();
  if (view === 'Method') view = 'Overview';
  draw();
  focusSelector('[data-action="window"]');
  el('announcement').textContent = `${analysis.failures} failed checks. ${STATE_LABEL[analysis.state]}.`;
}

function loadTrace(value: Trace, id = '') {
  trace = value;
  currentCase = id;
  view = 'Overview';
  setWindow(0, trace.ticks);
  focusSelector('h1 button');
  window.scrollTo(0, 0);
}

function modal(title: string, content: Markup, large = false) {
  el('panel-title').textContent = title;
  panel.classList.toggle('wide', large);
  set('panel-body', content);
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
  el('panel-title').focus({ preventScroll: true });
}

function inspect(tick: number, site = '', client = '') {
  const label = clock(trace, tick) + ' UTC';
  if (client) {
    modal(`${client} · ${label}`, sampleDetail(trace, analysis, tick, client));
  } else {
    modal(`Checks at ${label}`, intervalTable(trace, analysis, tick, site), true);
  }
}

function download(text: string, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function exportContent() {
  if (exportType === 'trace') return JSON.stringify(trace, null, 2);
  if (exportType === 'json') return JSON.stringify(toReport(trace, analysis.window), null, 2);
  return markdown(trace, analysis.window);
}

function exportDialog() {
  const report = exportContent();
  modal('Export report', html`
    <div class="quick-range export-type">
      ${[['md', 'Markdown'], ['json', 'Report JSON'], ['trace', 'Trace JSON']].map(([key, label]) => html`
        <button data-action="format" data-format="${key}" aria-pressed="${String(exportType === key)}">${label}</button>`)}
    </div>
    <p class="muted">${exportType === 'trace'
        ? 'Full input trace for replay, including observations outside this window.'
        : 'Handoff for the selected window only. Review any client labels before sharing.'}</p>
    <textarea id="report-preview" rows="15" spellcheck="false" readonly aria-label="Report preview">${report}</textarea>
    <div class="dialog-actions">
      <span id="copy-status" role="status"></span>
      <button class="btn" data-action="copy">${icon('copy', 16)}Copy</button>
      <button class="btn primary" data-action="save">${icon('export', 16)}Download ${exportType === 'md' ? '.md' : '.json'}</button>
    </div>`, true);
}

async function copyReport() {
  const box = el<HTMLTextAreaElement>('report-preview');
  const note = el('copy-status');
  try {
    await navigator.clipboard.writeText(box.value);
    note.textContent = 'Copied';
  } catch {
    box.focus();
    box.select();
    note.textContent = 'Selected. Press Ctrl+C or ⌘C.';
  }
}

function importDialog() {
  importSession++;
  modal('Import a synthetic trace', html`<form id="import-form">
    <p class="muted">Use version 1 JSON, up to 2 MiB. No upload or persistent storage. Use synthetic names and data only.</p>
    <label class="file-input">Choose a JSON file<input type="file" accept=".json,application/json" id="trace-file"></label>
    <div class="section-title"><label for="trace-input">Or paste JSON</label>
      <button class="text-btn" type="button" data-action="example">Fill example</button></div>
    <textarea id="trace-input" rows="10" spellcheck="false" placeholder="Paste the full trace object here"></textarea>
    <div id="form-error" class="error" role="alert"></div>
    <div class="dialog-actions">
      <button class="text-btn" data-action="template" type="button">${icon('export', 16)}Download example</button>
      <button class="btn primary" type="submit" id="analyze-file">Analyze trace ${icon('arrow', 14)}</button>
    </div>
  </form>`);
}

function example() {
  const t = scenario('checkout');
  // A short, self-contained excerpt preserving a lookup failure and its recovery.
  return JSON.stringify({
    ...t, title: 'Sample import', startUtc: '2026-05-21T09:31:00Z', ticks: 6,
    clients: [t.clients[0], t.clients[3]],
    samples: t.samples.filter(s => ['LON-01', 'BER-01'].includes(s.client) && s.tick >= 31 && s.tick < 37)
      .map(s => ({ ...s, tick: s.tick - 31 })),
  }, null, 2);
}

async function handleFile(file: File) {
  const session = ++importSession;
  const button = el<HTMLButtonElement>('analyze-file');
  const target = el<HTMLTextAreaElement>('trace-input');
  button.disabled = true;
  el('form-error').textContent = '';
  target.value = '';
  try {
    if (file.size > MAX_TRACE_BYTES) throw new Error('Choose a trace of 2 MiB or less.');
    const text = await file.text();
    if (session === importSession) target.value = text;
  } catch (error) {
    if (target.isConnected && session === importSession) el('form-error').textContent =
      file.size > MAX_TRACE_BYTES && error instanceof Error ? error.message : 'Could not open this file.';
  } finally {
    if (session === importSession) button.disabled = false;
  }
}

document.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  try {
    if (form.id === 'range-form') {
      setWindow(Number(el<HTMLSelectElement>('window-from').value), Number(el<HTMLSelectElement>('window-to').value));
    } else if (form.id === 'import-form') {
      loadTrace(parseTrace(el<HTMLTextAreaElement>('trace-input').value));
    }
  } catch (error) {
    el('form-error').textContent = error instanceof Error ? error.message : 'Check your input.';
  }
});

document.addEventListener('change', event => {
  const input = event.target;
  if (input instanceof HTMLInputElement && input.id === 'trace-file' && input.files?.[0]) {
    void handleFile(input.files[0]);
    return;
  }
  if (!(input instanceof HTMLSelectElement)) return;
  const key = input.dataset.filter;
  if (key !== 'site' && key !== 'client' && key !== 'layer' && key !== 'result') return;
  filters[key] = input.value;
  filters.page = 0;
  if (key === 'site') filters.client = '';
  if (key === 'layer' && input.value) filters.result = 'failed';
  if (key === 'result' && input.value !== 'failed') filters.layer = '';
  drawWorkspace();
  el(input.id).focus({ preventScroll: true });
});

function toggleSeries(button: HTMLButtonElement) {
  const container = button.closest('.health')!;
  const series = button.dataset.series!;
  const enabled = button.getAttribute('aria-pressed') === 'true';
  if (enabled && container.querySelectorAll('[aria-pressed="true"]').length === 1) {
    const other = container.querySelector<HTMLButtonElement>('[aria-pressed="false"]')!;
    container.classList.remove('hide-' + other.dataset.series);
    other.setAttribute('aria-pressed', 'true');
  }
  container.classList.toggle('hide-' + series, enabled);
  button.setAttribute('aria-pressed', String(!enabled));
}

function dispatch(button: HTMLButtonElement) {
  const data = button.dataset;
  switch (data.action) {
    case 'close': panel.close(); break;
    case 'view': changeView(data.tab as View); break;
    case 'window': modal('Choose a time window', windowForm(trace, analysis)); break;
    case 'range': setWindow(trace.ticks - Number(data.size), trace.ticks); break;
    case 'cases': modal('Switch demo case', chooseCase(currentCase)); break;
    case 'case': {
      const entry = scenarios.find(s => s.id === data.id);
      if (entry) loadTrace(scenario(entry.id), entry.id);
      break;
    }
    case 'site':
    case 'toggle-all': {
      const sites = new Set(trace.clients.map(c => c.site));
      const site = data.site;
      if (site) expanded.has(site) ? expanded.delete(site) : expanded.add(site);
      else expanded = expanded.size === sites.size ? new Set() : sites;
      set('matrix', impact(trace, analysis, expanded));
      focusSelector(site ? '#' + button.id : '[data-action="toggle-all"]');
      break;
    }
    case 'series': toggleSeries(button); break;
    case 'layer': {
      const layer = data.layer as keyof typeof analysis.path;
      const failed = analysis.path[layer].failed;
      if (failed) {
        filters = { ...defaultFilters(), layer };
        changeView('Evidence');
      } else modal('Stage accounting', html`<div class="copy">
        <p>${layer.toUpperCase()} had no observed failures in this window. A skipped check never counts as a pass.</p>
        ${reasoning(trace, analysis)}</div>`, true);
      break;
    }
    case 'reasoning': modal('Evidence and limits', reasoning(trace, analysis), true); break;
    case 'definitions': modal('Reading the metrics', definitions()); break;
    case 'next-finding': {
      selectedPattern = (selectedPattern + 1) % analysis.findings.length;
      set('finding', assessment(trace, analysis, selectedPattern));
      focusSelector('[data-action="next-finding"]');
      break;
    }
    case 'sample':
    case 'inspect': inspect(Number(data.tick), data.site, data.client); break;
    case 'prev-page':
    case 'next-page':
    case 'reset-filters': {
      if (data.action === 'reset-filters') filters = { ...defaultFilters(), result: '' };
      else filters.page += data.action === 'next-page' ? 1 : -1;
      drawWorkspace();
      const b = document.querySelector<HTMLButtonElement>(`[data-action="${data.action}"]`);
      if (b && !b.disabled) b.focus({ preventScroll: true });
      else focusSelector('.pager button:not(:disabled)');
      break;
    }
    case 'export': exportType = 'md'; exportDialog(); break;
    case 'format': exportType = data.format!; exportDialog(); focusSelector('.export-type [aria-pressed="true"]'); break;
    case 'copy': void copyReport(); break;
    case 'save': {
      const filename = 'signal-' + trace.service + '-' + trace.startUtc.slice(0, 10);
      download(exportContent(), filename + (exportType === 'trace' ? '-trace.json' : '-report.' + exportType),
        exportType === 'md' ? 'text/markdown' : 'application/json');
      el('copy-status').textContent = 'Download requested';
      break;
    }
    case 'import': importDialog(); break;
    case 'template': download(example(), 'signal-example.json', 'application/json'); break;
    case 'example': {
      importSession++;
      el<HTMLButtonElement>('analyze-file').disabled = false;
      el<HTMLInputElement>('trace-file').value = '';
      el<HTMLTextAreaElement>('trace-input').value = example();
      el('form-error').textContent = '';
      break;
    }
  }
}

function indexFromEvent(plot: HTMLElement, event: MouseEvent): number {
  const bounds = plot.getBoundingClientRect();
  return tickAt((event.clientX - bounds.left) / bounds.width, analysis.buckets.length);
}

function showMarker(plot: HTMLElement, index: number) {
  const marker = plot.querySelector<HTMLElement>('[data-marker]')!;
  const tip = plot.querySelector<HTMLElement>('[data-tip]')!;
  const bucket = analysis.buckets[index]!;
  const left = (index + 0.5) / analysis.buckets.length;
  const stamp = clock(trace, bucket.tick) + ' UTC';
  const isMain = plot.id === 'main-plot';
  let label = '';
  if (isMain) {
    const dot = marker.querySelector<HTMLElement>('span')!;
    dot.hidden = bucket.p95Ms === null;
    dot.style.top = (1 - (bucket.p95Ms ?? 0) / Number(plot.dataset.scale)) * 100 + '%';
    tip.innerHTML = html`<strong>${stamp}</strong><span>P95 · ${formatMs(bucket.p95Ms)}</span>
      <span>${bucket.failed} failed / ${bucket.rows.length} seen</span>`.value;
    label = tooltipLabel(trace, bucket);
  } else {
    const cell = plot.children[index] as HTMLElement;
    const text = `${cell.dataset.failed} failed / ${cell.dataset.seen} seen`;
    tip.innerHTML = html`<strong>${stamp}</strong><span>${text}</span>`.value;
    label = stamp + ' · ' + text;
  }
  marker.style.left = left * 100 + '%';
  marker.hidden = false;
  tip.hidden = false;
  tip.style.left = '0';
  const tipW = tip.offsetWidth;
  const box = plot.getBoundingClientRect();
  const offset = left * box.width + (left < 0.52 ? 12 : -tipW - 12);
  tip.style.left = Math.min(window.innerWidth - box.left - tipW - 8, Math.max(8 - box.left, offset)) + 'px';
  plot.setAttribute('aria-valuenow', String(index));
  plot.setAttribute('aria-valuetext', label);
}

function hideMarker(plot: HTMLElement) {
  plot.querySelector<HTMLElement>('[data-marker]')!.hidden = true;
  plot.querySelector<HTMLElement>('[data-tip]')!.hidden = true;
}

function eventPlot(e: Event) {
  return e.target instanceof Element ? e.target.closest<HTMLElement>('[data-plot]') : null;
}

document.addEventListener('pointermove', e => {
  const plot = eventPlot(e);
  if (plot && e.pointerType !== 'touch') showMarker(plot, indexFromEvent(plot, e));
});
document.addEventListener('pointerout', e => {
  const plot = eventPlot(e);
  if (plot && !(e.relatedTarget instanceof Node && plot.contains(e.relatedTarget))) hideMarker(plot);
});
document.addEventListener('focusin', e => {
  const plot = eventPlot(e);
  if (plot) showMarker(plot, Number(plot.getAttribute('aria-valuenow')));
});
document.addEventListener('focusout', e => {
  const plot = eventPlot(e);
  if (plot) hideMarker(plot);
});
document.addEventListener('keydown', e => {
  const plot = eventPlot(e);
  if (!plot) return;
  let index = Number(plot.getAttribute('aria-valuenow'));
  switch (e.key) {
    case 'ArrowUp':
    case 'ArrowRight': index++; break;
    case 'ArrowDown':
    case 'ArrowLeft': index--; break;
    case 'Home': index = 0; break;
    case 'End': index = analysis.buckets.length - 1; break;
    case 'Escape': hideMarker(plot); return;
    case 'Enter':
    case ' ':
      e.preventDefault();
      inspect(analysis.window.from + index, plot.dataset.site, plot.dataset.client);
      return;
    default: return;
  }
  e.preventDefault();
  showMarker(plot, Math.max(0, Math.min(analysis.buckets.length - 1, index)));
});

document.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>('button[data-action]');
  if (button) return dispatch(button);
  const plot = eventPlot(event);
  if (plot) {
    const tick = analysis.window.from + indexFromEvent(plot, event);
    inspect(tick, plot.dataset.site, plot.dataset.client);
  }
  if (event.target === panel) {
    const box = panel.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) panel.close();
  }
});

panel.addEventListener('close', () => {
  importSession++;
  if (!panel.open) el('panel-body').replaceChildren();
});
set('close', icon('close', 18));
draw();
