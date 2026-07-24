// Orchestrate session selection, parsing, attribution, signals, and next steps.
import path from 'node:path';
import { listSessions, parseSession, projectDirName } from './parse.js';
import { listCodexSessions, parseCodexSession } from './codex.js';
import { attribute, mergeAttributions } from './attribute.js';
import { detect, mergeFindings } from './detect.js';
import { recommend, TOOLS } from './recommend.js';
import type { ScanOptions, ScanResult, SessionRef } from './types.js';

export function pickSessions(opts: ScanOptions = {}): SessionRef[] {
  const project = opts.project ? resolveProject(opts.project) : undefined;
  const claude = opts.agent === 'codex'
    ? []
    : listSessions({ projectFilter: project ? projectDirName(project) : undefined });
  const codex = opts.agent === 'claude'
    ? []
    : listCodexSessions().filter((session) => !project || session.cwd === project);
  const sessions = [...claude, ...codex].sort((a, b) => b.mtime - a.mtime);
  if (opts.session) return sessions.filter((s) => s.file.includes(opts.session!));
  if (opts.days) {
    const cutoff = Date.now() - opts.days * 86400_000;
    return sessions.filter((s) => s.mtime >= cutoff);
  }
  if (opts.all) return sessions;
  return sessions.slice(0, 1); // default: latest session
}

export function scan(opts: ScanOptions = {}): ScanResult | null {
  const picked = pickSessions(opts);
  if (!picked.length) return null;
  const parsed = picked.map((s) => (s.agent === 'codex' ? parseCodexSession(s.file) : parseSession(s.file)));
  const attributions = parsed.map(attribute);
  const merged = mergeAttributions(attributions);
  const findings = mergeFindings(parsed.map(detect));
  const recommendations = recommend(merged, findings).map((item) => ({
    ...item,
    ...(item.tool ? { name: TOOLS[item.tool].name, url: TOOLS[item.tool].url } : {}),
  }));
  return { attribution: merged, findings, recommendations, sessions: picked.map((s) => s.file) };
}

const resolveProject = (project: string): string => path.resolve(project);
