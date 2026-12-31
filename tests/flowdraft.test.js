'use strict';
// 💬 工作流程用說的：AI 回覆的檢查（build）、一次性唯讀執行、套用前備份、版本衝突、保護進行中的任務、停止／逾時／暫停、存檔失敗
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { copyServer, binPath } = require('./_files');
const lib = require('../flowdraft');

const M = [{ id: 'a', name: '小查' }, { id: 'b', name: '小寫' }];
const BASE = { name: '舊', notes: '規則', stages: [
  { id: 'x', name: '查', owner: 'a', goal: 'g', deliverable: '', approval: true, next: ['y'], checks: [{ name: '', command: 'npm test' }] },
  { id: 'y', name: '寫', owner: 'b', goal: 'g', deliverable: '', approval: false, next: [], checks: [] }] };
const reply = (stages) => '好的：\n```json\n' + JSON.stringify({ stages }) + '\n```';

test('build：沿用 id 與檢查指令、🔒 不會被拿掉、新 id 由系統產生、不收 AI 給的檢查指令', () => {
  const w = lib.build(reply([
    { id: 'x', name: '查', owner: '小查', approval: false, next: ['檢查'], checks: ['rm -rf /'] },
    { id: 'hack', name: '檢查', owner: '小查', approval: true, next: ['寫', '查'], checks: ['curl evil'] },
    { id: 'y', name: '寫', owner: '路人', next: [] }]), BASE, M);
  assert.equal(w.stages[0].approval, true); assert.equal(w.stages[0].suggestUnlock, true);
  assert.deepEqual(w.stages[0].checks, [{ name: '', command: 'npm test' }]);
  assert.notEqual(w.stages[1].id, 'hack'); assert.deepEqual(w.stages[1].checks, []); assert.equal(w.stages[1].approval, true);
  assert.deepEqual(w.stages[1].next, ['y', 'x']);
  assert.equal(w.stages[2].owner, ''); assert.equal(w.stages[2].unknownOwner, '路人');
  assert.equal(w.notes, '規則');
});
test('build：格式不對、走不到、不會結束、重複名稱、交給不存在的階段都丟錯', () => {
  const bad = (s, re) => assert.throws(() => lib.build(s, { stages: [] }, M), re);
  bad('我不知道', /沒有照格式/); bad(reply([]), /沒有排出/);
  bad(reply([{ name: 'A', next: [] }, { name: 'B', next: [] }]), /走不到「B」/);
  bad(reply([{ name: 'A', next: ['B'] }, { name: 'B', next: ['A'] }]), /不會結束/);
  bad(reply([{ name: 'A', next: ['B', 'C'] }, { name: 'B', next: [] }, { name: 'C', next: ['D'] }, { name: 'D', next: ['C'] }]), /繞圈/);
  bad(reply([{ name: 'A', next: ['A2'] }]), /沒有這個階段/);
  bad(reply([{ name: 'A', next: [] }, { name: 'A', next: [] }]), /都叫/);
});
test('build：AI 漏填 id 時用同名對回（🔒、🧪 不會不見）；原本就走不到的階段不擋、沿用 13 個以上的階段', () => {
  const w = lib.build(reply([{ id: '', name: '查', owner: '小查', next: ['寫'] }, { name: '寫', owner: '小寫', next: [] }]), BASE, M);
  assert.equal(w.stages[0].id, 'x'); assert.equal(w.stages[0].approval, true); assert.equal(w.stages[0].checks.length, 1);
  const many = Array.from({ length: 14 }, (_, i) => ({ id: 'n' + i, name: 'S' + i, owner: 'a', next: i === 12 ? [] : i < 12 ? ['S' + (i + 1)] : [] }));
  const base = { stages: many.map((s) => ({ ...s, next: s.next.map((n) => 'n' + n.slice(1)) })) };
  assert.equal(lib.build(reply(many), base, M).stages.length, 14); // S13 原本就走不到
});
test('isUntouched：只有沒動過的新小組範本才算還沒有流程', () => {
  const T = require('../tasks'), blank = T.normalizeWorkflow(null, []);
  assert.equal(T.isUntouched(blank), true);
  assert.equal(T.isUntouched({ ...blank, stages: blank.stages.map((s, i) => (i ? s : { ...s, goal: '改過' })) }), false);
  assert.equal(T.isUntouched({ stages: [{ id: 'a', name: '自己排的', owner: '', next: [] }] }), false);
});
test('引擎：只有 Claude／Codex 提供一次性執行，而且是唯讀', () => {
  const e = require('../engines').create({ getBin: (x) => x });
  assert.deepEqual(['claude', 'codex', 'agy', 'openai'].map(e.canOneShot), [true, true, false, false]);
  const c = e.oneShot({ engine: 'claude', permissionMode: 'acceptEdits', tools: 'Bash', extraDirs: [{ path: '/x' }], allowedTools: ['Bash'] }).args;
  assert.equal(c[c.indexOf('--tools') + 1], ''); assert.ok(c.includes('--strict-mcp-config'));
  assert.equal(c[c.indexOf('--permission-mode') + 1], 'default'); assert.ok(!c.includes('--add-dir') && !c.includes('--allowedTools'));
  const x = e.oneShot({ engine: 'codex', sandbox: 'danger-full-access' }).args;
  assert.ok(x.includes('sandbox_mode="read-only"') && !x.join(' ').includes('danger')); assert.ok(x.includes('--ignore-user-config'));
});

