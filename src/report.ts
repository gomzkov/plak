// Terminal report rendering.
import type { Attribution, Finding, Prescription, SessionRef, ToolId } from './types.js';

const C: Record<string, string> = process.stdout.isTTY
  ? { dim: '\x1b[2m', bold: '\x1b[1m', red: '\x1b[31m', yellow: '\x1b[33m', green: '\x1b[32m', cyan: '\x1b[36m', reset: '\x1b[0m' }
  : new Proxy({}, { get: () => '' }) as Record<string, string>;

export const fmtTok = (n: number): string =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));
export const fmtUsd = (n: number): string => `$${n.toFixed(n >= 10 ? 2 : 4)}`;

export function renderReport({ attribution: a, findings, prescriptions, installed = {} }: {
  attribution: Attribution;
  findings: Finding[];
  prescriptions: Prescription[];
  installed?: Partial<Record<ToolId, boolean>>;
}): string {
  const out: string[] = [];
  const bar = (frac: number, width = 24): string => {
    const filled = Math.round(Math.min(1, frac) * width);
    return '█'.repeat(filled) + `${C.dim}${'░'.repeat(width - filled)}${C.reset}`;
  };

  out.push(`${C.bold}🪶 plak${C.reset} ${C.dim}- ${a.sessionId} · ${a.project} · ${a.models.join(', ')}${C.reset}`);
  out.push('');

  const u = a.usage;
  out.push(`${C.bold}Bill${C.reset}  ${fmtUsd(a.cost.total)}  ${C.dim}(${a.apiCalls} API calls, ${a.toolCalls} tool calls)${C.reset}`);
  out.push(`  input ${fmtTok(u.input)} · cache read ${fmtTok(u.cacheRead)} · cache write ${fmtTok(u.cacheCreation5m + u.cacheCreation1h)} · output ${fmtTok(u.output)}`);
  out.push(`  cache hit rate ${C.bold}${Math.round(a.cacheHitRate * 100)}%${C.reset} of input · caching saved ~${fmtUsd(a.cacheSavings)} this scope`);
  out.push('');

  out.push(`${C.bold}Where context tokens came from${C.reset} ${C.dim}(estimated from content sizes)${C.reset}`);
  const catTotal = a.categories.reduce((n, c) => n + c.tokens, 0) || 1;
  for (const c of a.categories) {
    if (!c.tokens) continue;
    out.push(
      `  ${c.label.padEnd(20)} ${bar(c.tokens / catTotal)} ${fmtTok(c.tokens).padStart(7)}  ${C.dim}${String(Math.round((c.tokens / catTotal) * 100)).padStart(3)}%${c.calls ? ` · ${c.calls} calls` : ''}${C.reset}`
    );
  }
  out.push('');

  if (findings.length) {
    out.push(`${C.bold}Waste findings${C.reset}`);
    for (const f of findings) {
      const sev = f.severity === 'high' ? C.red : f.severity === 'medium' ? C.yellow : C.dim;
      out.push(`  ${sev}●${C.reset} ${C.bold}${f.title}${C.reset} ${C.dim}~${fmtTok(f.tokens)} tok${C.reset}`);
      out.push(`    ${f.detail}`);
      for (const item of f.items.slice(0, 4)) out.push(`    ${C.dim}· ${item}${C.reset}`);
    }
    out.push('');
  } else {
    out.push(`${C.green}No waste patterns detected in this scope.${C.reset}`);
    out.push('');
  }

  if (prescriptions.length) {
    out.push(`${C.bold}Prescriptions${C.reset}`);
    for (const p of prescriptions) {
      const mark = installed[p.tool] ? `${C.green}✓ installed${C.reset}` : `${C.cyan}→ ${p.url ?? ''}${C.reset}`;
      out.push(`  ${C.bold}${p.name}${C.reset}  ${mark}`);
      out.push(`    ${p.reason}`);
      out.push(`    ${C.dim}${p.fix} Reported: ${p.expected}.${C.reset}`);
    }
    out.push('');
    out.push(`${C.dim}Savings figures are the tools' own benchmarks: measure your delta with plak after installing.${C.reset}`);
  }

  return out.join('\n');
}

export function renderSessions(sessions: SessionRef[]): string {
  const out = [`${'WHEN'.padEnd(17)} ${'SIZE'.padStart(7)}  ${'SESSION'.padEnd(38)} PROJECT`];
  for (const s of sessions.slice(0, 20)) {
    const when = new Date(s.mtime).toISOString().slice(0, 16).replace('T', ' ');
    const size = s.size >= 1e6 ? `${(s.size / 1e6).toFixed(1)}MB` : `${Math.round(s.size / 1024)}kB`;
    out.push(`${when.padEnd(17)} ${size.padStart(7)}  ${(s.file.split('/').pop() ?? '').padEnd(38)} ${s.project}`);
  }
  return out.join('\n');
}
