// Generate a shareable demo dataset (generic project, generic paths) so
// screenshots and docs never expose anyone's real logs.
//
//   node scripts/make-demo.mjs
//   # then run the command it prints
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(process.env.PLAK_DEMO_DIR ?? path.join(os.tmpdir(), 'plak-demo'));
const projDir = path.join(root, 'projects', '-home-dev-projects-acme-webapp');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(projDir, { recursive: true });
fs.mkdirSync(path.join(root, 'codex'), { recursive: true });

const ts = (m) => new Date(Date.UTC(2026, 6, 3, 9, m, 12)).toISOString();
let minute = 0;

const usage = (cacheRead, input = 1800, write = 2500, output = 900) => ({
  input_tokens: input,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: write,
  cache_creation: { ephemeral_5m_input_tokens: write, ephemeral_1h_input_tokens: 0 },
  output_tokens: output,
});

const lines = [];
let callId = 0;
const turn = (content, u) => lines.push(JSON.stringify({
  type: 'assistant', timestamp: ts(minute++),
  message: { model: 'claude-sonnet-4-6', usage: u, content },
}));
const tool = (name, input) => {
  const id = `t${++callId}`;
  return [{ type: 'tool_use', id, name, input }, id];
};
const result = (id, chars, isError = false) => lines.push(JSON.stringify({
  type: 'user', timestamp: ts(minute),
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x'.repeat(chars), is_error: isError }] },
}));

// warm-up turns building cache
let cache = 20000;
for (let i = 0; i < 6; i++) {
  const [block, id] = tool('Read', { file_path: `~/projects/acme-webapp/src/components/Dashboard.tsx` });
  turn([block, { type: 'text', text: 'Reading the component to understand the data flow.' }], usage(cache));
  result(id, i === 0 ? 14000 : 9000);
  cache += 8000;
}
// re-reads of the same file (finding: re-reads)
for (let i = 0; i < 3; i++) {
  const [block, id] = tool('Read', { file_path: `~/projects/acme-webapp/src/api/client.ts` });
  turn([block], usage(cache));
  result(id, 7000);
}
// grep loop (finding: search-loops)
for (const pat of ['fetchUser', 'fetchUser(', 'useQuery', 'QueryClient', 'invalidateQueries']) {
  const [block, id] = tool('Grep', { pattern: pat });
  turn([block], usage(cache));
  result(id, 2600);
}
// fat test output, rerun 3x (findings: fat-results + rerun-chains)
for (let i = 0; i < 3; i++) {
  const [block, id] = tool('Bash', { command: 'npm test 2>&1' });
  turn([block, { type: 'text', text: 'Running the suite again after the fix.' }], usage(cache));
  result(id, 52000, i < 2);
}
// edits
for (let i = 0; i < 8; i++) {
  const [block, id] = tool('Edit', { file_path: `~/projects/acme-webapp/src/components/widget-${i}.tsx` });
  turn([block], usage(cache));
  result(id, 1200);
  cache += 3000;
}
// sharp cache drop (diagnostic, not automatically waste)
turn([{ type: 'text', text: 'Loading the deploy runbook into context.' }], usage(4000, 60000, 55000));
cache = 60000;
for (let i = 0; i < 10; i++) {
  const [block, id] = tool('Bash', { command: `git diff --stat src/pages/checkout-${i}.tsx` });
  turn([block], usage(cache));
  result(id, 3400);
  cache += 4000;
}
// one MCP call + errors to round out categories
const [mcpBlock, mcpId] = tool('mcp__github__list_pull_requests', { query: 'is:open' });
turn([mcpBlock], usage(cache));
result(mcpId, 5200);
const [errBlock, errId] = tool('Bash', { command: 'pnpm lint' });
turn([errBlock], usage(cache));
result(errId, 900, true);

fs.writeFileSync(path.join(projDir, 'demo-session.jsonl'), lines.join('\n'));
console.log(`demo data at ${root}`);
console.log(`PLAK_CLAUDE_DIR=${root}/projects PLAK_CODEX_DIR=${root}/codex node bin/plak.js dash`);
