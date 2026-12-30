import { readFileSync, statSync } from 'node:fs';
import { scenario, scenarios } from '../dist/scenarios.js';
import { MAX_TRACE_BYTES, parseTrace } from '../dist/trace.js';
import { markdown, toReport } from '../dist/report.js';

const usage = [
  'Signal Triage · Generate a local handoff from a synthetic trace.',
  '',
  'node scripts/report.mjs [--case NAME | TRACE.json] [--format md|json|trace] [--from TICK] [--to TICK]',
  '',
  'Cases: ' + scenarios.map(c => c.id).join(', '),
  'Window: Zero-based ticks. Start included, end excluded.',
  'Format: md (default), json (analysis), trace (replayable full input).',
].join('\n');

function options(args) {
  const result = {};
  const allowed = new Set(['case', 'format', 'from', 'to']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('-')) {
      const key = arg.slice(2);
      const value = args[++i];
      if (!arg.startsWith('--') || !allowed.has(key) || !value || value.startsWith('-') || Object.hasOwn(result, key)) {
        throw new Error('Unknown, repeated or incomplete option. See --help.');
      }
      result[key] = value;
    } else {
      if (result.file) throw new Error('Expected one input file.');
      result.file = arg;
    }
  }
  if (result.file && result.case) throw new Error('Choose a file or a demo case.');
  if (result.format && !['md', 'json', 'trace'].includes(result.format)) throw new Error('Invalid format.');
  if (result.format === 'trace' && (result.from || result.to)) throw new Error('Trace export always uses the full window.');
  if ([result.from, result.to].some(v => v !== undefined && !/^\d+$/.test(v))) throw new Error('Ticks must be whole numbers.');
  return result;
}

function fromFile(file) {
  const info = statSync(file);
  if (!info.isFile() || info.size > MAX_TRACE_BYTES) throw new Error('Choose a JSON file of 2 MiB or less.');
  return parseTrace(readFileSync(file, 'utf8'));
}

function main(args) {
  if (args.includes('--help')) return usage;
  const opts = options(args);
  const trace = opts.file ? fromFile(opts.file) : scenario(opts.case ?? 'checkout');
  if (opts.format === 'trace') return JSON.stringify(trace, null, 2);
  const window = { from: Number(opts.from ?? 0), to: Number(opts.to ?? trace.ticks) };
  if (opts.format === 'json') return JSON.stringify(toReport(trace, window), null, 2);
  return markdown(trace, window).trimEnd();
}

try {
  console.log(main(process.argv.slice(2)));
} catch (error) {
  console.error('Signal Triage · ' + (error.code ? 'Cannot read input file.' : error.message));
  process.exitCode = 2;
}
