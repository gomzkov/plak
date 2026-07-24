import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { parseSession } from '../src/parse.js';
import { listCodexSessions, parseCodexSession } from '../src/codex.js';
import { attribute } from '../src/attribute.js';
import { detect } from '../src/detect.js';
import { recommend } from '../src/recommend.js';
import { priceFor, turnCost } from '../src/pricing.js';
import { renderReport } from '../src/report.js';
import type { Session } from '../src/types.js';

const usage = (over: Record<string, unknown> = {}) => ({
  input_tokens: 100,
  cache_read_input_tokens: 50_000,
  cache_creation_input_tokens: 1_000,
  cache_creation: { ephemeral_5m_input_tokens: 1_000, ephemeral_1h_input_tokens: 0 },
  output_tokens: 200,
  ...over,
});

const assistant = (content: unknown[], over: Record<string, unknown> = {}, model = 'claude-sonnet-4-6') =>
  JSON.stringify({
    type: 'assistant',
    timestamp: '2026-07-05T10:00:00Z',
    message: { model, usage: usage(over), content },
  });
const result = (id: string, text: string, isError = false) =>
  JSON.stringify({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: isError }] },
  });

function tempFile(prefix: string, lines: string[]): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), prefix)), 'session.jsonl');
  fs.writeFileSync(file, lines.join('\n'));
  return file;
}

function claudeFixture(): string {
  return tempFile('plak-', [
    assistant([{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a.js', offset: 1, limit: 20 } }]),
    result('t1', 'x'.repeat(4_000)),
    assistant([{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/a.js', offset: 1, limit: 20 } }]),
    result('t2', 'x'.repeat(4_000)),
    assistant([{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'npm test' } }]),
    result('t3', 'y'.repeat(40_000)),
    assistant([{ type: 'text', text: 'done' }], { cache_read_input_tokens: 100 }),
  ]);
}

test('Claude parser joins results, hashes content, and preserves read ranges', () => {
  const session = parseSession(claudeFixture());
  assert.equal(session.agent, 'claude');
  assert.equal(session.turns.length, 4);
  assert.equal(session.toolCalls[0].input, '/a.js:1+20');
  assert.equal(session.toolCalls[0].resultChars, 4_000);
  assert.equal(session.toolCalls[0].resultHash, session.toolCalls[1].resultHash);
});

test('Claude aggregate cache creation does not double-count the 5m breakdown', () => {
  const file = tempFile('plak-cache-', [
    assistant([], {
      cache_creation_input_tokens: 1_000,
      cache_creation: { ephemeral_5m_input_tokens: 1_000 },
    }),
  ]);
  const parsed = parseSession(file);
  assert.equal(parsed.turns[0].usage.cacheCreation5m, 1_000);
  assert.equal(parsed.turns[0].usage.cacheCreation1h, 0);
});

test('Codex parser deduplicates telemetry and assistant-message mirrors', () => {
  const token = {
    input_tokens: 10_000,
    cached_input_tokens: 8_000,
    cache_write_input_tokens: 100,
    output_tokens: 300,
  };
  const lines = [
    JSON.stringify({ timestamp: 't0', type: 'session_meta', payload: { cwd: '/Users/x/myapp' } }),
    JSON.stringify({ timestamp: 't1', type: 'turn_context', payload: { model: 'gpt-5.6-terra' } }),
    JSON.stringify({ timestamp: 't2', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: 'done' }] } }),
    JSON.stringify({ timestamp: 't2', type: 'event_msg', payload: { type: 'agent_message', message: 'done' } }),
    JSON.stringify({ timestamp: 't3', type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c1', arguments: JSON.stringify({ cmd: 'npm test' }) } }),
    JSON.stringify({ timestamp: 't4', type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: '{"exit_code":1}' } }),
    JSON.stringify({ timestamp: 't5', type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: token } } }),
    JSON.stringify({ timestamp: 't6', type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: token } } }),
  ];
  const file = tempFile('plak-codex-', lines);
  const session = parseCodexSession(file);
  assert.equal(session.agent, 'codex');
  assert.equal(session.project, 'codex · myapp');
  assert.equal(session.turns.length, 1);
  assert.equal(session.turns[0].usage.input, 1_900);
  assert.equal(session.turns[0].usage.cacheCreation5m, 100);
  assert.equal(session.assistantTextChars, 4);
  assert.equal(session.toolCalls[0].isError, true);
});

