'use strict';
// 任務卡 v2（v3.52）：舊 tasks.json 遷移（備份、owner、用舊 log 重建執行紀錄）、超過 100 件封存不消失、
// 重開時進行中的任務記一筆 restart、完成標準、blocked（卡在哪裡）、每一輪的執行紀錄（結果、意圖、時間、token）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { copyServer, binPath } = require('./_files');

// 假的 Claude：規劃階段沒收到「ANSWER-OK」就先問使用者；其他階段照流程交接
const MOCK = `#!/usr/bin/env node
const fs = require('fs');
let inp = ''; process.stdin.on('data', (d) => (inp += d)).on('end', () => setTimeout(() => {
  fs.appendFileSync(process.env.MOCKLOG, JSON.stringify({ t: Date.now(), prompt: inp }) + '\\n');
  const o = (x) => console.log(JSON.stringify(x));
  o({ type: 'system', subtype: 'init', session_id: 's' + Date.now() + Math.floor(Math.random() * 1e6) });
  const st = (inp.match(/【你現在負責的階段：(.+?)】/) || [])[1];
  let text = '好的';
  if (/ANSWER-OK/.test(inp)) text = '計畫好了\\n【交接】\\n給：許代書\\n內容：做吧'; // 同一段對話的第二輪不會再附開頭說明
  else if (st === '規劃') text = '請問報告要用什麼格式？';
  else if (st === '實作') { fs.writeFileSync('made-by-build.txt', 'x'); text = '做好了\\n【交接】\\n給：小安\\n內容：測吧'; }
  else if (st === '測試') text = '通過\\n【交接】\\n給：克勞德先生（驗收）\\n內容：ok';
  else if (st === '驗收') text = '開發組完成。';
  o({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  o({ type: 'result', subtype: 'success', duration_ms: 100, total_cost_usd: 0.01, usage: { input_tokens: 1000, output_tokens: 234 } });
}, 150));
`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); });
  });
}

