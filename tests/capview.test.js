'use strict';
// 🧰 能力一覽：從設定與程式產生；動作行「告訴它」與「系統收」用同一個判斷；人設與實際的落差標成警告
const test = require('node:test');
const assert = require('node:assert/strict');
const capview = require('../capview');

test('動作行政策：群組那一輪不收排程、獨立成員不收 Skill／守則；待辦看待辦清單能力', () => {
  const asst = { id: 'a', name: '助理', standalone: true };
  const team = { id: 'b', name: 'PM', standalone: false };
  assert.equal(capview.allowAction(asst, 'schedule', { via: 'web' }, {}), true);
  assert.equal(capview.allowAction(asst, 'schedule', { trust: 'group' }, {}), false, 'LINE 群組／同事一對一不收排程');
  assert.equal(capview.allowAction(asst, 'schedule', { line: { group: true } }, {}), false);
  assert.equal(capview.allowAction(asst, 'skill', {}, {}), false, '獨立成員不收 Skill 申請');
  assert.equal(capview.allowAction(team, 'skill', {}, {}), true);
  assert.equal(capview.allowAction(team, 'skill', { trust: 'group' }, {}), false);
  assert.equal(capview.allowAction(asst, 'todo', { trust: 'group' }, { todoKeeper: true }), true);
  assert.equal(capview.allowAction(asst, 'todo', {}, { todoKeeper: false }), false);
});

test('助理的能力清單：資料、動作行、CLI、落差警告', () => {
  const a = { id: 'a', name: '助理', standalone: true, engine: 'codex', model: 'gpt-6-luna', effort: 'low', persona: '你不能讀取或寫入任何檔案。\n【待辦】新增｜事項=…', dataSources: ['儀器', '舊表'], docFolders: ['藥典'] };
  const r = capview.build(a, { todoKeeper: true, caps: { label: '唯讀' }, permission: '沙箱 read-only',
    sources: [{ name: '儀器', exists: true, hasRules: true, own: false, keywords: ['儀器', '校驗'] }, { name: '舊表', exists: true, hasRules: false, own: false }],
    docs: [{ name: '藥典', exists: true, hasRules: true, own: false, keywords: ['USP'], status: { at: 1, files: 86 } }],
    folders: [{ path: '\\\\srv\\藥典', mode: 'ro' }], mcp: { servers: [], note: '' }, skills: { skills: ['hallmark'], note: '' }, line: { group: true, dm: false } });
  assert.equal(r.kind, '獨立成員');
  assert.ok(r.data.some((d) => /待辦清單/.test(d.name) && d.when === '每則都附'));
  assert.ok(r.data.some((d) => d.name === '📊 資料表：儀器' && /儀器、校驗/.test(d.when) && /表格的判讀規則/.test(d.note)));
  assert.ok(r.data.some((d) => d.name === '📚 文件資料夾：藥典' && /已讀 86 個檔案/.test(d.note)));
  const act = (k) => r.actions.find((x) => x.key === k);
  assert.equal(act('todo').runs, '所有對話'); assert.equal(act('todo').told, '人設（手寫）');
  assert.match(act('schedule').runs, /網頁/); assert.equal(act('schedule').told, act('schedule').runs, '告訴它的場合＝系統收的場合');
  assert.equal(act('skill'), undefined, '獨立成員用不到的動作行不列'); assert.equal(act('lessons'), undefined);
  assert.match(r.cli.read, /工作資料夾、\\\\srv\\藥典（唯讀）/);
  assert.ok(r.warnings.some((w) => /人設寫「不能讀檔」，但 Codex 實際讀得到/.test(w)));
  assert.ok(r.warnings.some((w) => /資料表「舊表」沒有判讀規則/.test(w)));
  assert.ok(r.warnings.some((w) => /Codex 不讀 Claude 的 Skill/.test(w)));
  assert.ok(r.channels.some((c) => /LINE 群組/.test(c)));
  // 有待辦清單能力、人設卻沒寫動作行格式 → 警告
  const r2 = capview.build({ ...a, persona: '你是助理' }, { todoKeeper: true, caps: {} });
  assert.ok(r2.warnings.some((w) => /人設沒寫動作行的格式/.test(w)));
  // agy 唯讀＋待辦：本來就不讀檔，不警告
  const r3 = capview.build({ ...a, engine: 'agy' }, { todoKeeper: true, caps: {}, agyReadNoFiles: true });
  assert.ok(!r3.warnings.some((w) => /不能讀檔/.test(w)));
});

test('一輪結束後的規則（turnRules）：群組不轉交、不交還、不收守則／決策；本地 LLM 只交還', () => {
  const { turnRules, allowAction } = require('../capview');
  const pm = { id: 'pm', engine: 'claude' }, local = { id: 'l', engine: 'openai' }, solo = { id: 's', engine: 'claude', standalone: true };
  assert.deepEqual(turnRules(pm, {}), { group: false, relay: true, giveBack: false, lessons: true });
  assert.deepEqual(turnRules(pm, { trust: 'group' }), { group: true, relay: false, giveBack: false, lessons: false });
  assert.deepEqual(turnRules(pm, { line: { group: true } }), { group: true, relay: false, giveBack: false, lessons: false }, '舊的 LINE 群組標記也算');
  assert.equal(turnRules(pm, { taskId: 3 }).relay, false, '任務模式由流程決定交接');
  assert.equal(turnRules(pm, { taskId: 3 }).lessons, false);
  assert.equal(turnRules(solo, {}).lessons, false, '獨立成員不收守則');
  assert.deepEqual(turnRules(local, { from: 'pm' }), { group: false, relay: false, giveBack: true, lessons: false });
  assert.equal(turnRules(local, { from: 'pm', trust: 'group' }).giveBack, false);
  assert.equal(turnRules(local, {}).giveBack, false, '沒有派工者就不交還');
  // 設定檔修改提案：只有照顧別人的成員、只在一般對話
  const mt = { id: 'm', engine: 'claude', maintains: ['bot'] };
  assert.equal(allowAction(mt, 'mdProposal', {}), true);
  assert.equal(allowAction(mt, 'mdProposal', { trust: 'group' }), false);
  assert.equal(allowAction(pm, 'mdProposal', {}), false);
});

test('維運：群組那一輪、沒正常結束的那一輪不收【修改設定檔】', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const maintLib = require('../maint');
  const handlers = [], logs = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-maint-'));
  const m = maintLib.create({ state: {}, saveState() {}, hooks: { on: (e, f) => handlers.push(f) }, broadcast() {}, agentById: () => null, agents: [],
    AGENT_MD_DIR: dir, SOURCE_DIR: dir, readAudit: () => [], loadHistory: () => [], recentFeedback: () => [], parseAgentMd: () => ({}),
    parseSourceProfile: () => ({}), backupFile() {}, logExchange: (a, i, o) => logs.push(o), sourceFile: () => '', afterWrite() {} });
  const agent = { id: 'm', name: '維修', engine: 'claude', maintains: ['bot'] };
  const text = '【修改設定檔】檔案=bot.md｜原因=x\n```\nhi\n```';
  handlers[0]({ agent, trust: 'group', outcome: 'ok', segments: [{ type: 'text', text }] });
  assert.match(logs.pop(), /群組訊息觸發/);
  handlers[0]({ agent, outcome: 'error', segments: [{ type: 'text', text }] });
  assert.match(logs.pop(), /沒有正常結束/);
  assert.equal(m.pending().length, 0);
});
