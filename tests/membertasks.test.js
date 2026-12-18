'use strict';
// 獨立成員的任務（v3.53）：一位成員多件任務（一次跑一件、各自的對話）、【任務完成】→ 驗收（退回／通過）、
// 「#編號」回覆、工具接回任務（成功接著做、失敗交給使用者）、上限 5 件
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { copyServer, binPath } = require('./_files');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IS_WIN = process.platform === 'win32';

const JOB_JS = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const [url] = process.argv.slice(2);
if (/fail/.test(url)) { console.error('下載失敗'); process.exit(2); }
const out = path.join(process.env.TOOL_OUT, 'job-' + Date.now()); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'report.md'), '# 報告'); console.log('完成'); process.exit(0);
`;
// 假的 Claude：看這一輪的訊息決定回什麼（任務簡報第二輪起會重複目標，所以先看系統訊息與回覆）
const MOCK = `#!/usr/bin/env node
const fs = require('fs');
let inp = ''; process.stdin.on('data', (d) => (inp += d)).on('end', () => {
  const t0 = Date.now();
  const has = (s) => inp.includes(s);
  let text = '收到', wait = 50;
  if (has('【工具完成')) text = '工具結果整理好了\\n【任務完成】\\n報告整理完，在 report.md';
  else if (has('驗收沒通過')) text = '改好了\\n【任務完成】\\n摘要已加長到 300 字';
  else if (has('ANSWER-300')) text = '摘要寫好了\\n【任務完成】\\n摘要在 summary.md';
  else if (has('GIVEUP')) text = '好的，我改用手動處理\\n【任務完成】\\n手動處理完';
  else if (has('GOAL-A')) { text = '請問摘要要多長？'; wait = 900; }
  else if (has('GOAL-B')) text = '我申請處理：\\n【工具】測試工具｜網址=https://youtube.com/watch?v=abc123';
  else if (has('GOAL-C')) text = '我申請處理：\\n【工具】測試工具｜網址=https://youtube.com/watch?v=fail1';
  setTimeout(() => {
    fs.appendFileSync(process.env.MOCKLOG, JSON.stringify({ t0, t1: Date.now(), args: process.argv.slice(2), prompt: inp }) + '\\n');
    const o = (x) => console.log(JSON.stringify(x));
    o({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid });
    o({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
    o({ type: 'result', subtype: 'success', session_id: 'sess-' + process.pid, total_cost_usd: 0, num_turns: 1, usage: { input_tokens: 10, output_tokens: 5 } });
  }, wait);
});
`;
async function freePort() { return new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); }); }); }

test('member tasks: queue, approve/reject, #id routing, tools resume the task', { skip: IS_WIN && '假 CLI 是 node 腳本（shebang）', timeout: 120000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-mtask-'));
  copyServer(dir, ['agents.example.json']);
  fs.mkdirSync(path.join(dir, 'public')); fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<h1>test</h1>');
  fs.mkdirSync(path.join(dir, 'workspace', 'vid'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({
    agents: [{ id: 'vid', name: '研究員', role: '研究', engine: 'claude', permissionMode: 'default', allowedTools: ['Read'], cwd: './workspace/vid', standalone: true }],
  }));
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-mtool-'));
  const out = path.join(ext, 'out'); fs.mkdirSync(out);
  const cmd = path.join(ext, 'job.js'); fs.writeFileSync(cmd, JOB_JS, { mode: 0o755 });
  const toolDef = ['指令: ' + cmd, '參數: {網址}', '工作資料夾: ' + ext, '規則: 網址=https://(www\\.)?youtube\\.com/watch\\?v=[\\w-]{3,}',
    '逾時（分鐘）: 2', '同時執行: 1', '結果資料夾: ' + out, '- 測試用'].join('\n');
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), MOCK, { mode: 0o755 });
  const log = path.join(dir, 'calls.log'); fs.writeFileSync(log, '');
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ACCESS_TOKEN: 'mtask-test-password-long', TELEGRAM_BOT_TOKEN: '', CLAUDE_CONFIG_DIR: path.join(dir, 'home'),
      CLAUDE_BIN: binPath(bin, 'claude'), CODEX_BIN: '', AGY_BIN: '', MOCKLOG: log, TOOL_OUT: out, AGENT_ENV_ALLOWLIST: 'MOCKLOG,TOOL_OUT', AGENTCHAT_NO_UPDATE_CHECK: '1', AGENT_SAFE_ROOT: path.join(dir, 'safe') },
  });
  let stderr = ''; proc.stderr.on('data', (s) => { stderr += s; });
  t.after(async () => {
    if (proc.exitCode === null) { proc.kill(); await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 }); fs.rmSync(ext, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/')).status === 200) break; } catch {} await sleep(50); }
  const r0 = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'mtask-test-password-long' }) });
  assert.equal(r0.status, 200, stderr);
  const cookie = r0.headers.get('set-cookie').split(';')[0];
  const call = async (p, method = 'GET', body) => { const res = await fetch(base + p, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }); return { status: res.status, j: await res.json() }; };
  const api = async (p, method, body) => { const r = await call(p, method, body); if (r.status >= 400) throw new Error(p + ' ' + r.status + ' ' + JSON.stringify(r.j)); return r.j; };
  const waitFor = async (fn, what) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await sleep(50); } throw new Error('timeout: ' + what + '\n' + stderr + '\nTASKS ' + JSON.stringify((await api('/api/tasks')).actives.map((x) => [x.id, x.status, x.blocked])) + '\nJOBS ' + JSON.stringify((await api('/api/tool-jobs')).jobs.map((j) => [j.id, j.status, j.taskId, j.error])) + '\nCALLS ' + calls().map((x) => x.prompt.slice(-200)).join('\n---\n')); };
  const task = async (id) => (await api('/api/tasks/' + id));
  const waitStatus = (id, st, extra = () => true) => waitFor(async () => { const d = await task(id); return d.task.status === st && extra(d) && d; }, '#' + id + ' → ' + st);
  const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

  await api('/api/allowed-roots', 'POST', { path: ext, password: 'mtask-test-password-long' });
  await api('/api/agents/vid/tools', 'PUT', { name: '測試工具', text: toolDef });

  // 不能交給不存在的成員
  assert.equal((await call('/api/tasks', 'POST', { goal: 'x', memberId: 'nobody' })).status, 400);

  // ---- 兩件任務：A 先跑，B 排隊；各自一段對話 ----
  const { id: A } = await api('/api/tasks', 'POST', { goal: 'GOAL-A 寫摘要', memberId: 'vid', criteria: '摘要存成 summary.md' });
  const { id: B } = await api('/api/tasks', 'POST', { goal: 'GOAL-B 處理影片', memberId: 'vid' });
  const list0 = await api('/api/tasks');
  assert.deepEqual(list0.actives.filter((x) => x.memberId === 'vid').map((x) => x.id).sort(), [A, B]);
  assert.equal(list0.actives.find((x) => x.id === A).teamId, null);
  let dA = await waitStatus(A, 'waiting_user');
  assert.equal(dA.task.blocked.kind, 'user');
  assert.equal(dA.task.owner.type, 'member'); assert.equal(dA.task.ownerName, '研究員');
  // B 等 A 那一輪結束才開始（同一位成員一次一件）
  let dB = await waitStatus(B, 'running', (d) => d.task.blocked && d.task.blocked.kind === 'tool');
  assert.match(dB.task.blocked.text, /等工具 「測試工具」#1（等核准）/);
  const c = calls(), ca = c.find((x) => x.prompt.includes('GOAL-A')), cb = c.find((x) => x.prompt.includes('GOAL-B'));
  assert.ok(ca.t1 <= cb.t0, 'B started after A finished its turn');
  assert.match(ca.prompt, /【你的身分】你是「研究員」/);
  assert.match(ca.prompt, new RegExp('【任務模式：任務 #' + A + '】'));
  assert.match(ca.prompt, /另起一行寫【任務完成】/);
  assert.doesNotMatch(ca.prompt, /【工作流程/);
  assert.match(ca.prompt, new RegExp('【任務簡報 #' + A + '[\\s\\S]*完成標準（全部做到才算完成）：\\n- 摘要存成 summary\\.md'));
  assert.match(cb.prompt, /完成標準：尚未定義/);
  assert.ok(!cb.args.includes('--resume'), 'B starts its own session');
  assert.ok(fs.existsSync(path.join(dir, 'workspace', 'vid', '.agentchat', 'TASK-' + A + '.md')));

  // ---- 「#編號」回覆 A → 它寫【任務完成】→ 等驗收 ----
  const rr = await api('/api/chat/vid', 'POST', { text: '#' + A + ' 300 字 ANSWER-300' });
  assert.equal(rr.taskAction, 'reply'); assert.equal(rr.task, A);
  dA = await waitStatus(A, 'awaiting_approval');
  assert.equal(dA.task.pending.member, true);
  assert.match(dA.task.pending.content, /摘要在 summary\.md/);
  assert.doesNotMatch(dA.task.pending.content, /【任務完成】/);
  assert.equal(dA.task.blocked.kind, 'approval');
  const replyCall = calls().find((x) => x.prompt.includes('ANSWER-300'));
  assert.ok(replyCall.args.includes('--resume'), 'reply continues A\'s session');
  // 等驗收時寫 #編號：不會變成回覆
  assert.equal((await api('/api/chat/vid', 'POST', { text: '#' + A + ' 還有嗎' })).taskAction, 'awaiting');
  // 退回 → 改好再交 → 驗收通過
  await api('/api/tasks/' + A + '/reject', 'POST', { feedback: '太短了' });
  dA = await waitStatus(A, 'awaiting_approval', (d) => /加長/.test(d.task.pending.content));
  await api('/api/tasks/' + A + '/approve', 'POST', { note: 'ok' });
  dA = await waitStatus(A, 'done');
  assert.deepEqual(dA.runs.filter((x) => x.type === 'turn').map((x) => x.intent), ['question', 'final', 'final']);
  assert.deepEqual(dA.runs.filter((x) => x.type === 'decision').map((x) => x.decision), ['rejected', 'approved']);
  assert.match(dA.markdown, /負責：研究員/);

  // ---- B：核准工具 → 跑完 → 回到 B 的對話繼續 → 等驗收 ----
  await api('/api/tool-jobs/1/approve', 'POST');
  dB = await waitStatus(B, 'awaiting_approval');
  const toolTurn = calls().find((x) => x.prompt.includes('【工具完成'));
  assert.match(toolTurn.prompt, new RegExp('【任務簡報 #' + B));
  assert.ok(dB.runs.some((x) => x.type === 'tool' && x.status === 'done'));
  assert.equal((await api('/api/tool-jobs')).jobs.find((x) => x.id === 1).taskId, B);
  await api('/api/tasks/' + B + '/approve', 'POST', {});
  await waitStatus(B, 'done');

  // ---- C：工具失敗 → 交給使用者 → #編號回覆 → 完成 ----
  const { id: C } = await api('/api/tasks', 'POST', { goal: 'GOAL-C 處理壞影片', memberId: 'vid' });
  await waitStatus(C, 'running', (d) => d.task.blocked && d.task.blocked.kind === 'tool');
  await api('/api/tool-jobs/2/approve', 'POST');
  const dC = await waitStatus(C, 'waiting_user');
  assert.equal(dC.task.blocked.kind, 'tool');
  assert.match(dC.task.blocked.text, /工具「測試工具」#2 失敗/);
  await api('/api/chat/vid', 'POST', { text: '#' + C + ' 那就 GIVEUP 吧' });
  await waitStatus(C, 'awaiting_approval');
  await api('/api/tasks/' + C + '/stop', 'POST', {});
  assert.equal((await task(C)).task.status, 'stopped');

  // 不是這位成員的任務編號：當一般訊息
  const plain = await api('/api/chat/vid', 'POST', { text: '#9999 這是一般訊息' });
  assert.equal(plain.task, undefined);

  // ---- 上限 5 件 ----
  for (let i = 0; i < 5; i++) await api('/api/tasks', 'POST', { goal: '小事 ' + i, memberId: 'vid' });
  const over = await call('/api/tasks', 'POST', { goal: '第六件', memberId: 'vid' });
  assert.equal(over.status, 400); assert.match(over.j.error, /上限 5 件/);
});
