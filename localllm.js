'use strict';
// 🖥 本地 LLM（OpenAI 相容 API，例如 llama.cpp 的 llama-server）：純文字對話引擎
// - 只做文字對話：不讀寫檔、不執行指令、不呼叫工具；系統也不收它寫的任何動作行（capview.actionPolicy）
// - 每一輪自己組 messages（system＝身分＋人設，後面接同一個對話範圍的最近對話），依 contextLimit 從最舊的開始裁
// - SSE 串流（choices[0].delta.content），邊收邊顯示；同一個伺服器位址一次只送一個請求（llama-server 預設只有一個 slot），其餘排隊
// - 對外的樣子跟 CLI 子程式一樣（stdout 一行一個 JSON、close 事件），server.js 的一輪收尾流程不用另外寫一套
const http = require('http');
const https = require('https');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');

const ENGINE = 'openai';
// refsTokens：附加資料（文件資料夾、資料表）最多佔幾 token
const DEFAULTS = { baseUrl: 'http://127.0.0.1:8080/v1', temperature: 0.8, top_p: 0.9, repeat_penalty: 1.1, max_tokens: 300, timeoutSec: 300, contextLimit: 8192, refsTokens: 1500 };
const RANGE = { temperature: [0, 2], top_p: [0, 1], repeat_penalty: [0.5, 2], max_tokens: [16, 8192], timeoutSec: [10, 3600], contextLimit: [1024, 1048576], refsTokens: [0, 100000] };
const RECENT_KEEP = 6; // 附加資料不能擠掉的最近對話（3 來 3 往）
const SAFETY = 500; // 估算 token 的安全邊際
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1'];

