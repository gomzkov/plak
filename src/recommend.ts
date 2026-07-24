import type { Attribution, Finding, Recommendation, ToolId } from './types.js';

interface ToolInfo {
  name: string;
  url: string;
  bin: string;
}

export const TOOLS: Record<ToolId, ToolInfo> = {
  rtk: { name: 'RTK', url: 'https://github.com/rtk-ai/rtk', bin: 'rtk' },
  headroom: { name: 'Headroom', url: 'https://github.com/chopratejas/headroom', bin: 'headroom' },
  codegraph: { name: 'CodeGraph', url: 'https://github.com/colbymchenry/codegraph', bin: 'codegraph' },
};

interface Candidate extends Recommendation {
  score: number;
}

export function recommend(attribution: Attribution, findings: Finding[]): Recommendation[] {
  const categories = Object.fromEntries(attribution.categories.map((c) => [c.id, c.tokens]));
  const toolTokens = attribution.categories
    .filter((c) => !['prose', 'thinking'].includes(c.id))
    .reduce((sum, c) => sum + c.tokens, 0) || 1;
  const share = (id: string) => (categories[id] ?? 0) / toolTokens;
  const finding = (id: string) => findings.find((f) => f.id === id);
  const candidates: Candidate[] = [];

  const large = finding('fat-results');
  if (large || share('shell') > 0.25) {
    candidates.push({
      id: 'trim-output',
      action: 'Keep large tool results out of the conversation; save them to a file or request a smaller slice.',
      reason: large
        ? `${large.count} large result(s) account for roughly ${fmt(large.tokens)} content tokens.`
        : `Shell output is ${pct(share('shell'))} of recorded tool content.`,
      ...(share('shell') > 0.25 ? { tool: 'rtk' as const } : {}),
      score: (large?.tokens ?? 0) + (categories.shell ?? 0),
    });
  }

  const reads = finding('re-reads');
  const searches = finding('search-loops');
  if (reads || searches || share('file-reads') + share('search') > 0.3) {
    candidates.push({
      id: 'index-navigation',
      action: 'Navigate by symbol and dependency instead of broad read-and-search rounds.',
      reason: reads
        ? `${reads.count} file range(s) returned identical content more than once.`
        : searches
          ? `${searches.count} consecutive search loop(s) were detected.`
          : `Reads and search are ${pct(share('file-reads') + share('search'))} of recorded tool content.`,
      tool: 'codegraph',
      score: (reads?.tokens ?? 0) + (searches?.tokens ?? 0) + (categories['file-reads'] ?? 0),
    });
  }

  const reruns = finding('rerun-chains');
  const errors = finding('tool-errors');
  if (reruns || errors) {
    candidates.push({
      id: 'stop-retries',
      action: 'Inspect the first failure before rerunning the same command.',
      reason: [
        reruns ? `${reruns.count} repeated command chain(s)` : '',
        errors ? `${errors.count} failed tool call(s)` : '',
      ].filter(Boolean).join(' and ') + ' were recorded.',
      score: (reruns?.tokens ?? 0) + (errors?.tokens ?? 0),
    });
  }

  const cache = finding('cache-drops');
  const multiSource = share('mcp') + share('subagents') + share('web') + share('orchestration');
  if (cache || multiSource > 0.25) {
    candidates.push({
      id: 'stabilize-context',
      action: 'Keep stable instructions and tools at the front of the conversation; compact volatile output behind them.',
      reason: cache
        ? `Cache reuse dropped sharply on ${cache.count} turn(s); review those boundaries before treating them as waste.`
        : `Multi-source and orchestrated results are ${pct(multiSource)} of recorded tool content.`,
      tool: 'headroom',
      score: (cache?.tokens ?? 0) + (categories.mcp ?? 0) + (categories.subagents ?? 0) + (categories.web ?? 0),
    });
  }

  return candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ score: _, ...recommendation }) => recommendation);
}

const pct = (value: number): string => `${Math.round(value * 100)}%`;
const fmt = (tokens: number): string =>
  tokens >= 1_000_000 ? `${(tokens / 1_000_000).toFixed(2)}M`
    : tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k`
      : String(tokens);
