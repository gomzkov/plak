// Map attribution + findings to the tool that fixes each waste class.
// Savings ranges come from each project's own benchmarks: direction, not guarantee.
import type { Attribution, Finding, Prescription, ToolId } from './types.js';

interface ToolInfo {
  name: string;
  url: string;
  check: { type: 'bin'; bin: string } | { type: 'plugin'; plugin: string };
}

export const TOOLS: Record<ToolId, ToolInfo> = {
  rtk: { name: 'RTK', url: 'https://github.com/rtk-ai/rtk', check: { type: 'bin', bin: 'rtk' } },
  headroom: { name: 'Headroom', url: 'https://github.com/chopratejas/headroom', check: { type: 'bin', bin: 'headroom' } },
  codegraph: { name: 'CodeGraph', url: 'https://github.com/colbymchenry/codegraph', check: { type: 'bin', bin: 'codegraph' } },
  ponytail: { name: 'Ponytail', url: 'https://github.com/DietrichGebert/ponytail', check: { type: 'plugin', plugin: 'ponytail' } },
  caveman: { name: 'Caveman', url: 'https://github.com/JuliusBrussee/caveman', check: { type: 'plugin', plugin: 'caveman' } },
};

export function prescribe(attribution: Attribution, findings: Finding[]): Prescription[] {
  const rx: Prescription[] = [];
  const cats = Object.fromEntries(attribution.categories.map((c) => [c.id, c.tokens]));
  const toolTokens = attribution.categories
    .filter((c) => !['prose', 'thinking'].includes(c.id))
    .reduce((n, c) => n + c.tokens, 0) || 1;
  const share = (id: string) => (cats[id] ?? 0) / toolTokens;
  const finding = (id: string) => findings.find((f) => f.id === id);

  if (share('shell') > 0.25 || finding('fat-results')) {
    rx.push({
      tool: 'rtk',
      reason: `Shell output is ${pct(share('shell'))} of tool tokens.`,
      fix: 'RTK compresses command output (git, tests, builds) before it reaches the model.',
      expected: '60-90% on supported commands',
    });
  }
  if (share('file-reads') + share('search') > 0.3 || finding('search-loops') || finding('re-reads')) {
    rx.push({
      tool: 'codegraph',
      reason: `File reads + search are ${pct(share('file-reads') + share('search'))} of tool tokens${finding('search-loops') ? ', with grep loops detected' : ''}.`,
      fix: 'CodeGraph answers "where/what/how" from a local symbol graph instead of read+grep rounds.',
      expected: '58% fewer tool calls, file reads near zero',
    });
  }
  if (share('mcp') + share('subagents') + share('web') > 0.25 || finding('cache-busts')) {
    rx.push({
      tool: 'headroom',
      reason: finding('cache-busts')
        ? 'Prompt cache busts detected: Headroom also stabilizes the cached prefix.'
        : `Multi-source context (MCP/web/subagents) is ${pct(share('mcp') + share('subagents') + share('web'))} of tool tokens.`,
      fix: 'Headroom compresses tool outputs and history reversibly at the API proxy layer.',
      expected: '47-92% depending on workflow',
    });
  }
  if (share('edits') > 0.2) {
    rx.push({
      tool: 'ponytail',
      reason: `Writes & edits are ${pct(share('edits'))} of tool tokens: the agent may be over-building.`,
      fix: 'Ponytail pushes the agent to reuse stdlib/platform/existing code before writing new code.',
      expected: '54% less code, 22% fewer tokens (when over-building)',
    });
  }
  const proseTok = cats['prose'] ?? 0;
  if (proseTok > 5000 && proseTok / (attribution.usage.output || 1) > 0.4) {
    rx.push({
      tool: 'caveman',
      reason: `Agent prose is ~${Math.round(proseTok / 1000)}k tokens of output.`,
      fix: 'Caveman cuts filler from replies while keeping technical substance.',
      expected: '~65% of output tokens (output is the small slice of most bills)',
    });
  }
  return rx;
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;
