// Parse Claude Code session logs (~/.claude/projects/**/*.jsonl) into a
// session model: assistant turns with real usage, tool calls joined to their
// results, and character sizes for attribution.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Session, SessionRef, ToolCall } from './types.js';

export const CLAUDE_PROJECTS = process.env.PLAK_CLAUDE_DIR ?? path.join(os.homedir(), '.claude', 'projects');

export function listSessions({ projectsDir = CLAUDE_PROJECTS, projectFilter }: { projectsDir?: string; projectFilter?: string } = {}): SessionRef[] {
  let dirs: fs.Dirent[] = [];
  try {
    dirs = fs.readdirSync(projectsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {
    return [];
  }
  const sessions: SessionRef[] = [];
  for (const d of dirs) {
    if (projectFilter && !d.name.includes(projectFilter)) continue;
    const dir = path.join(projectsDir, d.name);
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue;
      const file = path.join(dir, f);
      const st = fs.statSync(file);
      if (st.size === 0) continue;
      sessions.push({ file, project: d.name, mtime: st.mtimeMs, size: st.size, agent: 'claude' });
    }
  }
  return sessions.sort((a, b) => b.mtime - a.mtime);
}

// Encode a cwd the same way Claude Code names project dirs: / and . -> -
export function projectDirName(cwd: string): string {
  return cwd.replace(/[/.]/g, '-');
}

function blockChars(content: unknown): number {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    return content.reduce<number>((n, c) => n + blockChars(c?.text ?? c?.content ?? ''), 0);
  }
  if (content && typeof content === 'object') return JSON.stringify(content).length;
  return 0;
}

export function parseSession(file: string): Session {
  const session: Session = {
    file,
    project: path.basename(path.dirname(file)),
    sessionId: path.basename(file, '.jsonl'),
    models: [],
    turns: [],
    toolCalls: [],
    assistantTextChars: 0,
    thinkingChars: 0,
    firstTs: null,
    lastTs: null,
  };
  const models = new Set<string>();
  const pending = new Map<string, ToolCall>();

  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (const line of lines) {
    if (!line) continue;
    let e: any;
    try { e = JSON.parse(line); } catch { continue; }

    if (e.timestamp) {
      session.firstTs ??= e.timestamp;
      session.lastTs = e.timestamp;
    }

    if (e.type === 'assistant' && e.message) {
      const m = e.message;
      if (m.model && m.model !== '<synthetic>') models.add(m.model);
      const u = m.usage;
      if (u) {
        session.turns.push({
          ts: e.timestamp ?? null,
          model: m.model,
          sidechain: !!e.isSidechain,
          usage: {
            input: u.input_tokens || 0,
            cacheRead: u.cache_read_input_tokens || 0,
            cacheCreation5m: u.cache_creation?.ephemeral_5m_input_tokens ?? 0,
            cacheCreation1h: u.cache_creation?.ephemeral_1h_input_tokens ?? (u.cache_creation_input_tokens || 0),
            output: u.output_tokens || 0,
          },
        });
      }
      for (const c of m.content ?? []) {
        if (c.type === 'text') session.assistantTextChars += (c.text || '').length;
        else if (c.type === 'thinking') session.thinkingChars += (c.thinking || '').length;
        else if (c.type === 'tool_use') {
          const call: ToolCall = {
            id: c.id,
            name: c.name,
            input: summarizeInput(c.input ?? {}),
            inputChars: JSON.stringify(c.input ?? {}).length,
            resultChars: 0,
            isError: false,
            ts: e.timestamp ?? null,
            sidechain: !!e.isSidechain,
          };
          pending.set(c.id, call);
          session.toolCalls.push(call);
        }
      }
    } else if (e.type === 'user' && Array.isArray(e.message?.content)) {
      for (const c of e.message.content) {
        if (c.type !== 'tool_result') continue;
        const call = pending.get(c.tool_use_id);
        const chars = blockChars(c.content);
        if (call) {
          call.resultChars += chars;
          call.isError = call.isError || !!c.is_error;
        }
      }
    }
  }
  session.models = [...models];
  return session;
}

// Keep the one input field that identifies what the call touched.
function summarizeInput(input: Record<string, unknown>): string | null {
  const pick =
    input.file_path ?? input.command ?? input.pattern ?? input.query ??
    input.url ?? input.description ?? input.path ?? null;
  return pick == null ? null : String(pick);
}

export const estTokens = (chars: number): number => Math.round(chars / 4);
