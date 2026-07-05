// plak 🪶: token profiler for AI coding agents.
import { scan, pickSessions } from './scan.js';
import { renderReport, renderSessions } from './report.js';
import { detectInstalled, renderDoctor } from './doctor.js';
import { serveDashboard } from './dashboard.js';
import type { ScanOptions } from './types.js';

const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith('-') ? args.shift() : 'scan';
const flag = (name: string): boolean => args.includes(`--${name}`);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const scope: ScanOptions = {
  all: flag('all'),
  days: opt('days') ? Number(opt('days')) : undefined,
  project: opt('project') ?? (flag('here') ? process.cwd() : undefined),
  session: opt('session'),
};

switch (cmd) {
  case 'scan': {
    const result = scan(scope);
    if (!result) exit('No Claude Code sessions found in ~/.claude/projects for this scope.');
    if (flag('json')) console.log(JSON.stringify(result, null, 2));
    else console.log(renderReport({ ...result!, installed: detectInstalled() }));
    break;
  }
  case 'sessions': {
    const sessions = pickSessions({ ...scope, all: true });
    if (!sessions.length) exit('No sessions found.');
    console.log(renderSessions(sessions));
    break;
  }
  case 'doctor': {
    const result = scan({ ...scope, all: scope.all || !scope.session });
    console.log(renderDoctor(detectInstalled(), result?.prescriptions ?? []));
    break;
  }
  case 'dash': {
    serveDashboard({ port: Number(opt('port') ?? 4141), scope });
    break;
  }
  case 'help':
  default:
    console.log(`🪶 plak: token profiler for AI coding agents

Usage:
  plak [scan]            profile the latest session
  plak scan --all        profile every session
  plak scan --days 7     profile the last week
  plak scan --here       profile sessions for the current directory's project
  plak scan --session ID profile one session by id/filename fragment
  plak sessions          list recent sessions
  plak dash [--port N]   open the local dashboard (default :4141)
  plak doctor            check which token-saving tools are installed

Flags: --json  raw JSON output (scan)`);
}

function exit(msg: string): never {
  console.error(msg);
  process.exit(1);
}
