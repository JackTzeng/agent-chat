// Agent Chat 前端：共用：登入 token、全域狀態、閒置上鎖、Markdown
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---- token（對外開放時用；網址帶 ?token=xxx 一次即可，會記在這台裝置）----
// Browser API calls authenticate via HttpOnly session cookie, never through URL/localStorage.
try { localStorage.removeItem('agentchat_token'); } catch {}
if (location.search) history.replaceState(null, '', location.pathname + location.hash);
const withToken = (u) => u;
let UPD_BADGE = false;
let RULE_EX = {}; // 📊 判讀規則範例（templates/rules）
let FB_COUNTS = null; // 🐞 錯誤回報各狀態件數（有回報才在側邊欄顯示）
let FB_FILTER = 'todo';
let MD_BADGE = 0; // 📝 待核准的設定檔修改提案數
let TOOL_ST = { pending: 0, running: 0, any: false }; // 🧩 工具工作
let OUTBOX_N = 0; // 📮 暫時送不出去、等著重送的通知數（0 就不顯示）
let TIMER_BADGE = 0; // 待核准的排程建議數 // 有新版本時，側邊欄的「⬆️ 更新」顯示「新」

const $ = (id) => document.getElementById(id);
const ALL = '__all';
const OFFICE = '__office';
let officeMode = false;
try { officeMode = localStorage.getItem('agentchat_office') === '1'; } catch {}
const UI_VERSION = '3.61.0'; // 要和 server.js 的 VERSION 一致
let agents = [];
let current = null;
const unread = new Set();
const liveBubbles = new Map(); // agentId -> 正在執行中的回覆泡泡（目前畫面上的）

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.style.display = 'block';
  t.style.background = /^(✅|📢)/.test(msg) ? 'var(--user)' : ''; // 成功／通知用綠色，錯誤用紅色
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.style.display = 'none'), 3500);
}
async function api(path, opts = {}) {
  const r = await fetch(withToken(path), { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && IDLE.ready) lockScreen(); // 伺服器那邊已經上鎖（閒置太久、或在別的地方登出）
  if (!r.ok) throw Object.assign(new Error(j.error || ('HTTP ' + r.status)), { data: j, status: r.status });
  return j;
}
// 🔐 資料夾不在白名單：問要不要加入（要輸入登入密碼；AI 成員沒辦法做這件事）。加好回傳 true
function askAllowRoot(dir) {
  return new Promise((resolve) => {
    openModal2(`<h2>🔐 把資料夾加進白名單？</h2>
      <p class="lead">成員只能存取「白名單」裡的資料夾。這個資料夾還不在裡面：</p>
      <p><code>${esc(dir)}</code></p>
      <div class="field"><label>可以加它本身，或它的上層（上層的話，裡面的資料夾以後都不用再問）</label><input id="ar_path" value="${esc(dir)}"></div>
      <div class="field"><label>輸入登入密碼確認</label><input id="ar_pw" type="password" autocomplete="current-password"></div>
      <p class="help">不能加整個磁碟或 Agent Chat 程式資料夾。加了馬上生效；之後可以在左下「🔐 白名單」移除。</p>
      <div class="modal-actions"><span class="spacer"></span><button id="ar_no">取消</button><button class="primary" id="ar_ok">加入白名單</button></div>`);
    $('ar_no').onclick = () => { closeModal2(); resolve(false); };
    $('ar_ok').onclick = async () => {
      try { const r = await api('/api/allowed-roots', { method: 'POST', body: JSON.stringify({ path: $('ar_path').value.trim(), password: $('ar_pw').value }) }); toast('✅ 已加入白名單：' + r.path); closeModal2(); resolve(true); }
      catch (e) { toast(e.message); }
    };
    setTimeout(() => $('ar_pw').focus(), 50);
  });
}
async function openAllowedRoots() {
  let R; try { R = await api('/api/allowed-roots'); } catch (e) { toast(e.message); return; }
  const FROM = { default: '預設工作區', safe: '安全工作區', web: '網頁加的', local: 'local-settings.txt' };
  openModal(`<h2>🔐 白名單（成員可以存取的根目錄）</h2>
    <p class="lead">成員的工作資料夾、額外資料夾，都要在這些資料夾裡面。網頁上加要輸入登入密碼；AI 成員沒辦法改這份清單。</p>
    <table class="hn-table" style="width:100%;font-size:13px"><tbody>${R.roots.map((r) => `<tr><td style="padding:4px 6px"><code>${esc(r.path)}</code></td><td class="help">${FROM[r.from] || r.from}</td><td>${r.from === 'web' ? `<button data-arrm="${esc(r.path)}">移除</button>` : ''}</td></tr>`).join('')}</tbody></table>
    ${R.missing.length ? '<p class="help">⚠️ 找不到、先略過：' + R.missing.map(esc).join('、') + '</p>' : ''}
    <div class="modal-actions"><button id="ar_add">＋ 加入資料夾</button><span class="spacer"></span><button id="ar_close">關閉</button></div>`);
  $('ar_close').onclick = closeModal;
  $('ar_add').onclick = async () => { const d = prompt('資料夾完整路徑（例如 D:\\資料 或 \\\\伺服器\\共用）'); if (d && await askAllowRoot(d.trim())) openAllowedRoots(); };
  document.querySelectorAll('[data-arrm]').forEach((b) => (b.onclick = async () => {
    if (!confirm('從白名單移除？\n' + b.dataset.arrm + '\n用到這裡面資料夾的成員會被暫停，直到你再加回來。')) return;
    try { await api('/api/allowed-roots', { method: 'DELETE', body: JSON.stringify({ path: b.dataset.arrm }) }); toast('已移除'); } catch (e) { toast(e.message); }
    openAllowedRoots();
  }));
}
// ---------- 🔒 閒置自動上鎖（預設 10 分鐘沒有操作；local-settings.txt 的 IDLE_LOCK_MIN 可改，0＝關閉）----------
// 只有你真的在操作（打字、點選、移動滑鼠、捲動、觸控）才算；畫面自己更新不算。伺服器也會照同樣規則失效登入，不只是畫面蓋起來
const IDLE = { ms: 0, lastInput: Date.now(), lastTouch: Date.now(), ready: false, locked: false };
function startIdleLock(min) {
  IDLE.ms = (Number(min) || 0) * 60000; IDLE.ready = true;
  if (!IDLE.ms) return;
  const mark = () => { IDLE.lastInput = Date.now(); };
  for (const ev of ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'scroll']) document.addEventListener(ev, mark, { passive: true, capture: true });
  setInterval(() => {
    if (IDLE.locked) return;
    const now = Date.now();
    if (now - IDLE.lastInput >= IDLE.ms) return lockScreen();
    // 最近一分鐘有操作：告訴伺服器「人還在」（最多每分鐘一次）
    if (now - IDLE.lastInput < 60000 && now - IDLE.lastTouch > 50000) { IDLE.lastTouch = now; fetch(withToken('/api/auth/touch'), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}); }
  }, 10000);
}
function lockScreen() {
  if (IDLE.locked) return;
  IDLE.locked = true;
  document.body.classList.add('locked');
  // 伺服器那邊也立刻登出這台（不用等它自己逾時）；畫面內容藏起來，解鎖後重新載入
  fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
  $('modal').innerHTML = `<h2>🔒 已上鎖</h2>
    <p class="lead">超過 ${Math.round(IDLE.ms / 60000) || 10} 分鐘沒有操作，畫面已上鎖。成員照常在背景工作，排程與 LINE／Telegram 不受影響。</p>
    <form onsubmit="return false"><input type="text" name="username" value="agent-chat" autocomplete="username" hidden>
      <div class="field"><input id="lockSecret" type="password" placeholder="管理密碼" autocomplete="current-password"></div></form>
    <p id="lockError" class="seg-error"></p>
    <div class="modal-actions"><button id="lockSubmit" class="primary">解鎖</button></div>`;
  $('modal').classList.remove('wide'); $('modalBg').classList.add('open'); $('modal2Bg').classList.remove('open');
  const submit = async () => {
    let rem = true; try { rem = localStorage.getItem('agentchat_remember') !== '0'; } catch {}
    $('lockSubmit').disabled = true;
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: $('lockSecret').value, remember: rem }) });
      if (!r.ok) throw new Error(r.status === 429 ? '錯太多次，請過 10 分鐘再試' : '密碼不正確');
      location.reload();
    } catch (e) { $('lockError').textContent = e.message; $('lockSubmit').disabled = false; $('lockSecret').select(); }
  };
  $('lockSubmit').onclick = submit;
  $('lockSecret').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  setTimeout(() => $('lockSecret') && $('lockSecret').focus(), 50);
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const agentOf = (id) => agents.find((a) => a.id === id);
const isImgAv = (v) => typeof v === 'string' && v.startsWith('img:');
const avText = (a) => (a && a.avatar && !isImgAv(a.avatar) ? a.avatar : '');
const label = (a) => a ? (avText(a) ? avText(a) + ' ' : '') + a.name : '?';
// 頭像 HTML：emoji 或自訂圖片
function avatarHTML(v, cls = 'av-img') {
  if (isImgAv(v)) return `<img class="${cls}" src="${esc(withToken('/api/avatar/' + v.slice(4)))}" alt="">`;
  return esc(v || '🤖');
}
function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date(), p = (n) => String(n).padStart(2, '0');
  const t = p(d.getHours()) + ':' + p(d.getMinutes());
  return d.toDateString() === now.toDateString() ? t : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + t;
}
const shown = (agentId) => current === agentId || (current === ALL && (!onTeamPage() || teamIdOf(agentOf(agentId)) === TEAM_SEL));