// 允許的主機：這台電腦，加上 local-settings.txt 的 LOCAL_LLM_HOSTS（逗號分隔，例如 192.168.1.20）
const allowedHosts = (env = process.env) => [...LOCAL_HOSTS, ...String(env.LOCAL_LLM_HOSTS || '').split(/[,，\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)];
function checkBaseUrl(raw, env = process.env) {
  const s = String(raw || '').trim() || DEFAULTS.baseUrl;
  let u; try { u = new URL(s); } catch { throw new Error('本地 LLM 伺服器位址格式不對，例如 ' + DEFAULTS.baseUrl); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('本地 LLM 伺服器位址要用 http:// 或 https:// 開頭');
  if (u.username || u.password || u.search || u.hash) throw new Error('本地 LLM 伺服器位址不能含帳號密碼或 ? # 參數');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!allowedHosts(env).includes(host)) throw new Error('本地 LLM 伺服器只能在這台電腦（127.0.0.1／localhost）；區網的位址「' + host + '」要先寫進 local-settings.txt 的 LOCAL_LLM_HOSTS，再按「🔄 只重新啟動」');
  return u.origin + u.pathname.replace(/\/+$/, '');
}
const num = (v, k) => { const n = Number(v); if (v === '' || v == null || !Number.isFinite(n)) return DEFAULTS[k]; const [lo, hi] = RANGE[k]; return Math.min(hi, Math.max(lo, n)); };
// 成員設定裡的 llm 欄位：檢查並補上預設值
function clean(input = {}, env = process.env) {
  const o = { baseUrl: checkBaseUrl(input.baseUrl, env) };
  for (const k of Object.keys(RANGE)) o[k] = num(input[k], k);
  o.max_tokens = Math.round(o.max_tokens); o.timeoutSec = Math.round(o.timeoutSec); o.contextLimit = Math.round(o.contextLimit); o.refsTokens = Math.round(o.refsTokens);
  if (o.max_tokens + SAFETY + 200 > o.contextLimit) throw new Error('回覆長度上限（max_tokens）太大：context 上限 ' + o.contextLimit + ' 至少要比它多 ' + (SAFETY + 200));
  return o;
}
const settings = (agent) => ({ ...DEFAULTS, ...((agent && agent.llm) || {}) });
const isLocal = (agent) => !!agent && agent.engine === ENGINE;

// 粗估 token：中日韓文字 1 字約 1～1.5 token（保守用 1.5），其他字元約 0.3
function estTokens(s) {
  let n = 0;
  for (const ch of String(s || '')) n += ch.codePointAt(0) >= 0x2e80 ? 1.5 : 0.3;
  return Math.ceil(n);
}

// 組 messages：system、最近的對話（user／assistant 交替）、這一則。超過 context 從最舊的對話開始裁。
// history：[{ role: 'user'|'assistant', content }]，由舊到新
// refs：系統附的參考資料（文件資料夾、資料表），接在人設後面；已經用 refsBudget() 控制過長度
function buildMessages({ system, refs = '', history = [], user, llm }) {
  if (refs) { // 附加資料不能擠掉最近的對話：附了之後留下的對話比不附少（且少於 RECENT_KEEP 則）就不附
    const base = buildMessages({ system, history, user, llm });
    let withRefs = null;
    try { withRefs = buildMessages0({ system, refs, history, user, llm }); } catch {}
    const kept = (r) => r.messages.length - 1 - (r.messages[0].role === 'system' ? 1 : 0);
    if (!withRefs || kept(withRefs) < Math.min(kept(base), RECENT_KEEP)) return { ...base, refsDropped: true };
    return withRefs;
  }
  return buildMessages0({ system, history, user, llm });
}
function buildMessages0({ system, refs = '', history = [], user, llm }) {
  const L = { ...DEFAULTS, ...(llm || {}) };
  const budget = L.contextLimit - L.max_tokens - SAFETY;
  const cost = (m) => estTokens(m.content) + 4;
  const sys = { role: 'system', content: [String(system || '').trim(), String(refs || '').trim()].filter(Boolean).join('\n\n') };
  if (refs && cost(sys) + estTokens(user) + 4 > budget) throw new Error('refs too long'); // 保險：附加資料放不下就不附（由 buildMessages 改成不附）
  const cur = { role: 'user', content: String(user || '').trim() };
  let used = (sys.content ? cost(sys) : 0) + cost(cur);
  if (used > budget) {
    const e = new Error('人設加上這則訊息大約 ' + used + ' token，已經超過可用的 ' + budget + ' token（context 上限 ' + L.contextLimit + ' − 回覆 ' + L.max_tokens + ' − 安全邊際 ' + SAFETY + '）。請縮短人設或訊息，或在成員設定調高 context 上限。');
    e.code = 'TOO_LONG'; throw e;
  }
  // 同一個角色連續兩則（例如上一輪出錯沒有回覆）合併成一則，chat template 才會是交替的
  const hist = [];
  for (const m of history) {
    const content = String(m.content || '').trim();
    if (!content || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const last = hist[hist.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + content; else hist.push({ role: m.role, content });
  }
  // 上一則沒有回覆（被插話、緊急打斷、出錯）：併進這一則，模型才知道原本在問什麼
  // （專案暫停後重新送的是同一句：不重複）
  if (hist.length && hist[hist.length - 1].role === 'user') {
    const prev = hist.pop();
    if (prev.content !== cur.content) {
      const merged = { role: 'user', content: prev.content + '\n\n' + cur.content }, u2 = (sys.content ? cost(sys) : 0) + cost(merged);
      if (u2 <= budget) { cur.content = merged.content; used = u2; }
    }
  }
  const keep = [];
  for (let i = hist.length - 1; i >= 0; i--) {
    const c = cost(hist[i]);
    if (used + c > budget) break;
    used += c; keep.unshift(hist[i]);
  }
  while (keep.length && keep[0].role !== 'user') { used -= cost(keep[0]); keep.shift(); } // 一定從 user 開始
  return { messages: [...(sys.content ? [sys] : []), ...keep, cur], dropped: hist.length - keep.length, tokens: used, budget };
}

// 附加資料能用幾 token：不超過 refsTokens，也要留下人設、這一則、最近 3 輪對話的空間（附加資料不能擠掉最近的對話）
function refsBudget({ system, history = [], user, llm }) {
  const L = { ...DEFAULTS, ...(llm || {}) };
  const budget = L.contextLimit - L.max_tokens - SAFETY;
  const cost = (s) => estTokens(s) + 4;
  const recent = history.filter((m) => String(m.content || '').trim()).slice(-RECENT_KEEP).reduce((a, m) => a + cost(m.content), 0);
  return Math.max(0, Math.min(L.refsTokens, budget - cost(system) - cost(user) - recent - 8));
}

// ---------- 同一個伺服器一次只送一個請求 ----------
const lanes = new Map();
function acquire(key) {
  let L = lanes.get(key); if (!L) lanes.set(key, (L = { busy: false, wait: [] }));
  const t = { started: false, done: false };
  t.ready = new Promise((res) => { t.go = res; });
  t.position = () => L.wait.indexOf(t) + 1;
  t.release = () => {
    if (t.done) return; t.done = true;
    const i = L.wait.indexOf(t);
    if (i >= 0) { L.wait.splice(i, 1); return; }
    if (t.started) { L.busy = false; const n = L.wait.shift(); if (n) { L.busy = true; n.started = true; n.go(); } }
  };
  if (!L.busy) { L.busy = true; t.started = true; t.go(); } else L.wait.push(t);
  return t;
}
// 同一台伺服器不同寫法（localhost／127.0.0.1／::1）排同一個隊
const laneKey = (base) => { const u = new URL(base); const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase(); return u.protocol + '//' + (LOCAL_HOSTS.includes(h) ? '127.0.0.1' : h) + ':' + (u.port || (u.protocol === 'https:' ? 443 : 80)); };
const laneInfo = (key) => { const L = lanes.get(key); return L ? { busy: L.busy, waiting: L.wait.length } : { busy: false, waiting: 0 }; };

// ---------- HTTP ----------
function request(url, { method = 'GET', headers = {}, body = null } = {}) {
  const u = new URL(url), lib = u.protocol === 'https:' ? https : http;
  // 本機服務不走 proxy：直接用 http 模組（不看 HTTP_PROXY），也拿得到 ECONNREFUSED 這種錯誤代碼
  return lib.request(u, { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) }, agent: false });
}
const rootOf = (base) => base.replace(/\/v1$/i, '');
function friendlyError(err, base, secs) {
  const code = err && err.code;
  if (code === 'ECONNREFUSED') return '🔌 連不上本地模型伺服器（' + base + '）：llama-server 沒有啟動，或埠號不對。請先啟動它，可以在 PowerShell 執行 curl.exe ' + rootOf(base) + '/health 確認。';
  if (code === 'TIMEOUT') return '⏱ 等了 ' + secs + ' 秒，本地模型都沒有新的輸出，這一輪先停下。用 CPU 讀很長的對話會比較久：可以在成員設定把「逾時」調長，或把 context 上限調低。';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '🔌 找不到本地模型伺服器的主機名稱（' + base + '），請檢查位址';
  if (code === 'ECONNRESET' || code === 'EPIPE') return '🔌 本地模型伺服器中途斷線（' + base + '）：可能當掉或被關掉了，請看 llama-server 的視窗有沒有錯誤';
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return '🔌 連不到 ' + base + '（網路不通）';
  return '🔌 本地模型連線失敗：' + ((err && err.message) || String(err));
}
function httpError(status, text, L) {
  let msg = String(text || '').trim();
  try { const j = JSON.parse(msg); msg = (j.error && (j.error.message || j.error)) || j.message || msg; } catch {}
  msg = String(typeof msg === 'string' ? msg : JSON.stringify(msg)).slice(0, 300);
  if (/context|n_ctx|too long|exceed|maximum.*token|tokens? .*limit/i.test(msg) && status >= 400 && status < 500)
    return '📏 對話超過模型的 context 上限（伺服器回 ' + status + '：' + msg + '）。請在成員設定把「context 上限」調成跟 llama-server 的 -c 一樣，或調低回覆長度。';
  if (status === 401 || status === 403) return '🔑 本地模型伺服器拒絕（' + status + '）：如果 llama-server 有設 --api-key，請把同一個值寫進 local-settings.txt 的 LOCAL_LLM_KEY。';
  if (status === 503) return '⏳ 本地模型伺服器還在載入模型（503）：等它載完再試一次。';
  return '本地模型伺服器回應錯誤 ' + status + (msg ? '：' + msg : '');
}

// 一輪對話：回傳一個長得像子程式的物件（stdout 一行一個 JSON 事件、close(code)、kill()）
// 事件：{ t: 'wait', n } 排隊中、{ t: 'delta', text } 片段、{ t: 'text', text } 完整回覆、{ t: 'error', text }、{ t: 'done', meta, stats, ctx }
// prepare：非同步組請求（例如先查文件資料夾）→ { messages, dropped, tokens, notes } 或丟錯；在排隊之前做，不佔伺服器
function start({ agent, messages, info = {}, env = process.env, error = '', prepare = null }) {
  const p = new EventEmitter();
  p.virtual = true; p.pid = undefined; p.exitCode = null;
  p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.stdin = new PassThrough();
  p.stdin.resume();
  const L = settings(agent), out = (o) => p.stdout.write(JSON.stringify(o) + '\n');
  let req = null, timer = null, closed = false, stopped = false, ticket = null, text = '';
  const t0 = Date.now();
  const close = (code) => {
    if (closed) return; closed = true;
    clearTimeout(timer); if (ticket) ticket.release();
    p.exitCode = code;
    p.stdout.end(); p.stderr.end();
    const fire = () => setImmediate(() => { p.emit('exit', code); p.emit('close', code); });
    if (p.stdout.readableEnded || p.stdout.listenerCount('data') === 0) fire(); else p.stdout.once('end', fire);
  };
  const fail = (msg) => { if (closed) return; if (text) out({ t: 'text', text }); out({ t: 'error', text: msg }); close(1); };
  p.kill = () => { if (closed) return true; stopped = true; try { if (req) req.destroy(); } catch {} close(143); return true; };

  if (error) { setImmediate(() => fail(error)); return p; } // 組不出請求（例如人設＋訊息就超過上限）：一樣走一輪的收尾，顯示原因
  let base;
  try { base = checkBaseUrl(L.baseUrl, env); } catch (e) { setImmediate(() => fail('⛔ ' + e.message)); return p; }
  const queue = () => {
    if (closed) return;
    ticket = acquire(laneKey(base));
    if (!ticket.started) out({ t: 'wait', n: ticket.position() }); // 同步寫：一定排在 'go' 前面
    ticket.ready.then(send);
  };
  if (prepare) {
    setImmediate(async () => {
      let r; try { r = await prepare(); } catch (e) { return fail('📏 ' + e.message); }
      if (closed) return;
      messages = r.messages; info = { ...info, dropped: r.dropped, tokens: r.tokens };
      for (const n of r.notes || []) out({ t: 'note', text: n });
      queue();
    });
  } else queue();
  return p;
  function send() {
    if (closed) return;
    out({ t: 'go' });
    const body = JSON.stringify({ model: agent.model || 'local', messages, stream: true, temperature: L.temperature, top_p: L.top_p, repeat_penalty: L.repeat_penalty, max_tokens: L.max_tokens });
    const secs = L.timeoutSec;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { try { req.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })); } catch {} }, secs * 1000); };
    req = request(base + '/chat/completions', { method: 'POST', body, headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + (env.LOCAL_LLM_KEY || 'local') } });
    arm();
    req.on('error', (err) => { if (!stopped) fail(friendlyError(err, base, secs)); });
    req.on('response', (res) => {
      arm();
      res.setEncoding('utf8');
      if (res.statusCode !== 200) {
        let t = ''; res.on('data', (c) => { if (t.length < 4000) t += c; });
        res.on('end', () => fail(httpError(res.statusCode, t, L)));
        res.on('error', (err) => { if (!stopped) fail(friendlyError(err, base, secs)); });
        return;
      }
      const sse = /event-stream/i.test(res.headers['content-type'] || '');
      let buf = '', finish = '', usage = null, timings = null, model = '', ended = false, whole = '';
      const take = (j) => {
        if (!j || typeof j !== 'object') return;
        if (j.error) { ended = true; fail(httpError(400, JSON.stringify(j), L)); return; }
        if (j.model) model = j.model;
        if (j.usage) usage = j.usage;
        if (j.timings) timings = j.timings;
        const c = (j.choices || [])[0] || {};
        const piece = (c.delta && c.delta.content) || (c.message && c.message.content) || (typeof c.text === 'string' ? c.text : '');
        if (piece) { text += piece; out({ t: 'delta', text: piece }); }
        if (c.finish_reason) finish = c.finish_reason;
      };
      res.on('data', (chunk) => {
        arm();
        if (!sse) { whole += chunk; return; }
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).replace(/\r$/, ''); buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const d = line.slice(5).trim();
          if (d === '[DONE]') { ended = true; continue; }
          try { take(JSON.parse(d)); } catch {}
          if (closed) return;
        }
      });
      res.on('error', (err) => { if (!stopped) fail(friendlyError(err, base, secs)); });
      res.on('end', () => {
        if (closed) return;
        if (!sse) { try { take(JSON.parse(whole)); } catch { return fail('本地模型伺服器回傳的不是 JSON：' + whole.slice(0, 200)); } ended = true; }
        if (!ended && !finish) return fail(friendlyError({ code: 'ECONNRESET' }, base, secs));
        const reply = text.trim();
        if (reply) out({ t: 'text', text: reply });
        if (finish === 'length') out({ t: 'note', text: '✂️ 回覆寫到長度上限（max_tokens ' + L.max_tokens + '）被截斷了' });
        if (!reply) out({ t: 'error', text: '本地模型這一輪沒有產生任何文字' });
        const inTok = (usage && usage.prompt_tokens) || (timings && timings.prompt_n) || info.tokens || 0;
        const outTok = (usage && usage.completion_tokens) || (timings && timings.predicted_n) || estTokens(reply);
        const secsUsed = ((Date.now() - t0) / 1000).toFixed(1) + 's';
        out({ t: 'done', meta: [model || agent.model || '本地 LLM', inTok ? '讀 ' + inTok + ' token' : '', '寫 ' + outTok + ' token', info.dropped ? '裁掉較舊的 ' + info.dropped + ' 則' : '', secsUsed].filter(Boolean).join(' · '),
          stats: { inTok, outTok, steps: 1, costUsd: 0 }, ctx: { tokens: inTok + outTok, window: L.contextLimit } });
        close(reply ? 0 : 1);
      });
    });
    req.end(body);
  }
}

