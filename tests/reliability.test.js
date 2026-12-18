'use strict';
// 🛡 v3.57.1 可靠性回歸測試（QA 審查報告 v3.57.0 的 QA-01～09 ＋延伸）
//  - 前置檢查期間改派、刪除、停用排程：舊檢查作廢，不會叫醒成員（Bug 01、02）
//  - 壞掉的 timers.json／tasks.json 不會被空白資料覆蓋（Bug 03）
//  - 排程存檔失敗要回報、記憶體還原（Bug 04）
//  - Telegram／LINE：新訊息排在待補送的後面（Bug 05）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const jsonstore = require('../jsonstore');
const timersLib = require('../timers');
const tasksLib = require('../tasks');
const outboxLib = require('../outbox');
const telegram = require('../telegram');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ac-rel-'));
const agents = { qa: { id: 'qa', name: 'QA-A', cwd: os.tmpdir() }, qb: { id: 'qb', name: 'QA-B', cwd: os.tmpdir() } };

// 前置檢查可以手動放行的排程環境
function timerEnv(dir = tmp(), extra = {}) {
  const sent = [], checks = [], alerts = [];
  const tm = timersLib.create({
    DATA_DIR: dir, agentById: (id) => agents[id] || null,
    dispatch: (agent, text, opts) => { sent.push([agent.id, text, opts]); return 'started'; },
    runCheck: () => new Promise((resolve) => checks.push(resolve)),
    notify: (e) => alerts.push(e),
    ...extra,
  });
  return { tm, sent, checks, alerts, dir };
}
const flush = () => new Promise((r) => setImmediate(r));
const every = { name: '巡檢', agentId: 'qa', prompt: 'OLD', schedule: { kind: 'every', minutes: 30 }, precheck: 'node check.js' };

test('QA-01 前置檢查正常完成：派工一次給原本的成員', async () => {
  const { tm, sent, checks } = timerEnv();
  const t = tm.create(every);
  tm.tick(t.nextRun + 1);
  assert.equal(checks.length, 1);
  checks[0]({ code: 0, out: '有待辦' }); await flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'qa');
  assert.match(sent[0][1], /OLD/);
  assert.ok(sent[0][2].timerRun, '派工帶著這一輪的憑證');
});

test('QA-04 檢查期間改派成員＋改指令：舊檢查作廢，不會由舊成員執行新指令', async () => {
  const { tm, sent, checks } = timerEnv();
  const t = tm.create(every);
  tm.tick(t.nextRun + 1);
  tm.update(t.id, { agentId: 'qb', prompt: 'NEW' });
  checks[0]({ code: 0, out: '有待辦' }); await flush();
  assert.deepEqual(sent, [], '作廢，不派工');
  assert.equal(tm.byId(t.id).agentId, 'qb');
  assert.equal(tm.byId(t.id).active, undefined, '不會卡在進行中');
  assert.ok(tm.snapshot().runs.some((r) => r.status === 'cancelled'));
});

test('QA-02／QA-03 檢查期間刪除或停用：不派工', async () => {
  for (const op of ['remove', 'disable']) {
    const { tm, sent, checks } = timerEnv();
    const t = tm.create(every);
    tm.tick(t.nextRun + 1);
    if (op === 'remove') tm.remove(t.id); else tm.setEnabled(t.id, false);
    checks[0]({ code: 0, out: '有待辦' }); await flush();
    assert.deepEqual(sent, [], op + '：不派工');
  }
});

test('單次排程：觸發後自動關閉，但前置檢查回來照樣派工', async () => {
  const { tm, sent, checks } = timerEnv();
  const t = tm.create({ ...every, schedule: { kind: 'once', at: Date.now() + 60000 } });
  tm.tick(t.nextRun + 1);
  assert.equal(tm.byId(t.id).enabled, false);
  checks[0]({ code: 0, out: '提醒' }); await flush();
  assert.equal(sent.length, 1);
});

test('成員還在做（不是在檢查）時改設定：不會重複觸發，舊一輪的「暫停」不套用', async () => {
  const { tm, sent, checks } = timerEnv();
  const t = tm.create(every);
  tm.tick(t.nextRun + 1);
  checks[0]({ code: 0, out: '有待辦' }); await flush();
  const run = sent[0][2].timerRun;
  tm.update(t.id, { prompt: 'NEW' });
  assert.ok(tm.byId(t.id).active, '還在做，防重複的標記保留');
  assert.equal(tm.runNow(t.id), 'skipped');
  tm.onDone({ timerId: t.id, timerRun: run, agent: agents.qa, segments: [{ type: 'text', text: '【排程暫停】做完了' }] });
  assert.equal(tm.byId(t.id).enabled, true, '你改過設定：舊一輪要求的暫停不套用');
  assert.equal(tm.byId(t.id).active, undefined);
});

