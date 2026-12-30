import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const port = Number(args[1] ?? 8313);
if (args.length && (args.length !== 2 || args[0] !== '--port' || !Number.isInteger(port) || port < 1024 || port > 65535)) {
  throw new Error('Use --port followed by a port from 1024 to 65535.');
}

const mime = { html: 'text/html', svg: 'image/svg+xml', css: 'text/css', js: 'text/javascript' };
// Only explicitly listed distribution assets are served. The trace never leaves the browser.
const files = [
  'index.html', 'styles.css', 'mark.svg',
  ...['app', 'ui', 'chart', 'workbench', 'trace', 'engine', 'scenarios', 'report'].map(name => `dist/${name}.js`),
];
const assets = new Map(files.map(file => {
  const path = new URL('../' + file, import.meta.url);
  return ['/' + file, { body: readFileSync(path), type: mime[file.split('.').pop()] }];
}));
const server = createServer((req, res) => {
  const path = req.url?.split('?')[0];
  const asset = assets.get(path === '/' ? '/index.html' : path);
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  if (!asset) return res.writeHead(404).end();
  res.setHeader('Content-Type', asset.type + '; charset=utf-8');
  res.end(req.method === 'GET' ? asset.body : undefined);
});

server.on('error', err => {
  console.error('Could not start the local viewer. ' + err.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => console.log(`Signal Triage at http://127.0.0.1:${port}/`));
