'use strict';
// 📢 訊息裡的 @名字：叫他才同時交給他；「不要 @某人」、程式碼裡、email 裡的不算。
// 先測 mentions.js，再用假 CLI 跑真的伺服器確認 /api/chat 不會把訊息交給只被提到的成員。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { copyServer } = require('./_files');
const mentions = require('../mentions');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const A = [{ id: 'emily', name: 'Emily' }, { id: 'dir', name: '巴哈姆特導演' }, { id: 'a', name: 'Amy' }, { id: 'b', name: 'Bob' }];
const who = (s) => mentions.addressed(s, A).map((a) => a.id).sort();

test('只是提到、叫他不要的 @ 不算', () => {
  assert.deepEqual(who('評分只由你打、不要 @Emily……'), []);
  assert.deepEqual(who('不要@Emily'), []);
  assert.deepEqual(who('別 @Emily'), []);
  assert.deepEqual(who('不用 @巴哈姆特導演'), []);
  assert.deepEqual(who('請勿@Emily'), []);
  assert.deepEqual(who("don't @Emily"), []);
  assert.deepEqual(who('Do not @emily please'), []);
  assert.deepEqual(who('寄到 x@Emily.com'), []);
  assert.deepEqual(who('寫成 `@Emily` 就好'), []);
  assert.deepEqual(who('```\n@Emily 幫我看\n```'), []);
});

test('叫他的 @ 照舊交給他', () => {
  assert.deepEqual(who('@Emily 請看'), ['emily']);
  assert.deepEqual(who('請 @ Emily 幫忙'), ['emily']);
  assert.deepEqual(who('@emily 小寫也算'), ['emily']);
  assert.deepEqual(who('分別 @Amy 和 @Bob 處理'), ['a', 'b']); // 「分別」不是否定
  assert.deepEqual(who('個別@Amy 處理'), ['a']);
  assert.deepEqual(who('piano @Emily'), ['emily']); // 英文否定要整個字
  assert.deepEqual(who('不要 @Emily，但 @Bob 請看一下'), ['b']);
  assert.deepEqual(who('不要 @Emily 去改，@Emily 你先看就好'), ['emily']); // 同一位有一次是叫他就算
  assert.deepEqual(who('交給 @巴哈姆特導演'), ['dir']);
});

test('名字是別人名字的開頭：只對到最長的那位', () => {
  const B = [{ id: 'em', name: 'Em' }, { id: 'emily', name: 'Emily' }, { id: 'w', name: '編劇' }, { id: 'w2', name: '編劇助理' }, { id: 'a', name: 'a' }];
  const pick = (s) => mentions.addressed(s, B).map((a) => a.id).sort();
  assert.deepEqual(pick('@Emily 你好'), ['emily']);
  assert.deepEqual(pick('@Em 你好'), ['em']);
  assert.deepEqual(pick('@編劇助理 幫忙'), ['w2']);
  assert.deepEqual(pick('@編劇 幫忙'), ['w']);
  assert.deepEqual(pick('@a1b 不是誰'), []);
  assert.deepEqual(mentions.found('@Emily 你好', B).map((x) => x.agent.id), ['emily']);
});

const MOCK_CLAUDE = `#!/usr/bin/env node
const fs = require('fs');
let inp = ''; process.stdin.on('data', (d) => (inp += d)).on('end', () => {
  fs.appendFileSync(process.env.MOCKLOG, '=====CLAUDE ' + process.argv.slice(2).join(' ') + '\\n' + inp + '\\n');
  const o = (x) => console.log(JSON.stringify(x));
  o({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid });
  // 成員回覆裡寫「不要 @qa」也不能轉交給 qa
  const text = inp.includes('REPLYNEG') ? '收到，這件事不要 @qa，我自己處理' : '收到';
  o({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  o({ type: 'result', subtype: 'success', session_id: 'sess-' + process.pid, total_cost_usd: 0, duration_ms: 5, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } });
});
`;
async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); });
  });
}

