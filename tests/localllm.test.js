'use strict';
// 🖥 本地 LLM（OpenAI 相容）引擎：假的 llama-server（回 SSE 片段）測串流組字、逾時、連線被拒、context 超過、裁切、
// 動作行被忽略、同一台伺服器一次只送一個請求、回覆交還派工的同事、不能進工作流程／交辦任務。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { copyServer } = require('./_files');
const llm = require('../localllm');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); });
  });
}

// 假的 llama-server：/health、/v1/models、/v1/chat/completions（看最後一則 user 決定怎麼回）
function fakeLlama() {
  const seen = []; let live = 0, maxLive = 0;
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)).on('end', async () => {
      if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"status":"ok"}'); }
      if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'taiwan-rp-8b' }] })); }
      if (req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
      const j = JSON.parse(body); seen.push({ ...j, auth: req.headers.authorization });
      const last = j.messages[j.messages.length - 1].content;
      if (/CTX400/.test(last)) { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 400, message: 'the request exceeds the available context size, try increasing it', type: 'exceed_context_size_error' } })); }
      if (/HANG/.test(last)) return; // 不回應（逾時測試）
      live++; maxLive = Math.max(maxLive, live);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const reply = /ACTION/.test(last) ? '好的。\n【排程建議】每天 09:00｜提醒大家\n【安裝 Skill】foo/bar\n@克勞德先生 交給你' : /導演/.test(last) ? '（角色台詞）月光下我拔出了劍。' : '你好，我是本地模型。';
      const parts = [reply.slice(0, 3), reply.slice(3, 8), reply.slice(8)];
      for (const p of parts) { res.write('data: ' + JSON.stringify({ model: 'taiwan-rp-8b', choices: [{ index: 0, delta: { content: p } }] }) + '\n\n'); await sleep(/SLOW/.test(last) ? 150 : 20); }
      res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: /LONG/.test(last) ? 'length' : 'stop' }], usage: { prompt_tokens: 42, completion_tokens: 7 } }) + '\n\n');
      res.write('data: [DONE]\n\n'); res.end(); live--;
    });
  });
  return { srv, seen, maxLive: () => maxLive };
}
// 一輪：收集 stdout 的事件，等 close
function runOnce(agent, messages, extra = {}) {
  return new Promise((resolve) => {
    const p = llm.start({ agent, messages, env: {}, ...extra }), ev = []; let buf = '';
    p.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { ev.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
    p.on('close', (code) => resolve({ code, ev, text: ev.filter((e) => e.t === 'text').map((e) => e.text).join(''), err: ev.filter((e) => e.t === 'error').map((e) => e.text).join('\n') }));
    if (extra.onStart) extra.onStart(p);
  });
}

test('base URL 只允許這台電腦或 LOCAL_LLM_HOSTS；設定值有範圍', () => {
  assert.equal(llm.checkBaseUrl('http://127.0.0.1:8080/v1/', {}), 'http://127.0.0.1:8080/v1');
  assert.equal(llm.checkBaseUrl('http://localhost:9000/v1', {}), 'http://localhost:9000/v1');
  assert.throws(() => llm.checkBaseUrl('http://192.168.1.20:8080/v1', {}), /LOCAL_LLM_HOSTS/);
  assert.equal(llm.checkBaseUrl('http://192.168.1.20:8080/v1', { LOCAL_LLM_HOSTS: '192.168.1.20' }), 'http://192.168.1.20:8080/v1');
  assert.throws(() => llm.checkBaseUrl('http://u:p@127.0.0.1:8080/v1', {}), /帳號密碼/);
  assert.throws(() => llm.checkBaseUrl('file:///etc/passwd', {}), /http/);
  assert.throws(() => llm.checkBaseUrl('http://example.com/v1', {}), /只能在這台電腦/);
  const c = llm.clean({ temperature: 9, top_p: '', max_tokens: 300, contextLimit: 8192 }, {});
  assert.equal(c.temperature, 2); assert.equal(c.top_p, 0.9); assert.equal(c.baseUrl, llm.DEFAULTS.baseUrl);
  assert.throws(() => llm.clean({ max_tokens: 8000, contextLimit: 8192 }, {}), /max_tokens/);
});

test('組 messages：從最舊的對話開始裁、從 user 開始、同角色合併、太長直接說明', () => {
  const hist = [];
  for (let i = 0; i < 40; i++) hist.push({ role: 'user', content: '問題' + i + '。'.repeat(100) }, { role: 'assistant', content: '回答' + i + '。'.repeat(100) });
  const r = llm.buildMessages({ system: '你是角色', history: hist, user: '最新的問題', llm: { contextLimit: 2048, max_tokens: 300 } });
  assert.equal(r.messages[0].role, 'system');
  assert.equal(r.messages[1].role, 'user');
  assert.equal(r.messages[r.messages.length - 1].content, '最新的問題');
  assert.ok(r.dropped > 0 && r.tokens <= r.budget, JSON.stringify({ dropped: r.dropped, tokens: r.tokens, budget: r.budget }));
  assert.match(r.messages[r.messages.length - 2].content, /回答39/); // 留下的是最新的
  for (let i = 2; i < r.messages.length; i++) assert.notEqual(r.messages[i].role, r.messages[i - 1].role);
  // 上一輪出錯沒有回覆（連續兩則 user）：合併；最後一則 user 沒有回覆的不帶
  // 最後一則 user 沒有回覆（被插話、緊急打斷）：併進這一則，原本的問題不會不見
  const m = llm.buildMessages({ system: 's', history: [{ role: 'user', content: 'A' }, { role: 'user', content: 'B' }, { role: 'assistant', content: 'C' }, { role: 'user', content: 'D' }], user: 'E', llm: {} });
  assert.deepEqual(m.messages.map((x) => x.content), ['s', 'A\n\nB', 'C', 'D\n\nE']);
  const same = llm.buildMessages({ system: 's', history: [{ role: 'user', content: 'D' }], user: 'D', llm: {} });
  assert.deepEqual(same.messages.map((x) => x.content), ['s', 'D']);
  // 同一台伺服器不同寫法排同一個隊
  assert.equal(llm.laneKey('http://localhost:8080/v1'), llm.laneKey('http://127.0.0.1:8080/v1'));
  assert.notEqual(llm.laneKey('http://127.0.0.1:8081/v1'), llm.laneKey('http://127.0.0.1:8080/v1'));
  // proctree 遇到本地 LLM 的請求：只取消，不碰任何程序
  const proctree = require('../proctree');
  const p = llm.start({ agent: { llm: { baseUrl: 'http://127.0.0.1:9/v1' } }, messages: [], error: 'x' });
  proctree.track(p); assert.ok(proctree.live.has(p));
  assert.equal(proctree.killTree(p, { spawn: () => { throw new Error('不能開 taskkill'); }, platform: 'win32' }), true);
  assert.equal(p.exitCode, 143);
  assert.throws(() => llm.buildMessages({ system: '長'.repeat(6000), user: 'x', llm: { contextLimit: 8192, max_tokens: 300 } }), (e) => e.code === 'TOO_LONG' && /超過/.test(e.message));
});

test('附加資料的預算：不超過上限、不擠掉最近 3 輪、放在 system 後面', () => {
  const hist = [];
  for (let i = 0; i < 10; i++) hist.push({ role: 'user', content: '問' + i + '。'.repeat(200) }, { role: 'assistant', content: '答' + i + '。'.repeat(200) });
  assert.equal(llm.refsBudget({ system: 's', history: [], user: 'u', llm: {} }), 1500);
  assert.equal(llm.refsBudget({ system: 's', history: [], user: 'u', llm: { refsTokens: 0 } }), 0);
  const b = llm.refsBudget({ system: '人設', history: hist, user: 'u', llm: { contextLimit: 4096, max_tokens: 300, refsTokens: 3000 } });
  const recent = hist.slice(-6).reduce((a, m) => a + llm.estTokens(m.content) + 4, 0);
  assert.ok(b < 3000 && b <= 4096 - 300 - 500 - recent, String(b));
  const refs = '【文件資料夾：world】' + '資料。'.repeat(Math.floor((b - 20) / 4.5));
  const r = llm.buildMessages({ system: '人設', refs, history: hist, user: 'u', llm: { contextLimit: 4096, max_tokens: 300 } });
  assert.match(r.messages[0].content, /^人設\n\n【文件資料夾：world】/);
  assert.ok(r.messages.length - 2 >= 6, '最近 3 輪都在：' + (r.messages.length - 2));
  // 保險：附加資料大到放不下就整個不附
  const big = llm.buildMessages({ system: '人設', refs: '長'.repeat(9000), history: [], user: 'u', llm: {} });
  assert.equal(big.messages[0].content, '人設'); assert.equal(big.refsDropped, true);
  // 估錯（例如附加資料比 refsBudget 給的還長）：會擠掉最近的對話就不附，最近的對話優先
  const over = llm.buildMessages({ system: '人設', refs: '資料。'.repeat(700), history: hist, user: 'u', llm: { contextLimit: 4096, max_tokens: 300 } });
  assert.equal(over.refsDropped, true); assert.equal(over.messages[0].content, '人設');
  assert.ok(over.messages.length - 2 >= 6, '最近 3 輪都在');
});

test('串流組字、context 超過、連線被拒、逾時、同一台一次只送一個', { timeout: 30000 }, async (t) => {
  const f = fakeLlama(), port = await freePort();
  await new Promise((r) => f.srv.listen(port, '127.0.0.1', r));
  t.after(() => f.srv.close());
  const agent = { name: 'R', model: 'taiwan-rp-8b', llm: { baseUrl: 'http://127.0.0.1:' + port + '/v1', max_tokens: 123, timeoutSec: 1 } };
  const ok = await runOnce(agent, [{ role: 'user', content: 'hi' }]);
  assert.equal(ok.code, 0); assert.equal(ok.text, '你好，我是本地模型。');
  assert.ok(ok.ev.filter((e) => e.t === 'delta').length >= 3);
  const done = ok.ev.find((e) => e.t === 'done');
  assert.match(done.meta, /讀 42 token/); assert.equal(done.ctx.window, 8192);
  assert.equal(f.seen[0].stream, true); assert.equal(f.seen[0].max_tokens, 123); assert.equal(f.seen[0].repeat_penalty, 1.1); assert.equal(f.seen[0].auth, 'Bearer local');
  const cut = await runOnce(agent, [{ role: 'user', content: 'LONG' }]);
  assert.ok(cut.ev.some((e) => e.t === 'note' && /截斷/.test(e.text)));

  const ctx = await runOnce(agent, [{ role: 'user', content: 'CTX400' }]);
  assert.equal(ctx.code, 1); assert.match(ctx.err, /context 上限/);
  const hang = await runOnce(agent, [{ role: 'user', content: 'HANG' }]);
  assert.equal(hang.code, 1); assert.match(hang.err, /等了 1 秒/);
  const dead = await runOnce({ ...agent, llm: { ...agent.llm, baseUrl: 'http://127.0.0.1:' + (await freePort()) + '/v1' } }, [{ role: 'user', content: 'x' }]);
  assert.equal(dead.code, 1); assert.match(dead.err, /連不上本地模型伺服器/);
  const pre = await runOnce(agent, [], { error: '📏 太長了' });
  assert.equal(pre.code, 1); assert.match(pre.err, /太長了/);

  // 同時三個：伺服器端同時最多一個，後面的先收到「排隊」
  const all = await Promise.all([1, 2, 3].map(() => runOnce({ ...agent, llm: { ...agent.llm, timeoutSec: 10 } }, [{ role: 'user', content: 'SLOW' }])));
  assert.equal(f.maxLive(), 1);
  assert.ok(all.every((r) => r.code === 0));
  assert.equal(all.filter((r) => r.ev.some((e) => e.t === 'wait')).length, 2);
  // 排隊中被停止：不會送出，後面的照樣跑
  const n0 = f.seen.length;
  let killMe;
  const [a1, a2] = await Promise.all([
    runOnce({ ...agent, llm: { ...agent.llm, timeoutSec: 10 } }, [{ role: 'user', content: 'SLOW' }]),
    runOnce(agent, [{ role: 'user', content: 'SLOW' }], { onStart: (p) => { killMe = p; setTimeout(() => p.kill(), 50); } }),
  ]);
  assert.equal(a1.code, 0); assert.equal(a2.code, 143); assert.ok(killMe);
  assert.equal(f.seen.length, n0 + 1);
  assert.deepEqual(llm.laneInfo(llm.checkBaseUrl(agent.llm.baseUrl, {})), { busy: false, waiting: 0 });

  const pr = await llm.probe(agent.llm.baseUrl, {});
  assert.equal(pr.ok, true); assert.deepEqual(pr.models, ['taiwan-rp-8b']);
  const pd = await llm.probe('http://127.0.0.1:' + (await freePort()) + '/v1', {});
  assert.equal(pd.ok, false); assert.match(pd.error, /連不上/);
});

const MOCK_CLAUDE = `#!/usr/bin/env node
let inp = ''; process.stdin.on('data', (d) => (inp += d)).on('end', () => {
  const o = (x) => console.log(JSON.stringify(x));
  o({ type: 'system', subtype: 'init', session_id: 's' + Date.now() + Math.floor(Math.random() * 1e6) });
  const say = (t) => o({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } });
  if (inp.includes('來自同事 角色A')) say('導演收到台詞：' + (inp.match(/月光下[^\\n]*/) || [''])[0]);
  else if (inp.includes('開拍')) say('@角色A 導演指示：請說第一句台詞');
  else say('PM 收到');
  o({ type: 'result', subtype: 'success', total_cost_usd: 0, duration_ms: 5, usage: { input_tokens: 10, output_tokens: 5 } });
});
`;

test('伺服器：本地 LLM 成員只對話、不收動作行、回覆交還派工者、不進工作流程', { timeout: 60000 }, async (t) => {
  const f = fakeLlama(), lport = await freePort();
  await new Promise((r) => f.srv.listen(lport, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-localllm-'));
  copyServer(dir, ['agents.example.json']);
  fs.mkdirSync(path.join(dir, 'public')); fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<h1>test</h1>');
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'agents.example.json'), 'utf8'));
  cfg.agents = cfg.agents.filter((a) => a.id === 'hikari');
  cfg.agents[0].canHandoffTo = undefined;
  fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify(cfg));
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), MOCK_CLAUDE, { mode: 0o755 });
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'claude.cmd'), '@node "%~dp0claude" %*\r\n');
  const claudeBin = path.join(bin, process.platform === 'win32' ? 'claude.cmd' : 'claude');
  const worldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-world-'));
  fs.writeFileSync(path.join(worldDir, '巴哈姆特.md'), '# 巴哈姆特\n古老的龍王，沉睡在火山深處。弱點是左翼根部的舊傷。' + '龍鱗堅硬。'.repeat(150));
  fs.writeFileSync(path.join(worldDir, 'role.txt'), 'PFILE-MARK 艾琳的角色設定');
  fs.writeFileSync(path.join(worldDir, '王都.md'), '# 王都\n王國的首都，城門朝東。');
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(worldDir, '巴哈姆特傳說' + i + '.md'), '# 傳說' + i + '\n巴哈姆特 的傳說第 ' + i + ' 篇。' + '吟遊詩人唱道。'.repeat(120));
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ACCESS_TOKEN: 'localllm-test-password', DOC_ALLOWED_ROOTS: worldDir, AGENT_ALLOWED_ROOTS: worldDir, DOC_MIN_SCAN_GAP_MS: '0', CLAUDE_BIN: claudeBin, CODEX_BIN: claudeBin, AGENTCHAT_NO_UPDATE_CHECK: '1', LOCAL_LLM_KEY: 'k-123' } });
  let stderr = ''; proc.stderr.on('data', (s) => { stderr += s; });
  t.after(async () => {
    if (proc.exitCode === null) { proc.kill(); await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]); }
    f.srv.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 }); fs.rmSync(worldDir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/')).status === 200) break; } catch {} await sleep(50); }
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'localllm-test-password' }) });
  assert.equal(r.status, 200, stderr);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const api = async (p, method = 'GET', body) => {
    const res = await fetch(base + p, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json(); if (res.status >= 400) throw Object.assign(new Error(j.error || p), { status: res.status }); return j;
  };
  const waitFor = async (fn, what) => { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await sleep(50); } throw new Error('等不到：' + what + '\n' + stderr); };
  const texts = async (id) => (await api('/api/history/' + id)).history.map((h) => h.segments ? h.segments.map((s) => s.text).join(' ') : h.text);
  const idle = (id) => waitFor(async () => !(await api('/api/agents')).find((a) => a.id === id).busy, id + ' idle');

  const url = 'http://127.0.0.1:' + lport + '/v1';
  await assert.rejects(api('/api/agents', 'POST', { name: 'X', engine: 'openai', llm: { baseUrl: 'http://10.0.0.5:8080/v1' } }), /LOCAL_LLM_HOSTS/);
  const { id } = await api('/api/agents', 'POST', { name: '角色A', engine: 'openai', model: 'taiwan-rp-8b', role: 'PM 劇中人', persona: '你是騎士，PERSONA-MARK', team: 'main',
    llm: { baseUrl: url, max_tokens: 200 }, modules: ['brief'], extraDirs: [], takeTurns: true, canInterrupt: true, permissionMode: 'auto' });
  const conf = (await api('/api/config')).agents.find((a) => a.id === id);
  assert.equal(conf.llm.baseUrl, url); assert.equal(conf.llm.max_tokens, 200);
  assert.ok(!conf.modules && !conf.takeTurns && !conf.canInterrupt && !conf.permissionMode, JSON.stringify(conf));
  assert.equal((await api('/api/local-llm/test', 'POST', { baseUrl: url })).ok, true);
  assert.equal((await api('/api/agents')).find((a) => a.id === id).canInterrupt, false, '角色寫 PM 也不能【緊急】插話');

  // 直接對話：system 只有身分與人設；第二輪帶上一輪的對話
  await api('/api/chat/' + id, 'POST', { text: '你好' });
  await idle(id);
  await api('/api/chat/' + id, 'POST', { text: 'ACTION 請排程' });
  await idle(id);
  const req2 = f.seen[f.seen.length - 1];
  assert.equal(req2.auth, 'Bearer k-123');
  assert.match(req2.messages[0].content, /你是「角色A」[\s\S]*PERSONA-MARK/);
  assert.doesNotMatch(req2.messages[0].content, /團隊成員|交接規則|守則|現況/);
  assert.deepEqual(req2.messages.slice(1).map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(req2.messages[2].content, '你好，我是本地模型。');
  const tx = (await texts(id)).join('\n');
  assert.match(tx, /【排程建議】/); // 回覆照樣顯示
  assert.doesNotMatch(tx, /已送出排程建議|Skill 安裝申請/); // 但系統不收
  const timers = await api('/api/timers');
  assert.equal((timers.proposals || []).length, 0);
  assert.equal((await texts('hikari')).length, 0, '回覆裡 @ 了 PM 也不轉交');

  // PM 派工給角色 → 角色的回覆交還 PM
  await api('/api/chat/hikari', 'POST', { text: '開拍' });
  const back = await waitFor(async () => (await texts('hikari')).find((x) => /導演收到台詞：月光下我拔出了劍/.test(x)), 'give back to PM');
  assert.ok(back);
  const toRole = f.seen[f.seen.length - 1];
  assert.match(toRole.messages[toRole.messages.length - 1].content, /導演指示/);

  // 看不到檔案：不收附件
  const up = await fetch(base + '/api/upload?agent=' + id + '&name=a.png', { method: 'POST', headers: { Cookie: cookie }, body: 'x' });
  assert.equal(up.status, 400); assert.match((await up.json()).error, /看不到檔案/);

  // 📚 文件資料夾：命中段落附在人設後面、算進上限、稽核記附了哪幾篇；🧹 每則開新對話只帶最近 3 輪
  await api('/api/docs/form', 'PUT', { name: 'world', form: { path: worldDir, rules: '副檔名: md' } });
  await api('/api/docs/world/rebuild', 'POST');
  const cfgA = (await api('/api/config')).agents.find((a) => a.id === id);
  await assert.rejects(api('/api/agents/' + id, 'PUT', { ...cfgA, personaFile: 'role.txt' }), /完整路徑/, '本地 LLM 的角色設定檔要完整路徑');
  await api('/api/agents/' + id, 'PUT', { ...cfgA, docFolders: ['world'], extraDirs: [{ path: worldDir, mode: 'rw' }], modules: ['fresh', 'todo', 'brief'], personaFile: path.join(worldDir, 'role.txt'), llm: { ...cfgA.llm, refsTokens: 400 } });
  const cfgB = (await api('/api/config')).agents.find((a) => a.id === id);
  assert.deepEqual(cfgB.docFolders, ['world']); assert.equal(cfgB.extraDirs[0].mode, 'ro'); assert.deepEqual(cfgB.modules, ['fresh']); assert.equal(cfgB.llm.refsTokens, 400);
  for (let i = 0; i < 5; i++) { await api('/api/chat/' + id, 'POST', { text: '閒聊 ' + i }); await idle(id); }
  await api('/api/chat/' + id, 'POST', { text: '巴哈姆特 的弱點是什麼' });
  await idle(id);
  const dreq = f.seen[f.seen.length - 1];
  assert.match(dreq.messages[0].content, /PERSONA-MARK[\s\S]*PFILE-MARK[\s\S]*【文件資料夾：world】[\s\S]*巴哈姆特\.md/);
  assert.ok(llm.estTokens(dreq.messages[0].content.split('【文件資料夾：world】')[1]) <= 420, '附加資料不超過上限');
  assert.ok(dreq.messages.length <= 8, '每則開新對話只帶最近 3 輪：' + dreq.messages.length);
  assert.equal(dreq.messages[dreq.messages.length - 1].content, '巴哈姆特 的弱點是什麼', '文件不混進使用者訊息');
  const audit = await waitFor(async () => (await api('/api/audit/' + id)).records.find((x) => x.type === 'docs'), 'docs audit');
  assert.ok(audit.files.some((x) => /巴哈姆特\.md/.test(x)), JSON.stringify(audit)); assert.equal(audit.budget > 0, true);
  assert.match((await texts(id)).join('\n'), /📚 附了 \d+ 篇：.*巴哈姆特\.md/);
  // 上限 0＝不附
  await api('/api/agents/' + id, 'PUT', { ...cfgB, llm: { ...cfgB.llm, refsTokens: 0 } });
  await api('/api/chat/' + id, 'POST', { text: '巴哈姆特 住哪裡' });
  await idle(id);
  assert.doesNotMatch(f.seen[f.seen.length - 1].messages[0].content, /文件資料夾/);
  await api('/api/agents/' + id, 'PUT', { ...cfgB, docFolders: [], extraDirs: [], modules: [], personaFile: '' });

  // 不能當工作流程負責人、不能交辦任務
  const wf = { name: 'x', stages: [{ id: 's1', name: '演出', owner: id, goal: 'g' }] };
  await api('/api/team', 'PUT', { teamId: 'main', workflow: wf }).catch(() => {});
  const team = (await api('/api/config')).teams.find((x) => x.id === 'main');
  assert.notEqual(team.workflow.stages[0].owner, id);
  await api('/api/agents/' + id, 'PUT', { name: '角色A', engine: 'openai', standalone: true, llm: { baseUrl: url } });
  await assert.rejects(api('/api/tasks', 'POST', { goal: '寫劇本', memberId: id }), /本地 LLM/);

  // 連不上：清楚的中文訊息
  await api('/api/agents/' + id, 'PUT', { name: '角色A', engine: 'openai', standalone: true, llm: { baseUrl: 'http://127.0.0.1:' + (await freePort()) + '/v1' } });
  await api('/api/chat/' + id, 'POST', { text: '還在嗎' });
  await idle(id);
  assert.match((await texts(id)).join('\n'), /連不上本地模型伺服器/);
});
