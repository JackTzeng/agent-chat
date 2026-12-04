'use strict';
// 🔒 送出前的密鑰檢查（最後一道防線）：成員可能被檔案、網頁、試算表內容誘導，把讀到的密鑰換個樣子送出去
// （每個字中間加空格、反過來寫、base64、只送一半）。遮蔽（diag.js 的 redact）只認得原樣，這裡把文字「正規化」後再比：
// - 去掉空白與符號（只留英數字）後比對，也比對反轉後的文字
// - 文字裡像 base64／hex 的片段先解碼再比
// - 密鑰任何連續 16 個英數字出現就算（只送一半也擋）
// 密鑰來源：Agent Chat 自己的設定（呼叫端提供）＋這台電腦上 CLI 的登入檔（只讀進記憶體，不寫到任何地方）。
// 偵測到就整則不送：遮掉一部分還是可能洩漏，寧可不送。
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = 16;          // 連續幾個英數字相同就算洩漏
const MIN_SECRET = 12;   // 正規化後太短的密鑰不檢查（避免誤判）
const alnum = (s) => String(s || '').replace(/[^A-Za-z0-9]/g, '');

// CLI 登入檔：Claude Code、Codex、Gemini／agy。只取看起來像 token 的字串值
function credentialFiles(home = os.homedir(), env = process.env) {
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codexDir = env.CODEX_HOME || path.join(home, '.codex');
  return [path.join(claudeDir, '.credentials.json'), path.join(codexDir, 'auth.json'), path.join(home, '.gemini', 'oauth_creds.json')];
}
function tokensIn(obj, out = [], key = '', depth = 0) {
  if (depth > 6 || obj == null) return out;
  if (typeof obj === 'string') { if (/token|secret|key|password|credential/i.test(key) && alnum(obj).length >= MIN_SECRET) out.push(obj); return out; }
  if (typeof obj === 'object') for (const [k, v] of Object.entries(obj)) tokensIn(v, out, /token|secret|key|password|credential/i.test(key) ? key : k, depth + 1);
  return out;
}

function create({ secrets = () => [], files = credentialFiles(), recheckMs = 60000, now = () => Date.now() } = {}) {
  let cache = { at: -Infinity, list: [], sig: '' };
  function fileSecrets() {
    if (now() - cache.at < recheckMs) return cache.list;
    const stats = files.map((f) => { try { const st = fs.statSync(f); return f + ':' + st.mtimeMs + ':' + st.size; } catch { return f + ':-'; } });
    const sig = stats.join('|');
    if (sig !== cache.sig) {
      const list = [];
      for (const f of files) { try { tokensIn(JSON.parse(fs.readFileSync(f, 'utf8')), list); } catch {} }
      cache.list = list; cache.sig = sig;
    }
    cache.at = now();
    return cache.list;
  }
  // 每個密鑰 → 正規化後的檢查片段（長度 WIN、每 8 個字取一段；短的密鑰整段）
  function pieces() {
    const out = [];
    for (const raw of [...(secrets() || []), ...fileSecrets()]) {
      const s = alnum(raw);
      if (s.length < MIN_SECRET) continue;
      if (s.length <= WIN) { out.push(s); continue; }
      for (let i = 0; i + WIN <= s.length; i += 8) out.push(s.slice(i, i + WIN));
      out.push(s.slice(-WIN));
    }
    return [...new Set(out)];
  }
  // 文字的各種「還原」版本
  function variants(text) {
    const t = String(text || '');
    const out = [alnum(t)];
    out.push(out[0].split('').reverse().join(''));
    // base64／base64url／hex 片段（允許中間有空白或換行）
    for (const m of t.matchAll(/[A-Za-z0-9+/=_\-\s]{20,}/g)) {
      const chunk = m[0].replace(/\s+/g, '');
      if (chunk.length < 20) continue;
      try { const b = Buffer.from(chunk.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1'); if (b) out.push(alnum(b)); } catch {}
      if (/^[0-9a-fA-F]+$/.test(chunk) && chunk.length % 2 === 0) { try { out.push(alnum(Buffer.from(chunk, 'hex').toString('latin1'))); } catch {} }
    }
    return out;
  }
  // 回傳 true＝看起來含有密鑰（不回傳是哪一個，避免密鑰出現在紀錄裡）
  function leaks(text) {
    const ps = pieces();
    if (!ps.length) return false;
    for (const v of variants(text)) for (const p of ps) if (v.includes(p)) return true;
    return false;
  }
  return { leaks, fileSecretCount: () => fileSecrets().length };
}

module.exports = { create, credentialFiles, tokensIn, alnum };
