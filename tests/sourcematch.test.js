// 唯讀資料表一般查詢（沒有「整理」行）：中文名稱也挑得到相關的列、照「列出」放欄位、對不到時明白說
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const todo = require(path.join(__dirname, '..', 'todo.js'));

const H = ['料號', '品名', '供應商', '單位', '備註'];
const sup = ['歐美嘉股份有限公司', '騰達行', '大同電子有限公司', '永豐化工有限公司'];
const R = [];
for (let i = 0; i < 388; i++) R.push(['M-' + String(i).padStart(4, '0'), '物料品項' + i, sup[i % 4] === '騰達行' && i > 20 ? '大同電子有限公司' : sup[i % 4], 'kg', '']);
const src = { name: '物料', headers: H, rows: R };
const prof = todo.parseSourceSections('## 資料表：物料\n列出: 料號, 品名, 供應商\n附上時機: 物料, 料號').rules.get('物料');

test('中文名稱是格子的一部分也挑得到（歐美嘉 → 歐美嘉股份有限公司）', () => {
  const out = todo.sourceSummary(src, '幫我查 歐美嘉的物料', Date.now(), todo.mergeProfile({}, prof));
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.ok(/跟這則訊息相關的列（系統從 388 筆裡挑出 97 筆，只附前 40 筆/.test(out), out.slice(0, 400));
  assert.strictEqual(lines.length, 40);
  assert.ok(lines.every((l) => l.includes('歐美嘉股份有限公司')));
  assert.ok(!out.includes('單位='), '照「列出」只放料號、品名、供應商');
});

test('整格等於名稱也挑得到（騰達行）；常見片段（有限公司）不會把別家帶進來', () => {
  const out = todo.sourceSummary(src, '幫我查 騰達行的物料', Date.now(), todo.mergeProfile({}, prof));
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.ok(lines.length > 0 && lines.every((l) => l.includes('騰達行')), out.slice(0, 400));
  const o2 = todo.sourceSummary(src, '有限公司的物料', Date.now(), todo.mergeProfile({}, prof));
  assert.ok(o2.includes('找不到這則訊息提到的名稱或編號'), '出現在太多列的片段不算');
});

test('英數編號照舊挑得到；表名與欄位名不算', () => {
  const out = todo.sourceSummary(src, 'M-0123 的品名？', Date.now(), todo.mergeProfile({}, prof));
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.strictEqual(lines.length, 1); assert.ok(lines[0].includes('M-0123'));
  assert.ok(todo.sourceSummary(src, '物料有哪些供應商', Date.now(), todo.mergeProfile({}, prof)).includes('沒有附任何一列'));
});

test('60 筆以內照舊全部附上；沒寫「列出」放全部欄位', () => {
  const out = todo.sourceSummary({ name: '小表', headers: H, rows: R.slice(0, 10) }, '隨便問', Date.now());
  assert.ok(out.includes('全部資料：') && out.includes('單位=kg'));
});