test('網頁訊息只交給真的被 @ 的成員', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-mention-'));
  copyServer(dir, ['agents.example.json']);
  fs.mkdirSync(path.join(dir, 'public')); fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<h1>test</h1>');
  const mk = (id) => ({ id, name: id, avatar: '🤖', role: 'Coder', engine: 'claude', permissionMode: 'acceptEdits', cwd: './workspace', team: 'main' });
  fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({
    maxRelayHops: 12, teams: [{ id: 'main', name: '開發組', icon: '🛠', workflow: '1. 隨便' }],
    agents: [mk('pm'), mk('dev'), mk('qa')],
  }));
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), MOCK_CLAUDE, { mode: 0o755 });
  const log = path.join(dir, 'prompts.log');
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ACCESS_TOKEN: 'mention-test-password-long', TELEGRAM_BOT_TOKEN: '',
      CLAUDE_BIN: path.join(bin, 'claude'), CODEX_BIN: '', MOCKLOG: log, AGENT_ENV_ALLOWLIST: 'MOCKLOG', AGENTCHAT_NO_UPDATE_CHECK: '1' },
  });
  let stderr = ''; proc.stderr.on('data', (s) => { stderr += s; });
  t.after(async () => {
    if (proc.exitCode === null) { proc.kill(); await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
  });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/')).status === 200) break; } catch {} await sleep(50); }
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'mention-test-password-long' }) });
  assert.equal(r.status, 200, stderr);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const api = async (p, method = 'GET', body) => {
    const res = await fetch(base + p, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json(); if (res.status >= 400) throw new Error(p + ' ' + res.status + ' ' + JSON.stringify(j)); return j;
  };
  const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('=====CLAUDE ').filter(Boolean) : [];
  const idleAll = async () => { for (let i = 0; i < 300; i++) { if (!(await api('/api/agents')).some((a) => a.busy)) return; await sleep(50); } throw new Error('timeout\n' + stderr); };

  // 1) 交接文件裡寫「不要 @qa」：只交給 dev
  let j = await api('/api/chat/dev', 'POST', { text: 'HANDOFF 規則：評分只由你打、不要 @qa……' });
  assert.deepEqual(j.cc, []);
  await idleAll(); await sleep(300);
  assert.equal(calls().length, 1, calls().join('\n----\n'));
  assert.ok(!calls().some((c) => c.includes('並在訊息中 @ 了你')));

  // 2) 真的 @ 了：照舊同時交給 qa
  j = await api('/api/chat/dev', 'POST', { text: 'CCTEST @qa 也幫忙看一下' });
  assert.deepEqual(j.cc, ['qa']);
  await idleAll(); await sleep(300);
  assert.equal(calls().length, 3);
  assert.ok(calls().some((c) => c.includes('並在訊息中 @ 了你') && c.includes('CCTEST')));

  // 3) 成員回覆裡「不要 @qa」也不轉交
  await api('/api/chat/pm', 'POST', { text: 'REPLYNEG' });
  await idleAll(); await sleep(500);
  assert.equal(calls().length, 4, calls().join('\n----\n'));

  // 4) 網頁送出前確認：列出提到的成員、哪些預設勾選（email 不列）
  j = await api('/api/mentions/dev', 'POST', { text: '不要 @qa，請 @pm 看一下，寄 x@dev.com' });
  assert.deepEqual(j.mentions, [{ id: 'pm', name: 'pm', suggested: true }, { id: 'qa', name: 'qa', suggested: false }]);
  assert.deepEqual((await api('/api/mentions/dev', 'POST', { text: '沒有提到誰' })).mentions, []);

  // 5) 網頁送了勾選結果（cc）就以它為準：沒勾的就算是「@pm 請看」也不交，勾了的就算是「不要 @qa」也交
  j = await api('/api/chat/dev', 'POST', { text: 'PICK1 @pm 請看', cc: [] });
  assert.deepEqual(j.cc, []);
  await idleAll(); await sleep(300);
  assert.equal(calls().length, 5);
  j = await api('/api/chat/dev', 'POST', { text: 'PICK2 不要 @qa', cc: ['qa', 'dev', 'nobody'] });
  assert.deepEqual(j.cc, ['qa']); // 自己、不存在的成員會被略過
  await idleAll(); await sleep(300);
  assert.equal(calls().length, 7);
  assert.ok(calls().some((c) => c.includes('並在訊息中 @ 了你') && c.includes('PICK2')));
  // 勾選裡有訊息沒 @ 到的成員：不交
  j = await api('/api/chat/dev', 'POST', { text: 'PICK3 沒提到誰', cc: ['pm'] });
  assert.deepEqual(j.cc, []);
  await idleAll(); await sleep(300);
  assert.equal(calls().length, 8);
});
