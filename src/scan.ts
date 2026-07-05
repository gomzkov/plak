// Orchestrate: pick sessions for a scope, parse, attribute, detect, prescribe.
import { listSessions, parseSession, projectDirName } from './parse.js';
import { listCodexSessions, parseCodexSession } from './codex.js';
import { attribute, mergeAttributions } from './attribute.js';
import { detect, mergeFindings } from './detect.js';
import { prescribe, TOOLS } from './prescribe.js';
import type { ScanOptions, ScanResult, SessionRef } from './types.js';

export function pickSessions(opts: ScanOptions = {}): SessionRef[] {
  const sessions = [
    ...listSessions({ projectFilter: opts.project ? projectDirName(opts.project) : undefined }),
    ...(opts.project ? [] : listCodexSessions()),
  ].sort((a, b) => b.mtime - a.mtime);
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
  const prescriptions = prescribe(merged, findings).map((p) => ({
    ...p,
    name: TOOLS[p.tool].name,
    url: TOOLS[p.tool].url,
  }));
  return { attribution: merged, findings, prescriptions, sessions: picked.map((s) => s.file) };
}
