import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSession } from '../src/parse.js';
import { parseCodexSession } from '../src/codex.js';
import { attribute } from '../src/attribute.js';
import { detect } from '../src/detect.js';
import { prescribe } from '../src/prescribe.js';

const usage = (over: Record<string, unknown> = {}) => ({
  input_tokens: 100,
  cache_read_input_tokens: 50000,
  cache_creation_input_tokens: 1000,
  cache_creation: { ephemeral_5m_input_tokens: 1000, ephemeral_1h_input_tokens: 0 },
  output_tokens: 200,
  ...over,
});

const asst = (content: unknown[], over: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'assistant', timestamp: '2026-07-05T10:00:00Z', message: { model: 'claude-sonnet-4-6', usage: usage(over), content } });
const result = (id: string, text: string, isError = false) =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: isError }] } });

function fixture(): string {
  const lines: string[] = [];
  // two reads of the same file + a fat bash result + cache bust
  lines.push(asst([{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a.js' } }]));
  lines.push(result('t1', 'x'.repeat(4000)));
  lines.push(asst([{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/a.js' } }]));
  lines.push(result('t2', 'x'.repeat(4000)));
  lines.push(asst([{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'npm test' } }]));
  lines.push(result('t3', 'y'.repeat(40000)));
  lines.push(asst([{ type: 'text', text: 'done' }], { cache_read_input_tokens: 100 })); // bust: 50k -> 100
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'plak-')), 's.jsonl');
  fs.writeFileSync(file, lines.join('\n'));
  return file;
}

test('parse + attribute + detect + prescribe on synthetic session', () => {
  const session = parseSession(fixture());
  assert.equal(session.turns.length, 4);
  assert.equal(session.toolCalls.length, 3);
  assert.equal(session.toolCalls[0].resultChars, 4000);

  const a = attribute(session);
  const byId = Object.fromEntries(a.categories.map((c) => [c.id, c]));
  assert.ok(byId['file-reads'].tokens >= 2000);
  assert.ok(byId['shell'].tokens >= 10000);
  assert.ok(a.cost.total > 0);
  assert.ok(a.cacheHitRate > 0.5);

  const findings = detect(session);
  const ids = findings.map((f) => f.id);
  assert.ok(ids.includes('re-reads'), 're-read of /a.js detected');
  assert.ok(ids.includes('fat-results'), 'fat bash result detected');
  assert.ok(ids.includes('cache-busts'), 'cache collapse detected');

  const rx = prescribe(a, findings);
  assert.ok(rx.some((p) => p.tool === 'rtk'), 'shell-heavy session prescribes rtk');
});

test('parse + attribute a Codex rollout', () => {
  const lines = [
    JSON.stringify({ timestamp: 't0', type: 'session_meta', payload: { cwd: '/Users/x/myapp' } }),
    JSON.stringify({ timestamp: 't1', type: 'turn_context', payload: { model: 'gpt-5.5' } }),
    JSON.stringify({ timestamp: 't2', type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c1', arguments: JSON.stringify({ cmd: 'npm test' }) } }),
    JSON.stringify({ timestamp: 't3', type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: 'z'.repeat(8000) } }),
    JSON.stringify({ timestamp: 't4', type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, output_tokens: 300 } } } }),
  ];
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'plak-cx-')), 'rollout-x.jsonl');
  fs.writeFileSync(file, lines.join('\n'));

  const s = parseCodexSession(file);
  assert.equal(s.project, 'codex · myapp');
  assert.deepEqual(s.models, ['gpt-5.5']);
  assert.equal(s.turns.length, 1);
  assert.equal(s.turns[0].usage.input, 2000); // uncached remainder
  assert.equal(s.turns[0].usage.cacheRead, 8000);
  assert.equal(s.toolCalls[0].name, 'Bash');
  assert.equal(s.toolCalls[0].resultChars, 8000);

  const a = attribute(s);
  assert.ok(a.cost.total > 0);
  assert.equal(a.categories[0].id, 'shell');
});
