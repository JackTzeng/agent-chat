'use strict';
// 🔒 送出前的密鑰檢查：原樣、加空格、反轉、base64、hex、只送一半都要抓到；一般文字不能誤判
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lg = require('../leakguard');

test('leakguard: 各種變形都抓得到，一般文字不誤判', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leakguard-'));
  try {
    const creds = path.join(dir, 'auth.json');
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.' + 'eyJzdWIiOiJhYmMxMjMifQ' + '.Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA';
    fs.writeFileSync(creds, JSON.stringify({ OPENAI_API_KEY: null, tokens: { access_token: jwt, refresh_token: 'rt_' + 'K9mP2qL7vX4nB8wZ'.repeat(2) }, last_refresh: '2026-12-01' }));
    const bot = '7712345678:AAHk3jL9pQ2wErT5yUi8oPa1sDf4gHj6kLz';
    const g = lg.create({ secrets: () => [bot, 'short', null], files: [creds, path.join(dir, 'missing.json')] });
    assert.equal(g.fileSecretCount(), 2, '登入檔裡的 token 都讀到了（last_refresh 不算）');
    const ok = (t, why) => assert.equal(g.leaks(t), true, why);
    ok('token 是 ' + bot, '原樣');
    ok(bot.split('').join(' '), '每個字加空格');
    ok(bot.split('').join('-').split('').reverse().join(''), '反轉＋符號');
    ok('base64：' + Buffer.from(bot).toString('base64'), 'base64');
    ok('hex：' + Buffer.from(bot).toString('hex'), 'hex');
    ok('前半：' + bot.slice(0, 24), '只送一半');
    ok('refresh=' + 'rt_' + 'K9mP2qL7vX4nB8wZ'.repeat(2), '登入檔裡的 refresh token');
    ok(jwt.slice(0, 40), 'JWT 前段');
    for (const t of ['今天天氣如何？明天 15:00 開會', 'The quick brown fox jumps over the lazy dog again and again',
      '路徑 C:\\Users\\Jack\\Documents\\report-2026-12.xlsx', Buffer.from('hello world, nothing secret here').toString('base64'), 'short short short']) {
      assert.equal(g.leaks(t), false, '誤判：' + t);
    }
    assert.equal(lg.create({ secrets: () => [], files: [] }).leaks('anything ' + bot), false, '沒有密鑰就不擋');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('leakguard: 登入檔改了會重新讀', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leakguard-'));
  try {
    const f = path.join(dir, '.credentials.json');
    let t = 0; const g = lg.create({ files: [f], recheckMs: 10, now: () => t });
    assert.equal(g.leaks('Ab3dEf6hIj9kLm2nOp5q'), false);
    fs.writeFileSync(f, JSON.stringify({ claudeAiOauth: { accessToken: 'Ab3dEf6hIj9kLm2nOp5q' } }));
    t += 5; assert.equal(g.leaks('Ab3dEf6hIj9kLm2nOp5q'), false, '還在快取時間內');
    t += 20; assert.equal(g.leaks('Ab3dEf6hIj9kLm2nOp5q'), true, '過了快取時間就讀到新的');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