test('檢查期間成員被刪除：不派工、記失敗', async () => {
  const gone = { ...agents };
  const { tm, sent, checks } = timerEnv(tmp(), { agentById: (id) => gone[id] || null });
  const t = tm.create(every);
  tm.tick(t.nextRun + 1);
  delete gone.qa;
  checks[0]({ code: 0, out: '有待辦' }); await flush();
  assert.deepEqual(sent, []);
  assert.equal(tm.byId(t.id).last.status, 'failed');
});

test('QA-05 timers.json 壞掉：原檔保留、不覆寫成空白；有 .bak 就還原', () => {
  jsonstore._reset();
  const dir = tmp(), file = path.join(dir, 'timers.json');
  const broken = '{"seq": 42, "timers": [{"id": 4';
  fs.writeFileSync(file, broken);
  timerEnv(dir);
  const kept = fs.readdirSync(dir).filter((f) => f.startsWith('timers.json.corrupt-'));
  assert.equal(kept.length, 1, '壞檔改名保留');
  assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), broken);
  assert.ok(jsonstore.issues().some((i) => i.status === 'empty'), '回報給 server.js（整個專案暫停）');

  jsonstore._reset();
  const dir2 = tmp(), f2 = path.join(dir2, 'timers.json');
  const good = { seq: 7, timers: [{ id: 7, name: '早報', agentId: 'qa', prompt: 'x', schedule: { kind: 'daily', time: '08:00' }, enabled: true }], proposals: [] };
  fs.writeFileSync(f2 + '.bak', JSON.stringify(good));
  fs.writeFileSync(f2, '{"seq":');
  const { tm } = timerEnv(dir2);
  assert.equal(tm.list().length, 1, '用 .bak 還原');
  assert.equal(jsonstore.issues()[0].status, 'restored');
});

test('QA-06 壞檔後新增排程：序號接著以前的編號，不從 1 開始', () => {
  jsonstore._reset();
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'timers.json'), '{"seq": 42, "tim');
  fs.writeFileSync(path.join(dir, 'timer-runs.jsonl'), JSON.stringify({ ts: 1, timerId: 42, status: 'ok' }) + '\n');
  const { tm } = timerEnv(dir);
  assert.equal(tm.create(every).id, 43);
});

test('結構不對（timers 不是陣列）也算壞檔', () => {
  assert.throws(() => timersLib.validateStore({ timers: null, proposals: {} }));
  assert.throws(() => timersLib.validateStore({ timers: [{ name: '沒有 id' }] }));
  assert.deepEqual(timersLib.validateStore({}).timers, []);
});

test('QA-07 tasks.json 壞掉後更新暫停時間：原檔保留、序號不歸零', () => {
  jsonstore._reset();
  const dir = tmp(), file = path.join(dir, 'tasks.json');
  fs.mkdirSync(path.join(dir, 'tasks', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tasks', 'runs', '42.jsonl'), '{}\n');
  fs.writeFileSync(file, '{"v":2,"seq":42,"tasks":[{"id":42,');
  const tasks = tasksLib.create({ DATA_DIR: dir, agentById: () => null, teamById: () => null, broadcast() {}, hooks: { emit() {}, on() {} } });
  tasks.addPausedTime(500);
  const kept = fs.readdirSync(dir).filter((f) => f.startsWith('tasks.json.corrupt-'));
  assert.equal(kept.length, 1);
  assert.match(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), /"seq":42/);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).seq >= 42, '序號從執行紀錄接下去');
});

test('讀不到的檔案（不是不存在）：唯讀，不寫回', () => {
  jsonstore._reset();
  const dir = tmp(), file = path.join(dir, 'x.json');
  fs.mkdirSync(file); // 讀檔會 EISDIR
  const box = jsonstore.open(file, { defaults: { a: 1 } });
  assert.equal(box.status, 'unreadable');
  assert.throws(() => box.save({ a: 2 }), /唯讀/);
});

test('QA-08 排程存檔失敗：回報失敗、記憶體還原、重新啟動後一致', () => {
  jsonstore._reset();
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'timers.json.tmp')); // 暫存檔寫不進去
  const { tm } = timerEnv(dir);
  assert.throws(() => tm.create(every), (e) => e.code === 'SAVE_FAILED');
  assert.equal(tm.list().length, 0, '記憶體沒有留下沒存到的排程');
  assert.equal(timerEnv(dir).tm.list().length, 0);

  // 修改、刪除失敗也還原
  const dir2 = tmp();
  const a = timerEnv(dir2).tm, t = a.create(every);
  fs.mkdirSync(path.join(dir2, 'timers.json.tmp'));
  assert.throws(() => a.update(t.id, { prompt: 'NEW' }), (e) => e.code === 'SAVE_FAILED');
  assert.equal(a.byId(t.id).prompt, 'OLD');
  assert.throws(() => a.remove(t.id), (e) => e.code === 'SAVE_FAILED');
  assert.ok(a.byId(t.id), '刪除沒存到：排程還在');
  assert.throws(() => a.setEnabled(t.id, false), (e) => e.code === 'SAVE_FAILED');
  assert.equal(a.byId(t.id).enabled, true);
});

