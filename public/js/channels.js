// Agent Chat 前端：待辦、LINE、Skill、CLI 狀態、排程、通訊管道、資料表、文件資料夾
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---------- 🐞 問題回報 ----------
// ---------- 📋 待辦清單（Google Sheet）----------
async function openTodo() {
  let T = null;
  try { T = await api('/api/todo'); } catch (e) { toast(e.message); return; }
  const keepUrl = modalShowing('td_close') && $('td_url') ? $('td_url').value : '';
  openModal(`<h2>📋 待辦清單（Google Sheet）</h2>
    <p class="lead">部門待辦存在<b>你自己的 Google Sheet</b>：人可以直接改，LINE 群組裡 @待辦管家 也能登記、查詢、更新。${T.email ? '<b>每天早上由 Google 自動寄 email 提醒</b>（負責人收自己的、主管收總表），不用 AI、不耗額度，電腦關機也會寄。' : ''}</p>
    <div class="ln-chips"><span class="cli-chip">${T.urlProblem ? '❌ 網址不對' : T.configured ? '✅ 已設定' : '❔ 還沒設定'}${T.urlHint && !T.urlProblem ? '：' + esc(T.urlHint) : ''}</span></div>
    ${T.urlProblem ? `<div class="sk-bad">${esc(T.urlProblem)}</div>` : ''}
    ${T.configured ? `<details class="ln-guide"><summary><b>⬆️ 更新 Google 端的程式（Code.gs）</b>：Agent Chat 更新後如果要求「重貼 Code.gs」，看這裡</summary>
      <ol>
        <li><button id="td_copy2">📋 複製最新程式碼</button> <span class="help" id="td_copyres2"></span></li>
        <li>打開你的待辦 Google Sheet → 上方選單「擴充功能 → Apps Script」→ 在程式畫面按 <code>Ctrl+A</code> 全選、<code>Delete</code> 刪掉、<code>Ctrl+V</code> 貼上 → 按 💾 存檔。</li>
        <li>右上「部署 → 管理部署作業」→ 按鉛筆 ✏️ →「版本」選「<b>新版本</b>」→「部署」。網址不會變，這裡不用改。（Google 要求授權就選你的帳號 →「進階」→「前往（不安全）」→「允許」）</li>
        <li>回來按「🔍 測試連線」，看版本是不是最新的。</li>
      </ol></details>` : ''}
    <details class="ln-guide" ${T.configured ? '' : 'open'}><summary><b>🧭 第一次設定：照這 7 步做（約 10 分鐘，全在瀏覽器）</b></summary>
      <ol>
        <li>用你的 Gmail 開一份新的 Google 試算表（網址列輸入 <code>sheets.new</code>），取名例如「部門待辦」。</li>
        <li>上方選單「擴充功能 → Apps Script」→ 把裡面原本的內容全部刪掉 → <b>貼上這份程式碼</b> → 按存檔（Ctrl+S）：<br><button id="td_copy">📋 複製程式碼</button> <span class="help" id="td_copyres"></span></li>
        <li>回到試算表，<b>重新整理頁面</b>，上方會多一個選單「待辦機器人」→ 按「① 初始化」。第一次 Google 會要你授權：按「允許」（出現「Google 尚未驗證這個應用程式」→ 左下「進階」→「前往…」，因為這是你自己寫進自己試算表的程式）。</li>
        <li>回 Apps Script 頁面，右上「部署 → 新增部署作業」→ 類型選齒輪「網頁應用程式」→ <b>執行身分：我</b>、<b>誰可以存取：所有人</b> → 部署 → 複製「網頁應用程式網址」（<code>https://script.google.com/macros/s/…/exec</code>）。（沒有密鑰的人打不開資料，下一步的密鑰才是鎖。）</li>
        <li>試算表選單「待辦機器人 → ② 顯示連線密鑰」，整段複製。</li>
        <li>把網址和密鑰貼到下面，按「儲存」→「🔍 測試連線」。</li>
        ${T.email ? '<li>試算表選單「③ 安裝每日提醒信」（授權寄信）。再到「<b>成員</b>」分頁填各人的<b>姓名、Email、角色</b>（角色選「主管」的人會收到部門總表），到「<b>設定</b>」分頁填「總表收件人」（部門主管等也要收的人）。' : '<li>到「<b>成員</b>」分頁填各人的<b>姓名、角色</b>（也可以讓同事在群組說「我是 姓名」自己登記）。'}新同事第一次在群組 @待辦管家 說「我是 姓名」也會自動登記進來。</li>
      </ol></details>
    <div class="form-grid">
      <div class="field full"><label>Apps Script 網頁應用程式網址</label><input id="td_url" value="${esc(keepUrl)}" placeholder="${T.configured ? '已設定（' + esc(T.urlHint) + '），要換才貼' : 'https://script.google.com/macros/s/…/exec'}" autocomplete="off"></div>
      <div class="field full"><label>連線密鑰</label><input id="td_key" ${SECRET_ATTR} placeholder="${T.hasKey ? '已設定，要換才貼' : '約 40 個英數字'}"></div>
    </div>
    <div class="sk-row"><button class="primary" id="td_save">儲存</button><button id="td_ping" ${T.configured ? '' : 'disabled'}>🔍 測試連線</button><button id="td_src" ${T.configured ? '' : 'disabled'} title="讀讀看「設定」分頁登記的唯讀資料表（例如儀器表）">📊 檢查唯讀資料表</button>${T.email ? `<button id="td_prev" ${T.configured ? '' : 'disabled'}>👀 預覽提醒信（不寄）</button><button id="td_send" ${T.configured ? '' : 'disabled'}>✉️ 現在寄一次</button>` : ''}${T.configured ? '<button id="td_clear">移除設定</button>' : ''}</div>
    <div class="ln-check" id="td_out"></div>
    <label class="opt" style="margin-top:8px"><input type="checkbox" id="td_email" ${T.email ? 'checked' : ''}> ✉️ 使用 email 提醒（每日提醒信）</label>
    <span class="help">關掉時：群組裡不會提到 email、「信箱 xxx」不收、這裡不顯示提醒信的按鈕與設定步驟。要真的停止寄信，還要在 Google Sheet 選單按「待辦機器人 → 移除每日提醒信」。</span>
    <p class="help">LINE 群組怎麼用：成員套用「待辦管家」範本（會加好「📋 待辦清單」模組），再到「📡 通訊管道」→「💚 LINE」④ 把群組交給它並啟用群組。同事 <code>@待辦管家 週五前 完成校正紀錄</code> 就會登記；<code>@待辦管家 我的待辦</code>、<code>#12 完成</code>、<code>#12 延到下週一</code>。成員只能改自己負責的，<b>主管</b>才能指派給別人、改別人的期限、取消事項。</p>
    <p class="help">📊 <b>唯讀資料表</b>（例如別人的儀器設備表，只讀不改）：到成員設定的「📊 唯讀資料表」填一個名稱（例如「儀器」）並儲存，再打開它的「✏️ 設定檔」寫上網址與分頁（有範例可以套用）。建立這份待辦 Sheet 的 Gmail 要打得開那份表。（也可以改在這份 Sheet 的「設定」分頁登記：A 欄 <code>唯讀資料表：儀器</code>、B 欄網址、C 欄分頁，只有登記的表能被讀，比較嚴格。）</p>
    <p class="help">⚠️ 這份清單是「方便追蹤的輔助工具」，不是正式紀錄。Google Sheet 在你的 Gmail 帳號底下，同事的訊息會經過 LINE、Google（agy）；事項裡請不要放機密資料。</p>
    <div class="modal-actions"><span class="spacer"></span><button id="td_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  const out = (html) => { $('td_out').innerHTML = html; };
  const act = async (fn) => { try { await fn(); } catch (e) { out('<div class="sk-bad">' + esc(e.message) + '</div>'); } };
  $('td_close').onclick = closeModal;
  if ($('td_copy2')) $('td_copy2').onclick = async () => {
    try { const { code, version } = await api('/api/todo/script'); await navigator.clipboard.writeText(code); $('td_copyres2').textContent = '✅ 已複製（版本 ' + version + '），到 Apps Script 貼上'; }
    catch (e) { $('td_copyres2').textContent = '複製失敗：' + e.message + '（請展開下面的「第一次設定」第 2 步，用文字框手動複製）'; }
  };
  $('td_copy').onclick = async () => {
    try { const { code } = await api('/api/todo/script'); await navigator.clipboard.writeText(code); $('td_copyres').textContent = '✅ 已複製（' + code.split('\n').length + ' 行），到 Apps Script 貼上'; }
    catch (e) { $('td_copyres').textContent = '複製失敗：' + e.message + '（請改用下面的文字框手動複製）'; try { const { code } = await api('/api/todo/script'); $('td_copyres').insertAdjacentHTML('afterend', '<textarea readonly rows="8" style="width:100%;margin-top:6px;font-family:monospace;font-size:12px">' + esc(code) + '</textarea>'); } catch {} }
  };
  $('td_save').onclick = () => act(async () => { await api('/api/todo', { method: 'PUT', body: JSON.stringify({ url: $('td_url').value, key: $('td_key').value }) }); toast('已儲存'); openTodo(); });
  $('td_ping').onclick = () => act(async () => { out('連線中…'); const r = await api('/api/todo/ping', { method: 'POST', body: '{}' }); const latest = (await api('/api/todo/script').catch(() => ({}))).version; out((latest && r.version !== latest ? `⚠️ <b>Google 端的程式是 ${esc(r.version)}，最新是 ${esc(latest)}</b>：請展開上面的「⬆️ 更新 Google 端的程式」照做。<br>` : '') + `✅ 連上了：Apps Script 版本 ${esc(r.version)}，時區 ${esc(r.tz)}，「待辦」分頁目前有 ${r.open} 筆未完成（共 ${r.total} 筆）。<br><small>Agent Chat 只讀名叫「待辦」的分頁（欄位：編號、事項、負責人、期限、狀態…）；其他分頁的內容它看不到。</small>`); });
  $('td_src').onclick = () => act(async () => {
    out('讀取中…'); const r = await api('/api/todo/sources', { method: 'POST', body: '{}' });
    out(r.sources.length ? r.sources.map((s) => (s.ok ? `✅ <b>${esc(s.name)}</b>：讀到 ${s.rows} 筆（${esc(s.sheet)}）｜欄位：${esc(s.headers.join('、').slice(0, 300))}` : `❌ <b>${esc(s.name)}</b>：${esc(s.error)}`)).join('<br>') : '還沒有任何唯讀資料表：到左下「📊 資料表」按「＋ 新增資料表」');
  });
  const digest = (send) => act(async () => {
    if (send && !confirm('現在就寄出提醒信給負責人與主管？（只有「已逾期或快到期」的事項才會寄；今天是週末且設定為週末不寄的話不會寄）')) return;
    out('處理中…'); const r = await api('/api/todo/digest', { method: 'POST', body: JSON.stringify({ send }) });
    out(r.count ? (send ? '✅ 已寄出 ' : '會寄出 ') + r.count + ' 封：<br>' + r.mails.map((m) => '・' + esc(m.subject) + ' → ' + esc(m.to)).join('<br>') : '現在沒有需要提醒的事項（或今天是週末，設定為不寄）。');
  });
  if ($('td_prev')) { $('td_prev').onclick = () => digest(false); $('td_send').onclick = () => digest(true); }
  $('td_email').onchange = (e) => act(async () => { await api('/api/todo', { method: 'PUT', body: JSON.stringify({ email: e.target.checked }) }); toast(e.target.checked ? '已打開 email 提醒' : '已關閉 email 提醒'); openTodo(); });
  if ($('td_clear')) $('td_clear').onclick = () => { if (confirm('移除待辦清單的連線設定？Google Sheet 本身不會被刪除。')) act(async () => { await api('/api/todo', { method: 'PUT', body: JSON.stringify({ clear: true }) }); openTodo(); }); };
}

// ---------- 💚 LINE ----------
let LINE_CHECK = null, LN_URL_DIRTY = false; // 進階的網址欄：只有你自己改過才保留，不然每次都顯示目前的
const LN_STATE = { off: '⚪ 沒開', starting: '⏳ 啟動中…', on: '🟢 已開', error: '🔴 出錯了', missing: '🔴 找不到 cloudflared' };
async function openLine() {
  const keep = modalShowing('ln_close') ? ['ln_secret', 'ln_token', 'ln_url', 'ln_agent', 'ln_gagent', 'ln_gwords'].reduce((o, id) => { if ($(id)) o[id] = $(id).value; return o; }, {}) : {};
  let L = null;
  try { L = await api('/api/line'); } catch (e) { toast(e.message); return; }
  try { CFG = await api('/api/config'); } catch {} // 剛新增的成員（例如待辦管家）才選得到
  const members = (CFG ? CFG.agents : agents).filter((a) => a.engine);
  const defAgent = L.agentId || ((members.find((a) => a.standalone) || members[0] || {}).id || '');
  const ago = (t) => (t ? fmtTime(t) : '—');
  const chip = (ok, text) => `<span class="cli-chip">${ok === true ? '✅' : ok === false ? '❌' : '❔'} ${text}</span>`;
  const t = L.tunnel || {};
  const wh = L.webhook;
  const q = L.quota;
  const pairLeft = L.pairing ? Math.max(0, Math.round((L.pairing.expires - Date.now()) / 60000)) : 0;
  openModal(`<h2>💚 LINE</h2>${channelTabs('line')}
    <p class="lead">讓任何一位成員用 LINE 跟你一對一對話、收提醒，也可以把 bot 拉進群組交給某位成員。你傳訊息給它、它回你是<b>免費、不限則數</b>的；只有「時間到、它主動提醒你」會用掉 LINE 的每月推播額度（台灣免費方案每月約 200 則，請以 LINE 官方為準）。</p>
    <div class="ln-chips">${chip(L.configured, L.configured ? '已設定' + (L.bot ? '：' + esc(L.bot.name) : '') : '還沒設定')}
      ${chip(L.listening, 'Webhook 伺服器' + (L.listening ? '（127.0.0.1:' + L.port + '）' : ' 沒開'))}
      ${chip(t.state === 'on' || !!L.publicUrl ? true : null, '公開通道：' + (t.state === 'on' ? '已開' : L.publicUrl ? '已設定網址' : '還沒有'))}
      ${chip(wh ? (wh.tested && wh.active !== false) : null, wh ? (wh.tested ? 'LINE 測試通過' : 'LINE 測試沒過') + (wh.active === false ? '（Use webhook 沒打開）' : '') : 'Webhook 還沒測')}
      ${chip(L.allowedCount > 0, '已配對 ' + L.allowedCount + ' 人')}
      ${chip(L.groups > 0 ? true : null, '部門群組 ' + L.groups + ' 個')}
      ${chip(L.todo && L.todo.configured ? true : null, '待辦清單：' + (L.todo && L.todo.configured ? '已連接' : '還沒設定'))}</div>
    ${L.lastError ? `<div class="sk-bad">最近的問題：${esc(L.lastError)}（${ago(L.lastErrorAt)}）</div>` : ''}
    <details ${L.configured ? '' : 'open'} class="ln-guide"><summary><b>🧭 第一次設定：照這 6 步做（約 10 分鐘，全部在網頁和手機上操作）</b></summary>
      <ol>
        <li><b>建立 LINE 官方帳號（免費）</b>：電腦打開 <a href="https://manager.line.biz/" target="_blank" rel="noopener noreferrer">manager.line.biz</a>，用你的個人 LINE 登入 →「建立 LINE 官方帳號」→ 帳號名稱例如「我的助理」，業種隨便選 → 完成。不需要公司認證。</li>
        <li><b>啟用 Messaging API</b>：在 LINE Official Account Manager 右上「設定」→ 左邊「Messaging API」→「啟用 Messaging API」→ 選一個「提供者」（沒有就新增一個，名稱隨意）→ 同意。（2024/9 起不能直接在 Developers 建 channel，要這樣開。）</li>
        <li><b>回應設定</b>：同一個「設定」→「回應設定」：<b>回應模式選 Bot、Webhook 打開</b>；<b>「加入好友的歡迎訊息」和「自動回應訊息」都關掉</b>（不然 LINE 會自己亂回）。</li>
        <li><b>拿兩個密碼</b>：打開 <a href="https://developers.line.biz/console/" target="_blank" rel="noopener noreferrer">developers.line.biz/console</a> → 你的提供者 → 那個 channel：<br>
          ・「Basic settings」分頁最下面的 <b>Channel secret</b>（32 個字）複製<br>
          ・「Messaging API」分頁最下面的 <b>Channel access token (long-lived)</b> → 按 Issue → 複製<br>
          貼到下面的欄位，按「儲存」。</li>
        <li><b>加好友</b>：在「Messaging API」分頁有 QR code，用手機 LINE 掃描，把這個官方帳號加為好友。</li>
        <li><b>回到這裡</b>：按「📡 一鍵開啟公開通道」（見下面，只要先下載一個小程式）→ 再按「🔍 檢查連線」→「產生配對碼」，把 6 位數字傳給 LINE 上的 bot。配對成功就能開始聊了。<br>
          最後到 Developers 的「Messaging API」分頁，確認 <b>Use webhook</b> 是打開的。</li>
      </ol></details>
    <h3 class="sk-h">① 連線資料</h3>
    <div class="form-grid">
      <div class="field"><label>要接哪位成員</label><select id="ln_agent">${members.map((a) => `<option value="${esc(a.id)}" ${a.id === (keep.ln_agent || defAgent) ? 'selected' : ''}>${esc(a.name)}（${esc(a.role || a.engine)}）</option>`).join('')}</select></div>
      <div class="field"><label>Channel secret</label><input id="ln_secret" ${SECRET_ATTR} value="${esc(keep.ln_secret || '')}" placeholder="${L.hasSecret ? '已設定（' + esc(L.secretHint) + '），要換才貼' : '32 個英數字'}"></div>
      <div class="field full"><label>Channel access token (long-lived)</label><input id="ln_token" ${SECRET_ATTR} value="${esc(keep.ln_token || '')}" placeholder="${L.hasToken ? '已設定，要換才貼' : '一長串英數字（Issue 後複製）'}"></div>
    </div>
    <div class="sk-row"><button class="primary" id="ln_save">儲存</button><button id="ln_check" ${L.configured ? '' : 'disabled'}>🔍 檢查連線</button>${L.configured ? '<button id="ln_clear" title="清除所有 LINE 設定">移除 LINE 設定</button>' : ''}</div>
    ${LINE_CHECK ? '<div class="ln-check">' + LINE_CHECK.steps.map((s) => `<div>${s.ok ? '✅' : '❌'} <b>${esc(s.name)}</b>：${esc(s.msg)}</div>`).join('') + '</div>' : ''}
    <h3 class="sk-h">② 公開通道（LINE 要有一個公開網址才送得到訊息）</h3>
    <p class="help" style="margin:0 0 6px">只會公開「LINE 專用的小入口」（<code>127.0.0.1:${L.port}</code>，每個請求都驗證 LINE 的簽章），<b>你的 Agent Chat 網頁不會被公開</b>。</p>
    <div class="sk-row"><button class="primary" id="ln_tun_on" ${L.configured && t.state !== 'on' && t.state !== 'starting' ? '' : 'disabled'}>📡 一鍵開啟公開通道</button>
      <button id="ln_tun_off" ${t.state === 'on' || t.state === 'starting' || t.wanted ? '' : 'disabled'}>關閉</button><span>${LN_STATE[t.state] || ''}${t.url ? '　<code>' + esc(t.url) + '</code>' : ''}</span></div>
    ${t.error ? `<div class="sk-bad">${esc(t.error)}</div>` : ''}
    <details class="ln-guide"><summary>第一次使用：下載 cloudflared（免費小程式，不用打指令）</summary>
      <p class="help">到 <a href="https://github.com/cloudflare/cloudflared/releases/latest" target="_blank" rel="noopener noreferrer">cloudflared 的下載頁</a>，下載 <code>cloudflared-windows-amd64.exe</code>，<b>改名成 <code>cloudflared.exe</code></b>，放進 Agent Chat 的資料夾（和 <code>server.js</code> 同一層）。之後按上面的按鈕就會自動開通道，並<b>自動把網址設到 LINE</b>。<br>
      通道網址每次重開都會變，但 Agent Chat 會自動重新設定，你不用管。已經開啟過的話，程式重新啟動時會自動再開。</p></details>
    <details class="ln-guide"><summary>進階：我有自己的固定網址（Tailscale Funnel、自己的網域…）</summary>
      <div class="sk-row"><input id="ln_url" value="${esc(LN_URL_DIRTY && keep.ln_url !== undefined ? keep.ln_url : L.publicUrl)}" placeholder="https://你的網址（只要網域，不用加 /line/webhook）" style="flex:1;min-width:200px"><button id="ln_wh">設定 Webhook 並測試</button></div>
      <p class="help">把這個網址的 <code>/line/webhook</code> 轉到這台電腦的 <code>127.0.0.1:${L.port}</code> 即可（Tailscale：<code>tailscale funnel --bg ${L.port}</code>）。上面的一鍵通道和這裡二選一。</p></details>
    ${t.state === 'on' && t.url && wh && wh.endpoint && wh.endpoint !== t.url + '/line/webhook' ? `<div class="sk-bad">⚠️ LINE 上登記的網址（${esc(wh.endpoint)}）和目前的通道（${esc(t.url)}）<b>不一樣</b>，LINE 的訊息會送去舊網址、這裡收不到。程式會自動更新（剛開通道要等一下）；超過一兩分鐘還是這樣，按：<button id="ln_fix">🔄 立刻重設 Webhook</button></div>` : ''}
    ${wh ? `<p class="help">Webhook：${esc(wh.endpoint || '—')}｜${wh.tested ? '✅ LINE 測試通過' : '❌ ' + esc(wh.reason || '還沒通過')}${wh.active === false ? '｜⚠️ 到 LINE Developers 把「Use webhook」打開' : ''}（${ago(wh.at)}）</p>` : ''}
    <h3 class="sk-h">③ 配對（只有配對過的 LINE 帳號，才能跟成員說話）</h3>
    <div class="sk-row"><button id="ln_pair" ${L.configured ? '' : 'disabled'}>產生配對碼</button>${L.allowedCount ? '<button id="ln_unpair">清除所有配對</button>' : ''}
      ${L.pairing ? `<span class="ln-code">${esc(L.pairing.code)}</span><span class="help">把這 6 位數字傳給 LINE 上的 bot（${pairLeft} 分鐘內有效，只能用一次）</span>` : ''}</div>
    <h3 class="sk-h">④ LINE 群組</h3>
    <p class="help" style="margin:0 0 6px">把這個 LINE bot 拉進部門群組（先在官方帳號設定裡打開「允許加入群組」），再把上面的<b>配對碼貼在群組裡</b>，群組就啟用了。之後大家 <b>@它</b> 說話，就交給下面選的成員回覆；這位成員如果有「📋 待辦清單」模組，就會幫大家登記、查詢 Google Sheet 的待辦，沒勾就是一般對話。<b>它只處理 @它（或開頭寫呼叫詞）的訊息</b>，群組裡其他聊天不會看、不會記；群組的對話會記在那位成員的對話框裡。</p>
    <div class="sk-row"><b>群組交給：</b><select id="ln_gagent"><option value="">（不使用群組）</option>${members.map((a) => `<option value="${esc(a.id)}" ${a.id === (keep.ln_gagent !== undefined ? keep.ln_gagent : (L.groupAgentId || (members.find((x) => (x.modules || []).includes('todo')) || {}).id || '')) ? 'selected' : ''}>${esc(a.name)}（${esc(a.role || a.engine)}）</option>`).join('')}</select><button class="primary" id="ln_gsave">儲存群組設定</button><span class="help">${L.groupAgentName ? '目前：' + esc(L.groupAgentName) + (L.groupAgentTodo ? '（📋 待辦清單模組）' : '（一般對話）') : '⚠️ 還沒有成員負責群組'}</span></div>
    ${L.groupRisk && (L.groupRisk.block || L.groupRisk.warn) ? `<div class="sk-bad">🔒 ${esc(L.groupRisk.block ? '群組已停用：' + L.groupRisk.block + '。請換成唯讀的成員。' : L.groupRisk.warn)}${!L.groupRisk.block && L.groupAgentEffId && /程式資料夾裡/.test(L.groupRisk.warn) ? ' <button id="ln_movesafe">📦 一鍵搬到安全資料夾</button>' : ''}</div>` : ''}
    <div class="sk-row"><b>呼叫詞：</b><input id="ln_gwords" value="${esc(keep.ln_gwords !== undefined ? keep.ln_gwords : L.groupWords || '')}" placeholder="選填，例如：待辦、小幫手（用頓號分隔）" style="flex:1;min-width:180px"><span class="help">訊息開頭寫這些字也算叫它（成員名稱本來就算）；@ 選不到 bot 時很好用。</span></div>
    <div class="sk-row"><span>已啟用 ${L.groups} 個群組${L.groups ? '' : '（還沒有）'}</span>${L.groups ? '<button id="ln_cgroups">清除群組</button>' : ''}<button class="primary" id="ln_todo">📋 待辦清單（Google Sheet）設定…</button></div>
    <p class="help">${q ? `本月主動推播：已用 ${q.used} ${q.type === 'limited' ? '/ ' + q.value : ''} 則（${ago(q.at)} 更新）` : `本程式這個月推播了 ${L.pushedThisMonth} 則`}${L.pushBlocked ? '　⚠️ 本月推播額度已用完，只能回覆你傳來的訊息' : ''}｜最近一次收到訊息：${ago(L.lastEventAt)}</p>
    <h3 class="sk-h" id="ln_people">👤 使用者權限${L.peopleWaiting ? '（' + L.peopleWaiting + ' 件等你處理）' : ''}</h3>
    <p class="help" style="margin:0 0 6px">誰能使用 LINE bot、是什麼角色，<b>一律以這裡為準</b>（待辦清單 Google Sheet 的「成員」分頁會自動同步過去，只給提醒信用；在 Sheet 上改角色不算數）。陌生人第一次叫 bot 會通知你核准，不交給 AI。<b>主管</b>可以指派事項給別人、改別人的期限、取消事項；<b>成員</b>只能改自己的。<b>一對一</b>：勾了才能私下傳訊息給 bot，由群組那位唯讀成員回應、權限跟在群組一樣。也可以在 LINE 私聊回「核准成員 編號」，或在 Telegram 傳 <code>/line 編號 ok</code>。</p>
    <div class="ln-people" style="overflow-x:auto"><table class="hn-table" style="width:100%;font-size:13px"><thead><tr><th style="text-align:left">名字</th><th>狀態</th><th>身分</th><th>一對一</th><th></th></tr></thead><tbody>
    ${(L.owners || []).map((o) => `<tr><td>👑 ${esc(o.name || '（…' + o.uid.slice(-4) + '，還沒登記姓名）')}${o.lineName && o.lineName !== o.name ? ' <small class="help">' + esc(o.lineName) + '</small>' : ''}</td><td>✅ 已核准</td>
      <td><select data-lp-role="${esc(o.uid)}" data-was="管理者"><option>成員</option><option>主管</option><option selected>管理者</option></select></td><td>✅<br><small class="help">一定可以</small></td><td></td></tr>`).join('')}
    ${(L.people || []).filter((x) => !(L.owners || []).some((o) => o.uid === x.uid)).map((x) => { const ok = x.status === 'ok'; return `<tr><td>${esc(x.named ? x.name : (x.lineName || x.name || '（沒有名稱）'))}${x.named && x.lineName && x.lineName !== x.name ? ' <small class="help">' + esc(x.lineName) + '</small>' : ''}${!x.named ? ' <small class="help">（還沒說「我是 姓名」）</small>' : ''}${x.no ? ' <small>#' + x.no + '</small>' : ''}</td>
      <td>${ok ? '✅ 已核准' : x.status === 'no' ? '🚫 停用' : '⏳ 等你核准'}${ok && x.dmAsked ? '<br><small>想一對一</small>' : ''}</td>
      <td><select data-lp-role="${esc(x.uid)}" data-was="${x.role === '主管' ? '主管' : '成員'}" ${ok ? '' : 'disabled'}><option ${x.role !== '主管' ? 'selected' : ''}>成員</option><option ${x.role === '主管' ? 'selected' : ''}>主管</option><option>管理者</option></select></td>
      <td><input type="checkbox" data-lp-dm="${esc(x.uid)}" ${x.dm ? 'checked' : ''} ${ok ? '' : 'disabled'}></td>
      <td style="white-space:nowrap">${!ok ? `<button class="primary" data-lp-ok="${esc(x.uid)}">核准</button>` : ''}${x.status !== 'no' ? `<button data-lp-no="${esc(x.uid)}">停用</button>` : ''}<button data-lp-rm="${esc(x.uid)}" title="從名單移除：下次他叫 bot 會重新請你核准">移除</button></td></tr>`; }).join('')}
    </tbody></table>${(L.owners || []).length || (L.people || []).length ? '' : '<p class="help">（還沒有人）</p>'}</div>
    <p class="help" style="margin:4px 0">身分：<b>成員</b>＝只能改自己的待辦｜<b>主管</b>＝可以指派給別人、改別人的期限、取消事項｜<b>👑 管理者</b>＝主管的權限，再加上可以在 LINE 一對一遙控 Agent Chat（核准別人、/new、/stop…）。Google Sheet 只記成員／主管，管理者在 Sheet 上會寫成主管。</p>
    <div class="sk-row" style="margin-top:6px"><label for="ln_webme">💻 網頁上的我是：</label><select id="ln_webme"><option value="">（自動：有登記姓名的管理者）</option>${(L.owners || []).filter((o) => o.name).map((o) => `<option value="${esc(o.uid)}" ${L.webPerson === o.uid ? 'selected' : ''}>👑 ${esc(o.name)}</option>`).join('')}${(L.people || []).filter((x) => x.status === 'ok' && x.named && x.name && !(L.owners || []).some((o) => o.uid === x.uid)).map((x) => `<option value="${esc(x.uid)}" ${L.webPerson === x.uid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select><span class="help">在 Agent Chat 網頁跟成員說話時，用這個人的名字查「我的待辦」、寫待辦（網頁一律有主管權限）</span></div>
    <p class="help">在 LINE 上：直接傳文字給它；<code>/new</code> 開新對話、<code>/stop</code> 停止、<code>同意 3</code>／<code>不要 3</code> 核准或取消它提出的提醒。目前只收文字。</p>
    <p class="help">⚠️ 你的訊息會經過 LINE 的伺服器（日本），公開通道也會經過 Cloudflare。這台如果是公司電腦，請先確認資安規定允許；工作上的機密資料不要透過 LINE 傳給成員。</p>
    <div class="modal-actions"><span class="spacer"></span><button id="ln_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  wireChannelTabs();
  const act = async (fn) => { try { await fn(); } catch (e) { toast(e.message); } openLine(); };
  $('ln_close').onclick = () => { LN_URL_DIRTY = false; closeModal(); };
  if ($('ln_url')) $('ln_url').addEventListener('input', () => { LN_URL_DIRTY = true; });
  if ($('ln_fix')) $('ln_fix').onclick = () => act(async () => { const r = await api('/api/line/webhook', { method: 'POST', body: JSON.stringify({ publicUrl: t.url }) }); LN_URL_DIRTY = false; toast(r.ok ? '✅ Webhook 重設好了，LINE 測試通過' : '設定好了，但 LINE 測試沒過：' + r.reason); });
  $('ln_save').onclick = () => act(() => api('/api/line', { method: 'PUT', body: JSON.stringify({ agentId: $('ln_agent').value, groupAgentId: $('ln_gagent').value, channelSecret: $('ln_secret').value, channelAccessToken: $('ln_token').value }) }).then(() => { $('ln_secret').value = ''; $('ln_token').value = ''; toast('已儲存'); }));
  $('ln_gsave').onclick = () => act(() => api('/api/line', { method: 'PUT', body: JSON.stringify({ groupAgentId: $('ln_gagent').value, groupWords: $('ln_gwords').value }) }).then(() => toast('已儲存群組設定')));
  if ($('ln_movesafe')) $('ln_movesafe').onclick = async () => { if (await moveSafe(L.groupAgentEffId)) openLine(); };
  $('ln_check').onclick = () => act(async () => { $('ln_check').textContent = '檢查中…'; LINE_CHECK = await api('/api/line/check', { method: 'POST', body: '{}' }); });
  if ($('ln_clear')) $('ln_clear').onclick = () => { if (confirm('移除 LINE 的所有設定（secret、token、配對）？LINE 上的官方帳號不會被刪除。')) act(async () => { LINE_CHECK = null; await api('/api/line', { method: 'PUT', body: JSON.stringify({ clear: true }) }); }); };
  $('ln_tun_on').onclick = () => act(() => api('/api/line/tunnel', { method: 'POST', body: JSON.stringify({ on: true }) }));
  $('ln_tun_off').onclick = () => act(() => api('/api/line/tunnel', { method: 'POST', body: JSON.stringify({ on: false }) }));
  $('ln_wh').onclick = () => act(async () => { const r = await api('/api/line/webhook', { method: 'POST', body: JSON.stringify({ publicUrl: $('ln_url').value }) }); LN_URL_DIRTY = false; toast(r.ok ? '✅ Webhook 設定好了，LINE 測試通過' : '設定好了，但 LINE 測試沒過：' + r.reason); });
  $('ln_pair').onclick = () => act(() => api('/api/line/pair', { method: 'POST', body: '{}' }));
  $('ln_todo').onclick = () => openTodo();
  if ($('ln_cgroups')) $('ln_cgroups').onclick = () => { if (confirm('清除所有已啟用的群組？之後要在群組重新貼配對碼才會再啟用。')) act(() => api('/api/line', { method: 'PUT', body: JSON.stringify({ clearGroups: true }) })); };
  const lp = (uid, method, body) => act(() => api('/api/line/people/' + encodeURIComponent(uid), { method, body: body ? JSON.stringify(body) : undefined }));
  document.querySelectorAll('#modal [data-lp-ok]').forEach((b) => { b.onclick = () => lp(b.dataset.lpOk, 'POST', { ok: true }); });
  document.querySelectorAll('#modal [data-lp-no]').forEach((b) => { b.onclick = () => { if (confirm('停用這個人？之後他叫 bot 不會有任何回應（群組與一對一都是）。')) lp(b.dataset.lpNo, 'POST', { ok: false }); }; });
  document.querySelectorAll('#modal [data-lp-rm]').forEach((b) => { b.onclick = () => { if (confirm('從名單移除？下次他叫 bot 會重新請你核准。')) lp(b.dataset.lpRm, 'DELETE'); }; });
  document.querySelectorAll('#modal [data-lp-dm]').forEach((b) => { b.onchange = () => lp(b.dataset.lpDm, 'POST', { dm: b.checked }); });
  document.querySelectorAll('#modal [data-lp-role]').forEach((b) => { b.onchange = () => {
    const was = b.dataset.was, to = b.value;
    if (to === '管理者' && !confirm('設成管理者後，他可以在 LINE 一對一遙控 Agent Chat（核准別人、停止成員…）。確定？')) { b.value = was; return; }
    if (was === '管理者' && !confirm('取消他的管理者身分，改成「' + to + '」？' + ((L.owners || []).length <= 1 ? '\n⚠️ 他是唯一的管理者，取消後 LINE 上就沒有人能遙控 Agent Chat（網頁照常可以）。' : ''))) { b.value = was; return; }
    act(async () => { await api('/api/line/people/' + encodeURIComponent(b.dataset.lpRole) + '/role', { method: 'POST', body: JSON.stringify({ role: to }) }); toast('✅ 已改成' + to + '（Google Sheet 會同步）'); });
  }; });
  if ($('ln_webme')) $('ln_webme').onchange = () => act(async () => { await api('/api/line/web-person', { method: 'POST', body: JSON.stringify({ uid: $('ln_webme').value }) }); toast('✅ 網頁上的你：' + ($('ln_webme').selectedOptions[0].textContent)); });
  document.querySelectorAll('#modal [data-lo-rm]').forEach((b) => { b.onclick = () => { if (confirm('取消這個帳號的配對？它就不再是管理者，要重新配對才能用。')) act(() => api('/api/line/owners/' + encodeURIComponent(b.dataset.loRm), { method: 'DELETE' })); }; });
  if ($('ln_unpair')) $('ln_unpair').onclick = () => { if (confirm('清除所有已配對的 LINE 帳號？之後要重新配對才能使用。')) act(() => api('/api/line/unpair', { method: 'POST', body: '{}' })); };
}

// ---------- 🧩 Skill：成員提出 → 你核准 → 系統安裝 ----------
let SKILL_PENDING = 0;
async function loadSkillPending() { try { SKILL_PENDING = (await api('/api/skills')).pending || 0; } catch {} renderUsage(); }
const SK_ST = { fetching: '⏳ 下載檢查中', ready: '🟡 等你核准', choose: '🟡 要選擇裝哪一個', failed: '❌ 失敗', installed: '✅ 已安裝', rejected: '🚫 已拒絕' };
async function openSkills() {
  CLI_OPEN = true; CLI_TAB = 'skill';
  let K = { roots: [], extra: [], members: [], requests: [], targets: [], pending: 0 };
  try { K = await api('/api/skills'); } catch (e) { toast(e.message); }
  SKILL_PENDING = K.pending || 0;
  const tsel = (id, cur) => `<select id="${id}">${K.targets.map((t) => `<option value="${esc(t.key)}" ${t.key === cur ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>`;
  const open = K.requests.filter((r) => ['fetching', 'ready', 'choose', 'failed'].includes(r.status));
  const done = K.requests.filter((r) => ['installed', 'rejected'].includes(r.status)).slice(0, 5);
  const card = (r) => {
    const rv = r.review || {};
    let h = `<div class="hn-item sk-card"><div class="grow"><b>#${r.id} ${esc(r.title || r.name || r.source)}</b> <small style="display:inline">${SK_ST[r.status] || esc(r.status)}</small>
      <small>來源：<a href="https://github.com/${esc(r.source.split('@')[0])}" target="_blank" rel="noopener noreferrer">github.com/${esc(r.source)}</a>${r.fromName ? '｜' + esc(r.fromName) + ' 提出' : r.via === 'web' ? '｜你新增的' : ''}｜${fmtTime(r.at)}</small>`;
    if (r.all) h += `<div class="sk-desc">包含：${r.all.map((x) => `<span class="cli-chip" title="${esc(x.description)}">🧩 ${esc(x.name)}</span>`).join(' ')}</div>` +
      (r.skipped && r.skipped.length ? `<div class="sk-bad">⏭ 不會一起裝：${r.skipped.map((x) => esc(x.name + '（' + x.why + '）')).join('、')}${r.skipped.some((x) => x.autoExec) ? '<br>🔴 含會自動執行指令的要單獨申請（在「新增 Skill」貼 <code>' + esc(r.source.split('@')[0]) + '/路徑</code>），經過額外審查才能裝' : ''}</div>` : '');
    else if (r.description) h += `<div class="sk-desc">${esc(r.description)}</div>`;
    if (r.error) h += `<div class="sk-bad">${esc(r.error)}</div>`;
    if (r.status === 'choose') h += `<div class="sk-desc">這個 repo 有好幾個 Skill，要裝哪一個？也可以全部一起裝（一樣先檢查、給你看過再核准）。</div>` +
      `<div class="sk-row"><button class="primary" data-skchoose="${r.id}" data-name="*">📦 全部安裝（${(r.choices || []).length} 個）</button></div>` +
      (r.choices || []).map((c) => `<button data-skchoose="${r.id}" data-name="${esc(c.name)}" title="${esc(c.description)}">${esc(c.name)}</button>`).join(' ');
    if (r.status === 'ready' && r.gate) {
      const g = r.gate, ae = rv.autoExec || [];
      h += `<div class="sk-bad" style="border:2px solid var(--err);border-radius:8px;padding:8px 10px;margin:8px 0">🔴 <b>含會自動執行的指令</b>（${ae.length} 處）：裝了之後，成員或你自己的 Claude 一用到這個 Skill 就會執行，<b>不會再問你</b>。<br>` +
        ae.map((x) => `・${esc(x.file)}：${esc(x.why)}<br><code style="white-space:pre-wrap">${esc(x.text)}</code>`).join('<br>') +
        `<br>${g.cleared ? `✅ 已放行：${esc(g.cleared.who)}${g.cleared.by === 'agent' ? '（🛡 審查員判定通過）' : '（逐行看過）'}${g.cleared.note ? '：' + esc(g.cleared.note) : ''}` :
          `要先經過額外審查放行才能核准。${g.agent ? `<br>🛡 ${esc(g.agent.who)} 判定<b>不通過</b>：${esc(g.agent.note || '')}` : g.reviewer ? `<br>🛡 已交給 ${esc(g.reviewer)} 審查（${fmtTime(g.reviewAsked)}），等它回覆` : ''}`}</div>` +
        `<details ${g.cleared ? '' : 'open'}><summary>SKILL.md 全文</summary><pre class="sk-files" style="white-space:pre-wrap;max-height:360px;overflow:auto">${esc(rv.skillMd || '（讀不到）')}</pre></details>`;
    }
    if (r.status === 'ready') {
      h += `<div class="sk-desc">內容：${rv.fileCount} 個檔案・${Math.max(1, Math.round(rv.bytes / 1024))} KB</div>` +
        (rv.scripts.length ? `<div class="sk-bad">⚠️ 含 ${rv.scriptCount || rv.scripts.length} 個可執行的腳本：${rv.scripts.slice(0, 8).map(esc).join('、')}${rv.scripts.length > 8 ? '…' : ''}<br>Skill 被使用時，成員可能會執行這些腳本。請確認來源可信再安裝。</div>` : '<div class="sk-ok">✅ 沒有可執行的腳本（只有說明文件與資料）</div>') +
        `<details><summary>檔案清單</summary><div class="sk-files">${rv.files.map((f) => `${f.script ? '⚠️ ' : ''}${esc(f.path)} <small style="display:inline">${Math.max(1, Math.round(f.size / 1024))} KB</small>`).join('<br>')}${rv.fileCount > rv.files.length ? '<br>…' : ''}</div></details>` +
        `<div class="sk-row"><label>安裝到</label>${tsel('sk_t_' + r.id, r.targetKey)}</div>` +
        (r.exists ? `<label class="opt sk-bad"><input type="checkbox" id="sk_rep_${r.id}"> ${r.all ? `其中 ${r.existing.length} 個已經存在（${r.existing.map(esc).join('、')}）：取代現有的（舊的會搬到回收區）；不勾就跳過它們` : `同名的 Skill「${esc(r.name)}」已經存在：取代現有的（舊的會搬到回收區）`}</label>` : '');
    }
    h += '</div><div class="acts" style="flex-direction:column">' +
      (r.status === 'ready' && r.gate && !r.gate.cleared ? `<button data-skclear="${r.id}">🔍 我逐行看過了，放行</button><button data-skrev="${r.id}">🛡 交給審查員</button>` : '') +
      (r.status === 'ready' ? `<button class="primary" data-skok="${r.id}" ${r.gate && !r.gate.cleared ? 'disabled title="要先經過額外審查放行"' : ''}>核准安裝</button>` : '') +
      (r.status === 'failed' ? `<button data-skretry="${r.id}">重試</button>` : '') +
      (r.status !== 'fetching' ? `<button data-skno="${r.id}">${r.status === 'failed' ? '移除' : '拒絕'}</button>` : '') + '</div></div>';
    return h;
  };
  const roots = K.roots.map((rt) => `<div class="hn-item"><div class="grow"><b>${esc(rt.label)}</b><small>${esc(rt.root)}</small>
    <div>${rt.skills.length ? rt.skills.map((k) => `<span class="cli-chip" title="${esc(k.description)}">🧩 ${esc(k.title)} <a href="#" data-skrm="${esc(k.name)}" data-root="${esc(rt.root)}" title="移除（搬到回收區）">✕</a></span>`).join(' ') : '<small style="display:inline">（還沒有 Skill）</small>'}</div></div></div>`).join('');
  const extra = K.extra.map((x) => `<div class="hn-item"><div class="grow"><b>${esc(x.cli)}</b> <small style="display:inline">${esc(x.root)}</small><div>${x.found ? (x.skills.length ? x.skills.map((k) => `<span class="cli-chip" title="${esc(k.description)}">🧩 ${esc(k.title)}</span>`).join(' ') : '<small style="display:inline">（沒有 Skill）</small>') : '<small style="display:inline">❔ 找不到這個資料夾（位置還沒在你的電腦上確認）</small>'}</div></div></div>`).join('');
  const body = `${open.length ? '<h3 class="sk-h">待處理的安裝申請</h3>' + open.map(card).join('') : ''}
    <h3 class="sk-h">新增 Skill</h3>
    <p class="help" style="margin:0 0 6px">最簡單的方式：直接跟成員說「幫我找一個做○○的 Skill 裝給 Coder」，它會提出申請。也可以在這裡貼 GitHub 來源（例如 <code>nutlope/hallmark</code> 或 GitHub 網址），系統會先下載檢查，給你看過再安裝。</p>
    <div class="sk-row"><input id="sk_src" placeholder="GitHub 來源，例如 nutlope/hallmark" style="flex:1;min-width:180px">${tsel('sk_tnew', (K.targets[1] || K.targets[0] || {}).key)}<button class="primary" id="sk_add">下載並檢查</button></div>
    <h3 class="sk-h">已安裝（Claude）</h3>${roots}
    <h3 class="sk-h">其他 CLI（只看）</h3>${extra}
    <h3 class="sk-h">每位成員用得到的 Skill</h3>
    <table class="cli-tbl"><tr><th>成員</th><th>Skill</th><th>說明</th></tr>${K.members.map((m) => `<tr><td>${esc(m.name)} <span class="badge ${esc(m.engine)}">${esc(m.engine)}</span></td><td>${m.skills.length ? m.skills.map(esc).join('、') : '—'}</td><td><small>${esc(m.note || '')}</small></td></tr>`).join('')}</table>
    ${done.length ? '<h3 class="sk-h">最近處理過的</h3>' + done.map((r) => `<div class="hn-item"><div class="grow">#${r.id} ${esc(r.title || r.source)} <small style="display:inline">${SK_ST[r.status]}・${fmtTime(r.doneAt || r.at)}${r.status === 'installed' ? '・' + esc(r.targetLabel) + (r.all ? '・裝了 ' + (r.installed || []).length + ' 個' + ((r.kept || []).length ? '、跳過已存在的 ' + r.kept.length + ' 個' : '') : '') : ''}</small></div></div>`).join('') : ''}
    <p class="help">安全：成員只能「提出」安裝，一定要你核准；系統只從 GitHub 公開 repo 下載，先列出檔案與腳本給你看，不會執行 Skill 裡的任何東西。移除會搬到回收區（Agent Chat 的 data/skills-trash），可以找回。</p>`;
  const tabs = [['login', '🔑 登入'], ['mcp', '🔌 MCP'], ['skill', '🧩 Skill' + (SKILL_PENDING ? ' (' + SKILL_PENDING + ')' : '')]].map(([k, t]) => `<button data-ctab="${k}" class="${CLI_TAB === k ? 'primary' : ''}">${t}</button>`).join('');
  const keep = $('modal').querySelector('.cli-body'), top = keep && CLI_TAB === 'skill' ? keep.scrollTop : 0;
  openModal(`<h2>🧰 CLI 狀態</h2>
    <p class="lead">Skill 是給成員的「工作說明書＋工具包」。成員提出、你核准，系統替你安裝，不用打指令。</p>
    <div class="cli-tabs">${tabs}</div>
    <div class="cli-body">${body}</div>
    <div class="modal-actions"><span class="spacer"></span><button id="cli_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  if (top) $('modal').querySelector('.cli-body').scrollTop = top;
  const act = async (url, payload) => { try { await api(url, { method: 'POST', body: JSON.stringify(payload || {}) }); } catch (e) { toast(e.message); } openSkills(); };
  document.querySelectorAll('[data-ctab]').forEach((b) => (b.onclick = () => (b.dataset.ctab === 'skill' ? openSkills() : openCliStatus(b.dataset.ctab))));
  $('cli_close').onclick = () => { CLI_OPEN = false; closeModal(); };
  $('sk_add').onclick = () => { const v = $('sk_src').value.trim(); if (v) act('/api/skills/requests', { source: v, target: $('sk_tnew').value }); };
  document.querySelectorAll('[data-skok]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.skok, r = K.requests.find((x) => String(x.id) === id), sc = r && r.review && r.review.scripts.length;
    if (!confirm('確定安裝「' + ((r && (r.title || r.name)) || '') + '」？' + (sc ? '\n⚠️ 它含 ' + sc + ' 個可執行的腳本。' : ''))) return;
    act('/api/skills/requests/' + id + '/approve', { target: $('sk_t_' + id).value, replace: !!($('sk_rep_' + id) && $('sk_rep_' + id).checked) });
  }));
  document.querySelectorAll('[data-skno]').forEach((b) => (b.onclick = () => act('/api/skills/requests/' + b.dataset.skno + '/reject')));
  document.querySelectorAll('[data-skrev]').forEach((b) => (b.onclick = () => act('/api/skills/requests/' + b.dataset.skrev + '/review')));
  document.querySelectorAll('[data-skclear]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.skclear;
    openModal2(`<h2>🔍 放行 Skill 申請 #${esc(id)}？</h2>
      <p class="lead">請確定你已經看懂每一個<b>會自動執行的指令</b>在做什麼。放行後還要再按「核准安裝」才會裝。</p>
      <div class="field"><label>一句話備註（可留空），例如：只是跑 git status</label><input id="skc_note" maxlength="200"></div>
      <div class="field"><label>輸入登入密碼確認（表示是你本人看過）</label><input id="skc_pw" type="password" autocomplete="current-password"></div>
      <div class="modal-actions"><span class="spacer"></span><button id="skc_no">取消</button><button class="primary" id="skc_ok">放行</button></div>`);
    $('skc_no').onclick = () => closeModal2();
    $('skc_ok').onclick = async () => {
      try { await api('/api/skills/requests/' + id + '/clear', { method: 'POST', body: JSON.stringify({ password: $('skc_pw').value, note: $('skc_note').value }) }); closeModal2(); toast('✅ 已放行 #' + id + '，請再按「核准安裝」'); openSkills(); }
      catch (e) { toast(e.message); }
    };
  }));
  document.querySelectorAll('[data-skretry]').forEach((b) => (b.onclick = () => act('/api/skills/requests/' + b.dataset.skretry + '/retry')));
  document.querySelectorAll('[data-skchoose]').forEach((b) => (b.onclick = () => act('/api/skills/requests/' + b.dataset.skchoose + '/choose', { skill: b.dataset.name })));
  document.querySelectorAll('[data-skrm]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); if (confirm('移除 Skill「' + b.dataset.skrm + '」？（搬到回收區，可以找回）')) act('/api/skills/remove', { root: b.dataset.root, name: b.dataset.skrm }); }));
}

// ---------- 🧰 CLI 狀態（只看不改）----------
let CLI_OPEN = false, CLI_TAB = 'login';
const CLI_ICON = { ok: '✅', no: '❌', warn: '⚠️', unknown: '❔', fail: '❌', configured: '⚙️', off: '⏸' };
async function openCliStatus(tab) {
  CLI_TAB = tab || CLI_TAB; CLI_OPEN = true;
  let S = { engines: [], members: [] };
  try { S = await api('/api/clistatus'); } catch (e) { toast(e.message); }
  if (CLI_TAB === 'skill') return openSkills();
  const tabs = [['login', '🔑 登入'], ['mcp', '🔌 MCP'], ['skill', '🧩 Skill' + (SKILL_PENDING ? ' (' + SKILL_PENDING + ')' : '')]].map(([k, t]) => `<button data-ctab="${k}" class="${CLI_TAB === k ? 'primary' : ''}">${t}</button>`).join('');
  const when = S.running ? '檢查中…（第一次可能要一分鐘，MCP 會實際連線檢查）' : S.at ? '上次檢查：' + fmtTime(S.at) : '還沒檢查過';
  let body = '';
  if (!S.engines.length) body = `<p class="help">${S.running ? '⏳ 檢查中，完成後會自動更新…' : '按「🔄 重新檢查」開始。'}</p>`;
  else if (CLI_TAB === 'login') {
    body = S.engines.map((e) => {
      const l = e.login || {};
      const st = !e.installed ? '❌ 找不到這個 CLI（沒安裝，或路徑沒設定）' : `${CLI_ICON[l.state] || '❔'} ${esc(l.detail || '無法判斷')}${l.email ? '｜' + esc(l.email) : ''}${l.org ? '｜' + esc(l.org) : ''}`;
      const lr = l.lastRun ? `<small>最近一次成員執行：${l.lastRun.ok ? '✅ 正常' : '⚠️ ' + esc(l.lastRun.err || '失敗')}・${fmtTime(l.lastRun.at)}</small>` : '';
      const help = e.installed && l.state !== 'ok' ? `<small>👉 ${esc(e.loginHelp)}</small>` : '';
      return `<div class="hn-item"><div class="grow"><b>${esc(e.name)}</b> <span class="cli-ver">${e.version ? esc(e.version) : e.installed ? '版本不明' : ''}</span><div>${st}</div>${l.source ? ` <small>（依據：${esc(l.source)}）</small>` : ''}${lr}${help}</div></div>`;
    }).join('') + '<p class="help">登入要在這台電腦的 PowerShell 做（網頁無法替你登入）；登入後按「🔄 重新檢查」。</p>';
  } else {
    const srv = (list) => list.length ? list.map((x) => `<span class="cli-chip" title="${esc(x.detail || '')}">${CLI_ICON[x.status] || '❔'} ${esc(x.name)}</span>`).join(' ') : '<small>（沒有設定 MCP）</small>';
    body = S.engines.filter((e) => e.installed).map((e) => `<h3 style="margin:12px 0 4px;font-size:14px">${esc(e.name)}</h3>` + e.mcp.map((m) =>
      `<div class="hn-item"><div class="grow">${m.cwd ? `<small>📁 ${esc(m.cwd)}</small>` : ''}<div>${m.unknown ? '❔ 無法判斷' : srv(m.servers)}</div><small>來源：${esc(m.source)}</small></div></div>`).join('')).join('') +
      `<h3 style="margin:14px 0 4px;font-size:14px">每位成員實際用得到的 MCP</h3>
      <table class="cli-tbl"><tr><th>成員</th><th>MCP</th><th>說明</th></tr>${S.members.map((m) => `<tr><td>${esc(m.name)} <span class="badge ${esc(m.engine)}">${esc(m.engine)}</span></td>
        <td>${m.servers.length ? m.servers.map(esc).join('、') : '—'}</td><td><small>${esc(m.note || '')}</small></td></tr>`).join('')}</table>
      <p class="help">✅ 連線正常　❌ 連不上　⚠️ 需要登入或核准　⚙️ 已設定（沒有連線檢查）　⏸ 已停用。<br>只看不改：要新增或修改 MCP，請在 PowerShell 用各 CLI 自己的指令（例如 <code>claude mcp add</code>、<code>codex mcp add</code>），改完按「🔄 重新檢查」。這裡不顯示任何指令參數、網址或金鑰。</p>`;
  }
  openModal(`<h2>🧰 CLI 狀態</h2>
    <p class="lead">三個 CLI（和本地 LLM 伺服器）的登入與 MCP 串接，以及每位成員實際用得到哪些 MCP。只用不耗額度的查詢指令，不會改任何設定。</p>
    <div class="cli-tabs">${tabs}<span class="spacer"></span><small>${esc(when)}</small></div>
    <div class="cli-body">${body}</div>
    <div class="modal-actions"><span class="spacer"></span><button id="cli_close">關閉</button><button class="primary" id="cli_refresh" ${S.running ? 'disabled' : ''}>${S.running ? '檢查中…' : '🔄 重新檢查'}</button></div>`);
  $('modal').classList.add('wide');
  document.querySelectorAll('[data-ctab]').forEach((b) => (b.onclick = () => openCliStatus(b.dataset.ctab)));
  $('cli_close').onclick = () => { CLI_OPEN = false; closeModal(); };
  $('cli_refresh').onclick = async () => { $('cli_refresh').disabled = true; $('cli_refresh').textContent = '檢查中…'; try { await api('/api/clistatus/refresh', { method: 'POST' }); } catch (e) { toast(e.message); } };
}

async function openReport(preset) {
  let list = { reports: [], dir: '' };
  try { list = await api('/api/diag/reports'); } catch {}
  const mem = agents.map((a) => `<option value="${esc(a.id)}" ${preset && preset.agentId === a.id ? 'selected' : ''}>${esc(label(a))}</option>`).join('');
  const dl = (r) => `<a href="${withToken('/api/diag/reports/' + encodeURIComponent(r.name))}" download>${esc(r.name)}</a> <small>${Math.round(r.size / 1024)} KB・${fmtTime(r.at)}</small>`;
  openModal(`<h2>🐞 問題回報</h2>
    <p class="lead">出問題時按這裡：系統會把版本、環境、CLI 版本、成員狀態、任務進度、最近的錯誤與伺服器紀錄整理成<b>一個 .md 檔</b>。把檔案拖進 Claude 的對話就能排查。密碼、token、API 金鑰與成員環境變數的值會自動遮掉。</p>
    <div class="field full"><label>發生了什麼事？（越具體越好：做了什麼、預期什麼、實際看到什麼）</label>
      <textarea id="rp_desc" rows="4" placeholder="例如：EM 報表組的阿資交接後沒有動作，畫面一直顯示工作中">${esc((preset && preset.description) || '')}</textarea></div>
    <div class="form-grid">
      <div class="field"><label>相關成員（可不選）</label><select id="rp_agent"><option value="">—</option>${mem}</select></div>
      <div class="field"><label>相關任務編號（可不填）</label><input id="rp_task" type="number" min="1" placeholder="例如 12"></div>
    </div>
    <label class="opt"><input type="checkbox" id="rp_chat"> 附上每位成員最近 15 則對話內容（比較好查，但可能含工作資料；不勾只附錯誤訊息）</label>
    <div id="rp_out"></div>
    ${list.reports.length ? `<h3 style="margin:14px 0 6px;font-size:14px">之前的回報</h3><div class="hn-list">${list.reports.slice(0, 8).map((r) => `<div class="hn-item"><div class="grow">${dl(r)}</div></div>`).join('')}</div>
      <p class="help">也存在電腦的 <code>${esc(list.dir)}</code></p>` : ''}
    <div class="modal-actions"><span class="spacer"></span><button id="rp_close">關閉</button><button class="primary" id="rp_go">📦 產生回報檔</button></div>`);
  $('rp_close').onclick = closeModal;
  $('rp_go').onclick = async () => {
    $('rp_go').disabled = true; $('rp_go').textContent = '整理中…';
    try {
      const r = await api('/api/diag/report', { method: 'POST', body: JSON.stringify({ description: $('rp_desc').value, agentId: $('rp_agent').value,
        taskId: $('rp_task').value, includeChat: $('rp_chat').checked, uiVersion: UI_VERSION }) });
      const url = withToken('/api/diag/reports/' + encodeURIComponent(r.name));
      $('rp_out').innerHTML = `<div class="rp-ok">✅ 已產生 <b>${esc(r.name)}</b>（${Math.round(r.size / 1024)} KB），已開始下載。<br>
        把這個檔案拖進 Claude 的對話就可以了。也存在電腦的 <code>${esc(r.path)}</code><br><a href="${url}" download>再下載一次</a></div>`;
      const a = document.createElement('a'); a.href = url; a.download = r.name; document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { toast(e.message); }
    $('rp_go').disabled = false; $('rp_go').textContent = '📦 再產生一份';
  };
}
// 網頁端的錯誤也記下來（附在問題回報裡）；每次開啟頁面最多送 30 筆
let clientErrSent = 0;
function reportClientError(kind, message, where) {
  if (clientErrSent++ >= 30 || !message) return;
  fetch(withToken('/api/diag/client-error'), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, message: String(message).slice(0, 800), where: String(where || '').slice(0, 300) }) }).catch(() => {});
}
window.addEventListener('error', (e) => reportClientError('js', e.message, (e.filename || '') + ':' + (e.lineno || '') + ':' + (e.colno || '')));
window.addEventListener('unhandledrejection', (e) => reportClientError('promise', e.reason && (e.reason.stack || e.reason.message || e.reason), ''));

