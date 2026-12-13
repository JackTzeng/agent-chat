'use strict';
// Codex 版本太舊、認不得新模型時（例如 gpt-6.3-astra 要 0.177 以上），錯誤訊息後面附上中文說明：
// Agent Chat 用的是哪一份 codex、版本、怎麼更新
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { copyServer } = require('./_files');
const MOCK_CODEX = `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 0.176.1'); process.exit(0); }
let inp = ''; process.stdin.on('data', (d) => (inp += d)).on('end', () => {
  const o = (x) => console.log(JSON.stringify(x));
  o({ type: 'thread.started', thread_id: 'th' + Date.now() });
  if (inp.includes('OLDMODEL')) {
    console.error('Model metadata for \`gpt-6.3-astra\` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.');
    o({ type: 'error', message: "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." });
    o({ type: 'turn.failed', error: { message: "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." } });
    process.exitCode = 1; return;
  }
  if (inp.includes('WARNONLY')) console.error('Model metadata for \`gpt-6.3-astra\` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.');
  if (inp.includes('NETERR')) { console.error('Model metadata for \`gpt-6.3-astra\` not found. Defaulting to fallback metadata.'); console.error('stream error: connection reset NETX'); process.exitCode = 2; return; }
  if (inp.includes('OTHERERR')) { o({ type: 'turn.failed', error: { message: 'stream disconnected' } }); process.exitCode = 1; return; }
  o({ type: 'item.completed', item: { type: 'agent_message', text: '收到' } });
  o({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } });
});
`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); });
  });
}

test('codex model-not-supported error gets a hint with the codex path and version', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-codexmodel-'));
  copyServer(dir, ['agents.example.json']);
  fs.mkdirSync(path.join(dir, 'public')); fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<h1>test</h1>');
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'codex'), MOCK_CODEX, { mode: 0o755 });
  const codexHome = path.join(dir, 'codexhome'); fs.mkdirSync(codexHome);
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ACCESS_TOKEN: 'codex-model-test-password', TELEGRAM_BOT_TOKEN: '',
      AGENTCHAT_NO_UPDATE_CHECK: '1', CLAUDE_BIN: path.join(dir, 'not-executed-claude'), CODEX_BIN: path.join(bin, 'codex'), CODEX_HOME: codexHome },
  });
  let stderr = ''; proc.stderr.on('data', (s) => { stderr += s; });
  t.after(async () => {
    if (proc.exitCode === null) { proc.kill(); await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
  });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/')).status === 200) break; } catch {} await sleep(50); }
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'codex-model-test-password' }) });
  assert.equal(r.status, 200, stderr);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const api = async (p, method = 'GET', body) => {
    const res = await fetch(base + p, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json(); if (res.status >= 400) throw new Error(p + ' ' + res.status + ' ' + JSON.stringify(j)); return j;
  };
  const idle = async (id) => { for (let i = 0; i < 200; i++) { const a = (await api('/api/agents')).find((x) => x.id === id); if (!a.busy && !a.queued) return a; await sleep(50); } throw new Error('busy ' + stderr); };
  const lastReply = async (id) => { const h = (await api('/api/history/' + id)).history; return h[h.length - 1]; };
  const errText = (m) => (m.segments || []).filter((s) => s.type === 'error').map((s) => s.text).join('\n') || m.text || '';

  await api('/api/chat/kai', 'POST', { text: 'OLDMODEL 你好' });
  await idle('kai');
  const t1 = errText(await lastReply('kai'));
  assert.match(t1, /not supported when using Codex with a ChatGPT account/);
  assert.match(t1, /🔧 Codex 說不認得或不支援/);
  assert.ok(t1.includes(path.join(bin, 'codex')), t1);
  assert.match(t1, /版本 codex-cli 0\.176\.1/);
  assert.match(t1, /npm\.cmd install -g @openai\/codex@latest/);
  assert.equal(t1.split('🔧 Codex 說不認得').length, 2, '只附一次');

  // 別的錯誤不附
  await api('/api/chat/kai', 'POST', { text: 'OTHERERR' });
  await idle('kai');
  const t2 = errText(await lastReply('kai'));
  assert.match(t2, /stream disconnected/);
  assert.doesNotMatch(t2, /🔧 Codex/);

  // 只有警告、這一輪成功：不附說明、不算失敗
  await api('/api/chat/kai', 'POST', { text: 'WARNONLY 你好' });
  await idle('kai');
  const w = await lastReply('kai');
  assert.equal(errText(w).includes('🔧 Codex'), false);
  assert.equal((w.segments || []).some((x) => x.type === 'error'), false, JSON.stringify(w));

  // 別的原因失敗、stderr 也有警告：原本的錯誤（結束碼＋stderr）照樣顯示，再附說明
  await api('/api/chat/kai', 'POST', { text: 'NETERR' });
  await idle('kai');
  const t3 = errText(await lastReply('kai'));
  assert.match(t3, /CLI 結束碼 2[\s\S]*NETX/);
  assert.match(t3, /🔧 Codex 說不認得/);

  // 正常回覆不受影響
  await api('/api/chat/kai', 'POST', { text: '一般的一句' });
  await idle('kai');
  assert.doesNotMatch(errText(await lastReply('kai')), /🔧 Codex/);
});