// ---------- 通知順序 ----------
function outboxEnv() {
  let now = 1_000_000;
  const state = {};
  const ob = outboxLib.create({ state, saveState() {}, now: () => now });
  return { ob, state, advance: (ms) => { now += ms; } };
}

test('QA-09 Telegram：A 送失敗排進補送，之後的 B 排在 A 後面（A、B 依序）', async () => {
  const { ob, advance } = outboxEnv();
  const got = []; let down = true;
  const call = async (method, body) => {
    if (down) { down = false; throw Object.assign(new Error('HTTP 503'), { code: 503 }); }
    got.push(body.text);
  };
  const { say, resend } = telegram._makeSay(call, { outbox: ob }, 'tg:main', 'Telegram');
  ob.register('tg:main', resend);
  await say(1, 'A');
  await say(1, 'B'); // 網路已恢復，但 A 還在排隊 → B 排在後面
  assert.deepEqual(got, []);
  await say(2, 'C'); // 不同收件人互不影響
  assert.deepEqual(got, ['C']);
  advance(31e3); await ob.tick();
  assert.deepEqual(got, ['C', 'A', 'B']);
});

test('排在後面的訊息不會被去重吃掉，也不用等退避時間', async () => {
  const { ob, state } = outboxEnv();
  const got = [];
  ob.register('x', async (t, p) => { got.push(p.text); return { ok: true }; });
  ob.defer({ channel: 'x', target: 'u', payload: { text: '✅ 完成' } });
  ob.defer({ channel: 'x', target: 'u', payload: { text: '✅ 完成' } });
  assert.equal(state.outbox.items.length, 2);
  await ob.tick();
  assert.deepEqual(got, ['✅ 完成', '✅ 完成']);
});

test('同一個對象同時送兩則：第一則失敗排進去，第二則不會插隊', async () => {
  const { ob, advance } = outboxEnv();
  const got = []; let n = 0;
  const call = async (m, body) => { if (n++ === 0) { await new Promise((r) => setTimeout(r, 20)); throw Object.assign(new Error('down'), { code: 502 }); } got.push(body.text); };
  const { say, resend } = telegram._makeSay(call, { outbox: ob }, 'tg:main', 'Telegram');
  ob.register('tg:main', resend);
  await Promise.all([say(1, 'A'), say(1, 'B')]);
  assert.deepEqual(got, []);
  advance(31e3); await ob.tick();
  assert.deepEqual(got, ['A', 'B']);
});

test('還原後還沒變動就重新啟動：資料和備份都還在（不會被當成第一次使用）', () => {
  jsonstore._reset();
  const dir = tmp(), file = path.join(dir, 't.json');
  fs.writeFileSync(file, JSON.stringify({ items: [{ id: 3 }] }));
  jsonstore.open(file, { defaults: { items: [] } }); // 正常讀到 → 留 .bak
  fs.writeFileSync(file, '{"items":[');            // 壞掉
  assert.equal(jsonstore.open(file, { defaults: { items: [] } }).status, 'restored');
  const again = jsonstore.open(file, { defaults: { items: [] } }); // 沒存檔就重新啟動
  assert.equal(again.status, 'ok');
  assert.deepEqual(again.data.items, [{ id: 3 }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file + '.bak', 'utf8')).items, [{ id: 3 }]);
});

test('頻道還沒註冊的待送項目不擋新訊息', async () => {
  const { ob } = outboxEnv();
  ob.add({ channel: 'tg:bot', target: '1', payload: { text: 'old' }, error: 'down' });
  assert.equal(ob.hasPending('tg:bot', '1'), false, 'bot 沒在跑：不算待送');
  ob.register('tg:bot', async () => ({ ok: false, retry: true }));
  assert.equal(ob.hasPending('tg:bot', '1'), true);
  ob.stop();
});

test('修改排程時算指紋出錯：排程原封不動', () => {
  let boom = false;
  const { tm } = timerEnv(tmp(), { pinPrecheck: () => { if (boom) throw new Error('讀不到腳本'); return { hash: 'h', files: [] }; } });
  const t = tm.create(every);
  boom = true;
  assert.throws(() => tm.update(t.id, { prompt: 'NEW' }), /讀不到腳本/);
  assert.equal(tm.byId(t.id).prompt, 'OLD');
  assert.equal(tm.byId(t.id).rev, 1);
});
