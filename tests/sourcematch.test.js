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
  assert.ok(/系統從全部 388 筆裡篩出符合「歐美嘉」的共 97 筆，下面只附前 40 筆（其餘 57 筆沒附/.test(out), out.slice(0, 600));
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

test('第 6 張以後的資料表也會讀（之前只看前 5 張，第 6 張「物料」整個被略過）', async () => {
  const realFetch = global.fetch;
  global.fetch = async (url, o) => {
    const b = JSON.parse(o.body);
    const data = b.name === '物料' ? { headers: H, rows: R } : { headers: ['欄'], rows: [['x']] };
    return { status: 200, text: async () => JSON.stringify({ ok: true, name: b.name, sheet: '工作表1', ...data }) };
  };
  try {
    const book = todo.create({ config: { todo: { url: 'https://script.google.com/macros/s/abc/exec', key: 'k' } }, saveConfig() {} });
    const agent = { id: 'a1', persona: '## 資料表：物料\n列出: 料號, 品名, 供應商\n附上時機: 物料', dataSources: ['儀器', '未結案', 'EM', 'PM', '班表', '物料'] };
    for (const n of agent.dataSources.slice(0, 5)) agent.persona += '\n## 資料表：' + n + '\n附上時機: 不會對到';
    const out = await book.sourcesContext(agent, '幫我查 歐美嘉的物料');
    assert.match(out, /【唯讀資料表：物料/);
    assert.match(out, /歐美嘉股份有限公司/);
    assert.ok(todo.MAX_SOURCES >= 10);
  } finally { global.fetch = realFetch; }
});

// 兩個條件要同時符合（AND）：符合任一條件的列很多、排在前面；同時符合的大多排在第 40 列之後
const H2 = ['料號', '品名', '供應商', '用途'];
const R2 = [];
for (let i = 0; i < 400; i++) {
  const supA = i % 2 === 0, cart = i >= 100 ? i % 3 === 0 : i % 5 === 0;
  R2.push(['P' + (20000 + i), '零件' + i, supA ? '甲乙丙貿易行' : '丁戊己公司', cart ? 'Line A\nCART 清洗用' : '一般']);
}
const both = R2.filter((r) => r[2] === '甲乙丙貿易行' && /cart/i.test(r[3]));
const src2 = { name: '零件表', headers: H2, rows: R2 };

test('多個條件：全部都符合才算（AND），篩完才套上限、附總筆數', () => {
  const out = todo.sourceSummary(src2, '幫我查 甲乙丙貿易行 & cart 的料號', Date.now());
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.ok(both.length > 40 && R2.indexOf(both[39]) > 40, '測試資料：同時符合的超過 40 筆，而且大多在第 40 列之後');
  assert.ok(out.includes('同時符合 2 個條件') && out.includes('的共 ' + both.length + ' 筆'), out.slice(0, 600));
  assert.strictEqual(lines.length, 40);
  assert.ok(lines.every((l) => l.includes('甲乙丙貿易行') && /CART/.test(l)), '每一列兩個條件都符合（不分大小寫、多行格子也比對）');
});

test('符合的列排在第 40 列之後也查得到', () => {
  const tail = R2.slice(350).filter((r) => r[2] === '甲乙丙貿易行' && /cart/i.test(r[3]));
  const few = { name: '零件表', headers: H2, rows: R2.map((r, i) => (i < 350 && r[2] === '甲乙丙貿易行' && /cart/i.test(r[3]) ? [r[0], r[1], r[2], '一般'] : r)) };
  const out = todo.sourceSummary(few, '甲乙丙貿易行 CART', Date.now());
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.ok(tail.length > 0 && lines.length === tail.length, out.slice(0, 600));
  assert.ok(lines.includes('- 料號=' + tail[0][0] + '｜品名=' + tail[0][1] + '｜供應商=甲乙丙貿易行｜用途=Line A CART 清洗用'), lines[0]);
  assert.ok(out.includes('全部附在下面'));
});

test('多個條件都有、但沒有同時符合的列：說 0 筆並列出各條件筆數', () => {
  const out = todo.sourceSummary(src2, '丁戊己公司 P20000', Date.now());
  assert.ok(out.includes('同時符合全部條件的是 0 筆') && /「丁戊己公司」200 筆/.test(out) && /「p20000」1 筆/.test(out), out.slice(0, 600));
});
