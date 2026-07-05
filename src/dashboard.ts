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
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/api/report') {
      const q = url.searchParams;
      const opts: ScanOptions = {
        ...scope,
        all: q.get('scope') !== 'latest',
        days: q.get('days') ? Number(q.get('days')) : undefined,
      };
      if (q.get('scope') === 'latest') opts.all = false;
      const result = scan(opts);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result ? { ...result, installed: detectInstalled() } : null));
      return;
    }
    // ponytail: one page, no router
    const file = path.join(webDir, 'index.html');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(file));
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`🪶 plak dashboard → http://localhost:${port}`);
  });
  return server;
}
