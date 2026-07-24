// Attribute a parsed session's tokens to sources and compute cache-aware cost.
import { estTokens } from './parse.js';
import { PRICING_AS_OF, turnCost, uncachedEquivalent } from './pricing.js';
import type { Attribution, Category, Session } from './types.js';

const CATEGORY_RULES: { id: string; label: string; test: (n: string) => boolean }[] = [
  { id: 'file-reads', label: 'File reads', test: (n) => n === 'Read' || n === 'NotebookRead' },
  { id: 'shell', label: 'Shell output', test: (n) => n === 'Bash' || n === 'BashOutput' },
  { id: 'search', label: 'Search (Grep/Glob)', test: (n) => n === 'Grep' || n === 'Glob' },
  { id: 'edits', label: 'Writes & edits', test: (n) => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(n) },
  { id: 'subagents', label: 'Subagent results', test: (n) => n === 'Task' || n === 'Agent' },
  { id: 'web', label: 'Web fetch/search', test: (n) => n === 'WebFetch' || n === 'WebSearch' },
  { id: 'images', label: 'Images', test: (n) => n === 'ViewImage' || n === 'ImageGen' },
  { id: 'orchestration', label: 'Tool orchestration', test: (n) => n === 'Orchestrate' },
  { id: 'mcp', label: 'MCP & app tools', test: (n) => n.startsWith('mcp__') || n.includes('::') },
];

export function categoryOf(name: string): string {
  return CATEGORY_RULES.find((r) => r.test(name))?.id ?? 'other-tools';
}

export function attribute(session: Session): Attribution {
  const categories: Record<string, Category> = {};
  const add = (id: string, label: string, tokens: number, calls = 1) => {
    categories[id] ??= { id, label, tokens: 0, calls: 0 };
    categories[id].tokens += tokens;
    categories[id].calls += calls;
  };

  for (const call of session.toolCalls) {
    const id = categoryOf(call.name);
    const label = CATEGORY_RULES.find((r) => r.id === id)?.label ?? 'Other tools';
    add(id, label, estTokens(call.resultChars + call.inputChars));
  }
  if (session.assistantTextChars) add('prose', 'Agent prose', estTokens(session.assistantTextChars), 0);
  if (session.thinkingChars) add('thinking', 'Thinking (visible)', estTokens(session.thinkingChars), 0);

  const usage = { input: 0, cacheRead: 0, cacheCreation5m: 0, cacheCreation1h: 0, output: 0 };
  const cost = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  let uncached = 0;
  let pricedCalls = 0;
  const unpricedModels = new Set<string>();
  for (const t of session.turns) {
    usage.input += t.usage.input;
    usage.cacheRead += t.usage.cacheRead;
    usage.cacheCreation5m += t.usage.cacheCreation5m;
    usage.cacheCreation1h += t.usage.cacheCreation1h;
    usage.output += t.usage.output;
    const c = turnCost(t.model, t.usage, t.ts);
    if (!c) {
      unpricedModels.add(t.model || 'unknown');
      continue;
    }
    pricedCalls++;
    cost.input += c.input;
    cost.cacheRead += c.cacheRead;
    cost.cacheWrite += c.cacheWrite;
    cost.output += c.output;
    uncached += uncachedEquivalent(t.model, t.usage, t.ts) ?? 0;
  }
  const total = cost.input + cost.cacheRead + cost.cacheWrite + cost.output;
  const inputCost = total - cost.output;
  const denom = usage.cacheRead + usage.input + usage.cacheCreation5m + usage.cacheCreation1h;

  return {
    sessionId: session.sessionId,
    project: session.project,
    models: session.models,
    firstTs: session.firstTs,
    lastTs: session.lastTs,
    apiCalls: session.turns.length,
    toolCalls: session.toolCalls.length,
    categories: Object.values(categories).sort((a, b) => b.tokens - a.tokens),
    usage,
    cost: { ...cost, total },
    cacheDiscount: Math.max(0, uncached - inputCost),
    cacheHitRate: denom > 0 ? usage.cacheRead / denom : 0,
    pricing: {
      pricedCalls,
      totalCalls: session.turns.length,
      unpricedModels: [...unpricedModels],
      asOf: PRICING_AS_OF,
    },
  };
}

export function mergeAttributions(list: Attribution[]): Attribution {
  if (list.length === 1) return list[0];
  const merged: Attribution = {
    sessionId: `${list.length} sessions`,
    project: [...new Set(list.map((a) => a.project))].join(', '),
    models: [...new Set(list.flatMap((a) => a.models))],
    firstTs: list.map((a) => a.firstTs).filter(Boolean).sort()[0] ?? null,
    lastTs: list.map((a) => a.lastTs).filter(Boolean).sort().at(-1) ?? null,
    apiCalls: 0,
    toolCalls: 0,
    categories: [],
    usage: { input: 0, cacheRead: 0, cacheCreation5m: 0, cacheCreation1h: 0, output: 0 },
    cost: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 },
    cacheDiscount: 0,
    cacheHitRate: 0,
    pricing: { pricedCalls: 0, totalCalls: 0, unpricedModels: [], asOf: PRICING_AS_OF },
  };
  const cats: Record<string, Category> = {};
  for (const a of list) {
    merged.apiCalls += a.apiCalls;
    merged.toolCalls += a.toolCalls;
    merged.usage.input += a.usage.input;
    merged.usage.cacheRead += a.usage.cacheRead;
    merged.usage.cacheCreation5m += a.usage.cacheCreation5m;
    merged.usage.cacheCreation1h += a.usage.cacheCreation1h;
    merged.usage.output += a.usage.output;
    merged.cost.input += a.cost.input;
    merged.cost.cacheRead += a.cost.cacheRead;
    merged.cost.cacheWrite += a.cost.cacheWrite;
    merged.cost.output += a.cost.output;
    merged.cost.total += a.cost.total;
    merged.cacheDiscount += a.cacheDiscount;
    merged.pricing.pricedCalls += a.pricing.pricedCalls;
    merged.pricing.totalCalls += a.pricing.totalCalls;
    merged.pricing.unpricedModels.push(...a.pricing.unpricedModels);
    for (const c of a.categories) {
      cats[c.id] ??= { ...c, tokens: 0, calls: 0 };
      cats[c.id].tokens += c.tokens;
      cats[c.id].calls += c.calls;
    }
  }
  merged.categories = Object.values(cats).sort((a, b) => b.tokens - a.tokens);
  const u = merged.usage;
  const denom = u.cacheRead + u.input + u.cacheCreation5m + u.cacheCreation1h;
  merged.cacheHitRate = denom > 0 ? u.cacheRead / denom : 0;
  merged.pricing.unpricedModels = [...new Set(merged.pricing.unpricedModels)];
  return merged;
}