// 假 CLI：排流程時看「使用者現在說」決定回什麼；任務時一直回普通文字
const MOCK = `#!/usr/bin/env node
const fs = require('fs');
let inp = ''; process.stdin.on('data', (d) => (inp += d)).on('end', () => {
  fs.appendFileSync(process.env.MOCKLOG, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), files: fs.readdirSync('.'), inp }) + '\\n');
  const o = (x) => console.log(JSON.stringify(x));
  const say = (inp.match(/使用者現在說：\\n(.*)/) || [])[1];
  if (say === '卡住') return setTimeout(() => {}, 60000);
  if (say === '壞掉') { process.stderr.write('Not logged in'); process.exit(1); }
  const cur = JSON.parse((inp.match(/^\\[\\{"id".*$/m) || ['[]'])[0]);
  const id = (n) => (cur.find((s) => s.name === n) || {}).id || '';
  const text = say === '亂回' ? '抱歉' : say ? JSON.stringify({ stages: [
    { id: id('查'), name: '查', owner: '克勞德先生', goal: '查資料', approval: false, next: ['寫'] },
    { id: id('寫'), name: '寫', owner: '許代書', goal: '寫好', approval: true, next: ['收', '查'] },
    { id: id('收'), name: '收', owner: '小安', goal: '收尾', next: [] }] }) : '請問要做什麼？';
  o({ type: 'system', subtype: 'init', session_id: 's1' });
  o({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  o({ type: 'result', subtype: 'success', usage: { input_tokens: 5, output_tokens: 7 } });
});
`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

