// Waste detectors. Token figures are estimates (chars/4): direction, not billing.
import { estTokens } from './parse.js';
import { categoryOf } from './attribute.js';
import type { Finding, Session, ToolCall } from './types.js';

export function detect(session: Session): Finding[] {
  const findings: Finding[] = [];
  const calls = session.toolCalls;

  // 1. Fattest tool results
  const fat = calls
    .filter((c) => estTokens(c.resultChars) >= 2000)
    .sort((a, b) => b.resultChars - a.resultChars)
    .slice(0, 10);
  if (fat.length) {
    findings.push({
      id: 'fat-results',
      title: 'Oversized tool results',
      count: fat.length,
      severity: 'high',
      tokens: fat.reduce((n, c) => n + estTokens(c.resultChars), 0),
      detail: DETAIL['fat-results'](fat.length),
      items: fat.map((c) => `${c.name}(${trim(c.input)}) → ~${fmt(estTokens(c.resultChars))} tok`),
    });
  }

  // 2. Repeat file reads
  const reads: Record<string, ToolCall[]> = {};
  for (const c of calls) {
    if (c.name !== 'Read' || !c.input) continue;
    (reads[c.input] ??= []).push(c);
  }
  const repeats = Object.entries(reads).filter(([, v]) => v.length > 1);
  if (repeats.length) {
    const wasted = repeats.reduce(
      (n, [, v]) => n + v.slice(1).reduce((m, c) => m + estTokens(c.resultChars), 0), 0);
    findings.push({
      id: 're-reads',
      title: 'Repeat file reads',
      count: repeats.length,
      severity: wasted > 5000 ? 'high' : 'medium',
      tokens: wasted,
      detail: DETAIL['re-reads'](repeats.length),
      items: repeats
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 10)
        .map(([f, v]) => `${trim(f)} read ${v.length}x`),
    });
  }

  // 3. Search loops: 4+ consecutive search-ish calls
  const searchy = (c: ToolCall) => categoryOf(c.name) === 'search' || /^\s*(rg|grep|find|fd)\b/.test(c.input ?? '');
  let run: ToolCall[] = [];
  const loops: ToolCall[][] = [];
  for (const c of calls) {
    if (searchy(c)) run.push(c);
    else {
      if (run.length >= 4) loops.push(run);
      run = [];
    }
  }
  if (run.length >= 4) loops.push(run);
  if (loops.length) {
    findings.push({
      id: 'search-loops',
      title: 'Grep/search loops',
      count: loops.length,
      severity: 'medium',
      tokens: loops.flat().reduce((n, c) => n + estTokens(c.resultChars), 0),
      detail: DETAIL['search-loops'](loops.length),
      items: loops.slice(0, 5).map((l) => `${l.length} consecutive searches (${l.slice(0, 3).map((c) => trim(c.input, 30)).join('; ')}…)`),
    });
  }

  // 4. Rerun chains: identical Bash command 3+ times
  const cmds: Record<string, ToolCall[]> = {};
  for (const c of calls) {
    if (c.name !== 'Bash' || !c.input) continue;
    (cmds[c.input] ??= []).push(c);
  }
  const reruns = Object.entries(cmds).filter(([, v]) => v.length >= 3);
  if (reruns.length) {
    findings.push({
      id: 'rerun-chains',
      title: 'Repeated identical commands',
      count: reruns.length,
      severity: 'medium',
      tokens: reruns.reduce((n, [, v]) => n + v.slice(1).reduce((m, c) => m + estTokens(c.resultChars), 0), 0),
      detail: DETAIL['rerun-chains'](reruns.length),
      items: reruns.slice(0, 5).map(([cmd, v]) => `${v.length}x ${trim(cmd, 60)}`),
    });
  }

  // 5. Cache busts: cache_read collapses between consecutive main-thread turns
  const main = session.turns.filter((t) => !t.sidechain);
  const busts: { ts: string | null; lost: number }[] = [];
  for (let i = 1; i < main.length; i++) {
    const prev = main[i - 1].usage, cur = main[i].usage;
    if (prev.cacheRead > 10000 && cur.cacheRead < prev.cacheRead * 0.5) {
      busts.push({ ts: main[i].ts, lost: prev.cacheRead - cur.cacheRead });
    }
  }
  if (busts.length) {
    findings.push({
      id: 'cache-busts',
      title: 'Prompt cache busts',
      count: busts.length,
      severity: 'high',
      tokens: busts.reduce((n, b) => n + b.lost, 0),
      detail: DETAIL['cache-busts'](busts.length),
      items: busts.slice(0, 5).map((b) => `~${fmt(b.lost)} cached tok lost at ${(b.ts ?? '').slice(11, 19)}`),
    });
  }

  // 6. Errored tool results
  const errs = calls.filter((c) => c.isError);
  if (errs.length >= 3) {
    findings.push({
      id: 'tool-errors',
      title: 'Failed tool calls',
      count: errs.length,
      severity: 'low',
      tokens: errs.reduce((n, c) => n + estTokens(c.resultChars), 0),
      detail: DETAIL['tool-errors'](errs.length),
      items: errs.slice(0, 5).map((c) => `${c.name}(${trim(c.input, 40)})`),
    });
  }

  return findings.sort((a, b) => b.tokens - a.tokens);
}

const trim = (s: string | null, n = 50): string => {
  if (!s) return '';
  const t = String(s).replace(/\s+/g, ' ');
  return t.length > n ? t.slice(0, n) + '…' : t;
};
const fmt = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

const DETAIL: Record<string, (n: number) => string> = {
  'fat-results': (n) => `${n} tool result(s) over 2k tokens each landed in context.`,
  're-reads': (n) => `${n} file(s) read more than once; re-reads add the file to context again.`,
  'search-loops': (n) => `${n} run(s) of 4+ consecutive search calls: the agent is hunting for code instead of asking an index.`,
  'rerun-chains': (n) => `${n} command(s) run 3+ times: often a retry loop.`,
  'cache-busts': (n) => `${n} turn(s) where cache reads collapsed: the prefix changed and previously cached tokens were re-billed at full/write price.`,
  'tool-errors': (n) => `${n} tool call(s) errored: each failure costs its output plus the retry.`,
};

export function mergeFindings(lists: Finding[][]): Finding[] {
  const byId: Record<string, Finding> = {};
  for (const f of lists.flat()) {
    if (!byId[f.id]) byId[f.id] = { ...f, items: [...f.items] };
    else {
      byId[f.id].tokens += f.tokens;
      byId[f.id].count += f.count;
      byId[f.id].items.push(...f.items);
      byId[f.id].items = byId[f.id].items.slice(0, 10);
    }
  }
  for (const f of Object.values(byId)) f.detail = DETAIL[f.id]?.(f.count) ?? f.detail;
  return Object.values(byId).sort((a, b) => b.tokens - a.tokens);
}
