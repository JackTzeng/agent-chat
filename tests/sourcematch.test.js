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

// 「查詢物料 A & CART」：查詢用語、附上時機的字、列出的欄名都不是條件；& 分開的條件一定算數（再常見也不略過）
const H3 = ['品號', '品名', '供應商', 'CART用途', '備註'];
const R3 = [];
for (let i = 0; i < 388; i++) {
  const sup = i % 3 === 0 ? '騰達行' : i % 3 === 1 ? '歐美嘉股份有限公司' : '騰達行、永豐化工';
  R3.push(['' + (20000 + i), '零件' + i, sup, i % 10 < 7 ? 'CART' : '一般', i === 5 ? '舊料號 20217 已停用' : '']);
}
const want3 = R3.filter((r) => r[2].includes('騰達行') && r[3] === 'CART');
const prof3 = todo.mergeProfile({}, todo.parseSourceSections('## 資料表：物料\n列出: 料號 = A, 品名 = B, 供應商 = C, 用途 = D\n附上時機: 物料, 料號, 貨號').rules.get('物料'));

test('「查詢物料 騰達行 & CART」：只用騰達行、CART 兩個條件，CART 很常見也照算', () => {
  const out = todo.sourceSummary({ name: '物料', headers: H3, rows: R3 }, '查詢物料 騰達行 & CART', Date.now(), prof3);
  assert.ok(want3.length > 40 && R3.filter((r) => r[3] === 'CART').length > R3.length / 2, '測試資料：CART 超過一半、同時符合的超過 40 筆');
  assert.ok(out.includes('同時符合 2 個條件（「騰達行」' + R3.filter((r) => r[2].includes('騰達行')).length + ' 筆、「cart」'), out.slice(0, 700));
  assert.ok(out.includes('的共 ' + want3.length + ' 筆'));
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.ok(lines.length === 40 && lines.every((l) => l.includes('騰達行') && l.includes('用途=CART')));
  assert.ok(!/「查詢」|「物料」|「料號」/.test(out), '查詢用語、附上時機、列出的欄名不當條件');
});

test('& 分開的條件在表裡找不到：照實 0 筆，不退回任一條件', () => {
  const out = todo.sourceSummary({ name: '物料', headers: H3, rows: R3 }, '騰達行 & 不存在的廠商XYZ', Date.now(), prof3);
  assert.ok(out.includes('同時符合全部條件的是 0 筆') && !out.split('\n').some((l) => l.startsWith('- ')), out.slice(0, 700));
  const o2 = todo.sourceSummary({ name: '物料', headers: H3, rows: R3 }, '20217 料號', Date.now(), prof3);
  assert.ok(/符合「20217」的共 2 筆/.test(o2) && !o2.includes('「料號」'), o2.slice(0, 700)); // 品號 20217＋備註寫了 20217 的那列
});

test('沒用 & 時，太常見的詞不當條件，並告訴模型可以用 & 指定', () => {
  const out = todo.sourceSummary({ name: '物料', headers: H3, rows: R3 }, '騰達行 cart', Date.now(), prof3);
  assert.ok(/「cart」.*在表裡出現在超過一半的列/.test(out) && out.includes('用「&」分開寫條件'), out.slice(0, 700));
});

test('每張表可以設定最多附幾列（表單欄位＝設定檔「最多列數:」），上限 1000', () => {
  const md = todo.renderSourceMd({ url: 'https://docs.google.com/spreadsheets/d/abc/edit', tabs: [], headerRow: 1, maxRows: 500, rules: '列出: 料號 = A, 品名 = B, 供應商 = C, 用途 = D\n附上時機: 物料' });
  assert.match(md, /^最多列數: 500$/m);
  const p = todo.parseSourceProfile(md);
  assert.strictEqual(p.maxRows, 500); assert.strictEqual(todo.formFromProfile(p).maxRows, 500);
  const out = todo.sourceSummary({ name: '物料', headers: H3, rows: R3 }, '騰達行 & CART', Date.now(), todo.mergeProfile(p, null));
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.strictEqual(lines.length, want3.length, '設 500 列：同時符合的全部附上'); assert.ok(out.includes('全部附在下面'));
  assert.strictEqual(todo.parseSourceProfile(md.replace('最多列數: 500', '最多列數: 99999')).maxRows, 1000);
  const own = todo.parseSourceSections('## 資料表：物料\n最多列數: 10').rules.get('物料');
  const o2 = todo.sourceSummary({ name: '物料', headers: H3, rows: R3 }, '騰達行 & CART', Date.now(), todo.mergeProfile(p, own));
  assert.strictEqual(o2.split('\n').filter((l) => l.startsWith('- ')).length, 10, '成員人設的段落可以覆蓋');
});

test('貼過來的「&amp;」還原成 &，不會多出「amp」這個條件', () => {
  const rows = R3.map((r, i) => (i % 25 === 0 ? [r[0], r[1], r[2], r[3], 'Clamp 夾具'] : r));
  const out = todo.sourceSummary({ name: '物料', headers: H3, rows }, '物料 騰達行 &amp; CART', Date.now(), prof3);
  assert.ok(out.includes('同時符合 2 個條件') && !out.includes('「amp」') && out.includes('的共 ' + rows.filter((r) => r[2].includes('騰達行') && r[3] === 'CART').length + ' 筆'), out.slice(0, 700));
});

test('英數字詞要整個字相符：CART 不會對到 McCarthy、Cartridge；條件在不同欄、排在第 40 列之後也全部查得到', () => {
  const H4 = ['F', '用途', '品名', '供應商', '製造廠廠址'];
  const R4 = [];
  for (let i = 0; i < 389; i++) R4.push(['' + (20000 + i), i >= 200 && i % 7 === 0 ? 'CART' : 'QC共料', i % 4 === 0 ? 'Cartridge 濾心' : '試劑', i % 2 === 0 ? '騰達行股份有限公司' : '岑祥股份有限公司', i % 3 === 0 ? '155 North McCarthy Boulevard' : 'Taipei']);
  const want = R4.filter((r) => r[1] === 'CART' && r[3].includes('騰達行'));
  const out = todo.sourceSummary({ name: '物料', headers: H4, rows: R4 }, '物料 騰達行 & CART', Date.now(), todo.mergeProfile({}, todo.parseSourceSections('## 資料表：物料\n列出: 料號 = A, 用途 = B, 供應商 = D\n附上時機: 物料').rules.get('物料')));
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.ok(want.length > 0 && R4.indexOf(want[0]) > 40);
  assert.ok(out.includes('「cart」' + R4.filter((r) => r[1] === 'CART').length + ' 筆') && out.includes('的共 ' + want.length + ' 筆'), out.slice(0, 700));
  assert.deepStrictEqual(lines.map((l) => /料號=(\d+)/.exec(l)[1]), want.map((r) => r[0]));
});