test('Codex session listing records cwd for project filtering', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plak-list-'));
  const dir = path.join(root, '2026', '07', '24');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'rollout-x.jsonl');
  fs.writeFileSync(file, JSON.stringify({ type: 'session_meta', payload: { cwd: '/tmp/demo' } }));
  const sessions = listCodexSessions(root);
  assert.equal(sessions[0].cwd, '/tmp/demo');
  assert.equal(sessions[0].project, 'codex · demo');
});

test('pricing is model-specific and unknown models remain unpriced', () => {
  assert.equal(priceFor('unknown-model'), null);
  assert.deepEqual(priceFor('gpt-5.6-terra'), {
    input: 2.5,
    cachedInput: 0.25,
    cacheWrite5m: 3.125,
    cacheWrite1h: 3.125,
    output: 15,
    longContext: { threshold: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 },
  });
  assert.equal(priceFor('claude-sonnet-5', new Date('2026-08-01'))?.input, 2);
  assert.equal(priceFor('claude-sonnet-5', new Date('2026-09-01'))?.input, 3);
  const cost = turnCost('claude-sonnet-4-5', {
    input: 1_000_000,
    cacheRead: 0,
    cacheCreation5m: 0,
    cacheCreation1h: 0,
    output: 0,
  });
  assert.equal(cost?.input, 6, 'long-context multiplier applies above 200k');
});

test('attribute reports price coverage instead of guessing unknown models', () => {
  const session = parseSession(tempFile('plak-unknown-', [assistant([], {}, 'future-model')]));
  const attribution = attribute(session);
  assert.equal(attribution.cost.total, 0);
  assert.equal(attribution.pricing.pricedCalls, 0);
  assert.deepEqual(attribution.pricing.unpricedModels, ['future-model']);
});

test('detectors require identical read content and qualify cache drops', () => {
  const session = parseSession(claudeFixture());
  const findings = detect(session);
  const reread = findings.find((item) => item.id === 're-reads');
  const cache = findings.find((item) => item.id === 'cache-drops');
  assert.equal(reread?.confidence, 'high');
  assert.equal(reread?.basis, 'estimated-content');
  assert.equal(cache?.confidence, 'low');
  assert.equal(cache?.basis, 'observed-usage');

  session.toolCalls[1].resultHash = 'different';
  assert.equal(detect(session).some((item) => item.id === 're-reads'), false);
  session.turns[3].boundaryBefore = 'compaction';
  assert.equal(detect(session).some((item) => item.id === 'cache-drops'), false);
});

test('recommendations lead with actions and stay capped at three', () => {
  const session = parseSession(claudeFixture());
  const attribution = attribute(session);
  const recommendations = recommend(attribution, detect(session));
  assert.ok(recommendations.length <= 3);
  assert.ok(recommendations.every((item) => item.action.length > 20));
  assert.ok(recommendations.some((item) => item.tool === 'rtk'));
});

test('report separates API usage from rough content estimates', () => {
  const session = parseSession(claudeFixture());
  const attribution = attribute(session);
  const findings = detect(session);
  const report = renderReport({ attribution, findings, recommendations: recommend(attribution, findings) });
  assert.match(report, /API equivalent/);
  assert.match(report, /rough estimate, not billed tokens/);
  assert.doesNotMatch(report, /Waste findings|actually cost|leaking money/);
});

test('CLI validates options and exposes version', () => {
  execFileSync(process.execPath, ['dist/src/cli.js', '--version'], { encoding: 'utf8' });
  const invalid = spawnSync(process.execPath, ['dist/src/cli.js', 'scan', '--days', 'nope'], { encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /--days must be a valid number/);
});
