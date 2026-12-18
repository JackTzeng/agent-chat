// Agent Chat 前端：用量額度、Telegram 設定、工作時間與診斷、辦公室
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---- 訂閱用量額度 ----
const WIN_LABEL = { '5h': '5 小時', week: '每週', week_opus: '每週 Opus', week_sonnet: '每週 Sonnet' };
let USAGE = null;
function fmtReset(sec) {
  if (!sec) return '';
  const ms = sec * 1000 - Date.now();
  if (ms <= 0) return '已重置';
  const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3);
  if (h < 24) return (h ? h + ' 小時 ' : '') + m + ' 分後重置';
  const d = new Date(sec * 1000), p = (n) => String(n).padStart(2, '0');
  return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ' 重置';
}
// agy 沒有剩餘額度可查：只顯示本週（週一起）各成員用了幾輪、多少 tokens，以及額度用完的狀態
function agyBlock(list) {
  if (!list || !list.length) return '';
  let h = '<div class="eng">agy<small>本週用量（週一起）</small></div>';
  for (const a of list) {
    const out = a.out && a.out.until > Date.now();
    h += `<div class="win"><span style="grid-column:1/-1" title="${esc(a.model)}"><b>${esc(a.name)}</b>　${a.runs} 輪 · ${fmtTok(a.tokens)} tokens</span>
      <span class="sub2">${out ? `<b style="color:var(--err)" title="${esc(a.out.msg || '')}">🪫 額度用完 · 預計 ${esc(fmtTime(a.out.until))}${a.out.estimated ? '（推估）' : ''} 恢復</b>`
        : a.lastQuotaAt ? '上次用完：' + esc(fmtTime(a.lastQuotaAt)) + (a.quotaHits ? `（本週 ${a.quotaHits} 次）` : '') : '本週還沒用完過'}</span></div>`;
  }
  return h + '<div class="none">agy 不提供剩餘額度，這裡是 Agent Chat 自己統計的</div>';
}
// 用量額度展開／收合：記在這台瀏覽器（讀不到就預設展開）
function usageOpen() { try { return localStorage.getItem('agentchat.usageOpen') !== '0'; } catch { return true; } }
function setUsageOpen(v) { try { localStorage.setItem('agentchat.usageOpen', v ? '1' : '0'); } catch {} }
function renderUsage() {
  const el = $('usage'); if (!el) return;
  const block = (title, u) => {
    const wins = Object.entries((u && u.windows) || {}).sort(([a], [b]) => (a === '5h' ? -1 : b === '5h' ? 1 : a.localeCompare(b)));
    let h = `<div class="eng">${title}<small>${u && u.updatedAt ? '更新 ' + fmtTime(u.updatedAt) : ''}</small></div>`;
    if (!wins.length) return h + '<div class="none">還沒有資料：成員執行一次後就會出現，或按「查詢」</div>';
    for (const [k, w] of wins) {
      const reset = w.resetsAt && w.resetsAt * 1000 < Date.now();
      const used = reset ? 0 : Math.min(100, Math.max(0, w.pct));
      const cls = used >= 90 ? 'crit' : used >= 70 ? 'warn' : '';
      h += `<div class="win"><span>${esc(WIN_LABEL[k] || k)}</span><div class="bar"><i class="${cls}" style="width:${used}%"></i></div>
        <span class="sub2">剩 ${Math.round(100 - used)}%${reset ? '（已重置）' : w.resetsAt ? ' · ' + fmtReset(w.resetsAt) : ''}</span></div>`;
    }
    return h;
  };
  // 收合時每家只留一行摘要（剩餘 %），省出空間給成員列表
  const mini = (title, u) => {
    const wins = Object.entries((u && u.windows) || {}).sort(([a], [b]) => (a === '5h' ? -1 : b === '5h' ? 1 : a.localeCompare(b)));
    if (!wins.length) return '';
    const parts = wins.map(([k, w]) => {
      const reset = w.resetsAt && w.resetsAt * 1000 < Date.now(), left = Math.round(100 - (reset ? 0 : Math.min(100, Math.max(0, w.pct))));
      return `<span class="${left <= 10 ? 'crit' : left <= 30 ? 'warn' : ''}" title="${esc(WIN_LABEL[k] || k)}${w.resetsAt && !reset ? '・' + esc(fmtReset(w.resetsAt)) : ''}">${esc(k === '5h' ? '5h' : k === 'week' ? '週' : WIN_LABEL[k] || k)} ${left}%</span>`;
    });
    return `<div class="umini"><b>${title}</b>${parts.join('・')}</div>`;
  };
  const agyMini = (list) => {
    if (!list || !list.length) return '';
    const out = list.filter((a) => a.out && a.out.until > Date.now());
    return `<div class="umini"><b>agy</b>${out.length ? `<span class="crit">🪫 ${esc(out.map((a) => a.name).join('、'))} 額度用完</span>` : '本週 ' + list.reduce((n, a) => n + a.runs, 0) + ' 輪'}</div>`;
  };
  const open = usageOpen();
  el.innerHTML = `<div class="uh"><span class="utoggle" id="usageToggle" title="${open ? '收合' : '展開'}用量額度">${open ? '▾' : '▸'} 用量額度</span><button id="usageBtn" title="送出一個極小的請求，取得最新額度">${USAGE && USAGE.probing ? '查詢中…' : '🔄 查詢'}</button></div>` +
    (open ? block('Claude', USAGE && USAGE.claude) + block('Codex', USAGE && USAGE.codex) + agyBlock(USAGE && USAGE.agy)
      : mini('Claude', USAGE && USAGE.claude) + mini('Codex', USAGE && USAGE.codex) + agyMini(USAGE && USAGE.agy)) + tgLineHTML() +
    '<div class="ulinks">' +
    `<div class="ulink" id="timerLine" title="定時叫成員做事，例如每小時檢查、每天早上整理">⏰ 排程${TIMER_BADGE ? ' <span class="hn-dot">' + TIMER_BADGE + '</span>' : ''}</div>` +
    (OUTBOX_N ? `<div class="ulink" id="outboxLine" title="LINE／Telegram 暫時送不出去的通知，系統會自動重送">📮 待重送 <span class="hn-dot">${OUTBOX_N}</span></div>` : '') +
    `<div class="ulink" id="updLine" title="檢查新版本、一鍵更新並重新啟動">⬆️ 更新${UPD_BADGE ? ' <span class="hn-dot">新</span>' : ''}</div>` +
    `<div class="ulink" id="cliLine" title="三個 CLI 的登入狀態、MCP、Skill（含安裝申請）">🧰 CLI 狀態${SKILL_PENDING ? ' <span class="hn-dot" title="有 Skill 安裝申請等你核准">' + SKILL_PENDING + '</span>' : ''}</div>` +
    '<div class="ulink" id="rootLine" title="成員可以存取哪些資料夾（白名單）">🔐 白名單</div>' +
    '<div class="ulink" id="capLine" title="每位成員實際能用什麼：系統準備的資料、能寫的動作行、CLI 權限、MCP、Skill，落差用 ⚠️ 標出">🧰 能力一覽</div>' +
    (FB_COUNTS && FB_COUNTS.total ? '<div class="ulink" id="fbLine" title="LINE／Telegram 使用者說的「錯誤回報」：列表、標記處理狀態">🐞 錯誤回報' + (FB_COUNTS.open + FB_COUNTS.doing ? ' <span class="hn-dot">' + (FB_COUNTS.open + FB_COUNTS.doing) + '</span>' : '') + '</div>' : '') +
    (TOOL_ST.any ? '<div class="ulink" id="toolLine" title="成員申請的工具工作：核准、看進度、取消">🧩 工具工作' + (TOOL_ST.pending ? ' <span class="hn-dot">' + TOOL_ST.pending + '</span>' : TOOL_ST.running ? '（執行中）' : '') + '</div>' : '') +
    (MD_BADGE ? '<div class="ulink" id="mdLine" title="維修工程師提出的設定檔修改，核准後才會寫入">📝 待核准修改 <span class="hn-dot">' + MD_BADGE + '</span></div>' : '') +
    '<div class="ulink" id="repLine" title="出問題時產生一個回報檔，帶給 Claude 排查">🐞 問題回報</div>' +
    '<div class="ulink" id="pwLine" title="修改登入網頁用的管理密碼">🔑 修改密碼</div>' +
    '<div class="ulink" id="logoutLine" title="登出這個瀏覽器；可以選擇登出所有裝置">🔒 登出</div></div>';
  $('usageToggle').onclick = () => { setUsageOpen(!usageOpen()); renderUsage(); };
  $('tgLine').onclick = () => openChannels('overview');
  $('updLine').onclick = () => openUpdate();
  $('timerLine').onclick = () => openTimers();
  if ($('outboxLine')) $('outboxLine').onclick = () => openOutbox();
  $('repLine').onclick = () => openReport();
  if ($('mdLine')) $('mdLine').onclick = () => openMdProposals();
  if ($('toolLine')) $('toolLine').onclick = () => openToolJobs();
  if ($('fbLine')) $('fbLine').onclick = () => openFeedback();
  $('capLine').onclick = () => openCapabilities();
  $('rootLine').onclick = () => openAllowedRoots();
  $('cliLine').onclick = () => (SKILL_PENDING ? openSkills() : openCliStatus());
  $('logoutLine').onclick = openLogout;
  $('pwLine').onclick = openPassword;
  $('usageBtn').onclick = async () => {
    $('usageBtn').textContent = '查詢中…';
    try { await api('/api/usage/refresh', { method: 'POST' }); } catch (e) { toast(e.message); }
  };
}
async function loadUsage() { try { USAGE = await api('/api/usage'); } catch { return; } renderUsage(); }
setInterval(renderUsage, 60000); // 倒數時間每分鐘更新


