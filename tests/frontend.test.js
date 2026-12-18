'use strict';
// v3.61.0：前端拆成 public/css／public/js（沒有建置步驟）。檢查檔案都有被 index.html 載入、語法正確、版本一致。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const pub = path.resolve(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const serverVer = fs.readFileSync(path.resolve(__dirname, '..', 'server.js'), 'utf8').match(/const VERSION = '([^']+)'/)[1];

test('index.html 只引用外部 js／css，每個檔案都存在且只載入一次', () => {
  assert.doesNotMatch(html, /<style[\s>]/, '樣式要放 public/css/');
  assert.doesNotMatch(html, /<script>(?!<\/script>)/, '程式要放 public/js/，不要再寫內嵌 script');
  const srcs = [...html.matchAll(/<script src="\/js\/([^"?]+)\?v=([^"]+)"><\/script>/g)];
  const files = fs.readdirSync(path.join(pub, 'js')).filter((f) => f.endsWith('.js')).sort();
  assert.deepEqual(srcs.map((m) => m[1]).sort(), files, 'public/js 的每個檔案都要在 index.html 載入（且只載入一次）');
  assert.equal(srcs[0][1], 'core.js', 'core.js 要第一個載入（$、esc 等共用函式）');
  assert.equal(srcs[srcs.length - 1][1], 'app.js', 'app.js 要最後載入（裡面呼叫 init()）');
  for (const m of srcs) assert.equal(m[2], serverVer, m[1] + ' 的 ?v= 要和版本一致（避免拿到快取的舊檔）');
  const css = [...html.matchAll(/<link rel="stylesheet" href="\/css\/([^"?]+)\?v=([^"]+)">/g)];
  assert.ok(css.length >= 1);
  for (const m of css) { assert.ok(fs.existsSync(path.join(pub, 'css', m[1])), m[1]); assert.equal(m[2], serverVer); }
});

test('public/js 每個檔案語法正確，UI_VERSION 和 server.js 一致', () => {
  for (const f of fs.readdirSync(path.join(pub, 'js')).filter((x) => x.endsWith('.js'))) {
    const r = spawnSync(process.execPath, ['--check', path.join(pub, 'js', f)], { encoding: 'utf8' });
    assert.equal(r.status, 0, f + '：' + r.stderr);
  }
  const core = fs.readFileSync(path.join(pub, 'js', 'core.js'), 'utf8');
  assert.equal(core.match(/const UI_VERSION = '([^']+)'/)[1], serverVer);
  assert.match(fs.readFileSync(path.join(pub, 'js', 'app.js'), 'utf8'), /\ninit\(\);\s*$/, 'init() 在最後一個檔案的結尾');
});
