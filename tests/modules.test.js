'use strict';
// 🧩 成員模組（modules.js）：舊旗標遷移、網頁輸入、成員 .md 的「模組:」與舊寫法、範本
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mods = require('../modules');

test('舊旗標 → modules，拿掉舊欄位', () => {
  const a = { name: 'x', brief: true, todoKeeper: false, freshEachTurn: true, skillReviewer: true };
  assert.equal(mods.migrate(a), true);
  assert.deepEqual(a.modules, ['brief', 'fresh', 'skillReview']);
  for (const k of ['brief', 'todoKeeper', 'freshEachTurn', 'skillReviewer']) assert.ok(!(k in a));
  assert.equal(mods.migrate(a), false, '第二次不變');
  const b = { name: 'y', todoKeeper: false }; mods.migrate(b); assert.ok(!('modules' in b));
  assert.equal(mods.has(a, 'fresh'), true); assert.equal(mods.has(a, 'todo'), false); assert.equal(mods.has(null, 'todo'), false);
});

test('網頁輸入：modules 為主，舊旗標加減；不認得的代號丟掉', () => {
  assert.deepEqual(mods.fromInput({ modules: ['todo', 'nope'], brief: true }), ['brief', 'todo']);
  assert.deepEqual(mods.fromInput({ modules: ['todo', 'fresh'], freshEachTurn: false }), ['todo']);
  assert.deepEqual(mods.fromInput({ modules: '待辦清單, 現況摘要' }), ['brief', 'todo']);
  assert.deepEqual(mods.fromInput({}), []);
});

test('成員 .md：「模組:」一行；舊的「待辦清單能力: 是」也認得', () => {
  const yes = (v) => v === '是';
  assert.equal(mods.mdLine({ modules: ['todo', 'fresh'] }), '模組: 待辦清單, 每則開新對話');
  assert.deepEqual(mods.fromMd([['模組', '待辦清單, 每則開新對話']], yes), ['fresh', 'todo']);
  assert.deepEqual(mods.fromMd([['待辦清單能力', '是'], ['現況摘要', '否']], yes), ['todo']);
  assert.deepEqual(mods.fromMd([['模組', '']], yes), []);
  assert.equal(mods.fromMd([], yes), undefined, '沒寫就不動');
});

test('內建範本用 modules:，待辦清單是部門助理專用', () => {
  const dir = path.join(__dirname, '..', 'templates', 'roles');
  const txt = fs.readFileSync(path.join(dir, '22-待辦管家.md'), 'utf8');
  assert.match(txt, /^modules: todo, fresh$/m);
  for (const f of fs.readdirSync(dir)) if (f !== 'README.md') assert.ok(!/^(brief|todoKeeper|freshEachTurn|skillReviewer):/m.test(fs.readFileSync(path.join(dir, f), 'utf8')), f);
  const todo = mods.catalog().find((m) => m.key === 'todo');
  assert.equal(todo.bot, '部門助理專用');
});
