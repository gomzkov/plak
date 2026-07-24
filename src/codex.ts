// Parse Codex CLI session logs (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl)
// into the same Session model the Claude Code parser produces.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { textForSizing } from './parse.js';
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
        if (st.size > 0) {
          const cwd = readCodexCwd(p);
          sessions.push({
            file: p,
            project: cwd ? `codex · ${path.basename(cwd)}` : 'codex',
            cwd,
            mtime: st.mtimeMs,
            size: st.size,
            agent: 'codex',
          });
        }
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
  write_stdin: 'BashOutput',
  wait: 'BashOutput',
  exec: 'Orchestrate',
  apply_patch: 'Edit',
  read_file: 'Read',
  open_file: 'Read',
  view_image: 'ViewImage',
  grep: 'Grep',
  glob: 'Glob',
  web_search: 'WebSearch',
  web_fetch: 'WebFetch',
  'web::run': 'WebSearch',
  'image_gen::imagegen': 'ImageGen',
};

export function parseCodexSession(file: string): Session {
  const session: Session = {
    agent: 'codex',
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
  let model = 'unknown';
  let lastUsage = '';
  let compactedBefore = false;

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

    if (e.type === 'compacted' || (e.type === 'event_msg' && p.type === 'context_compacted')) {
      compactedBefore = true;
    }

    if (e.type === 'session_meta' && p.cwd) {
      session.project = `codex · ${path.basename(p.cwd)}`;
    } else if (e.type === 'turn_context') {
      if (p.model) { model = p.model; models.add(p.model); }
    } else if (e.type === 'event_msg' && p.type === 'token_count' && p.info?.last_token_usage) {
      const u = p.info.last_token_usage;
      const usageKey = `${model}:${JSON.stringify(u)}`;
      if (usageKey === lastUsage) continue;
      lastUsage = usageKey;
      const cached = u.cached_input_tokens || 0;
      const cacheWrite = u.cache_write_input_tokens || 0;
      session.turns.push({
        ts: e.timestamp ?? null,
        model,
        sidechain: false,
        ...(compactedBefore ? { boundaryBefore: 'compaction' as const } : {}),
        usage: {
          input: Math.max(0, (u.input_tokens || 0) - cached - cacheWrite),
          cacheRead: cached,
          cacheCreation5m: cacheWrite,
          cacheCreation1h: 0,
          output: u.output_tokens || 0,
        },
      });
      compactedBefore = false;
    } else if (e.type === 'response_item') {
      switch (p.type) {
        case 'function_call':
        case 'custom_tool_call': {
          const raw = p.name ?? 'tool';
          const qualified = p.namespace ? `${p.namespace}::${raw}` : raw;
          const inputValue = String(p.arguments ?? p.input ?? '');
          const call: ToolCall = {
            id: p.call_id ?? p.id ?? String(session.toolCalls.length),
            name: NAME_MAP[qualified] ?? NAME_MAP[raw] ?? qualified,
            input: summarizeArgs(p.arguments ?? p.input),
            inputChars: textForSizing(inputValue).length,
            resultChars: 0,
            resultHash: null,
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
            call.resultChars += textForSizing(out).length;
            call.resultHash = hashContent(out);
            if (isErrorOutput(out)) call.isError = true;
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
    }
  }
  session.models = [...models];
  if (!session.models.length) session.models = [model];
  return session;
}

function readCodexCwd(file: string): string | undefined {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(64 * 1024);
      const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
      for (const line of buf.toString('utf8', 0, bytes).split('\n')) {
        if (!line) continue;
        try {
          const e = JSON.parse(line);
          if (e.type === 'session_meta' && e.payload?.cwd) return path.resolve(e.payload.cwd);
        } catch {}
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
  return undefined;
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

function hashContent(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function isErrorOutput(output: string): boolean {
  if (/(?:exited|exit code|process exited with code)\s*[=:]?\s*[1-9]\d*/i.test(output)) return true;
  try {
    const parsed = JSON.parse(output);
    return Number(parsed?.exit_code ?? parsed?.exitCode ?? 0) !== 0 || parsed?.success === false;
  } catch {
    return false;
  }
}
