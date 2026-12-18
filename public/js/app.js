// Agent Chat 前端：更新／重新啟動、登入、啟動（init 一定在最後）
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---------- ⬆️ 更新／重新啟動 ----------
async function openUpdate() {
  let st;
  try { st = await api('/api/update'); } catch (e) { toast(e.message); return; }
  const busyNote = (st.busy.length ? st.busy.join('、') + ' 正在工作' : '') + (st.tasks ? (st.busy.length ? '，' : '') + '有 ' + st.tasks + ' 件任務進行中' : '');
  openModal(`<h2>⬆️ 更新／重新啟動</h2>
    <p class="lead">目前是 v${esc(st.version)}。更新會從 GitHub 下載新版本，然後自動重新啟動；新版本如果起不來，會自動退回原本的版本。</p>
    ${st.failed ? `<div class="warn-box">⚠️ 上次更新到 ${esc(st.failed.toVersion || st.failed.to || '')} 後無法啟動，已自動退回 v${esc(st.failed.fromVersion || '')}。<button id="up_failrep">🐞 產生問題回報</button><button id="up_failok">知道了</button></div>` : ''}
    ${st.launcher ? '' : `<div class="warn-box">這次不是用新版 start.bat 啟動的，沒辦法自動重啟。請關掉黑色視窗、重新執行 start.bat 一次，之後就能一鍵更新。</div>`}
    <div id="up_info" class="help">檢查中…</div>
    ${busyNote ? `<p class="help warn-line">⚠️ ${esc(busyNote)}：重新啟動會中斷正在進行的工作（任務會暫停，之後回覆就能繼續）。</p>` : ''}
    <p class="help">沒勾「記住這台電腦」的話，重新啟動後要再輸入一次密碼。</p>
    <div class="modal-actions"><button id="up_restart" ${st.launcher ? '' : 'disabled'}>🔄 只重新啟動</button><span class="spacer"></span><button id="up_close">關閉</button><button class="primary" id="up_go" disabled>⬆️ 更新並重新啟動</button></div>`);
  $('up_close').onclick = closeModal;
  if ($('up_failok')) $('up_failok').onclick = async () => { await api('/api/update/failed', { method: 'DELETE' }).catch(() => {}); openUpdate(); };
  if ($('up_failrep')) $('up_failrep').onclick = () => openReport({ description: '一鍵更新後新版本無法啟動，已自動退回' });
  const confirmBusy = () => !busyNote || confirm(busyNote + '，重新啟動會中斷。確定嗎？');
  $('up_restart').onclick = async () => {
    if (!confirmBusy()) return;
    try { await api('/api/restart', { method: 'POST' }); waitRestart('重新啟動中…'); } catch (e) { toast(e.message); }
  };
  let ck;
  try { ck = await api('/api/update/check', { method: 'POST' }); } catch (e) { $('up_info').textContent = '⚠️ ' + e.message; return; }
  if (!$('up_info')) return;
  if (!ck.ok) { $('up_info').innerHTML = '⚠️ ' + esc(ck.error); return; }
  UPD_BADGE = ck.behind > 0; renderUsage();
  if (!ck.behind) { $('up_info').innerHTML = '✅ 已經是最新版（' + esc(ck.branch) + ' ' + esc(ck.head) + '）'; return; }
  $('up_info').innerHTML = `<b>有新版本${ck.remoteVersion ? ' v' + esc(ck.remoteVersion) : ''}</b>（${ck.behind} 個更新）：<ul class="up-list">${ck.commits.map((c) => '<li>' + esc(c.replace(/^\w+ /, '')) + '</li>').join('')}</ul>` +
    (ck.dirty.length ? `<p class="warn-line">⚠️ 這些檔案你改過：${esc(ck.dirty.join('、'))}。${ck.dirty.length === 1 && ck.dirty[0] === 'start.bat' ? '更新時會自動把你的 set 設定搬到 local-settings.txt，再換成新的 start.bat。' : '為了不蓋掉你的修改，要先還原才能更新。'}</p>` : '');
  $('up_go').disabled = !st.launcher;
  $('up_go').onclick = async () => {
    if (!confirmBusy()) return;
    $('up_go').disabled = true; $('up_go').textContent = '更新中…';
    try {
      const r = await api('/api/update', { method: 'POST' });
      if (r.upToDate) { toast('已經是最新版'); return openUpdate(); }
      if (!r.restarting) { $('up_info').innerHTML = '✅ 已下載新版本，但' + esc(r.note || '沒辦法自動重啟'); return; }
      waitRestart('已更新到 ' + (r.toVersion ? 'v' + r.toVersion : r.to) + '，重新啟動中…');
    } catch (e) { toast(e.message); $('up_go').disabled = false; $('up_go').textContent = '⬆️ 更新並重新啟動'; }
  };
}
// 等伺服器重新啟動完成（started 時間變了）再重新整理頁面
async function waitRestart(msg) {
  let before = null;
  try { before = (await fetch('/api/info', { cache: 'no-store' }).then((r) => r.json())).started; } catch {}
  openModal(`<h2>🔄 ${esc(msg)}</h2><p class="lead" id="wr_t">通常 5～15 秒，好了會自動重新整理。</p>`);
  const t0 = Date.now();
  const tick = async () => {
    try {
      const r = await fetch('/api/info', { cache: 'no-store' });
      if (r.status === 401) { location.reload(); return; } // 新的伺服器起來了，只是要重新登入
      const j = await r.json();
      if (j.started && j.started !== before) { location.reload(); return; }
    } catch {}
    if (Date.now() - t0 > 120000) { $('wr_t').innerHTML = '超過 2 分鐘還沒好。請看電腦上的黑色視窗有沒有錯誤訊息，或在 Telegram 傳 /report。'; return; }
    setTimeout(tick, 1000);
  };
  setTimeout(tick, 1500);
}

