import type { Attribution, Finding, Recommendation, SessionRef, ToolId } from './types.js';

const C: Record<string, string> = process.stdout.isTTY && !process.env.NO_COLOR
  ? {
      dim: '\x1b[2m',
      bold: '\x1b[1m',
      red: '\x1b[31m',
      yellow: '\x1b[33m',
      green: '\x1b[32m',
      cyan: '\x1b[36m',
      reset: '\x1b[0m',
    }
  : new Proxy({}, { get: () => '' }) as Record<string, string>;

export const fmtTok = (n: number): string =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));
export const fmtUsd = (n: number): string => `$${n.toFixed(n >= 10 ? 2 : 4)}`;

export function renderReport({
  attribution: a,
  findings,
  recommendations,
  installed = {},
}: {
  attribution: Attribution;
  findings: Finding[];
  recommendations: Recommendation[];
  installed?: Partial<Record<ToolId, boolean>>;
}): string {
  const out: string[] = [];
  const bar = (fraction: number, width = 22): string => {
    const filled = Math.round(Math.min(1, fraction) * width);
    return '█'.repeat(filled) + `${C.dim}${'░'.repeat(width - filled)}${C.reset}`;
  };

  out.push(`${C.bold}🪶 plak${C.reset} ${C.dim}· ${a.sessionId} · ${a.project} · ${a.models.join(', ')}${C.reset}`);
  out.push('');

  const u = a.usage;
  const complete = a.pricing.pricedCalls === a.pricing.totalCalls;
  const cost = a.pricing.pricedCalls
    ? `${complete ? '' : '≥'}${fmtUsd(a.cost.total)}`
    : 'unavailable';
  const coverage = complete
    ? `${a.apiCalls} API calls`
    : `${a.pricing.pricedCalls}/${a.pricing.totalCalls} API calls priced`;
  out.push(`${C.bold}API equivalent${C.reset}  ${cost}  ${C.dim}(${coverage}, ${a.toolCalls} tool calls)${C.reset}`);
  out.push(`  input ${fmtTok(u.input)} · cache read ${fmtTok(u.cacheRead)} · cache write ${fmtTok(u.cacheCreation5m + u.cacheCreation1h)} · output ${fmtTok(u.output)}`);
  if (u.cacheRead + u.input + u.cacheCreation5m + u.cacheCreation1h > 0) {
    out.push(`  cache reuse ${C.bold}${Math.round(a.cacheHitRate * 100)}%${C.reset} of recorded input${a.cacheDiscount > 0 ? ` · list-price discount ~${fmtUsd(a.cacheDiscount)}` : ''}`);
  }
  if (!complete) {
    out.push(`  ${C.yellow}unpriced: ${a.pricing.unpricedModels.join(', ')}${C.reset}`);
  }
  out.push('');

  out.push(`${C.bold}Recorded content${C.reset} ${C.dim}(rough estimate, not billed tokens)${C.reset}`);
  const categoryTotal = a.categories.reduce((sum, category) => sum + category.tokens, 0) || 1;
  for (const category of a.categories) {
    if (!category.tokens) continue;
    out.push(
      `  ${category.label.padEnd(20)} ${bar(category.tokens / categoryTotal)} ${fmtTok(category.tokens).padStart(7)}  ${C.dim}${String(Math.round((category.tokens / categoryTotal) * 100)).padStart(3)}%${category.calls ? ` · ${category.calls} calls` : ''}${C.reset}`,
    );
  }
  out.push('');

  if (findings.length) {
    out.push(`${C.bold}Signals${C.reset}`);
    for (const finding of findings) {
      const color = finding.severity === 'high' ? C.red : finding.severity === 'medium' ? C.yellow : C.dim;
      const tokenLabel = finding.basis === 'observed-usage' ? fmtTok(finding.tokens) : `~${fmtTok(finding.tokens)}`;
      out.push(`  ${color}●${C.reset} ${C.bold}${finding.title}${C.reset} ${C.dim}${tokenLabel} tok · ${finding.confidence} confidence${C.reset}`);
      out.push(`    ${finding.detail}`);
      for (const item of finding.items.slice(0, 3)) out.push(`    ${C.dim}· ${item}${C.reset}`);
    }
    out.push('');
  } else {
    out.push(`${C.green}No repeated-output or retry signals found.${C.reset}`);
    out.push('');
  }

  if (recommendations.length) {
    out.push(`${C.bold}Next${C.reset}`);
    recommendations.forEach((item, index) => {
      out.push(`  ${C.bold}${index + 1}. ${item.action}${C.reset}`);
      out.push(`     ${C.dim}${item.reason}${C.reset}`);
      if (item.tool && item.name && item.url) {
        const state = installed[item.tool]
          ? `${C.green}✓ ${item.name} installed${C.reset}`
          : `${C.cyan}${item.name}: ${item.url}${C.reset}`;
        out.push(`     ${state}`);
      }
    });
    out.push('');
  }

  out.push(`${C.dim}List prices verified ${a.pricing.asOf}. Subscription plans may not charge per token.${C.reset}`);
  return out.join('\n');
}

export function renderSessions(sessions: SessionRef[], limit = 20): string {
  const out = [`${'WHEN'.padEnd(17)} ${'AGENT'.padEnd(7)} ${'SIZE'.padStart(7)}  ${'SESSION'.padEnd(38)} PROJECT`];
  for (const session of sessions.slice(0, limit)) {
    const when = new Date(session.mtime).toISOString().slice(0, 16).replace('T', ' ');
    const size = session.size >= 1e6
      ? `${(session.size / 1e6).toFixed(1)}MB`
      : `${Math.round(session.size / 1024)}kB`;
    out.push(
      `${when.padEnd(17)} ${session.agent.padEnd(7)} ${size.padStart(7)}  ${(session.file.split('/').pop() ?? '').padEnd(38)} ${session.project}`,
    );
  }
  return out.join('\n');
}