test('task runs: migration, archive, restart, criteria, blocked, per-turn records', { timeout: 90000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-taskruns-'));
  copyServer(dir, ['agents.example.json']);
  fs.mkdirSync(path.join(dir, 'public')); fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<h1>test</h1>');
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'agents.example.json'), 'utf8'));
  delete cfg.teams;
  cfg.workflow = { name: '舊流程', stages: [
    { id: 'plan', name: '規劃', owner: 'hikari', next: ['build'] }, { id: 'build', name: '實作', owner: 'kai', next: ['test'] },
    { id: 'test', name: '測試', owner: 'qa', next: ['accept', 'build'] }, { id: 'accept', name: '驗收', owner: 'hikari', next: [] }] };
  for (const a of cfg.agents) if (a.engine === 'codex') { a.engine = 'claude'; delete a.sandbox; a.permissionMode = 'auto'; }
  fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify(cfg));
  const ws = path.join(dir, 'workspace'); fs.mkdirSync(ws, { recursive: true });

  // 舊版 tasks.json：104 件已完成 + 1 件有交接紀錄的舊任務 + 1 件「進行中」（伺服器關掉時還在跑）
  const data = path.join(dir, 'data'); fs.mkdirSync(data, { recursive: true });
  const old = [];
  for (let i = 1; i <= 104; i++) old.push({ id: i, title: '舊任務' + i, goal: '舊任務' + i, status: 'done', stageId: 'accept', workspace: ws, createdAt: 1000 + i, turns: 0, log: [] });
  old.push({ id: 105, title: '有紀錄的舊任務', goal: 'g', status: 'done', stageId: 'accept', workspace: ws, createdAt: 2000, turns: 2, log: [
    { ts: 2001, type: 'start', via: 'web' },
    { ts: 2002, type: 'turn', agent: 'hikari', stage: 'plan', changes: [], text: '計畫' },
    { ts: 2003, type: 'handoff', from: 'hikari', fromStage: 'plan', to: 'kai', toStage: 'build', text: 'x', changes: [] },
    { ts: 2004, type: 'turn', agent: 'kai', stage: 'build', changes: [{ path: 'a.js', kind: 'add' }], text: '壞了' },
    { ts: 2005, type: 'error', agent: 'kai', text: 'kai 執行出錯' },
  ] });
  old.push({ id: 106, title: '跑到一半', goal: '跑到一半', status: 'running', stageId: 'plan', workspace: ws, createdAt: 3000, turns: 0, log: [] });
  fs.writeFileSync(path.join(data, 'tasks.json'), JSON.stringify({ seq: 106, tasks: old }));

  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), MOCK, { mode: 0o755 });
  const log = path.join(dir, 'runs.log'); fs.writeFileSync(log, '');
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ACCESS_TOKEN: 'taskruns-test-password', TELEGRAM_BOT_TOKEN: '', AGENTCHAT_NO_UPDATE_CHECK: '1',
      CLAUDE_BIN: binPath(bin, 'claude'), CODEX_BIN: binPath(bin, 'claude'), MOCKLOG: log, AGENT_ENV_ALLOWLIST: 'MOCKLOG' },
  });
  let stderr = ''; proc.stderr.on('data', (s) => { stderr += s; });
  t.after(async () => {
    if (proc.exitCode === null) { proc.kill(); await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
  });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/')).status === 200) break; } catch {} await sleep(50); }
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'taskruns-test-password' }) });
  assert.equal(r.status, 200, stderr);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const api = async (p, method = 'GET', body) => {
    const res = await fetch(base + p, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json(); if (res.status >= 400) throw Object.assign(new Error(j.error || p), { status: res.status }); return j;
  };

  // ---- 遷移 ----
  assert.ok(fs.existsSync(path.join(data, 'tasks.json.v1.bak')), 'v1 backup');
  let store = JSON.parse(fs.readFileSync(path.join(data, 'tasks.json'), 'utf8'));
  assert.equal(store.v, 2);
  assert.equal(store.tasks.length, 100, 'kept 100');
  assert.ok(store.tasks.every((x) => x.owner && x.owner.type === 'team' && x.owner.id), 'owner filled');
  // 封存：最舊的 6 件搬到 archive.jsonl，不是丟掉
  const arch = fs.readFileSync(path.join(data, 'tasks', 'archive.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(arch.map((x) => x.id), [1, 2, 3, 4, 5, 6]);
  const a1 = await api('/api/tasks/1');
  assert.equal(a1.task.archived, true);
  assert.equal(a1.task.title, '舊任務1');
  // 舊 log 重建的執行紀錄：兩輪，第二輪出錯
  const d105 = await api('/api/tasks/105');
  const legacy = d105.runs.filter((x) => x.type === 'turn');
  assert.equal(legacy.length, 2);
  assert.equal(legacy[0].outcome, 'ok'); assert.equal(legacy[1].outcome, 'error');
  assert.ok(legacy.every((x) => x.legacy));
  assert.equal(d105.task.runCount, 2);
  // 重開時進行中的任務：等使用者，卡在「伺服器重新啟動」，執行紀錄有 restart
  const d106 = await api('/api/tasks/106');
  assert.equal(d106.task.status, 'waiting_user');
  assert.equal(d106.task.blocked.kind, 'restart');
  assert.equal(d106.runs.at(-1).type, 'restart');
  await api('/api/tasks/106/stop', 'POST', {});
  assert.equal((await api('/api/tasks/106')).task.blocked, null);

  // ---- 新任務：完成標準、先提問（blocked user）、回覆後跑完 ----
  const { id } = await api('/api/tasks', 'POST', { goal: '寫一份報告', criteria: '- 報告存成 CRIT-ALPHA.md\n\n2. 所有測試通過\n' });
  let d;
  for (let i = 0; i < 100; i++) { d = await api('/api/tasks/' + id); if (d.task.status === 'waiting_user') break; await sleep(100); }
  assert.equal(d.task.status, 'waiting_user', stderr);
  assert.deepEqual(d.task.criteria, ['報告存成 CRIT-ALPHA.md', '所有測試通過']);
  assert.equal(d.task.blocked.kind, 'user');
  assert.match(d.task.blocked.text, /什麼格式/);
  assert.equal(d.task.owner.type, 'team');
  const q = d.runs.filter((x) => x.type === 'turn');
  assert.equal(q.length, 1);
  assert.equal(q[0].intent, 'question'); assert.equal(q[0].outcome, 'ok'); assert.equal(q[0].agent, 'hikari');
  assert.equal(q[0].tokens, 1234); assert.ok(q[0].ms > 0); assert.equal(q[0].exitCode, 0);
  assert.match(d.markdown, /## 完成標準[\s\S]*CRIT-ALPHA/);
  assert.match(fs.readFileSync(path.join(ws, 'TASK.md'), 'utf8'), /CRIT-ALPHA/);

  await api('/api/tasks/' + id + '/reply', 'POST', { text: '用 markdown，ANSWER-OK' });
  for (let i = 0; i < 200; i++) { d = await api('/api/tasks/' + id); if (d.task.status === 'done') break; await sleep(100); }
  assert.equal(d.task.status, 'done', JSON.stringify(d.runs, null, 1) + stderr);
  assert.equal(d.task.blocked, null);
  const turns = d.runs.filter((x) => x.type === 'turn');
  assert.deepEqual(turns.map((x) => x.n), [1, 2, 3, 4, 5]);
  assert.deepEqual(turns.map((x) => x.intent), ['question', 'handoff', 'handoff', 'handoff', 'final']);
  assert.deepEqual(turns.map((x) => x.stage), ['plan', 'plan', 'build', 'test', 'accept']);
  assert.ok(d.runs.some((x) => x.type === 'reply' && /ANSWER-OK/.test(x.text)));
  const build = turns.find((x) => x.stage === 'build');
  assert.deepEqual(build.changes.map((c) => c.path), ['made-by-build.txt']);
  assert.equal(d.task.runCount, 5);
  // 新任務也讓最舊的一件搬去封存
  store = JSON.parse(fs.readFileSync(path.join(data, 'tasks.json'), 'utf8'));
  assert.equal(store.tasks.length, 100);
  assert.ok(fs.readFileSync(path.join(data, 'tasks', 'archive.jsonl'), 'utf8').includes('"id":7,'));
  // v3.52.1 任務簡報：每輪附在訊息裡（目標、完成標準、最近幾輪、前面的交接）；開頭說明不再放目標
  const prompts = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).prompt).filter((p) => /任務簡報 #\d+/.test(p) && p.includes('#' + id));
  assert.equal(prompts.length, 5);
  assert.match(prompts[0], /目標：就是下面這則使用者訊息/);
  assert.match(prompts[0], /完成標準（全部做到才算完成）：\n- 報告存成 CRIT-ALPHA\.md\n- 所有測試通過/);
  assert.doesNotMatch(prompts[0], /【目前任務 #\d+】\n寫一份報告/);
  assert.match(prompts[1], /目標：寫一份報告/);
  assert.match(prompts[1], /最近幾輪：\n- 第 1 輪 .+：提問｜請問報告要用什麼格式/);
  assert.match(prompts[2], /前面階段的交接（最近 1 次）：\n- 規劃 → 實作/);
  assert.match(prompts[2], /「實作」階段（你負責）/);
  assert.ok(prompts.every((p) => p.indexOf('任務簡報') < p.lastIndexOf('【')), 'brief comes before the message');
  // 列表帶新欄位
  const list = await api('/api/tasks');
  const li = list.tasks.find((x) => x.id === id);
  assert.equal(li.runCount, 5); assert.equal(li.criteria.length, 2); assert.equal(li.ownerName, '開發組');
});
