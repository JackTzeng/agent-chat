// Agent Chat 前端：即時事件（SSE）、暫停／重啟專案
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---- 即時事件 ----
function connectEvents() {
  const es = new EventSource(withToken('/api/events'));
  es.onmessage = (msg) => {
    const ev = JSON.parse(msg.data);
    if (window.Office && ev.agentId !== '*') Office.event(ev);
    if (ev.kind === 'agents-changed') { refreshAgents(); loadWorkflow().then(() => current === ALL && updateTop()); return; }
    if (ev.kind === 'usage') { loadUsage(); return; }
    if (ev.kind === 'feedback-status') { refreshFbBadge(); if (modalShowing('fb_close')) openFeedback(); return; }
    if (ev.kind === 'feedback') { refreshFbBadge(); if (modalShowing('fb_close')) openFeedback(); toast('🐞 收到錯誤回報 #' + ev.id + '（' + ev.who + '→' + ev.agent + '）：' + ev.text); return; }
    if (ev.kind === 'line') { loadLineStatus(); if (modalShowing('ln_close')) openLine(); return; }
    if (ev.kind === 'skills') { loadSkillPending(); if (CLI_OPEN && CLI_TAB === 'skill' && modalShowing('cli_close')) openSkills(); return; }
    if (ev.kind === 'clistatus') { if (CLI_OPEN && modalShowing('cli_close')) openCliStatus(CLI_TAB); return; }
    if (ev.kind === 'telegram') { loadTelegram(); return; }
    if (ev.kind === 'task') { loadTasks(); return; }
    if (ev.kind === 'harness' || ev.kind === 'harness-run') { loadHarness(ev.kind === 'harness-run'); return; }
    if (ev.kind === 'mdprop') { refreshMdBadge(); if (modalShowing('md_close')) openMdProposals(); return; }
    if (ev.kind === 'tool-jobs') { refreshToolBadge(); if (modalShowing('tj_close')) openToolJobs(); return; }
    if (ev.kind === 'outbox') { refreshOutbox(); return; }
    if (ev.kind === 'timers') { refreshTimerBadge(); if (modalShowing('tmr_list')) openTimers(true); return; }
    if (ev.kind === 'update-available') { if (!UPD_BADGE) { UPD_BADGE = true; renderUsage(); } return; }
    if (ev.kind === 'queue') { refreshQueue(); if ((PAUSE.pauses || []).length) loadPause(); return; }
    if (ev.kind === 'pause') { loadPause(); refreshAgents(); return; }
    if (ev.kind === 'urgent') { toast(ev.status === 'interrupted' ? '⚡ ' + ev.from + ' 緊急插話給 ' + ev.to : '⚡ ' + ev.from + ' 想緊急插話給 ' + ev.to + '，但改為排隊（' + ev.reason + '）'); return; }
    const a = agentOf(ev.agentId); if (!a) return;
    if (ev.kind === 'busy') { a.busy = ev.busy; refreshAgents().then(updateThinking); return; }
    if (ev.kind === 'reset') { if (shown(ev.agentId)) selectAgent(current); return; }
    if (ev.kind === 'history') { if (shown(ev.agentId) && !a.busy) selectAgent(current); return; } // 系統直接回覆（例如 LINE 群組登記）寫進了對話紀錄
    if (ev.kind === 'queued') { if (shown(ev.agentId)) toast(a.name + ' 忙碌中，同事的訊息已排隊'); return; }
    if (!shown(ev.agentId)) { if (['user', 'segment', 'done'].includes(ev.kind)) { unread.add(ev.agentId); renderAgents(); } return; }
    const stick = nearBottom();
    if (ev.kind === 'user') { addUserRow({ text: ev.text, from: ev.from, via: ev.via, cc: ev.cc, taskId: ev.taskId, system: ev.system }, ev.agentId); addBotRow([], '', true, ev.agentId); scrollDown(true); return; }
    if (ev.kind === 'partial') livePartial(ev.agentId, ev.text);
    if (ev.kind === 'segment') liveAppend(ev.agentId, ev.segment);
    if (ev.kind === 'done') liveFinish(ev.agentId, ev.meta);
    if (stick) scrollDown(true);
  };
  es.onerror = () => { es.close(); if (IDLE.locked) return; setTimeout(() => { if (IDLE.locked) return; connectEvents(); if (current) selectAgent(current); }, 2000); }; // 上鎖中不重連
}