// ---- Markdown 與本機圖片/影片 ----
function renderMarkdown(text, agentId) {
  let html;
  try { html = DOMPurify.sanitize(marked.parse(text, { breaks: true })); }
  catch { html = '<p>' + esc(text).replace(/\n/g, '<br>') + '</p>'; }
  const div = document.createElement('div');
  div.className = 'md';
  div.innerHTML = html;
  const isRemote = (s) => /^(https?:|data:|blob:)/i.test(s);
  const local = (s) => withToken('/api/file?agent=' + encodeURIComponent(agentId) + '&p=' + encodeURIComponent(decodeURI(s)));
  div.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (/\.(mp4|webm|mov)$/i.test(src)) { img.replaceWith(makeMedia('video', isRemote(src) ? src : local(src))); return; }
    if (!isRemote(src)) img.src = local(src);
    img.loading = 'lazy';
  });
  div.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href') || '';
    a.target = '_blank'; a.rel = 'noopener';
    const kind = /\.(mp4|webm|mov)$/i.test(href) ? 'video' : /\.(mp3|wav|ogg|m4a)$/i.test(href) ? 'audio' : null;
    if (kind) a.after(makeMedia(kind, isRemote(href) ? href : local(href)));
    else if (href && !isRemote(href) && !href.startsWith('#') && !href.startsWith('mailto:')) a.href = local(href);
  });
  return div;
}
function makeMedia(tag, src) { const m = document.createElement(tag); m.controls = true; m.src = src; m.preload = 'metadata'; return m; }

function renderSegment(seg, agentId) {
  if (seg.type === 'text') { const d = renderMarkdown(seg.text, agentId); d.classList.add('seg-text'); return d; }
  const d = document.createElement('div');
  d.className = seg.type === 'error' ? 'seg-error' : 'seg-tool';
  d.textContent = seg.text;
  return d;
}

// v3.61.0：放在第一個檔案，後面任何一個檔案載入出錯也會回報
// 網頁端的錯誤也記下來（附在問題回報裡）；每次開啟頁面最多送 30 筆
let clientErrSent = 0;
function reportClientError(kind, message, where) {
  if (clientErrSent++ >= 30 || !message) return;
  fetch(withToken('/api/diag/client-error'), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, message: String(message).slice(0, 800), where: String(where || '').slice(0, 300) }) }).catch(() => {});
}
window.addEventListener('error', (e) => reportClientError('js', e.message, (e.filename || '') + ':' + (e.lineno || '') + ':' + (e.colno || '')));
window.addEventListener('unhandledrejection', (e) => reportClientError('promise', e.reason && (e.reason.stack || e.reason.message || e.reason), ''));