// ---- Telegram 設定 ----
let TG = null;
const TG_STATE = { off: '未啟用', connecting: '連線中…', connected: '已連線', error: '連線失敗' };
function tgLineHTML() {
  // 📡 通訊管道：Telegram 與 LINE 的燈號在同一行，點進去是統一的設定頁
  const st = TG ? TG.state : 'off';
  const tgText = !TG || !TG.hasToken ? '未設定' : st === 'connected' ? '@' + TG.username + (TG.allowedCount ? '' : '（還沒配對）') : TG_STATE[st];
  const lnText = !LN_ST || !LN_ST.configured ? '未設定' : LN_ST.bot ? LN_ST.bot.name : '已設定';
  return `<div class="tg-line" id="tgLine" title="📡 通訊管道：Telegram、LINE 的連線、配對，以及每位成員接了哪些管道">📡 <span class="tg-dot ${st}"></span>📱 ${esc(tgText)}　<span class="tg-dot ${lineDot()}"></span>💚 ${esc(lnText)}</div>`;
}
async function loadTelegram() {
  try { TG = await api('/api/telegram'); } catch { return; }
  renderUsage();
  if (modalShowing('tgModal')) renderTelegramForm();
}
function openTelegramForm() { openChannels('telegram'); }
function renderTelegramForm() {
  const t = TG; if (!t || !$('tgModal')) return;
  const keepToken = $('tg_token') ? $('tg_token').value : '';
  const st = t.hasToken ? t.state : 'off';
  const bot = t.username ? '@' + t.username : '你的 bot';
  const pair = t.pairing;
  $('tgModal').innerHTML = `
    <h2>📱 Telegram 遙控</h2>
    <p class="lead">設定好之後，可以用手機的 Telegram 派工、核准交接、查看進度與用量。token 只存在這台電腦的 agents.json，不會上傳到 GitHub。</p>
    <div class="tg-step">
      <h3>1. 連線 bot</h3>
      <div class="tg-row" style="margin-bottom:8px"><span class="tg-dot ${st}"></span><b>${esc(TG_STATE[st])}${t.username ? '：@' + esc(t.username) : ''}</b>
        ${t.error ? '<span class="seg-error">' + esc(t.error) + '</span>' : ''}</div>
      ${t.fromEnv ? '<p class="help">目前使用環境變數 TELEGRAM_BOT_TOKEN 的 token。</p>' : `
      <div class="tg-row">
        <input ${SECRET_ATTR} id="tg_token" placeholder="${t.hasToken ? '已設定（' + esc(t.tokenHint) + '），要換新的才需要貼' : '貼上 BotFather 給的 token，例如 123456789:ABC…'}">
        <button class="primary" id="tg_save">${t.hasToken ? '更新並重新連線' : '儲存並連線'}</button>
      </div>
      <p class="help">在 Telegram 的 @BotFather 選你的 bot，按「Copy」複製 token，再貼到這裡。</p>`}
    </div>
    <div class="tg-step" style="${st === 'connected' ? '' : 'opacity:.5;pointer-events:none'}">
      <h3>2. 配對你的手機</h3>
      ${t.allowedCount ? `<p>✅ 已配對 <b>${t.allowedCount}</b> 個 Telegram 帳號。到 Telegram 傳 <code>/help</code> 給 ${esc(bot)} 試試看。</p>` : '<p class="help">配對後，只有你的帳號能下指令，其他人傳訊息只會被拒絕。</p>'}
      ${pair ? `<p>在手機打開 <a href="https://t.me/${esc(t.username)}" target="_blank" rel="noopener">${esc(bot)}</a>，把這 6 個數字傳給它：</p>
        <div class="tg-code">${esc(pair.code)}</div><p class="help">10 分鐘內有效。配對成功後這裡會自動更新。</p>`
        : `<div class="tg-row"><button class="primary" id="tg_pair">${t.allowedCount ? '再配對一個帳號' : '產生配對碼'}</button>
           ${t.allowedCount ? '<button id="tg_clear">移除所有已配對的帳號</button>' : ''}</div>`}
    </div>
    <div class="tg-step">
      <h3>3. 其他設定</h3>
      <div class="tg-row">從 Telegram 直接打字時，預設交給
        <select id="tg_default">${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === t.defaultAgent ? 'selected' : ''}>${esc(label(a))}</option>`).join('')}</select></div>
      <label class="opt" style="margin-top:8px"><input type="checkbox" id="tg_enabled" ${t.enabled ? 'checked' : ''}> 啟用 Telegram 遙控</label>
    </div>
    ${(t.agentBots || []).length ? `<div class="tg-step"><b>📒 成員專屬 bot</b>${t.agentBots.map((b) => { const ag = agentOf(b.agentId);
      return `<div class="tg-row"><span class="tg-dot ${b.state}"></span>${esc(ag ? ag.name : b.agentId)}：${esc(b.username ? '@' + b.username : '')} ${esc(TG_STATE[b.state] || b.state)}${b.error ? '（' + esc(b.error) + '）' : ''}</div>`; }).join('')}
      <p class="help">在成員的「⚙️ 設定」新增或移除。專屬 bot 只接受已配對的帳號${t.allowedIds && t.allowedIds.length ? '（' + esc(t.allowedIds.join(', ')) + '）' : ''}。</p></div>` : ''}
    <div class="modal-actions"><span class="spacer"></span><button id="tg_close">關閉</button></div>`;
  if ($('tg_token')) $('tg_token').value = keepToken;
  const put = async (body) => { try { TG = await api('/api/telegram', { method: 'PUT', body: JSON.stringify(body) }); renderTelegramForm(); renderUsage(); } catch (e) { toast(e.message); } };
  if ($('tg_save')) $('tg_save').onclick = () => {
    const v = $('tg_token').value.trim(); if (!v) { toast('請先貼上 token'); return; }
    $('tg_token').value = ''; put({ botToken: v, enabled: true });
  };
  if ($('tg_pair')) $('tg_pair').onclick = async () => { try { await api('/api/telegram/pair', { method: 'POST' }); loadTelegram(); } catch (e) { toast(e.message); } };
  if ($('tg_clear')) $('tg_clear').onclick = async () => {
    if (!confirm('移除所有已配對的帳號？之後要重新配對才能用 Telegram 遙控。')) return;
    try { TG = await api('/api/telegram/clear', { method: 'POST' }); renderTelegramForm(); renderUsage(); } catch (e) { toast(e.message); }
  };
  $('tg_default').onchange = (e) => put({ defaultAgent: e.target.value });
  $('tg_enabled').onchange = (e) => put({ enabled: e.target.checked });
  $('tg_close').onclick = closeModal;
}


// ---- 工作時間與診斷 ----
function ago(ts) {
  const m = Math.floor((Date.now() - ts) / 60000);
  return m < 1 ? '不到 1 分鐘' : m < 60 ? m + ' 分鐘' : Math.floor(m / 60) + ' 小時 ' + (m % 60) + ' 分';
}
function updateThinking() {
  for (const [aid, b] of liveBubbles) {
    const a = agentOf(aid), t = b.querySelector('.thinking');
    if (!a || !t) continue;
    t.textContent = a.name + ' 工作中…' + (a.runningSince ? ' 已 ' + ago(a.runningSince) + (a.lastActivity && Date.now() - a.lastActivity > 120000 ? '（最後動靜 ' + ago(a.lastActivity) + '前）' : '') : '');
    t.classList.toggle('stall', !!a.stalled);
  }
}
setInterval(async () => {
  if (!agents.some((a) => a.busy)) return;
  try { await refreshAgents(); updateThinking(); } catch {}
}, 20000);

async function openDiag(id) {
  let d;
  try { d = await api('/api/diag/' + encodeURIComponent(id)); } catch (e) { toast(e.message); return; }
  const r = d.run, a = d.agent || {};
  const text = [
    'Agent Chat v' + UI_VERSION + ' 診斷：' + a.name + '（' + [a.engine, a.model || '預設模型', a.effort].filter(Boolean).join(' · ') + '）',
    'CLI：' + (d.bin || '找不到'), '工作資料夾：' + a.cwd,
    r ? '執行中：PID ' + r.pid + '，開始 ' + new Date(r.startedAt).toLocaleString() + '，最後輸出 ' + new Date(r.lastActivity).toLocaleString() + (r.stalled ? '（判定可能卡住）' : '') : '目前沒有在執行',
    r ? '指令：' + r.cmdline : '',
    r ? '--- CLI 錯誤輸出（stderr）---\n' + (r.stderrTail || '（沒有）') : '',
    r ? '--- 最後幾行輸出（stdout）---\n' + (r.stdoutTail.join('\n') || '（沒有）') : '',
    d.queue ? '排隊中：' + d.queue.count + ' 則' : '沒有排隊',
  ].filter(Boolean).join('\n');
  openModal(`<div class="diag">
    <h2>🔍 診斷：${esc(label(agentOf(id) || { name: a.name }))}</h2>
    <p class="lead">成員看起來卡住時，這裡可以看到它實際在跑的指令與 CLI 的錯誤訊息。可以按「複製」貼給 Claude 協助判斷。超過 ${d.stallMinutes} 分鐘沒有任何輸出會自動標示「可能卡住」。</p>
    <dl>
      <dt>狀態</dt><dd>${r ? (r.stalled ? '<span class="stall">⚠️ 可能卡住</span>' : '▶ 執行中') + '，已 ' + esc(ago(r.startedAt)) + '，最後輸出在 ' + esc(ago(r.lastActivity)) + '前' : '閒置'}</dd>
      <dt>CLI</dt><dd>${esc(d.bin || '找不到')}</dd>
      <dt>工作資料夾</dt><dd>${esc(a.cwd || '')}</dd>
      ${r ? `<dt>PID</dt><dd>${r.pid}</dd><dt>指令</dt><dd><code>${esc(r.cmdline)}</code></dd>` : ''}
      <dt>排隊</dt><dd>${d.queue ? d.queue.count + ' 則' : '沒有'}</dd>
    </dl>
    ${r ? `<label>CLI 錯誤輸出（stderr，最後 40 行）</label><pre>${esc(r.stderrTail || '（沒有）')}</pre>
      <label>最後幾行輸出（stdout）</label><pre>${esc(r.stdoutTail.join('\n') || '（沒有任何輸出）')}</pre>` : ''}
    <div class="modal-actions">
      ${r ? '<button class="danger" id="dg_stop">⏹ 停止這一輪</button>' : ''}
      ${d.queue ? '<button id="dg_clear">清除排隊（' + d.queue.count + ' 則）</button>' : ''}
      <span class="spacer"></span>
      <button id="dg_copy">📋 複製診斷資訊</button>
      <button id="dg_refresh">重新整理</button>
      <button id="dg_close">關閉</button>
    </div></div>`);
  $('modal').classList.add('wide');
  $('dg_close').onclick = closeModal;
  $('dg_refresh').onclick = () => openDiag(id);
  $('dg_copy').onclick = async () => {
    try { await navigator.clipboard.writeText(text); toast('✅ 已複製'); }
    catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('✅ 已複製'); }
  };
  if ($('dg_stop')) $('dg_stop').onclick = async () => {
    if (!confirm('停止 ' + a.name + ' 這一輪？（排隊中的訊息也會一起清除）')) return;
    try { await api('/api/stop/' + id, { method: 'POST' }); setTimeout(() => openDiag(id), 800); } catch (e) { toast(e.message); }
  };
  if ($('dg_clear')) $('dg_clear').onclick = async () => {
    try { await api('/api/queue/' + id + '/clear', { method: 'POST' }); openDiag(id); } catch (e) { toast(e.message); }
  };
}
$('diagBtn').onclick = () => { if (current && current !== ALL) openDiag(current); };
$('auditBtn').onclick = () => { if (current && current !== ALL) openAudit(current); };
async function openAudit(id) {
  const a = agentOf(id); let recs;
  try { recs = (await api('/api/audit/' + id + '?limit=60')).records; } catch (e) { toast(e.message); return; }
  openModal(`<h2>📜 ${esc(a ? a.name : id)} 的稽核紀錄</h2>
    <p class="lead">每一輪的輸入、執行的指令與結束碼、回覆和錯誤（最新的在上面）。完整紀錄在 data/audit/${esc(id)}.jsonl。</p>
    <div class="hn-list">${recs.map((r) => r.type === 'docs' ? `<div class="hn-item"><div class="grow" style="white-space:normal"><b>${fmtTime(r.ts)}</b>｜📚 查文件（${esc(r.via || '')}${r.who ? '・' + esc(r.who) : ''}）：${esc((r.query || '').slice(0, 120))}<small>${(r.files || []).length ? '附上：' + esc(r.files.join('、').slice(0, 400)) : '沒有附上段落'}</small></div></div>` : r.type === 'afterTurn' ? `<div class="hn-item"><div class="grow" style="white-space:normal"><b>${fmtTime(r.ts)}</b>｜⚙️ 每輪結束後執行 <code>${esc(r.command || '')}</code>：${r.skipped ? '🔒 沒有執行（鎖定的檔案被改過：' + esc((r.changed || []).slice(0, 5).join('、')) + '）' : (r.exitCode === 0 ? '✅ 成功' : '❌ 結束碼 ' + r.exitCode + (r.timedOut ? '（逾時）' : '')) + '｜' + ((r.ms || 0) / 1000).toFixed(1) + ' 秒'}${r.out && r.exitCode !== 0 ? `<small>${esc(r.out.slice(-400))}</small>` : ''}</div></div>` : `<div class="hn-item"><div class="grow" style="white-space:normal">
      <b>${fmtTime(r.ts)}</b>｜${r.via === 'telegram' ? '📱 Telegram' + (r.tgUser ? '（' + esc(r.tgUser) + '）' : '') : '💻 網頁'}｜${(r.ms / 1000).toFixed(1)} 秒${r.cliExit ? '｜CLI 結束碼 ' + r.cliExit : ''}
      <details><summary><small>輸入（AI 實際收到的內容，${r.input.length} 字，按一下展開）：${esc(r.input.slice(0, 120))}…</small></summary><pre style="white-space:pre-wrap;font-size:12px;max-height:420px;overflow:auto">${esc(r.input)}</pre></details>
      ${r.calls.map((c) => `<small>${c.isError ? '❌' : '✅'} ${esc(c.tool)}：<code>${esc(c.command)}</code>${c.exitCode != null ? '（結束碼 ' + c.exitCode + '）' : ''}${c.isError && c.output ? '<br>' + esc(c.output.slice(0, 300)) : ''}</small>`).join('')}
      <small>回覆：${esc((r.reply || '（沒有）').slice(0, 400))}</small>
      ${r.errors.length ? `<small style="color:#e5484d">錯誤：${esc(r.errors.join('；').slice(0, 400))}</small>` : ''}
    </div></div>`).join('') || '<p class="help">還沒有紀錄。</p>'}</div>
    <div class="modal-actions"><span class="spacer"></span><button id="au_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  $('au_close').onclick = closeModal;
}
$('shiftBtn').onclick = async () => {
  const a = agentOf(current); if (!a || current === ALL) return;
  if (!confirm('請 ' + a.name + ' 寫交班筆記，然後換成全新的對話接手？\n（對話太長、開始忘記前面內容時使用；超過設定的比例也會自動換班）')) return;
  try { await api('/api/shift/' + a.id, { method: 'POST' }); toast('🔄 ' + a.name + ' 開始寫交班筆記'); } catch (e) { toast(e.message); }
};


// ---- 🏢 辦公室 ----
function setOffice(on) { officeMode = on; try { localStorage.setItem('agentchat_office', on ? '1' : '0'); } catch {} }
function applyOfficeView() {
  const show = current === ALL && officeMode && !!window.Office;
  $('office').classList.toggle('show', show);
  $('msgs').style.display = show ? 'none' : '';
  if (!window.Office) return;
  if (show) Office.start(); else Office.stop();
}
if (window.Office) {
  Office.init($('office'), {
    state: () => ({ agents, teams: TEAMS, tasks: (TASKS && TASKS.actives) || [], task: selTask(), workflow: WF }),
    avatarUrl: (v) => withToken('/api/avatar/' + v.slice(4)),
    esc, open: (id) => selectAgent(id),
  });
}
$('officeBtn').onclick = () => { setOffice(!officeMode); renderAgents(); updateTop(); if (!officeMode) selectAgent(ALL); }; // 從小組頁進辦公室，按「💬 對話」回到原本的小組頁
let lastActiveTasks = [];
