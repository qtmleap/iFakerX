import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export function validateLanAddress(address, assignedAddresses) {
  const assigned = assignedAddresses ?? Object.values(networkInterfaces()).flat().filter(Boolean).map(item => item.address);
  const octets = String(address).split('.').map(Number);
  const privateAddress = octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168);
  if (isIP(address) !== 4 || !privateAddress || !assigned.includes(address)) {
    throw new Error('Supply an RFC1918 IPv4 address assigned to this Mac');
  }
  return address;
}

function sameToken(actual, expected) {
  const actualBytes = Buffer.from(actual ?? '');
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export function createGateHandler({ authority, upstreamPort, token, expiresAt, onResult = () => {} }) {
  const origin = `http://${authority}`;
  const upstreamAuthority = `127.0.0.1:${upstreamPort}`;
  return (incoming, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const reject = status => {
      onResult(status);
      incoming.resume();
      response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Local disposable probe only');
    };
    if (Date.now() >= expiresAt) return reject(410);
    if (incoming.headers.host !== authority || !incoming.url.startsWith('/') || incoming.url.startsWith('//')) return reject(403);
    if (!['GET', 'POST'].includes(incoming.method)) return reject(405);
    if (incoming.method === 'GET' && incoming.url === `/enter/${token}`) {
      response.setHeader('Set-Cookie', `ifakerx_gate=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.max(0, Math.floor((expiresAt - Date.now()) / 1000))}`);
      response.writeHead(303, { Location: '/' });
      response.end();
      return;
    }
    const cookies = (incoming.headers.cookie ?? '').split(';').map(item => item.trim());
    const gateCookies = cookies.filter(item => item.startsWith('ifakerx_gate='));
    if (gateCookies.length !== 1 || !sameToken(gateCookies[0].slice('ifakerx_gate='.length), token)) return reject(403);
    if (incoming.method === 'POST' && incoming.headers.origin !== origin) return reject(403);
    const forwardedHeaders = { ...incoming.headers, host: upstreamAuthority };
    forwardedHeaders.cookie = cookies.filter(item => !item.startsWith('ifakerx_gate=')).join('; ');
    if (incoming.headers.origin) forwardedHeaders.origin = `http://${upstreamAuthority}`;
    delete forwardedHeaders['forwarded'];
    delete forwardedHeaders['x-forwarded-for'];
    delete forwardedHeaders['x-forwarded-host'];
    delete forwardedHeaders['x-forwarded-proto'];
    const forwarded = http.request({
      hostname: '127.0.0.1', port: upstreamPort, path: incoming.url,
      method: incoming.method, headers: forwardedHeaders, timeout: 10000,
    }, upstream => {
      onResult(upstream.statusCode);
      response.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(response);
    });
    forwarded.on('timeout', () => forwarded.destroy());
    forwarded.on('error', () => {
      if (!response.headersSent) reject(502);
      else response.destroy();
    });
    incoming.on('aborted', () => forwarded.destroy());
    incoming.pipe(forwarded);
  };
}

function readArguments(argumentsList) {
  const options = {};
  for (let index = 0; index < argumentsList.length; index += 2) {
    const name = argumentsList[index];
    if (!['--address', '--port', '--upstream-port'].includes(name) || argumentsList[index + 1] === undefined) {
      throw new Error('Usage: node scripts/lan-probe.mjs --address PRIVATE_IP [--port 8770] [--upstream-port 8769]');
    }
    options[name.slice(2)] = argumentsList[index + 1];
  }
  return options;
}

async function main() {
  const options = readArguments(process.argv.slice(2));
  const address = validateLanAddress(options.address ?? '');
  const port = Number(options.port ?? 8770);
  const upstreamPort = Number(options['upstream-port'] ?? 8769);
  if (![port, upstreamPort].every(value => Number.isInteger(value) && value >= 1024 && value <= 65535)) throw new Error('Invalid test port');
  const token = randomBytes(32).toString('hex');
  const counts = new Map();
  const server = http.createServer({ requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 8192 }, createGateHandler({
    authority: `${address}:${port}`, upstreamPort, token, expiresAt: Date.now() + 30 * 60 * 1000,
    onResult: status => counts.set(status, (counts.get(status) ?? 0) + 1),
  }));
  const stop = () => {
    server.close();
    server.closeAllConnections();
    clearTimeout(expiry);
    process.stdout.write(`LAN probe stopped. Response counts only: ${JSON.stringify(Object.fromEntries(counts))}\n`);
  };
  const expiry = setTimeout(stop, 30 * 60 * 1000);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.on('error', () => {
    clearTimeout(expiry);
    process.stderr.write('LAN listener could not start\n');
    process.exitCode = 1;
  });
  server.listen(port, address, () => {
    process.stdout.write(`Disposable HTTP fixture only; start loopback server on ${upstreamPort} first.\n`);
    process.stdout.write(`Open on each test device (valid 30 minutes): http://${address}:${port}/enter/${token}\n`);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
