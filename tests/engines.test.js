'use strict';
// 🔌 引擎 Adapter（v3.60.0）與 📦 統一執行結果
const test = require('node:test');
const assert = require('node:assert/strict');
const engines = require('../engines');
const runresult = require('../runresult');
const caps = require('../caps');

const ctx = { getBin: (e) => '/bin/' + e, rtkWanted: () => false, rtkBin: () => null, rtkSettingsFile: () => '' };
const E = engines.create(ctx);

test('每種引擎都有 Adapter（id、command、parser）；未知的引擎丟錯', () => {
  assert.deepEqual(E.ids().sort(), ['agy', 'claude', 'codex', 'openai']);
  for (const a of engines.ADAPTERS) { assert.equal(typeof a.command, 'function'); assert.equal(typeof a.parser, 'function'); }
  assert.throws(() => E.get('gpt9'), /未知的 engine/);
  assert.throws(() => E.command({ engine: 'openai' }), /不是用指令啟動/);
});

test('Claude：參數照設定組，永遠不加略過權限的選項', () => {
  const r = E.command({ engine: 'claude', permissionMode: 'acceptEdits', model: 'opus', extraDirs: [{ path: '/rw' }, { path: '/ro', mode: 'ro' }] }, 'abc', '');
  assert.equal(r.cmd, '/bin/claude');
  assert.deepEqual(r.args, ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--model', 'opus', '--add-dir', '/rw', '--resume', 'abc']);
  for (const a of engines.ADAPTERS.filter((x) => !x.virtual)) {
    const args = a.command({ engine: a.id, extraDirs: [] }, null, 'x', ctx).args.join(' ');
    assert.doesNotMatch(args, /dangerously|bypassPermissions/, a.id);
  }
});

test('Codex：stdin 傳提示、可寫額外資料夾進沙箱清單', () => {
  const r = E.command({ engine: 'codex', extraDirs: [{ path: 'D:/x' }] }, null, '');
  assert.deepEqual(r.args.slice(0, 2), ['exec', '--json']);
  assert.equal(r.args[r.args.length - 1], '-');
  assert.ok(r.args.includes("sandbox_workspace_write.writable_roots=['D:/x']"));
});

test('解析：各引擎輸出 → 統一事件', () => {
  const got = [];
  const pc = E.parser({ engine: 'claude' });
  pc({ type: 'system', subtype: 'init', session_id: 's1' }, (e) => got.push(e));
  pc({ type: 'assistant', message: { content: [{ type: 'text', text: '好' }, { type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }] } }, (e) => got.push(e));
  pc({ type: 'result', subtype: 'success', total_cost_usd: 0.01, usage: { input_tokens: 3, output_tokens: 4 } }, (e) => got.push(e));
  assert.deepEqual(got.map((e) => e.kind), ['session', 'text', 'tool', 'done']);
  assert.equal(got[2].text, '⚙️ 執行：ls');
  const gx = []; E.parser({ engine: 'codex' })({ type: 'item.completed', item: { type: 'agent_message', text: 'hi' } }, (e) => gx.push(e));
  assert.deepEqual(gx, [{ kind: 'text', text: 'hi' }]);
});

test('Adapter 不決定權限：唯讀／可動手只看 caps.js', () => {
  assert.equal(caps.of({ engine: 'openai' }).acts, false);
  for (const a of engines.ADAPTERS) for (const k of ['allow', 'approve', 'caps', 'canAct']) assert.equal(a[k], undefined, a.id + ' 不應該有 ' + k);
});

test('統一執行結果：文字、錯誤、停止、用量', () => {
  const run = { outcome: 'ok', segments: [{ type: 'text', text: 'A' }, { type: 'tool', text: 't' }, { type: 'text', text: 'B' }, { type: 'error', text: 'E' }], stats: { inTok: 5 } };
  assert.deepEqual(runresult.of(run), { status: 'ok', text: 'A\n\nB', errors: ['E'], tools: 1, stopped: false, usage: { inTok: 5 } });
  assert.equal(runresult.of({ segments: [{ type: 'error', text: 'x' }] }).status, 'error');
  assert.equal(runresult.of({ outcome: 'ok', stopped: true, segments: [] }).status, 'stopped');
});
