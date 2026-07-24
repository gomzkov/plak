// Optimization signals. Content-token figures are rough chars/4 estimates,
// while cache figures come from recorded API usage.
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
      confidence: 'high',
      basis: 'estimated-content',
      tokens: fat.reduce((n, c) => n + estTokens(c.resultChars), 0),
      detail: DETAIL['fat-results'](fat.length),
      items: fat.map((c) => `${c.name}(${trim(c.input)}) → ~${fmt(estTokens(c.resultChars))} tok`),
    });
  }

  // 2. Repeat file reads
  const reads: Record<string, ToolCall[]> = {};
  for (const c of calls) {
    if (c.name !== 'Read' || !c.input || !c.resultHash) continue;
    const key = `${c.input}\0${c.resultHash}`;
    (reads[key] ??= []).push(c);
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
      confidence: 'high',
      basis: 'estimated-content',
      tokens: wasted,
      detail: DETAIL['re-reads'](repeats.length),
      items: repeats
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 10)
        .map(([key, v]) => `${trim(key.split('\0')[0])} returned the same content ${v.length}x`),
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
      confidence: 'medium',
      basis: 'estimated-content',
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
      confidence: 'high',
      basis: 'estimated-content',
      tokens: reruns.reduce((n, [, v]) => n + v.slice(1).reduce((m, c) => m + estTokens(c.resultChars), 0), 0),
      detail: DETAIL['rerun-chains'](reruns.length),
      items: reruns.slice(0, 5).map(([cmd, v]) => `${v.length}x ${trim(cmd, 60)}`),
    });
  }

  // 5. Cache drops: cache_read collapses between consecutive main-thread turns
  // on the same model. This is a diagnostic, not proof of avoidable spend.
  const main = session.turns.filter((t) => !t.sidechain);
  const busts: { ts: string | null; lost: number }[] = [];
  for (let i = 1; i < main.length; i++) {
    const prev = main[i - 1].usage, cur = main[i].usage;
    if (
      main[i - 1].model === main[i].model
      && !main[i].boundaryBefore
      && prev.cacheRead > 10000
      && cur.cacheRead < prev.cacheRead * 0.5
    ) {
      busts.push({ ts: main[i].ts, lost: prev.cacheRead - cur.cacheRead });
    }
  }
  if (busts.length) {
    findings.push({
      id: 'cache-drops',
      title: 'Prompt cache reuse dropped',
      count: busts.length,
      severity: 'medium',
      confidence: 'low',
      basis: 'observed-usage',
      tokens: busts.reduce((n, b) => n + b.lost, 0),
      detail: DETAIL['cache-drops'](busts.length),
      items: busts.slice(0, 5).map((b) => `~${fmt(b.lost)} fewer cached tokens reused at ${(b.ts ?? '').slice(11, 19)}`),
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
      confidence: 'high',
      basis: 'estimated-content',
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
  'fat-results': (n) => `${n} tool result(s) over roughly 2k tokens entered the conversation.`,
  're-reads': (n) => `${n} file range(s) returned identical content more than once.`,
  'search-loops': (n) => `${n} run(s) of 4+ consecutive search calls may be replaceable with narrower or indexed navigation.`,
  'rerun-chains': (n) => `${n} identical command(s) ran 3+ times.`,
  'cache-drops': (n) => `${n} turn(s) reused less than half the prior cached input. Task boundaries and compaction can make this normal.`,
  'tool-errors': (n) => `${n} tool call(s) failed and may have caused retry overhead.`,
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
