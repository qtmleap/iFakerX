import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isIPv4 } from 'node:net';

const ASSETS = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/demo.js', ['demo.js', 'text/javascript; charset=utf-8']],
]);
const POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";

export function isAllowedFilmingHost(host) {
  if (!isIPv4(host)) return false;
  const octets = host.split('.').map(Number);
  const isTailnet = octets.length === 4 && octets.every(value => Number.isInteger(value) && value >= 0 && value <= 255) && octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
  return host === '127.0.0.1' || isTailnet;
}

export function createFilmingServer() {
  return http.createServer(async (request, response) => {
    response.setHeader('Content-Security-Policy', POLICY);
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Connection', 'close');
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end();
      return;
    }
    const asset = ASSETS.get(request.url);
    if (!asset) {
      response.writeHead(404);
      response.end();
      return;
    }
    try {
      const contents = await readFile(new URL(`./filming/${asset[0]}`, import.meta.url));
      response.writeHead(200, { 'Content-Type': asset[1], 'Content-Length': contents.length });
      response.end(request.method === 'HEAD' ? undefined : contents);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8789);
  if (!isAllowedFilmingHost(host)) throw new Error('Bind only to loopback or a Tailscale IPv4 address.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port.');
  const server = createFilmingServer();
  server.listen(port, host, () => process.stdout.write(`Filming preview: http://${host}:${port}/\n`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
}