// 🔑 修改登入密碼：要目前的密碼；成功後其他裝置（手機、記住的電腦）都要用新密碼重新登入
async function openPassword() {
  let info = {}; try { info = await api('/api/info'); } catch {}
  if (info.passwordFromEnv) {
    openModal(`<h2>🔑 修改密碼</h2><p class="lead">目前的密碼是用 <code>ACCESS_TOKEN</code> 設定的（在 local-settings.txt 或 start.bat）。請直接改那一行；或把那一行刪掉、重新啟動後，就能在這裡改。</p>
      <div class="modal-actions"><span class="spacer"></span><button class="primary" id="pw_close">知道了</button></div>`);
    $('pw_close').onclick = closeModal; return;
  }
  openModal(`<h2>🔑 修改密碼</h2>
    <p class="lead">改好之後，其他裝置（手機、勾過「記住這台電腦」的電腦）都要用新密碼重新登入；這個瀏覽器不用。新密碼至少 10 個字元，建議用好記的一句話。</p>
    <form onsubmit="return false"><input type="text" name="username" value="agent-chat" autocomplete="username" hidden>
      <div class="field"><label>目前的密碼</label><input id="pw_cur" type="password" autocomplete="current-password"></div>
      <div class="field"><label>新密碼</label><input id="pw_new" type="password" autocomplete="new-password"></div>
      <div class="field"><label>再輸入一次新密碼</label><input id="pw_new2" type="password" autocomplete="new-password"></div></form>
    <p id="pw_err" class="seg-error"></p>
    <p class="help">忘記密碼時：關掉黑色視窗，刪除 data\\admin-password-hash.json 後重開 start.bat，會顯示新的隨機密碼。</p>
    <div class="modal-actions"><span class="spacer"></span><button id="pw_cancel">取消</button><button class="primary" id="pw_ok">修改密碼</button></div>`);
  $('pw_cancel').onclick = closeModal;
  $('pw_ok').onclick = async () => {
    const cur = $('pw_cur').value, nx = $('pw_new').value;
    if (nx !== $('pw_new2').value) { $('pw_err').textContent = '兩次輸入的新密碼不一樣'; return; }
    if (nx.length < 10) { $('pw_err').textContent = '新密碼至少 10 個字元'; return; }
    $('pw_ok').disabled = true;
    try { await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ current: cur, next: nx }) }); closeModal(); toast('✅ 密碼已修改，其他裝置要用新密碼重新登入'); }
    catch (e) { $('pw_err').textContent = e.message; $('pw_ok').disabled = false; }
  };
  setTimeout(() => $('pw_cur') && $('pw_cur').focus(), 50);
}
function openLogout() {
  openModal(`<h2>🔒 登出</h2>
    <p class="lead">登出後要重新輸入密碼。如果手機或別台電腦曾勾「記住這台電腦」而你不再信任它，選「登出所有裝置」。</p>
    <div class="modal-actions"><button id="lo_all">登出所有裝置</button><span class="spacer"></span><button id="lo_cancel">取消</button><button class="primary" id="lo_one">登出這個瀏覽器</button></div>`);
  const go = async (all) => {
    try { await api('/api/auth/logout', { method: 'POST', body: JSON.stringify({ all }) }); } catch {}
    location.reload();
  };
  $('lo_cancel').onclick = closeModal;
  $('lo_one').onclick = () => go(false);
  $('lo_all').onclick = () => { if (confirm('所有裝置（包含記住的電腦、手機）都要重新登入，確定嗎？')) go(true); };
}
function showLogin(message) {
  let remember = true;
  try { remember = localStorage.getItem('agentchat_remember') !== '0'; } catch {}
  openModal(`<h2>Agent Chat 安全登入</h2>
    <p class="lead">輸入第一次啟動時黑色視窗顯示的管理密碼（或 start.bat 設定的 ACCESS_TOKEN）。忘記密碼：關掉黑色視窗，刪除 data\\admin-password-hash.json 後重開 start.bat，會顯示新密碼。</p>
    <form id="authForm" onsubmit="return false">
      <input type="text" name="username" value="agent-chat" autocomplete="username" hidden>
      <div class="field"><input id="authSecret" type="password" placeholder="管理密碼" autocomplete="current-password"></div>
      <label class="opt"><input type="checkbox" id="authRemember" ${remember ? 'checked' : ''}> 記住這台電腦 30 天（伺服器重開、更新後也不用重新登入；公用電腦請不要勾）</label>
    </form>
    <p id="authError" class="seg-error">${esc(message || '')}</p>
    <div class="modal-actions"><button id="authSubmit" class="primary">登入</button></div>`);
  async function submit() {
    const password = $('authSecret').value, rem = $('authRemember').checked;
    try { localStorage.setItem('agentchat_remember', rem ? '1' : '0'); } catch {}
    $('authSubmit').disabled = true;
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: password, remember: rem }) });
      if (!r.ok) throw new Error('密碼不正確或暫時鎖定，請檢查伺服器設定');
      closeModal();
      await init();
    } catch (e) { $('authError').textContent = e.message; }
    finally { if ($('authSubmit')) $('authSubmit').disabled = false; }
  }
  $('authSubmit').onclick = submit;
  $('authSecret').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  $('authSecret').focus();
}
init();
