import { clock, timeAt } from './trace.js';
import type { Trace } from './trace.js';
import { failureLabel, STATE_LABEL } from './engine.js';
import type { Observation, State } from './engine.js';

export class Markup {
  constructor(readonly value: string) {}
}

type Part = string | number | Markup | null | undefined | false | Part[];

function render(value: Part): string {
  if (value == null || value === false) return '';
  if (value instanceof Markup) return value.value;
  if (Array.isArray(value)) return value.map(render).join('');
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

/** Escape all interpolated values by default, including attribute values. */
export function html(strings: TemplateStringsArray, ...values: Part[]): Markup {
  return new Markup(strings.reduce((s, str, i) => s + str + render(values[i]), ''));
}

export function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const item = document.getElementById(id);
  if (!item) throw new Error('Missing element #' + id);
  return item as T;
}

export function set(id: string, value: Markup) {
  el(id).innerHTML = value.value;
}

const shapes = {
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  right: 'M9 6l6 6-6 6',
  left: 'M15 6l-6 6 6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M4 12l5 5L20 6',
  ok: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l3 3 5-6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5M12 7.5v.2',
  alert: 'M10.5 4a1.7 1.7 0 0 1 3 0L22 18.2a1.6 1.6 0 0 1-1.5 2.3h-17A1.6 1.6 0 0 1 2 18.2ZM12 9v4M12 16.5v.1',
  clock: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM12 6v6l4 2',
  file: 'M5 2.5h9l5 5v14H5zM14 3v5h5M8 12h8M8 16h5',
  import: 'M4 15v5h16v-5M12 16V3M6.5 8.5 12 3l5.5 5.5',
  export: 'M4 15v5h16v-5M12 3v13M6.5 10.5 12 16l5.5-5.5',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  activity: 'M2 12h5l3-8 4 16 3-8h5',
  target: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM12 1v3M23 12h-3M1 12h3M12 20v3',
  sites: 'M3 2.5h7v7H3zM14 2.5h7v7h-7zM3 14.5h7v7H3zM14 14.5h7v7h-7z',
  nodes: 'M8 3h8v6H8zM3 15h7v6H3zM14 15h7v6h-7zM12 9v3M6.5 15v-3h11v3',
  service: 'M3 3h18v7H3zM3 14h18v7H3zM6.5 6.5h.3M6.5 17.5h.3M16 6.5h1.5M16 17.5h1.5',
  wired: 'M3 4h18v13H3zM12 17v4M8 21h8',
  wifi: 'M2 8a15 15 0 0 1 20 0M5.5 11.6a10 10 0 0 1 13 0M9 15.2a4.8 4.8 0 0 1 6 0M12 19h.1',
  globe: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM2.5 12h19M12 2.5c-5 4-5 15 0 19M12 2.5c5 4 5 15 0 19',
  terminal: 'M3 4h18v16H3zM7 9l3 3-3 3M13 15h4',
  arrows: 'M3 8h17l-4-4M21 16H4l4 4',
  history: 'M3 5v5h5M4 9a9 9 0 1 1 1 8M12 7v5l3 2',
  book: 'M3 4q5-2 9 1 4-3 9-1v16q-5-2-9 1-4-3-9-1zM12 5v16',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6',
  copy: 'M8 8h13v13H8zM4 16H3V3h13v1',
  pin: 'M19 10q0 5-7 12-7-7-7-12a7 7 0 1 1 14 0ZM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  columns: 'M4 17v3M9 11v9M14 7v13M19 3v17',
  calendar: 'M3 5h18v16H3zM3 10h18M7 3v4M17 3v4',
  expand: 'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6',
  step: 'M3 12h17M14 6l6 6-6 6',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h.3M3 12h.3M3 19h.3',
  reset: 'M3 5v5h5M4 9a9 9 0 1 1 1 8',
  case: 'M3 6h18v15H3zM9 6V3h6v3M3 11h18M10 11v2h4v-2',
};

export type Icon = keyof typeof shapes;
export function icon(id: Icon, size = 18): Markup {
  return html`<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${shapes[id]}"/></svg>`;
}

export function status(state: State) {
  const glyph = state === 'recovered' || state === 'clear' ? 'ok' : state === 'active' ? 'alert' : 'clock';
  return html`<span class="badge ${state}">${icon(glyph, 15)} ${STATE_LABEL[state]}</span>`;
}

export function passCell(row: Observation | undefined) {
  if (!row) return html`<span class="unknown-text">Missing</span>`;
  return html`<span class="result ${row.kind ? 'failed-text' : 'healthy-text'}">${icon(row.kind ? 'alert' : 'ok', 15)}${failureLabel(row)}</span>`;
}

export function inputLabel(trace: Trace, tick: number, relativeTo = 0) {
  const nextDay = timeAt(trace, tick).slice(0, 10) !== timeAt(trace, relativeTo).slice(0, 10);
  return clock(trace, tick) + (nextDay ? ' +1d' : '');
}