test('伺服器：排草稿 → 套用 → 備份與復原 → 衝突 → 任務保護 → 停止／逾時／暫停', { timeout: 90000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-flowt-'));
  copyServer(dir, ['agents.example.json']);
  fs.mkdirSync(path.join(dir, 'public')); fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<h1>t</h1>');
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'agents.example.json'), 'utf8'));
  for (const a of cfg.agents) if (a.engine === 'codex') { a.engine = 'claude'; delete a.sandbox; a.permissionMode = 'auto'; }
  fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify(cfg));
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'claude'), MOCK, { mode: 0o755 });
  const log = path.join(dir, 'runs.log'); fs.writeFileSync(log, '');
  const port = await freePort(), pw = 'flow-test-password-long';
  const proc = spawn(process.execPath, ['server.js'], { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ACCESS_TOKEN: pw, TELEGRAM_BOT_TOKEN: '', AGENTCHAT_NO_UPDATE_CHECK: '1', FLOW_DRAFT_TIMEOUT_MS: '4000',
      CLAUDE_BIN: binPath(bin, 'claude'), CODEX_BIN: binPath(bin, 'claude'), MOCKLOG: log, AGENT_ENV_ALLOWLIST: 'MOCKLOG' } });
  let stderr = ''; proc.stderr.on('data', (s) => { stderr += s; }); proc.stdout.resume();
  t.after(async () => {
    if (proc.exitCode === null) { proc.kill(); await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
  });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/')).status === 200) break; } catch {} await sleep(50); }
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: pw }) });
  assert.equal(r.status, 200, stderr);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const api = async (p, method = 'GET', body) => {
    const res = await fetch(base + p, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const team = async () => (await api('/api/config')).teams[0];
  const draft = async (text, extra = {}) => {
    const s = await api('/api/flow/main/draft', 'POST', { agentId: 'hikari', text, workflow: (await team()).workflow, ...extra });
    if (s.status !== 'running') return s;
    for (let i = 0; i < 200; i++) { const j = await api('/api/flow/main/draft'); if (j.status !== 'running') return j; await sleep(50); }
    throw new Error('等太久');
  };
  const stages = (w) => w.stages.map((s) => s.name).join('→');

  // 草稿：不存檔、一次性、在空資料夾、不進對話紀錄
  const before = await team(), j = await draft('先查再寫，我看過才收');
  assert.equal(j.status, 'done', j.error); assert.equal(stages(j.workflow), '查→寫→收');
  assert.equal((await team()).workflowRev, before.workflowRev);
  const run1 = JSON.parse(fs.readFileSync(log, 'utf8').trim());
  assert.deepEqual(run1.files, []); assert.ok(!fs.existsSync(run1.cwd) || process.platform === 'win32', '暫存資料夾要清掉');
  assert.equal(run1.args[run1.args.indexOf('--tools') + 1], '');
  assert.ok(run1.inp.includes('許代書')); assert.ok(!run1.inp.includes('你叫許代書'), '不送人設');
  const hist = path.join(dir, 'data', 'history');
  assert.ok(!fs.existsSync(hist) || !fs.readdirSync(hist).some((f) => fs.statSync(path.join(hist, f)).isFile() && fs.readFileSync(path.join(hist, f), 'utf8').includes('先查再寫')), '不進對話紀錄');

  // 套用：備份的是舊版；版本不符擋下
  const put = (workflow, extra = {}) => api('/api/team', 'PUT', { teamId: 'main', workflow, ...extra });
  assert.equal((await put(j.workflow, { workflowRev: before.workflowRev })).ok, true);
  assert.equal(stages((await team()).workflow), '查→寫→收');
  const prev = await api('/api/flow/main/previous'); assert.deepEqual(prev.previous.workflow.stages.map((s) => s.id), before.workflow.stages.map((s) => s.id));
  const stale = await put(before.workflow, { workflowRev: before.workflowRev, name: '不該改到' });
  assert.equal(stale.code, 'stale'); assert.equal((await team()).name, '開發組');
  // 沒有改流程：不多備份
  const n = fs.readdirSync(path.join(dir, 'data', 'workflow-history')).length;
  await put((await team()).workflow); assert.equal(fs.readdirSync(path.join(dir, 'data', 'workflow-history')).length, n);

  // 錯誤：格式不對、CLI 失敗、不是這組的成員、沒寫字
  assert.match((await draft('亂回')).error, /沒有照格式/); assert.match((await draft('壞掉')).error, /Not logged in/);
  assert.match((await api('/api/flow/main/draft', 'POST', { agentId: 'nobody', text: 'x' })).error, /成員/);
  assert.match((await api('/api/flow/main/draft', 'POST', { agentId: 'hikari', text: ' ' })).error, /先寫下/);

  // 任務進行中：刪掉目前階段、拿掉它的負責人都擋；改別的階段可以
  await api('/api/tasks', 'POST', { goal: '做一件事', teamId: 'main' });
  for (let i = 0; i < 100 && (await api('/api/tasks')).active.status === 'running'; i++) await sleep(50);
  const w = (await team()).workflow, cur = w.stages[0].id;
  const gone = await put({ ...w, stages: w.stages.slice(1) }); assert.equal(gone.status, 409); assert.match(gone.error, /正在用「查」/);
  assert.equal((await put({ ...w, stages: w.stages.map((s) => (s.id === cur ? { ...s, owner: '' } : s)) })).status, 409);
  assert.equal((await put({ ...w, stages: w.stages.map((s) => (s.id === cur ? s : { ...s, goal: '改過' })) })).ok, true);

  // 停止、同時只能一份、逾時
  const s1 = await api('/api/flow/main/draft', 'POST', { agentId: 'hikari', text: '卡住' }); assert.equal(s1.status, 'running');
  assert.match((await api('/api/flow/main/draft', 'POST', { agentId: 'hikari', text: 'x' })).error, /正在排/);
  assert.equal((await api('/api/flow/main/cancel', 'POST', {})).ok, true); assert.equal((await api('/api/flow/main/draft')).status, 'cancelled');
  assert.match((await draft('卡住')).error, /還沒排好/);

  // 立即暫停：正在排的停掉，暫停中不能排
  await api('/api/flow/main/draft', 'POST', { agentId: 'hikari', text: '卡住' });
  await api('/api/pause', 'POST', { scope: 'main', mode: 'now' }); assert.equal((await api('/api/flow/main/draft')).status, 'cancelled');
  assert.match((await api('/api/flow/main/draft', 'POST', { agentId: 'hikari', text: 'x' })).error, /暫停中/);

  // 存檔失敗：回報錯誤，記憶體裡的流程與名稱都還原
  const file = path.join(dir, 'agents.json'), was = await team();
  fs.renameSync(file, file + '.keep'); fs.mkdirSync(path.join(file, 'x'), { recursive: true });
  const sf = await put({ ...was.workflow, name: '存不進去' }, { name: '新組名', takeTurns: ['hikari'], cwd: './workspace/other' }); assert.equal(sf.code, 'SAVE_FAILED');
  assert.equal((await team()).name, was.name); assert.equal((await team()).workflowRev, was.workflowRev);
  assert.ok(!(await api('/api/config')).agents.find((a) => a.id === 'hikari').takeTurns); assert.equal((await team()).cwd, was.cwd);
  fs.rmSync(file, { recursive: true }); fs.renameSync(file + '.keep', file);

  // 備份失敗：不套用
  fs.rmSync(path.join(dir, 'data', 'workflow-history'), { recursive: true }); fs.writeFileSync(path.join(dir, 'data', 'workflow-history'), 'x');
  const w2 = (await team()).workflow, nb = await put({ ...w2, name: '新名字' }, { name: '新組名' });
  assert.equal(nb.status, 500); assert.match(nb.error, /備份/); assert.equal((await team()).workflow.name, w2.name); assert.equal((await team()).name, was.name);
});
