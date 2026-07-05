// Parse Codex CLI session logs (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl)
// into the same Session model the Claude Code parser produces.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Session, SessionRef, ToolCall } from './types.js';

export const CODEX_SESSIONS = process.env.PLAK_CODEX_DIR ?? path.join(os.homedir(), '.codex', 'sessions');

export function listCodexSessions(root = CODEX_SESSIONS): SessionRef[] {
  const sessions: SessionRef[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.jsonl')) {
        const st = fs.statSync(p);
        if (st.size > 0) sessions.push({ file: p, project: 'codex', mtime: st.mtimeMs, size: st.size, agent: 'codex' });
      }
    }
  };
  walk(root);
  return sessions.sort((a, b) => b.mtime - a.mtime);
}

// Codex tool names → the canonical names the categorizer knows.
const NAME_MAP: Record<string, string> = {
  exec_command: 'Bash',
  shell: 'Bash',
  local_shell: 'Bash',
  apply_patch: 'Edit',
  read_file: 'Read',
  open_file: 'Read',
  view_image: 'Read',
  grep: 'Grep',
  glob: 'Glob',
  web_search: 'WebSearch',
  web_fetch: 'WebFetch',
};

export function parseCodexSession(file: string): Session {
  const session: Session = {
    file,
    project: 'codex',
    sessionId: path.basename(file, '.jsonl').replace(/^rollout-/, ''),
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
  let model = 'gpt-5';

  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (const line of lines) {
    if (!line) continue;
    let e: any;
    try { e = JSON.parse(line); } catch { continue; }
    const p = e.payload ?? {};

    if (e.timestamp) {
      session.firstTs ??= e.timestamp;
      session.lastTs = e.timestamp;
    }

    if (e.type === 'session_meta' && p.cwd) {
      session.project = `codex · ${path.basename(p.cwd)}`;
    } else if (e.type === 'turn_context') {
      if (p.model) { model = p.model; models.add(p.model); }
    } else if (e.type === 'event_msg' && p.type === 'token_count' && p.info?.last_token_usage) {
      const u = p.info.last_token_usage;
      const cached = u.cached_input_tokens || 0;
      session.turns.push({
        ts: e.timestamp ?? null,
        model,
        sidechain: false,
        usage: {
          input: Math.max(0, (u.input_tokens || 0) - cached),
          cacheRead: cached, // OpenAI cached input bills at 0.1x; no write premium
          cacheCreation5m: 0,
          cacheCreation1h: 0,
          output: u.output_tokens || 0,
        },
      });
    } else if (e.type === 'response_item') {
      switch (p.type) {
        case 'function_call':
        case 'custom_tool_call': {
          const raw = p.name ?? 'tool';
          const call: ToolCall = {
            id: p.call_id ?? p.id ?? String(session.toolCalls.length),
            name: NAME_MAP[raw] ?? raw,
            input: summarizeArgs(p.arguments ?? p.input),
            inputChars: String(p.arguments ?? p.input ?? '').length,
            resultChars: 0,
            isError: false,
            ts: e.timestamp ?? null,
            sidechain: false,
          };
          pending.set(call.id, call);
          session.toolCalls.push(call);
          break;
        }
        case 'function_call_output':
        case 'custom_tool_call_output': {
          const call = pending.get(p.call_id);
          if (call) {
            const out = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '');
            call.resultChars += out.length;
            if (/exited with code [1-9]/.test(out)) call.isError = true;
          }
          break;
        }
        case 'message': {
          if (p.role === 'assistant') session.assistantTextChars += textChars(p.content);
          break;
        }
        case 'reasoning': {
          session.thinkingChars += textChars(p.summary) + textChars(p.content);
          break;
        }
      }
    } else if (e.type === 'event_msg' && p.type === 'agent_message') {
      session.assistantTextChars += (p.message ?? p.text ?? '').length ?? 0;
    }
  }
  session.models = [...models];
  if (!session.models.length) session.models = [model];
  return session;
}

function textChars(content: unknown): number {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) return content.reduce<number>((n, c) => n + textChars(c?.text ?? ''), 0);
  return 0;
}

function summarizeArgs(args: unknown): string | null {
  if (args == null) return null;
  let obj: any = args;
  if (typeof args === 'string') {
    try { obj = JSON.parse(args); } catch { return args.slice(0, 120); }
  }
  const pick = obj?.cmd ?? obj?.command ?? obj?.file_path ?? obj?.path ?? obj?.pattern ?? obj?.query ?? obj?.url ?? null;
  return pick == null ? null : String(pick);
}
