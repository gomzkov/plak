// Local dashboard: node:http serving one static page + a JSON report endpoint.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from './scan.js';
import { detectInstalled } from './doctor.js';
import type { ScanOptions } from './types.js';

// compiled file lives at dist/src/dashboard.js; web/ sits at the package root
const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');

export function serveDashboard({ port = 4141, scope = {} }: { port?: number; scope?: ScanOptions } = {}): http.Server {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/report') {
      try {
        const q = url.searchParams;
        const opts: ScanOptions = {
          ...scope,
          all: q.get('scope') !== 'latest',
          days: q.get('days') ? Number(q.get('days')) : undefined,
        };
        if (q.get('scope') === 'latest') opts.all = false;
        const result = scan(opts);
        res.writeHead(200, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        res.end(JSON.stringify(result ? { ...result, installed: detectInstalled() } : null));
      } catch {
        res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'Could not read session logs.' }));
      }
      return;
    }
    if (url.pathname !== '/') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const file = path.join(webDir, 'index.html');
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    res.end(fs.readFileSync(file));
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`🪶 plak dashboard → http://localhost:${port}`);
  });
  return server;
}
