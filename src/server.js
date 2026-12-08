import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { loadConfig } from './config.js';
import { Monitor } from './monitor.js';

const publicRoot = new URL('../public/', import.meta.url);
const assets = new Map([['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']], ['/style.css', ['style.css', 'text/css']]]);

export function createServer(config, monitor = new Monitor(config)) {
  const token = randomBytes(32).toString('hex');
  let lastRefresh = 0;
  const server = http.createServer(async (req, res) => {
    const host = req.headers.host;
    const allowedHosts = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`];
    const origin = `http://${host}`;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Übersicht runs on its own local origin; allow only it and this service to embed the panel.
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self' http://127.0.0.1:41416 http://localhost:41416; base-uri 'none'; form-action 'none'");
    const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    if (!allowedHosts.includes(host)) return json(403, { error: 'Host not allowed.' });
    if (req.headers.origin && req.headers.origin !== origin) return json(403, { error: 'Origin not allowed.' });
    const url = new URL(req.url, origin);
    try {
      if (req.method === 'GET' && url.pathname === '/api/session') return json(200, { token });
      if (req.method === 'GET' && url.pathname === '/api/status') return json(200, monitor.snapshot());
      if (req.method === 'POST') {
        const provided = Buffer.from(req.headers['x-nimbus-token'] || '');
        const expected = Buffer.from(token);
        if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return json(403, { error: 'Invalid session. Reload the panel.' });
        if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'application/json is required.' });
        let body = '';
        for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 4096) return json(413, { error: 'Request too large.' }); }
        let data;
        try { data = JSON.parse(body || '{}'); } catch { return json(400, { error: 'Invalid JSON.' }); }
        if (url.pathname === '/api/refresh') {
          if (Date.now() - lastRefresh > 3000) { lastRefresh = Date.now(); await monitor.refresh(); }
          return json(200, monitor.snapshot());
        }
        if (url.pathname === '/api/action') {
          if (data.confirm !== true) return json(400, { error: 'Confirm the operation first.' });
          return json(202, await monitor.action(data.scopeId, data.instanceId, data.action));
        }
        if (url.pathname === '/api/demo') {
          if (config.mode !== 'demo') return json(403, { error: 'Only available in demo mode.' });
          if (!Number.isInteger(data.count) || data.count < 0 || data.count > 200) return json(400, { error: 'Invalid count (0–200).' });
          if (monitor.refreshTask) await monitor.refreshTask;
          if (monitor.locks.size) return json(409, { error: 'Wait for the operation to finish.' });
          monitor.provider.count = data.count; monitor.provider.reset(); monitor.results.clear(); monitor.pending.clear(); monitor.activity = [];
          return json(200, await monitor.refresh());
        }
      }
      if (req.method === 'GET' && assets.has(url.pathname)) {
        const [file, type] = assets.get(url.pathname);
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        return res.end(await readFile(new URL(file, publicRoot)));
      }
      json(404, { error: 'Route not found.' });
    } catch (e) { if (!res.headersSent) json(400, { error: e.message }); else res.end(); }
  });
  server.requestTimeout = 60000;
  server.headersTimeout = 10000;
  return { server, monitor };
}

async function main() {
  const config = await loadConfig();
  const { server, monitor } = createServer(config);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(config.port, '127.0.0.1', resolve); });
  console.log(`Nimbus · ${config.mode === 'demo' ? 'DEMO — AWS CLI is not executed' : `LIVE AWS · ${config.readOnly ? 'read-only' : 'controls enabled'}`}\nhttp://127.0.0.1:${config.port}`);
  await monitor.refresh();
  const timer = setInterval(() => monitor.refresh().catch(console.error), config.mode === 'demo' ? 2000 : config.pollSeconds * 1000);
  timer.unref();
  const stop = () => { clearInterval(timer); server.close(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exitCode = 1; });
