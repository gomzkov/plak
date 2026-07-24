// Detect optional helper tools and cross-reference the latest scan.
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS } from './recommend.js';
import type { Recommendation, ToolId } from './types.js';

function hasBin(bin: string): boolean {
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')
    : [''];
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const extension of extensions) {
      try {
        fs.accessSync(path.join(directory, `${bin}${extension}`), fs.constants.X_OK);
        return true;
      } catch {}
    }
  }
  return false;
}

export function detectInstalled(): Record<ToolId, boolean> {
  const installed = {} as Record<ToolId, boolean>;
  for (const [id, t] of Object.entries(TOOLS)) {
    installed[id as ToolId] = hasBin(t.bin);
  }
  return installed;
}

export function renderDoctor(installed: Record<ToolId, boolean>, recommendations: Recommendation[] = []): string {
  const out = ['🪶 plak doctor', ''];
  const recommended = new Set(recommendations.map((item) => item.tool).filter(Boolean));
  for (const [id, t] of Object.entries(TOOLS)) {
    const state = installed[id as ToolId] ? '✓ installed' : '· not found';
    const hint = !installed[id as ToolId] && recommended.has(id as ToolId) ? '  ← relevant to your latest scan' : '';
    out.push(`  ${state.padEnd(12)} ${t.name.padEnd(10)} ${t.url}${hint}`);
  }
  out.push('');
  out.push(recommended.size
    ? 'Run plak again after changing your setup and compare the same workflow.'
    : 'Run plak to profile a session and get targeted next steps.');
  return out.join('\n');
}
