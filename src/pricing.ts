import type { TurnUsage } from './types.js';

// USD per million tokens. Cache read = 0.1x input, cache write = 1.25x (5m TTL) / 2x (1h TTL).
// Source: platform.claude.com pricing, cached 2026-07.
const PRICES: { match: RegExp; input: number; output: number }[] = [
  { match: /fable-5|mythos-5/, input: 10, output: 50 },
  { match: /opus/, input: 5, output: 25 },
  { match: /sonnet/, input: 3, output: 15 },
  { match: /haiku/, input: 1, output: 5 },
  // OpenAI (Codex): gpt-5-family API rates as the estimate baseline.
  // Subscription (ChatGPT plan) usage has no per-token bill; treat as "API-equivalent cost".
  { match: /gpt-\d+([.-]\d+)?-nano/, input: 0.05, output: 0.4 },
  { match: /gpt-\d+([.-]\d+)?-mini/, input: 0.25, output: 2 },
  { match: /gpt-|codex/, input: 1.25, output: 10 },
];

const FALLBACK = { input: 5, output: 25 }; // ponytail: unknown model priced as Opus-tier

export function priceFor(model: string | undefined): { input: number; output: number } {
  const hit = PRICES.find((p) => p.match.test(model ?? ''));
  return hit ? { input: hit.input, output: hit.output } : FALLBACK;
}

export function turnCost(model: string, usage: TurnUsage) {
  const p = priceFor(model);
  const M = 1e6;
  return {
    input: (usage.input / M) * p.input,
    cacheRead: (usage.cacheRead / M) * p.input * 0.1,
    cacheWrite: ((usage.cacheCreation5m * 1.25 + usage.cacheCreation1h * 2) / M) * p.input,
    output: (usage.output / M) * p.output,
  };
}

// what the same input would cost with zero caching: used to show cache savings
export function uncachedEquivalent(model: string, usage: TurnUsage): number {
  const p = priceFor(model);
  const total = usage.input + usage.cacheRead + usage.cacheCreation5m + usage.cacheCreation1h;
  return (total / 1e6) * p.input;
}
