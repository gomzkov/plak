import type { TurnUsage } from './types.js';

// Standard API list prices in USD per million tokens, verified 2026-07-24.
// Enterprise discounts, regional uplifts, fast/priority tiers, and subscription
// plans are intentionally excluded. Unknown models are left unpriced.
export const PRICING_AS_OF = '2026-07-24';

interface ModelPrice {
  input: number;
  cachedInput: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  output: number;
  longContext?: { threshold: number; inputMultiplier: number; outputMultiplier: number };
}

interface PriceRule {
  match: RegExp;
  price: ModelPrice | ((at: Date) => ModelPrice);
}

const anthropic = (input: number, output: number, cachedInput = input * 0.1): ModelPrice => ({
  input,
  cachedInput,
  cacheWrite5m: input * 1.25,
  cacheWrite1h: input * 2,
  output,
});

const openai = (
  input: number,
  cachedInput: number,
  output: number,
  longContext = false,
  cacheWrites = false,
): ModelPrice => ({
  input,
  cachedInput,
  cacheWrite5m: cacheWrites ? input * 1.25 : input,
  cacheWrite1h: cacheWrites ? input * 1.25 : input,
  output,
  ...(longContext
    ? { longContext: { threshold: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 } }
    : {}),
});

const PRICES: PriceRule[] = [
  // Anthropic. Order matters: legacy Opus must precede the general Opus rule.
  { match: /claude-(fable|mythos)-5\b/i, price: anthropic(10, 50) },
  { match: /claude-opus-4-1(?:-|$)|claude-opus-4-\d{8}\b/i, price: anthropic(15, 75) },
  { match: /claude-opus-(4-[5-9]|5)\b/i, price: anthropic(5, 25) },
  {
    match: /claude-sonnet-5\b/i,
    price: (at) => at < new Date('2026-09-01T00:00:00Z') ? anthropic(2, 10) : anthropic(3, 15),
  },
  {
    match: /claude-sonnet-4-6\b/i,
    price: anthropic(3, 15),
  },
  {
    match: /claude-sonnet-4-5(?:-|$)|claude-sonnet-4-\d{8}\b|claude-sonnet-4$/i,
    price: {
      ...anthropic(3, 15),
      longContext: { threshold: 200_000, inputMultiplier: 2, outputMultiplier: 1.5 },
    },
  },
  { match: /claude-(?:3-[57]-)?sonnet|claude-sonnet-3/i, price: anthropic(3, 15) },
  { match: /claude-haiku-4-5\b/i, price: anthropic(1, 5) },
  { match: /claude-3-5-haiku|claude-haiku-3-5/i, price: anthropic(0.8, 4, 0.08) },
  { match: /claude-3-haiku|claude-haiku-3\b/i, price: anthropic(0.25, 1.25, 0.03) },
  { match: /claude-3-opus|claude-opus-3\b/i, price: anthropic(15, 75) },

  // OpenAI. Codex logs expose cached and, on newer models, cache-write tokens.
  { match: /gpt-5\.6-(?:sol)|^gpt-5\.6$/i, price: openai(5, 0.5, 30, true, true) },
  { match: /gpt-5\.6-terra/i, price: openai(2.5, 0.25, 15, true, true) },
  { match: /gpt-5\.6-luna/i, price: openai(1, 0.1, 6, true, true) },
  { match: /gpt-5\.5(?:-|$)/i, price: openai(5, 0.5, 30, true) },
  { match: /gpt-5\.4-mini/i, price: openai(0.75, 0.075, 4.5) },
  { match: /gpt-5\.4-nano/i, price: openai(0.2, 0.02, 1.25) },
  { match: /gpt-5\.4(?:-|$)/i, price: openai(2.5, 0.25, 15, true) },
  { match: /gpt-5\.[23](?:-codex)?(?:-|$)/i, price: openai(1.75, 0.175, 14) },
  { match: /gpt-5(?:\.\d+)?-mini/i, price: openai(0.25, 0.025, 2) },
  { match: /gpt-5(?:\.\d+)?-nano/i, price: openai(0.05, 0.005, 0.4) },
  { match: /gpt-5\.1(?:-codex)?(?:-|$)/i, price: openai(1.25, 0.125, 10) },
  { match: /gpt-5(?:-codex)?(?:-|$)/i, price: openai(1.25, 0.125, 10) },
  { match: /^codex-mini-latest$/i, price: openai(1.5, 0.375, 6) },
];

export function priceFor(model: string | undefined, at = new Date()): ModelPrice | null {
  const hit = PRICES.find((rule) => rule.match.test(model ?? ''));
  if (!hit) return null;
  return typeof hit.price === 'function' ? hit.price(at) : hit.price;
}

export function turnCost(model: string, usage: TurnUsage, at?: string | null) {
  const price = priceFor(model, at ? new Date(at) : new Date());
  if (!price) return null;
  const totalInput = usage.input + usage.cacheRead + usage.cacheCreation5m + usage.cacheCreation1h;
  const long = price.longContext && totalInput > price.longContext.threshold;
  const inputMultiplier = long ? price.longContext!.inputMultiplier : 1;
  const outputMultiplier = long ? price.longContext!.outputMultiplier : 1;
  const M = 1e6;
  return {
    input: (usage.input / M) * price.input * inputMultiplier,
    cacheRead: (usage.cacheRead / M) * price.cachedInput * inputMultiplier,
    cacheWrite: (
      usage.cacheCreation5m * price.cacheWrite5m
      + usage.cacheCreation1h * price.cacheWrite1h
    ) / M * inputMultiplier,
    output: (usage.output / M) * price.output * outputMultiplier,
  };
}

export function uncachedEquivalent(model: string, usage: TurnUsage, at?: string | null): number | null {
  const price = priceFor(model, at ? new Date(at) : new Date());
  if (!price) return null;
  const totalInput = usage.input + usage.cacheRead + usage.cacheCreation5m + usage.cacheCreation1h;
  const multiplier = price.longContext && totalInput > price.longContext.threshold
    ? price.longContext.inputMultiplier
    : 1;
  return (totalInput / 1e6) * price.input * multiplier;
}