async function init() {
  try { agents = await api('/api/agents'); }
  catch (e) { showLogin(e.message === '請先登入' ? '' : e.message); return; }
  let saved = null; try { saved = localStorage.getItem('agentchat_current'); } catch {}
  // 網頁檔案 git pull 後馬上是新的，但伺服器要重開才會更新；版本不一致就提醒
  api('/api/info').then((i) => {
    if (!IDLE.ready) startIdleLock(i.idleLockMin);
    $('ver').textContent = 'v' + i.version;
    if (i.version !== UI_VERSION) staleWarning(i.version);
  }).catch(() => staleWarning('舊版'));
  // 伺服器定期在背景檢查更新，有新版就在側邊欄提示
  refreshTimerBadge();
  refreshMdBadge();
  refreshToolBadge();
  refreshFbBadge();
  loadLineStatus();
  refreshOutbox();
  api('/api/update').then((u) => { UPD_BADGE = !!(u.last && u.last.behind > 0); if (u.failed) toast('⚠️ 上次更新失敗，已自動退回原本的版本（按側邊欄「⬆️ 更新」看詳情）'); renderUsage(); }).catch(() => {});
  connectEvents();
  loadUsage();
  loadSkillPending();
  loadTelegram();
  loadHarness();
  await Promise.all([loadWorkflow(), loadTasks()]);
  loadPause();
  selectAgent(saved === ALL || agents.some((a) => a.id === saved) ? saved : agents[0].id);
}
// 🗜 rtk：按了才跑 rtk gain（要幾秒）
document.addEventListener('click', async (e) => {
  if (!e.target || e.target.id !== 'rtkGain') return;
  const out = $('rtkGainOut'); e.target.disabled = true; e.target.textContent = '查詢中…';
  try { const r = await api('/api/rtk?gain=1'); out.textContent = r.gain || '（rtk 沒有回傳統計，可能還沒有任何指令經過它）'; out.style.display = ''; }
  catch (err) { toast(err.message); }
  e.target.disabled = false; e.target.textContent = '📊 看 rtk 省了多少';
});
// ---------- ⏸ 暫停／▶ 重啟專案 ----------
let PAUSE = { pauses: [] };
async function loadPause() { try { PAUSE = await api('/api/pause'); } catch {} renderPause(); }
function renderPause() {
  const el = $('pausebar'); if (!el) return;
  const ps = PAUSE.pauses || [];
  el.innerHTML = ps.map((p) => `<div class="pz"><b>⏸ ${esc(p.label)}${p.phase === 'pausing' ? '暫停中…' : '已暫停'}</b>
    ${p.reason ? `<small>原因：${esc(p.reason)}</small>` : ''}
    <small>${p.phase === 'pausing' ? (p.working.length ? esc(p.working.join('、')) + (p.mode === 'now' ? ' 正在停下' : ' 做完這一輪就停') + '，' : '') + '正在寫交班筆記' : fmtTime(p.at) + ' 起'}
      ${p.notes ? '・筆記 ' + p.notes + ' 份' : ''}${p.restart ? '・做到一半 ' + p.restart + ' 件' : ''}${p.held ? '・排隊 ' + p.held + ' 則' : ''}</small>
    <button class="primary" data-resume="${esc(p.scope)}">▶ 重啟</button></div>`).join('') +
    (ps.some((p) => p.scope === 'all') ? '' : '<button id="pauseOpen" title="暫停專案：成員停下手上的工作、寫好交班筆記，新的派工與排程先排隊，等你按重啟">⏸ 暫停專案</button>');
  el.querySelectorAll('[data-resume]').forEach((b) => { b.onclick = () => openResume(b.dataset.resume); });
  if ($('pauseOpen')) $('pauseOpen').onclick = openPause;
}
function openPause() {
  const teams = TEAMS.filter((t) => !(PAUSE.pauses || []).some((p) => p.scope === t.id));
  openModal(`<h2>⏸ 暫停專案</h2>
    <p class="help">暫停後：同事之間的轉交、任務交接、排程都先排隊，不會叫醒成員；有在進行的對話，每位成員會先寫一份交班筆記，重啟後用全新的對話帶著筆記接手（對話很短的不寫，直接接著原本的對話）。你自己直接傳給成員的訊息照樣會處理。獨立成員（例如記帳員）不受影響。暫停狀態和排隊的訊息會存檔，程式重新啟動也不會自己恢復。</p>
    <div class="form-grid">
      <div class="field"><label>範圍</label><select id="pz_scope"><option value="all">整個專案（所有小組）</option>${teams.map((t) => `<option value="${esc(t.id)}">${esc((t.icon || '') + ' ' + t.name)}</option>`).join('')}</select></div>
      <div class="field"><label>正在工作的成員</label><select id="pz_mode"><option value="finish">做完這一輪再停（建議）</option><option value="now">立刻停下（檔案可能改到一半，重啟後會接著做）</option></select></div>
      <div class="field full"><label>原因（選填，會告訴成員）</label><input id="pz_reason" maxlength="300" placeholder="例如：午休、等客戶回覆、方向要重新討論"></div>
    </div>
    <div class="modal-actions"><span class="spacer"></span><button id="pz_cancel">取消</button><button class="primary" id="pz_go">⏸ 暫停</button></div>`);
  $('pz_cancel').onclick = closeModal;
  $('pz_go').onclick = async () => {
    try { PAUSE = await api('/api/pause', { method: 'POST', body: JSON.stringify({ scope: $('pz_scope').value, mode: $('pz_mode').value, reason: $('pz_reason').value }) }); closeModal(); renderPause(); refreshAgents(); }
    catch (e) { toast(e.message); }
  };
}
function openResume(scope) {
  const p = (PAUSE.pauses || []).find((x) => x.scope === scope) || {};
  openModal(`<h2>▶ 重啟${esc(p.label || '專案')}</h2>
    <p class="help">${p.restart ? p.restart + ' 件做到一半的工作會接著做；' : ''}${p.held ? '排隊的 ' + p.held + ' 則訊息會放行；' : ''}寫過交班筆記的成員會用全新的對話接手。${p.phase === 'pausing' ? '<br>⚠️ 還有成員沒停好或筆記還沒寫完，現在重啟也可以，它們寫完會照常接手。' : ''}</p>
    <div class="field full"><label>給所有成員的補充指示（選填）</label><textarea id="rz_text" rows="3" maxlength="2000" placeholder="例如：方向改了，先做 B；或留空直接接著原本的工作"></textarea>
      <span class="help">有寫的話，範圍內每位成員都會收到一則（各花一輪額度）；留空就只有被停下的工作和排隊的訊息會動。</span></div>
    <div class="modal-actions"><span class="spacer"></span><button id="rz_cancel">取消</button><button class="primary" id="rz_go">▶ 重啟</button></div>`);
  $('rz_cancel').onclick = closeModal;
  $('rz_go').onclick = async () => {
    try { PAUSE = await api('/api/resume', { method: 'POST', body: JSON.stringify({ scope, text: $('rz_text').value }) }); closeModal(); renderPause(); refreshAgents(); toast('▶ 已重啟'); }
    catch (e) { toast(e.message); }
  };
}