// ---------- ⏰ 排程 ----------
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const TIMER_STATUS = { ok: '✅ 無異常', alert: '🔔 有異常', failed: '❌ 失敗', stopped: '⏹ 停止', interrupted: '⚠️ 中斷', skipped: '⏭ 略過', queued: '🕒 排隊', started: '⚙️ 開始',
  idle: '💤 沒有待辦（沒叫醒成員）', paused: '⏸ 成員暫停', resumed: '▶️ 自動恢復' };
// ---------- 📡 通訊管道：Telegram 與 LINE 統一在這裡管 ----------
// 同一套規則：① 連線（bot token／channel 密鑰）→ ② 配對（誰可以用）→ ③ 指派（交給哪位成員）。成員設定只顯示摘要
let LN_ST = null; // LINE 狀態（側邊欄的燈號用）
async function loadLineStatus() { try { LN_ST = await api('/api/line'); renderUsage(); } catch {} }
const lineDot = () => (!LN_ST || !LN_ST.configured ? 'off' : LN_ST.listening && LN_ST.tunnel && LN_ST.tunnel.state === 'on' ? 'connected' : 'error');
function channelTabs(active) {
  const tab = (k, label) => `<button type="button" data-chtab="${k}" class="${active === k ? 'primary' : ''}">${label}</button>`;
  return `<div class="sk-row" style="margin:-4px 0 12px">${tab('overview', '📡 總覽')}${tab('telegram', '📱 Telegram')}${tab('line', '💚 LINE')}</div>`;
}
function wireChannelTabs() { document.querySelectorAll('[data-chtab]').forEach((b) => (b.onclick = () => openChannels(b.dataset.chtab))); }
// 一位成員接了哪些管道（成員設定與總覽共用）
function channelSummary(a, L) {
  const t = a.telegram || {}, out = [];
  if (t.prefix) out.push('📱 主 bot 前綴 ' + t.prefix);
  if (t.hasBotToken) out.push('📱 專屬 bot' + (t.groups ? '（含群組）' : ''));
  if ((t.userIds || []).length) out.push('📱 只接受 ' + t.userIds.map((u) => (t.names || {})[u] || u).join('、'));
  if (L && L.agentId === a.id) out.push('💚 LINE 一對一');
  if (L && L.groupAgentId === a.id) out.push('💚 LINE 群組' + (L.groupWords ? '（呼叫詞：' + L.groupWords + '）' : ''));
  return out.length ? out.join('｜') : '沒有接任何管道（主 bot 可以用 /to ' + a.name + ' 切換過來）';
}
async function openChannels(tab = 'overview') {
  if (tab === 'telegram') { openModal(channelTabs('telegram') + '<div id="tgModal"></div>'); $('modal').classList.add('wide'); wireChannelTabs(); loadTelegram().then(renderTelegramForm); return; }
  if (tab === 'line') { openLine(); return; }
  let C, L; try { [C, L] = await Promise.all([api('/api/config'), api('/api/line')]); } catch (e) { toast(e.message); return; }
  CFG = C; LN_ST = L;
  const tgOk = TG && TG.hasToken && TG.state === 'connected', lnOk = L.configured && L.listening;
  openModal(`<h2>📡 通訊管道</h2>${channelTabs('overview')}
    <p class="lead">Telegram 和 LINE 用同一套規則：<b>① 連線</b>（bot 的 token／密鑰）→ <b>② 配對</b>（誰可以用）→ <b>③ 指派</b>（交給哪位成員）。連線與配對在上面的分頁，指派在下面這張表。</p>
    <div class="ln-chips"><span class="cli-chip">${tgOk ? '✅' : '❔'} 📱 Telegram 主 bot${TG && TG.username ? '：@' + esc(TG.username) : '：還沒連線'}${TG && TG.allowedCount ? '｜配對 ' + TG.allowedCount + ' 人' : ''}</span>
      <span class="cli-chip">${lnOk ? '✅' : '❔'} 💚 LINE${L.bot ? '：' + esc(L.bot.name) : L.configured ? '' : '：還沒設定'}${L.allowedCount ? '｜配對 ' + L.allowedCount + ' 人' : ''}${L.peopleWaiting ? '｜👥 ' + L.peopleWaiting + ' 位等你核准' : ''}${L.groups ? '｜群組 ' + L.groups + ' 個' : ''}</span></div>
    <table class="ch-table" style="width:100%;border-collapse:collapse;margin-top:10px">
      <thead><tr><th style="text-align:left;padding:6px">成員</th><th style="text-align:left;padding:6px">接了哪些管道</th><th></th></tr></thead>
      <tbody>${C.agents.map((a) => `<tr style="border-top:1px solid var(--line,#ddd)"><td style="padding:6px;white-space:nowrap">${esc(a.avatar && a.avatar.length <= 4 ? a.avatar : '')} ${esc(a.name)}${a.standalone ? '' : ' <span class="help">（工作流程）</span>'}</td>
        <td style="padding:6px" class="help">${esc(channelSummary(a, L))}</td><td style="padding:6px;text-align:right"><button data-chedit="${esc(a.id)}">設定</button></td></tr>`).join('')}</tbody></table>
    <p class="help">📱 主 bot 是你的遙控器：任何成員都可以用 <code>/to 名稱</code> 切過去。<b>獨立成員</b>可以另外有前綴（例如 <code>/記帳</code>）或自己的專屬 bot（適合家人、同事一起用）。💚 LINE 一個官方帳號只能有一位成員負責一對一、一位負責群組。</p>
    <div class="modal-actions"><span class="spacer"></span><button id="ch_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  wireChannelTabs();
  $('ch_close').onclick = closeModal;
  document.querySelectorAll('[data-chedit]').forEach((b) => (b.onclick = () => openMemberChannels(b.dataset.chedit, { onSaved: () => openChannels('overview') })));
}
// 一位成員的通訊設定（第二層視窗；從成員設定或總覽打開）
async function openMemberChannels(id, { onSaved } = {}) {
  let C, L; try { [C, L] = await Promise.all([api('/api/config'), api('/api/line')]); } catch (e) { toast(e.message); return; }
  const a = C.agents.find((x) => x.id === id); if (!a) { toast('找不到這位成員'); return; }
  const t = a.telegram || {}, sa = !!a.standalone;
  openModal2(`<h2>📡 ${esc(a.name)} 的通訊管道</h2>
    <h3 class="sk-h">📱 Telegram</h3>
    ${sa ? `<div class="fgrid">
      <div class="field"><label>主 bot 前綴（選填）</label><input id="mc_prefix" value="${esc(t.prefix || '')}" placeholder="例如 /記帳" maxlength="12"><span class="help">在主 bot 傳「/記帳 午餐 120」就交給它</span></div>
      <div class="field"><label>專屬 bot token（選填）</label><input id="mc_token" ${SECRET_ATTR} placeholder="${t.hasBotToken ? '已設定（bot ' + esc(t.botHint) + '），留空就不變' : '在 BotFather 另外開一個 bot，貼上 token'}">
        ${t.hasBotToken ? '<label class="opt"><input type="checkbox" id="mc_clear"> 移除專屬 bot</label>' : ''}<span class="help">那個聊天的每句話都交給它（適合「對」「撤銷」這種接續對話）</span></div>
      <div class="field full"><label>只接受這些帳號（留空＝所有配對過的帳號）</label><input id="mc_users" value="${esc((t.userIds || []).map((u) => ((t.names || {})[u] ? u + '=' + t.names[u] : String(u))).join(', '))}" placeholder="${TG && TG.allowedIds && TG.allowedIds.length ? '已配對：' + esc(TG.allowedIds.join(', ')) : '例如 123456789=Jack, 987654321=YC'}">
        <span class="help">寫成「ID=名稱」，它收到的每則訊息前面會加上【傳訊者：名稱】</span>
        <label class="opt"><input type="checkbox" id="mc_groups" ${t.groups ? 'checked' : ''}> 專屬 bot 接受群組訊息（要先在 BotFather 執行 /setprivacy → Disable；一定要填帳號名單）</label></div>
    </div>` : `<p class="help">「${esc(a.name)}」在工作流程裡：用主 bot 傳 <code>/to ${esc(a.name)}</code> 就能切過去跟它說話。前綴與專屬 bot 只給「🧍 獨立成員」。</p>`}
    <h3 class="sk-h">💚 LINE</h3>
    ${L.configured ? `<label class="opt"><input type="checkbox" id="mc_ldm" ${L.agentId === id ? 'checked' : ''}> LINE 一對一的訊息交給它</label>
      <label class="opt"><input type="checkbox" id="mc_lgroup" ${L.groupAgentId === id ? 'checked' : ''}> LINE 群組交給它</label>
      <input id="mc_lwords" value="${esc(L.groupWords || '')}" placeholder="群組呼叫詞（選填，例如：待辦）" style="margin-top:6px">
      <span class="help">勾了會取代原本負責的成員（目前：一對一 ${esc(L.agentName || '—')}、群組 ${esc(L.groupAgentName || '—')}）。🔒 群組只能交給唯讀成員。</span>`
      : '<p class="help">LINE 還沒設定：到「📡 通訊管道」→「💚 LINE」分頁貼上 channel 密鑰。</p>'}
    <div class="modal-actions"><span class="spacer"></span><button id="mc_cancel">取消</button><button class="primary" id="mc_save">儲存</button></div>`);
  $('mc_cancel').onclick = closeModal2;
  $('mc_save').onclick = async () => {
    const body = {};
    if (sa) body.telegram = { prefix: $('mc_prefix').value, botToken: $('mc_token').value, clearBotToken: !!($('mc_clear') && $('mc_clear').checked), userIds: $('mc_users').value, groups: $('mc_groups').checked };
    if (L.configured) body.line = { dm: $('mc_ldm').checked, group: $('mc_lgroup').checked, words: $('mc_lwords').value };
    try { await api('/api/agents/' + id + '/channels', { method: 'PUT', body: JSON.stringify(body) }); toast('✅ 已儲存 ' + a.name + ' 的通訊設定'); closeModal2(); loadTelegram(); loadLineStatus(); if (onSaved) onSaved(); }
    catch (e) { toast(e.message); }
  };
}

// ---------- 📊 資料表（唯讀資料表的管理頁＋新增／編輯表單）----------
// ---------- 📚 文件資料夾：只設定讀哪個資料夾；怎麼用寫在成員人設「## 文件資料夾：名稱」 ----------
const DOC_RULE_EX = (n) => ['副檔名: html, htm', '更新間隔: 10', '附上時機: ' + n + ', 章, 規定, 要求', '章節號: ' + n + '_{n}_', '最多段數: 4', '每段字數: 800',
  '排除: ', '- 只根據系統附上的段落回答，並註明來源檔名；提醒「以內網正式版為準」。', '- 系統讀不了 PDF；問到 PDF 的內容，請告訴使用者要自己開檔確認。', '- 找不到或讀不到時照實說，不要自己編。'].join('\n');
