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
  assert.ok(!r.warnings.some((w) => /不讀 Claude 的 Skill/.test(w)), 'Codex 的 Skill 是讀自己的 .agents/skills，列出來的就用得到');
  assert.ok(r.channels.some((c) => /LINE 群組/.test(c)));
  // 有待辦清單能力、人設卻沒寫動作行格式 → 警告
  const r2 = capview.build({ ...a, persona: '你是助理' }, { todoKeeper: true, caps: {} });
  assert.ok(r2.warnings.some((w) => /人設沒寫動作行的格式/.test(w)));
  // agy 唯讀＋待辦：本來就不讀檔，不警告
  const r3 = capview.build({ ...a, engine: 'agy' }, { todoKeeper: true, caps: {}, agyReadNoFiles: true });
  assert.ok(!r3.warnings.some((w) => /不能讀檔/.test(w)));
});
