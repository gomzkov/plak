// v0.2 control plane: detect which token-saving tools are installed and
// cross-reference with the latest scan's prescriptions.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { TOOLS } from './prescribe.js';
import type { Prescription, ToolId } from './types.js';

function hasBin(bin: string): boolean {
  try {
    execFileSync('command', ['-v', bin], { shell: '/bin/sh', stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

// Claude Code plugins (caveman/ponytail) live under ~/.claude/plugins; skills
// dirs are the fallback layouts.
function hasPlugin(name: string): boolean {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.claude', 'plugins', 'cache'),
    path.join(home, '.claude', 'plugins', 'data'),
    path.join(home, '.claude', 'skills'),
    path.join(home, '.agents', 'skills'),
  ];
  for (const dir of candidates) {
    try {
      if (fs.readdirSync(dir).some((e) => e.toLowerCase().includes(name))) return true;
    } catch {}
  }
  return false;
}

export function detectInstalled(): Record<ToolId, boolean> {
  const installed = {} as Record<ToolId, boolean>;
  for (const [id, t] of Object.entries(TOOLS)) {
    installed[id as ToolId] = t.check.type === 'bin' ? hasBin(t.check.bin) : hasPlugin(t.check.plugin);
  }
  return installed;
}

export function renderDoctor(installed: Record<ToolId, boolean>, prescriptions: Prescription[] = []): string {
  const out = ['🪶 plak doctor: token-saving stack', ''];
  const prescribed = new Set(prescriptions.map((p) => p.tool));
  for (const [id, t] of Object.entries(TOOLS)) {
    const state = installed[id as ToolId] ? '✓ installed' : '· not found';
    const hint = !installed[id as ToolId] && prescribed.has(id as ToolId) ? '  ← prescribed by your latest scan' : '';
    out.push(`  ${state.padEnd(12)} ${t.name.padEnd(10)} ${t.url}${hint}`);
  }
  out.push('');
  out.push(prescribed.size
    ? 'Run `plak` after installing a prescribed tool to measure the real before/after delta.'
    : 'Run `plak` to scan a session and get prescriptions.');
  return out.join('\n');
}
