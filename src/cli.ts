import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scan, pickSessions } from './scan.js';
import { renderReport, renderSessions } from './report.js';
import { detectInstalled, renderDoctor } from './doctor.js';
import { serveDashboard } from './dashboard.js';
import type { AgentKind, ScanOptions } from './types.js';

type Command = 'scan' | 'sessions' | 'doctor' | 'dash' | 'help';

const HELP = `🪶 plak: profile AI coding-agent context

Usage:
  plak                         profile the latest session
  plak scan --days 7          profile the last 7 days
  plak scan --all             profile every session
  plak scan --here            profile the current project
  plak scan --agent codex     use only Codex logs
  plak scan --session ID      match one session
  plak scan --json            print JSON
  plak sessions [--limit N]   list recent sessions
  plak dash [--port N]        open the local dashboard
  plak doctor                 check relevant helper tools

Options:
  --agent claude|codex
  --project PATH
  --days N
  --all
  --version`;

const raw = process.argv.slice(2);
if (raw.includes('--version') || raw.includes('-v')) {
  console.log(version());
  process.exit(0);
}

const command: Command = raw[0] && !raw[0].startsWith('-')
  ? parseCommand(raw.shift()!)
  : 'scan';
if (raw.includes('--help') || raw.includes('-h') || command === 'help') {
  console.log(HELP);
  process.exit(0);
}

const values = new Map<string, string>();
const flags = new Set<string>();
for (let index = 0; index < raw.length; index++) {
  const arg = raw[index];
  if (!arg.startsWith('--')) fail(`Unexpected argument: ${arg}`);
  const name = arg.slice(2);
  if (['all', 'here', 'json'].includes(name)) {
    flags.add(name);
    continue;
  }
  if (!['days', 'project', 'session', 'agent', 'port', 'limit'].includes(name)) {
    fail(`Unknown option: --${name}`);
  }
  const value = raw[++index];
  if (!value || value.startsWith('--')) fail(`--${name} needs a value`);
  values.set(name, value);
}

const allowed: Record<Command, Set<string>> = {
  scan: new Set(['all', 'here', 'json', 'days', 'project', 'session', 'agent']),
  sessions: new Set(['all', 'here', 'days', 'project', 'session', 'agent', 'limit']),
  doctor: new Set(['all', 'here', 'days', 'project', 'session', 'agent']),
  dash: new Set(['all', 'here', 'days', 'project', 'session', 'agent', 'port']),
  help: new Set(),
};
for (const name of [...flags, ...values.keys()]) {
  if (!allowed[command].has(name)) fail(`--${name} is not valid with ${command}`);
}
if (flags.has('here') && values.has('project')) fail('Use either --here or --project, not both');

const days = numberOption('days', { integer: true, min: 1 });
const agent = values.get('agent');
if (agent && agent !== 'claude' && agent !== 'codex') {
  fail('--agent must be claude or codex');
}
const scope: ScanOptions = {
  all: flags.has('all'),
  days,
  project: values.get('project') ?? (flags.has('here') ? process.cwd() : undefined),
  session: values.get('session'),
  agent: agent as AgentKind | undefined,
};

switch (command) {
  case 'scan': {
    const result = scan(scope);
    if (!result) fail('No Claude Code or Codex sessions found for this scope.');
    console.log(flags.has('json')
      ? JSON.stringify(result, null, 2)
      : renderReport({ ...result, installed: detectInstalled() }));
    break;
  }
  case 'sessions': {
    const sessions = pickSessions({ ...scope, all: true });
    if (!sessions.length) fail('No Claude Code or Codex sessions found for this scope.');
    console.log(renderSessions(sessions, numberOption('limit', { integer: true, min: 1 }) ?? 20));
    break;
  }
  case 'doctor': {
    const result = scan(scope);
    console.log(renderDoctor(detectInstalled(), result?.recommendations ?? []));
    break;
  }
  case 'dash': {
    const port = numberOption('port', { integer: true, min: 1, max: 65_535 }) ?? 4141;
    serveDashboard({ port, scope });
    break;
  }
}

function parseCommand(value: string): Command {
  if (['scan', 'sessions', 'doctor', 'dash', 'help'].includes(value)) return value as Command;
  fail(`Unknown command: ${value}`);
}

function numberOption(
  name: string,
  { integer = false, min, max }: { integer?: boolean; min?: number; max?: number },
): number | undefined {
  const rawValue = values.get(name);
  if (rawValue == null) return undefined;
  const value = Number(rawValue);
  if (!Number.isFinite(value) || (integer && !Number.isInteger(value)) || (min != null && value < min) || (max != null && value > max)) {
    const range = min != null && max != null ? ` (${min}-${max})` : min != null ? ` (at least ${min})` : '';
    fail(`--${name} must be a valid number${range}`);
  }
  return value;
}

function version(): string {
  const file = fileURLToPath(new URL('../../package.json', import.meta.url));
  return JSON.parse(fs.readFileSync(file, 'utf8')).version;
}

function fail(message: string): never {
  console.error(`plak: ${message}`);
  console.error('Run `plak --help` for usage.');
  process.exit(1);
}