// server.js 的 emit 介面
function makeParser() {
  return (ev, emit) => {
    if (ev.t === 'wait') { emit({ kind: 'queued', on: true }); emit({ kind: 'tool', text: '⏳ 同一台本地模型伺服器正在回覆別人，排第 ' + ev.n + ' 個' }); }
    else if (ev.t === 'go') emit({ kind: 'queued', on: false });
    else if (ev.t === 'delta') emit({ kind: 'partial', text: ev.text });
    else if (ev.t === 'text') emit({ kind: 'text', text: ev.text });
    else if (ev.t === 'note') emit({ kind: 'tool', text: ev.text });
    else if (ev.t === 'error') emit({ kind: 'error', text: ev.text });
    else if (ev.t === 'done') { if (ev.ctx) emit({ kind: 'ctx', tokens: ev.ctx.tokens, window: ev.ctx.window }); emit({ kind: 'done', meta: ev.meta, stats: ev.stats }); }
  };
}

// 🔌 測試連線：/health 與 /v1/models（給設定頁的「測試連線」與 CLI 狀態頁）
function getJson(url, env, timeoutMs) {
  return new Promise((resolve) => {
    let req;
    const timer = setTimeout(() => { try { req.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })); } catch {} }, timeoutMs);
    try { req = request(url, { headers: { Authorization: 'Bearer ' + (env.LOCAL_LLM_KEY || 'local') } }); } catch (e) { clearTimeout(timer); return resolve({ error: e }); }
    req.on('error', (error) => { clearTimeout(timer); resolve({ error }); });
    req.on('response', (res) => {
      let t = ''; res.setEncoding('utf8');
      res.on('data', (c) => { if (t.length < 200000) t += c; });
      res.on('end', () => { clearTimeout(timer); let json = null; try { json = JSON.parse(t); } catch {} resolve({ status: res.statusCode, json, text: t.slice(0, 300) }); });
      res.on('error', (error) => { clearTimeout(timer); resolve({ error }); });
    });
    req.end();
  });
}
async function probe(baseUrl, env = process.env, timeoutMs = 5000) {
  let base;
  try { base = checkBaseUrl(baseUrl, env); } catch (e) { return { ok: false, error: e.message }; }
  const [h, m] = await Promise.all([getJson(rootOf(base) + '/health', env, timeoutMs), getJson(base + '/models', env, timeoutMs)]);
  if (h.error && m.error) return { ok: false, base, error: friendlyError(h.error, base, timeoutMs / 1000) };
  const models = m.json && Array.isArray(m.json.data) ? m.json.data.map((x) => String((x && x.id) || '')).filter(Boolean).slice(0, 20) : [];
  const hs = h.json && h.json.status ? String(h.json.status) : h.status ? 'HTTP ' + h.status : '';
  const healthy = h.status === 200 || (!h.status && m.status === 200);
  const busy = laneInfo(laneKey(base));
  return { ok: healthy, base, health: hs || (h.error ? '沒有 /health' : ''), models,
    error: healthy ? '' : h.status === 503 ? '伺服器還在載入模型（503）' : h.status ? '健康檢查回 ' + h.status + '：' + (h.text || '') : friendlyError(h.error, base, timeoutMs / 1000),
    queue: busy };
}

module.exports = { ENGINE, DEFAULTS, RANGE, SAFETY, RECENT_KEEP, allowedHosts, checkBaseUrl, clean, settings, isLocal, estTokens, buildMessages, refsBudget, acquire, laneInfo, laneKey, start, makeParser, probe, friendlyError, httpError };
