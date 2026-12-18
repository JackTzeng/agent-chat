// Agent Chat 前端：側邊欄、訊息列、送出／停止、附件
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---- 側邊欄 ----
function agentCard(a, extraClass = '') {
  return `
    <div class="agent ${extraClass} ${a.id === current ? 'active' : ''} ${a.busy ? 'busy' : ''} ${unread.has(a.id) ? 'has-unread' : ''}" data-id="${esc(a.id)}">
      <div class="avatar">${avatarHTML(a.avatar)}<span class="dot"></span></div>
      <div style="min-width:0">
        <div class="name">${esc(a.name)}${a.engine ? `<span class="badge ${esc(a.engine)}">${esc(a.engine)}</span>` : ''}</div>
        <div class="role">${esc(a.role || '')}</div>
        ${a.engine ? `<div class="role">${esc([a.model || '預設模型', a.effort].filter(Boolean).join(' · '))}${a.takeTurns ? ' · <span title="和團隊輪流工作：同一時間只有一位輪流成員在動手">🔁 輪流</span>' : ''}</div>` : ''}
        ${a.rtk ? `<div class="role" title="${a.rtkOn ? '這位 Claude 成員的指令輸出會經過 rtk 精簡' : '已勾選，但還沒找到 rtk（請先安裝），或這位成員不適用'}">🗜 rtk${a.rtkOn ? '' : '（未生效）'}</div>` : ''}
        ${a.extraDirs && a.extraDirs.length ? `<div class="role" title="${esc(a.extraDirs.map((d) => d.path + (d.mode === 'ro' ? '（唯讀）' : '（可讀寫）')).join('\n'))}">📁 +${a.extraDirs.length} 個資料夾</div>` : ''}
        ${a.blocked ? `<div class="role stall" title="${esc(a.blocked)}">⛔ 設定需修正，暫停使用</div>` : ''}
        ${a.agyRisk ? `<div class="role stall" title="${esc(a.agyRisk)}">⚠️ 會執行指令，資料夾在 Agent Chat 裡</div>` : ''}
        ${a.agyOut && a.agyOut > Date.now() ? `<div class="role stall" title="同事轉交、任務、排程暫不交給它；你直接傳訊息會再試一次">🪫 額度用完 · 預計 ${esc(fmtTime(a.agyOut))} 恢復</div>` : ''}
        ${a.standalone ? `<div class="role" title="不進工作流程、不建立任務，訊息直接交給它處理">🧍 獨立成員${a.tgPrefix ? '｜Telegram ' + esc(a.tgPrefix) : ''}${a.tgBot ? '｜專屬 bot' : ''}</div>` : ''}
        ${a.paused ? `<div class="role stall" title="專案暫停中：同事轉交、任務交接、排程都先排隊；你直接傳給它的訊息照樣會處理">⏸ 專案暫停中</div>` : ''}
        ${a.shifting ? '<div class="role">🔄 換班中：正在寫交班筆記</div>' : a.busy && a.runningSince ? `<div class="role ${a.stalled ? 'stall' : ''}">${a.stalled ? '⚠️ 可能卡住 · ' : '⏱ '}工作中 ${esc(ago(a.runningSince))}</div>` : ''}
        ${a.ctx || a.shiftNo > 1 ? `<div class="role ${a.ctx && CFG_H && CFG_H.shiftPercent && a.ctx.pct >= CFG_H.shiftPercent ? 'stall' : ''}" title="這段對話大約用了 ${a.ctx ? Math.round(a.ctx.tokens / 1000) + 'k / ' + Math.round(a.ctx.window / 1000) + 'k tokens' : '—'}；超過 ${CFG_H ? CFG_H.shiftPercent : 40}% 會自動換班">🧠 ${a.ctx ? a.ctx.pct + '%' : '新對話'}${a.shiftNo > 1 ? ' · 第 ' + a.shiftNo + ' 班' : ''}${a.ctx && CFG_H && CFG_H.shiftPercent && a.ctx.pct >= CFG_H.shiftPercent && !a.busy ? ' · 下一輪先換班' : ''}</div>` : ''}
        ${a.queued ? `<div class="qline">🕒 排隊中${a.paused && !a.busy ? '（重啟後才處理）' : a.waitingOn === a.id ? '（等它這輪做完）' : a.waitingOn && agentOf(a.waitingOn) ? '（等 ' + esc(agentOf(a.waitingOn).name) + ' 做完）' : ''}</div>` : ''}
      </div>
      <span class="unread"></span>
      ${a.id !== ALL && a.id !== OFFICE ? `<button class="gear" data-edit="${esc(a.id)}" title="編輯成員">⚙️</button>` : ''}
    </div>`;
}
function renderAgents() {
  const acts = (TASKS && TASKS.actives) || [];
  const allCard = { id: ALL, name: '全員', avatar: '👥', busy: agents.some((a) => a.busy),
    role: acts.length ? acts.map((t) => (STATUS_ICON[t.status] || '') + ' #' + t.id).join('　') + (acts.length > 1 ? '（' + acts.length + ' 件進行中）' : '：' + acts[0].statusText) : '任務、交接與大家的對話' };
  const officeCard = { id: OFFICE, name: '辦公室', avatar: '🏢', role: '看大家在做什麼', busy: allCard.busy };
  // 依小組分區；獨立成員放最後
  const groups = TEAMS.map((tm) => ({ tm, list: agents.filter((a) => !a.standalone && a.team === tm.id) }));
  const loose = agents.filter((a) => !a.standalone && !TEAMS.some((tm) => tm.id === a.team));
  if (loose.length && groups[0]) groups[0].list.push(...loose);
  const solo = agents.filter((a) => a.standalone);
  // 小組卡：點了打開這個小組的任務頁；卡片上直接看到目前任務與狀態
  const teamHead = (g) => { const tm = g.tm, t = teamTask(tm.id), n = g.list.length, on = onTeamPage() && TEAM_SEL === tm.id;
    const need = t && (t.status === 'awaiting_approval' || t.status === 'waiting_user' || t.status === 'error');
    return `<div class="agent all team-card ${on ? 'active' : ''} ${g.list.some((a) => a.busy) ? 'busy' : ''} ${g.list.some((a) => unread.has(a.id)) && !on ? 'has-unread' : ''}" data-teampage="${esc(tm.id)}" title="打開「${esc(tm.name)}」的任務頁：目標、流程、核准和這組的對話">
      <div class="avatar">${esc(tm.icon || '🏢')}<span class="dot"></span></div>
      <div style="min-width:0"><div class="name">${esc(tm.name)}<span class="badge team">小組</span>${t ? `<span class="tc-st">${STATUS_ICON[t.status] || ''}</span>` : ''}</div>
        <div class="role">${t ? '📋 #' + t.id + ' ' + esc(t.title) : '📋 沒有進行中的任務'}</div>
        <div class="role ${need ? 'stall' : ''}">${t ? esc(t.statusText) + '｜' : ''}${n} 位成員</div></div>
      <span class="unread"></span></div>`; };
  $('agents').innerHTML = (TEAMS.length === 1 ? '' : agentCard(allCard, 'all')) + agentCard(officeCard, 'all office-card') + '<div class="sep"></div>' +
    groups.map((g) => teamHead(g) + '<div class="team-members">' + (g.list.length ? g.list.map((a) => agentCard(a)).join('') : `<div class="agent add-card add-to-team" data-addto="${esc(g.tm.id)}">＋ 把成員加進這組</div>`) + '</div>').join('') +
    (solo.length ? '<div class="team-h solo"><span>🧍 獨立成員</span></div>' + solo.map((a) => agentCard(a)).join('') : '') +
    '<div class="agent add-card" id="addAgent">＋ 新增成員</div>';
  $('agents').querySelectorAll('[data-teampage]').forEach((el) => (el.onclick = () => openTeamPage(el.dataset.teampage)));
  $('agents').querySelectorAll('[data-addto]').forEach((el) => (el.onclick = () => openAgentForm(null, el.dataset.addto)));
  document.querySelectorAll('.agent[data-id]').forEach((el) => (el.onclick = () => {
    const id = el.dataset.id;
    if (id === OFFICE) { teamPage = false; rememberTeamPage(); setOffice(true); selectAgent(ALL); }
    else if (id === ALL) { teamPage = false; rememberTeamPage(); setOffice(false); selectAgent(ALL); }
    else selectAgent(id);
  }));
  // 全員 / 辦公室 卡片的選取狀態（只有一個小組時，全員就是那個小組的任務頁）
  const allEl = document.querySelector('.agent[data-id="' + ALL + '"]'), offEl = document.querySelector('.agent[data-id="' + OFFICE + '"]');
  if (allEl) allEl.classList.toggle('active', current === ALL && !officeMode && !onTeamPage());
  if (offEl) offEl.classList.toggle('active', current === ALL && officeMode);
  document.querySelectorAll('.gear').forEach((el) => (el.onclick = (e) => { e.stopPropagation(); openAgentForm(el.dataset.edit); }));
  $('addAgent').onclick = () => openAgentForm(null);
}

// 送出方式：依目前畫面與成員狀態決定可以選哪些
// now = ⚡ 立即插話（中斷正在做的成員，帶著指示繼續）｜later = 🕒 這輪做完再給｜note = 📌 加入任務指示
// task = 📋 開始新任務｜reply = 回覆等你的成員｜send = 一般送出
let sendMode = null;
function workingAgent() {
  const t = selTask();
  const busy = agents.filter((a) => a.busy && (!TEAM_SEL || teamIdOf(a) === TEAM_SEL));
  if (t && t.stageId && WF) { const st = WF.stages.find((x) => x.id === t.stageId); const o = st && busy.find((a) => a.id === st.owner); if (o) return o; }
  return busy[0] || null;
}
function sendModes() {
  if (current === ALL && !onTeamPage()) return []; // 全員頁只看對話：開始任務請到小組頁
  if (current === ALL) {
    const t = selTask(), w = workingAgent();
    if (t && (t.status === 'waiting_user' || t.status === 'error')) return [{ id: 'reply', label: '回覆' }];
    if (t) return [...(w ? [{ id: 'now', label: '⚡ 插話給 ' + w.name }] : []), { id: 'note', label: '📌 加入任務指示' }];
    if (w) return [{ id: 'now', label: '⚡ 插話給 ' + w.name }, { id: 'task', label: '📋 開始新任務' }];
    return [{ id: 'task', label: '開始任務' }];
  }
  const a = agentOf(current), sel = selTask(), modes = [];
  if (sel && (sel.status === 'waiting_user' || sel.status === 'error')) modes.push({ id: 'reply', label: '💬 回覆任務 #' + sel.id });
  else if (sel) modes.push({ id: 'note', label: '📌 任務 #' + sel.id + ' 的指示' });
  if (a && a.busy) modes.push({ id: 'now', label: '⚡ 立即插話' }, { id: 'later', label: '🕒 這輪做完再給' });
  else modes.push({ id: 'send', label: '送出' });
  if (a && a.standalone && a.engine !== 'openai') modes.push({ id: 'task', label: '📋 交辦任務' }); // 本地 LLM 寫不出【任務完成】，不能交辦任務
  return modes;
}
const MODE_HELP = {
  now: '會中斷它正在做的這一輪，帶著你的指示接著做；之前的對話與檔案都保留',
  later: '等它這一輪做完再送出',
  note: '不中斷，之後每位成員的每一輪都會看到這條指示',
  task: '依照工作流程開始一件新任務',
};
const MODE_BTN = { now: '⚡ 插話', later: '排隊送出', note: '📌 加入', task: '開始任務', reply: '回覆', send: '送出' };
function renderModebar() {
  const modes = sendModes();
  if (!modes.some((m) => m.id === sendMode)) sendMode = modes.length ? modes[0].id : null;
  $('modebar').innerHTML = modes.length > 1
    ? modes.map((m) => `<button type="button" data-mode="${m.id}" class="${m.id === sendMode ? 'on' : ''}">${esc(m.label)}</button>`).join('') +
      `<span class="help">${esc(sendMode === 'task' && current !== ALL ? '交給這位成員一件任務（自己的對話）：做完它會寫【任務完成】，由你驗收；可以同時交辦好幾件，一次做一件' : MODE_HELP[sendMode] || '')}</span>` : '';
  $('modebar').querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { sendMode = b.dataset.mode; renderModebar(); $('input').focus(); }));
  const btn = $('sendBtn');
  btn.textContent = MODE_BTN[sendMode] || '送出'; btn.className = 'primary'; btn.disabled = !modes.length;
  $('taskCritBox').classList.toggle('show', sendMode === 'task'); // 開始任務時可以順便寫完成標準
  // 停止按鈕：單一成員畫面停止這位；小組頁停止這組；全員畫面停止全部
  const tp = onTeamPage();
  const stopVisible = current === ALL ? agents.some((a) => a.busy && (!tp || teamIdOf(a) === TEAM_SEL)) : !!(agentOf(current) || {}).busy;
  $('stopBtn').style.display = stopVisible ? 'inline-block' : 'none';
  $('stopBtn').title = current !== ALL ? '停止這位成員' : tp ? '停止這個小組正在工作的成員' : '全部停止';
}

function updateTop() {
  const inp = $('input');
  inp.disabled = false;
  if (current === ALL) {
    const tp = onTeamPage(), tm = tp && curTeam();
    if (!officeMode && RENDERED_KEY !== pageKey()) { selectAgent(ALL); return; } // 小組換了、小組數或成員分組變了 → 重新載入這頁的對話
    $('title').innerHTML = officeMode ? '🏢 辦公室<span class="sub">點角色可以開啟對話；工作中的成員會坐在位子上</span>'
      : tm ? esc((tm.icon || '🏢') + ' ' + tm.name) + '<span class="sub">小組任務頁：這個小組的目標、流程與對話</span>'
        : '👥 全員<span class="sub">所有成員的對話，依時間排列；任務請到左邊的小組</span>';
    $('resetBtn').style.display = 'none';
    $('officeBtn').style.display = ''; $('officeBtn').textContent = officeMode ? '💬 對話' : '🏢 辦公室';
    applyOfficeView();
    $('diagBtn').style.display = 'none';
    $('shiftBtn').style.display = 'none';
    $('auditBtn').style.display = 'none';
    $('settingsBtn').textContent = '⚙️ 團隊設定';
    renderModebar();
    inp.disabled = !tp;
    if (!tp) { inp.placeholder = (officeMode ? '辦公室只看大家在做什麼' : '全員頁只看對話') + '；要開始任務，請點左邊的小組' + (TEAMS[0] ? '（例如「' + TEAMS[0].name + '」）' : ''); renderTaskbar(); return; }
    const t = selTask(), w = workingAgent();
    if (sendMode === 'reply') { const who = agentOf(t.waitingFor); inp.placeholder = '回覆 ' + (who ? label(who) : '成員') + '…'; }
    else if (sendMode === 'now') inp.placeholder = '給 ' + label(w) + ' 的即時指示…';
    else if (sendMode === 'note') inp.placeholder = '給團隊的補充指示，例如：檔案一律放在 workspace\\lite…';
    else {
      const first = WF && WF.stages[0], owner = first && agentOf(first.owner);
      inp.placeholder = first && owner ? '輸入' + (tm ? '「' + tm.name + '」' : '') + '新任務的目標，按 Enter 開始（從「' + first.name + '」開始，交給 ' + label(owner) + '）' : '請先按上方「⚙️ 工作流程」定義這個小組的流程';
    }
    renderTaskbar();
    return;
  }
  const a = agentOf(current); if (!a) return;
  $('title').innerHTML = (isImgAv(a.avatar) ? `<span class="av-inline">${avatarHTML(a.avatar)}</span>` + esc(a.name) : esc(label(a))) + '<span class="sub">' + esc([a.engine, a.model || '預設模型', a.effort].filter(Boolean).join(' · ')) + '</span>';
  $('resetBtn').style.display = '';
  $('diagBtn').style.display = '';
  $('shiftBtn').style.display = a.engine ? '' : 'none';
  $('auditBtn').style.display = a.standalone ? '' : 'none';
  $('officeBtn').style.display = 'none';
  applyOfficeView();
  $('settingsBtn').textContent = '⚙️ 設定';
  renderMemberTaskbar(a);
  renderModebar();
  const st = selTask();
  inp.placeholder = sendMode === 'task' ? '要交給 ' + a.name + ' 的任務目標（例如：把 X 整理成一份報告）'
    : sendMode === 'reply' && st ? '回覆任務 #' + st.id + '…' : sendMode === 'note' && st ? '給任務 #' + st.id + ' 的補充指示（不中斷，之後每一輪都會看到）…'
      : a.busy ? a.name + ' 正在工作，可以直接插話給它…' : '輸入訊息…（寫 @名字 可以請它找同事協助' + (a.standalone ? '；「#編號 內容」回覆它的任務' : '') + '）';
}

// 📋 獨立成員的任務列：每件進行中的任務一列（狀態、卡在哪、完成標準），等驗收的顯示成果與核准／退回
function renderMemberTaskbar(a) {
  const el = $('taskbar');
  const list = a && a.standalone ? memberTasks(a.id) : [];
  if (MT_SEL && !list.some((t) => t.id === MT_SEL)) MT_SEL = null;
  if (!list.length) { el.classList.remove('show'); el.innerHTML = ''; return; }
  el.classList.add('show');
  el.innerHTML = list.map((t) => {
    const waiting = t.status === 'waiting_user' || t.status === 'error';
    const why = t.blocked ? (t.blocked.text || t.blockedText) : '';
    let card = '';
    if (t.status === 'awaiting_approval' && t.pending) {
      const ch = (t.pending.changes || []).map((c) => (c.kind === 'add' ? '新增 ' : c.kind === 'del' ? '刪除 ' : '修改 ') + c.path).join('\n');
      card = `<div class="tb-card"><b>🔔 ${esc(a.name)} 說任務 #${t.id} 做完了，等你驗收</b>
        ${(t.criteria || []).length ? '<div class="tb-hint">完成標準：' + t.criteria.map(esc).join('；') + '</div>' : ''}
        <div data-tpend="${t.id}"></div>
        ${ch ? `<div class="changes">變更的檔案：\n${esc(ch)}</div>` : ''}
        <textarea data-tnote="${t.id}" rows="2" placeholder="驗收時的補充，或退回的修改意見（退回時必填）"></textarea>
        <div class="tb-actions"><button class="primary" data-tapprove="${t.id}">✅ 驗收通過，任務完成</button><button data-treject="${t.id}">↩️ 退回給 ${esc(a.name)}</button></div></div>`;
    }
    return `<div class="tb-row${t.id === MT_SEL ? ' sel' : ''}"><span class="tb-title" data-tpick="${t.id}" title="點一下選這件任務（回覆、加指示）">📋 #${t.id}：${esc(t.title)}</span>
      <span class="tb-badge ${t.status}">${STATUS_ICON[t.status] || ''} ${esc(t.blocked && t.blocked.kind === 'tool' && t.status === 'running' ? '等工具' : t.statusText)}</span>
      <span class="tb-hint">${why ? esc(why) + '｜' : ''}完成標準：${(t.criteria || []).length ? t.criteria.length + ' 項' : '尚未定義'}｜${t.runCount || 0} 輪</span>
      <span class="spacer"></span>${waiting ? `<button data-treply="${t.id}">💬 回覆</button>` : t.status === 'running' ? `<button data-tnotebtn="${t.id}">📌 指示</button>` : ''}<button class="danger" data-tstop="${t.id}" title="停止任務 #${t.id}">⏹</button></div>${card}`;
  }).join('') + `<div class="tb-row"><span class="spacer"></span><button id="tbHistoryM">📜 任務紀錄</button></div>`;
  for (const t of list) {
    const pd = el.querySelector(`[data-tpend="${t.id}"]`); if (pd) pd.appendChild(renderMarkdown(t.pending.content || '', t.pending.from));
    const nt = el.querySelector(`[data-tnote="${t.id}"]`); if (nt) { nt.value = TNOTE[t.id] || ''; nt.oninput = () => { TNOTE[t.id] = nt.value; }; }
  }
  const pick = (id, mode) => { MT_SEL = id; sendMode = mode; updateTop(); $('input').focus(); };
  el.querySelectorAll('[data-tpick]').forEach((b) => (b.onclick = () => { const id = Number(b.dataset.tpick); if (MT_SEL === id) { MT_SEL = null; sendMode = null; updateTop(); } else pick(id, null); }));
  el.querySelectorAll('[data-treply]').forEach((b) => (b.onclick = () => pick(Number(b.dataset.treply), 'reply')));
  el.querySelectorAll('[data-tnotebtn]').forEach((b) => (b.onclick = () => pick(Number(b.dataset.tnotebtn), 'note')));
  el.querySelectorAll('[data-tstop]').forEach((b) => (b.onclick = () => { if (confirm('停止任務 #' + b.dataset.tstop + '？')) taskAction(b.dataset.tstop, 'stop', {}); }));
  el.querySelectorAll('[data-tapprove]').forEach((b) => (b.onclick = () => { const id = b.dataset.tapprove; taskAction(id, 'approve', { note: TNOTE[id] || '' }); delete TNOTE[id]; }));
  el.querySelectorAll('[data-treject]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.treject, fb = (TNOTE[id] || '').trim();
    if (!fb) { toast('請填寫退回的修改意見'); const nt = el.querySelector(`[data-tnote="${id}"]`); if (nt) nt.focus(); return; }
    taskAction(id, 'reject', { feedback: fb }); delete TNOTE[id];
  }));
  $('tbHistoryM').onclick = openTaskHistory;
}

// ---- 訊息列 ----
function clearEmpty() { const e = $('msgs').querySelector('.empty'); if (e) e.remove(); }

function addUserRow(entry, agentId) {
  clearEmpty();
  const target = agentOf(agentId), from = entry.from ? agentOf(entry.from) : null, ccOf = entry.cc ? agentOf(entry.cc) : null;
  const tag = entry.taskId ? '📋#' + entry.taskId + ' ' : '';
  const sysline = (html) => { const d = document.createElement('div'); d.className = 'sysline'; d.innerHTML = '<span>' + html + '</span>'; $('msgs').appendChild(d); };
  if (current === ALL) { // 全員頁：同樣的內容上方已經顯示過，這裡只標註一行
    if (ccOf) return sysline('📢 訊息中 @ 了 ' + esc(label(target)) + '，同時交給它');
    if (from) return sysline('📨 ' + esc(tag + label(from)) + ' → ' + esc(label(target)) + (entry.taskId ? '（交接）' : '（自動轉交）'));
    if (entry.system) return sysline('⚙️ ' + esc(tag) + '系統 → ' + esc(label(target)) + '：' + esc(entry.text.slice(0, 80)));
  }
  const row = document.createElement('div'); row.className = 'row user' + (from || entry.system ? ' relay' : '');
  const col = document.createElement('div'); col.className = 'col';
  const via = entry.via === 'telegram' ? '📱 ' : entry.via === 'timer' ? '⏰ ' : '';
  const who = entry.system ? '⚙️ 系統訊息'
    : from ? '📨 ' + (entry.taskId ? '交接自 ' : '來自 ') + label(from) + (entry.taskId ? '' : '（自動轉交）')
    : ccOf ? via + '📢 你在給 ' + label(ccOf) + ' 的訊息中 @ 了這位'
    : (current === ALL ? via + '你 → ' + label(target) : (via ? '📱 來自 Telegram' : ''));
  if (who || tag) { const w = document.createElement('div'); w.className = 'who'; w.innerHTML = (tag ? '<span class="tagline">' + esc(tag) + '</span>' : '') + esc(who); col.appendChild(w); }
  const b = document.createElement('div'); b.className = 'bubble';
  if (from || entry.system) b.appendChild(renderMarkdown(entry.text, agentId)); else b.textContent = entry.text;
  col.appendChild(b); row.appendChild(col); $('msgs').appendChild(row);
}
function addBotRow(segments, meta, live, agentId, ts) {
  clearEmpty();
  const a = agentOf(agentId);
  const row = document.createElement('div'); row.className = 'row bot';
  row.innerHTML = `<div class="avatar">${avatarHTML(a.avatar)}</div>`;
  const col = document.createElement('div'); col.className = 'col';
  if (current === ALL) { const w = document.createElement('div'); w.className = 'who'; w.textContent = a.name; col.appendChild(w); }
  const b = document.createElement('div'); b.className = 'bubble';
  for (const s of segments || []) b.appendChild(renderSegment(s, agentId));
  if (live) { const t = document.createElement('div'); t.className = 'thinking'; t.textContent = a.name + ' 工作中…'; b.appendChild(t); }
  const metaText = [fmtTime(ts), meta].filter(Boolean).join(' · ');
  if (metaText) { const m = document.createElement('div'); m.className = 'meta'; m.textContent = metaText; b.appendChild(m); }
  col.appendChild(b); row.appendChild(col); $('msgs').appendChild(row);
  if (live) liveBubbles.set(agentId, b);
  return b;
}
function liveAppend(agentId, seg) {
  let b = liveBubbles.get(agentId);
  if (!b) b = addBotRow([], '', true, agentId);
  if (seg.type === 'text' || seg.type === 'error') { const p = b.querySelector('.seg-partial'); if (p) p.remove(); } // 完整的回覆到了，換掉串流中的文字
  b.insertBefore(renderSegment(seg, agentId), b.querySelector('.thinking'));
}
// 🖥 本地 LLM 串流中：邊收邊顯示（純文字；收完會換成正式的回覆）
function livePartial(agentId, text) {
  let b = liveBubbles.get(agentId);
  if (!b) b = addBotRow([], '', true, agentId);
  let p = b.querySelector('.seg-partial');
  if (!p) { p = document.createElement('div'); p.className = 'seg-text seg-partial'; b.insertBefore(p, b.querySelector('.thinking')); }
  p.textContent = text;
}
function liveFinish(agentId, meta) {
  const b = liveBubbles.get(agentId); if (!b) return;
  const t = b.querySelector('.thinking'); if (t) t.remove();
  if (!b.querySelector('.seg-text, .seg-error, .seg-tool')) {
    const d = document.createElement('div'); d.className = 'seg-tool'; d.textContent = '（沒有回覆內容）'; b.appendChild(d);
  }
  const m = document.createElement('div'); m.className = 'meta'; m.textContent = [fmtTime(Date.now()), meta].filter(Boolean).join(' · '); b.appendChild(m);
  liveBubbles.delete(agentId);
}
const nearBottom = () => { const m = $('msgs'); return m.scrollHeight - m.scrollTop - m.clientHeight < 120; };
const scrollDown = (force) => { const m = $('msgs'); if (force || nearBottom()) m.scrollTop = m.scrollHeight; };

async function selectAgent(id) {
  if (id !== current && typeof ATTACH !== 'undefined' && ATTACH.length) { ATTACH = []; renderChips(); }
  current = id; unread.delete(id); liveBubbles.clear();
  try { localStorage.setItem('agentchat_current', id); } catch {}
  const tp = onTeamPage();
  const ids = id === ALL ? allPageIds() : [id];
  if (id === ALL) RENDERED_KEY = pageKey();
  if (tp) ids.forEach((x) => unread.delete(x));
  renderAgents(); updateTop();
  const msgs = $('msgs'); msgs.innerHTML = '';
  let data;
  try { data = await Promise.all(ids.map((x) => api('/api/history/' + encodeURIComponent(x)))); }
  catch (e) { toast(e.message); return; }
  if (current !== id) return;

  const items = [];
  ids.forEach((aid, k) => data[k].history.forEach((m, n) => items.push({ ...m, agentId: aid, n })));
  items.sort((x, y) => (x.ts - y.ts) || (x.n - y.n));
  if (!items.length && !data.some((d) => d.live)) {
    const a = agentOf(id);
    const tm = tp && curTeam();
    msgs.innerHTML = id === ALL
      ? (tm ? `<div class="empty"><div class="big">${esc(tm.icon || '🏢')}</div>${ids.length ? esc(tm.name) + ' 還沒有任何對話；在下方輸入目標就能開始任務' : esc(tm.name) + ' 還沒有成員，請先按左邊的「＋ 把成員加進這組」'}</div>` : '<div class="empty"><div class="big">👥</div>還沒有任何對話</div>')
      : `<div class="empty"><div class="big">${avatarHTML(a.avatar)}</div>跟 ${esc(a.name)} 打聲招呼吧</div>`;
  }
  for (const m of items) m.role === 'user' ? addUserRow(m, m.agentId) : addBotRow(m.segments, m.meta, false, m.agentId, m.ts);
  ids.forEach((aid, k) => { if (data[k].live) addBotRow(data[k].live, '', true, aid); });
  if (id !== ALL) renderQueued(data[0].queue);
  scrollDown(true);
  if (id !== ALL) $('input').focus();
}

// ---- 送出 / 停止 / 重置 ----
// 送出時把附件路徑附在訊息後面，請成員讀取
function composeText() {
  const done = ATTACH.filter((x) => x.path);
  if (ATTACH.some((x) => !x.path)) { toast('檔案還在上傳，請稍等'); return null; }
  let text = $('input').value.trim();
  if (done.length) {
    text = (text || '請看附件。') + '\n\n📎 附件（已存到你的工作資料夾，請先讀取）：\n' + done.map((x) => '- ' + x.path).join('\n');
  }
  return text;
}
function clearAttach() { ATTACH = []; renderChips(); }

async function send() {
  const raw = $('input').value.trim();
  // 在網頁打 /new 也當作「新對話」（LINE、Telegram 本來就有；agy 看到 /new 會當成奇怪的字，想去執行指令被擋、整輪沒有輸出）
  if (/^\/new$/i.test(raw)) {
    const a = current !== ALL && current !== OFFICE ? agentOf(current) : null;
    if (!a) { toast('請先選一位成員，再用 /new 開新對話'); return; }
    $('input').value = ''; autoGrow();
    try { await api('/api/reset/' + a.id, { method: 'POST' }); toast('🆕 已和「' + a.name + '」開新對話'); } catch (e) { toast(e.message); }
    return;
  }
  const text = composeText(); if (text === null || !text) return;
  if (current === ALL && !onTeamPage()) { toast('全員頁只看對話；要開始任務或插話，請點左邊的小組'); return; }
  const mode = sendMode || 'send';
  const t = selTask();
  const done = () => { $('input').value = ''; autoGrow(); clearAttach(); };
  try {
    if (mode === 'task' && current !== ALL) {
      const a = agentOf(current); if (!a) return;
      const criteria = $('taskCrit').value;
      done(); const r = await api('/api/tasks', { method: 'POST', body: JSON.stringify({ goal: text, memberId: a.id, criteria }) }); $('taskCrit').value = '';
      MT_SEL = r.id; sendMode = null;
      toast('📋 任務 #' + r.id + ' 交給 ' + a.name + (a.busy ? '（它正在忙，輪到時開始）' : ''));
    } else if (mode === 'task') {
      const criteria = $('taskCrit').value;
      done(); await api('/api/tasks', { method: 'POST', body: JSON.stringify({ goal: text, teamId: TEAM_SEL, criteria }) }); $('taskCrit').value = '';
      toast('✅ ' + ((curTeam() || {}).name || '') + ' 的任務開始');
    } else if (mode === 'reply') {
      done(); await api('/api/tasks/' + t.id + '/reply', { method: 'POST', body: JSON.stringify({ text }) });
    } else if (mode === 'note') {
      done(); await api('/api/tasks/' + t.id + '/note', { method: 'POST', body: JSON.stringify({ text }) }); toast('📌 已加入任務指示，之後每一輪都會看到');
    } else if (mode === 'now') {
      const w = current === ALL ? workingAgent() : agentOf(current);
      if (!w) { toast('目前沒有成員在工作'); return; }
      done();
      const r = await api('/api/interject/' + w.id, { method: 'POST', body: JSON.stringify({ text }) });
      toast(r.result === 'interrupted' ? '⚡ 已插話：' + w.name + ' 會帶著你的指示接著做' : '✅ 已送出');
    } else {
      const a = agentOf(current); if (!a) return;
      done();
      const r = await api('/api/chat/' + a.id, { method: 'POST', body: JSON.stringify({ text }) });
      if (r.task) { MT_SEL = r.task; toast(r.taskAction === 'reply' ? '✅ 已回覆任務 #' + r.task : r.taskAction === 'note' ? '📌 已加入任務 #' + r.task + ' 的指示' : '🔔 任務 #' + r.task + ' 在等你驗收，請在上方核准或退回'); return; }
      if (r.cc && r.cc.length) toast('📢 也同時交給 ' + r.cc.join('、'));
      else if (r.queued) toast('📢 已排隊，輪到時會自動開始');
    }
  } catch (e) { toast(e.message); if (raw && !$('input').value) $('input').value = raw; }
}
$('stopBtn').onclick = async () => {
  try {
    if (current === ALL && onTeamPage()) {
      const tm = curTeam(), busy = agents.filter((a) => a.busy && teamIdOf(a) === TEAM_SEL);
      if (busy.length && confirm('停止「' + (tm ? tm.name : '') + '」正在工作的成員（' + busy.map((a) => a.name).join('、') + '）？\n任務本身不會結束；要結束任務請按任務列的「⏹ 停止任務」。')) for (const a of busy) await api('/api/stop/' + a.id, { method: 'POST' });
    } else if (current === ALL) { if (confirm('停止所有成員（包含進行中的任務）？')) await api('/api/stopall', { method: 'POST' }); }
    else await api('/api/stop/' + current, { method: 'POST' });
  } catch (e) { toast(e.message); }
};
$('sendBtn').onclick = send;

// ---- 附件：拖曳、📎、貼上 ----
let ATTACH = []; // { name, path, agent }
function uploadTarget() {
  if (current !== ALL) return current;
  if (!onTeamPage()) return null; // 全員頁／辦公室只看，不收附件
  const t = selTask(), w = workingAgent();
  if (w) return w.id;
  if (t && t.waitingFor) return t.waitingFor;
  const first = WF && WF.stages[0];
  return (first && first.owner) || (agents[0] && agents[0].id);
}
function renderChips() {
  $('chips').innerHTML = ATTACH.map((x, i) => `<span class="chip-file ${x.path ? '' : 'up'}" title="${esc(x.path || '上傳中…')}">📎 <span>${esc(x.name)}</span>${x.path ? '' : ' …'}<button data-rm="${i}" title="移除">✕</button></span>`).join('');
  $('chips').querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { ATTACH.splice(+b.dataset.rm, 1); renderChips(); }));
}
async function uploadFiles(files) {
  files = [...files].filter((f) => f && f.size >= 0);
  if (!files.length) return;
  const target = uploadTarget();
  if (!target) { toast(current === ALL && !onTeamPage() ? '要附加檔案，請先打開左邊的小組或成員' : '任務進行中，現在不能附加檔案'); return; }
  for (const f of files) {
    if (f.size > 25 * 1024 * 1024) { toast(f.name + ' 太大（上限 25MB）'); continue; }
    const item = { name: f.name || 'pasted', path: null, agent: target };
    ATTACH.push(item); renderChips();
    try {
      const r = await fetch(withToken('/api/upload?agent=' + encodeURIComponent(target) + '&name=' + encodeURIComponent(item.name)), { method: 'POST', body: f });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      item.path = j.path;
    } catch (e) { ATTACH.splice(ATTACH.indexOf(item), 1); toast('上傳失敗：' + e.message); }
    renderChips();
  }
  $('input').focus();
}
$('attachBtn').onclick = () => $('attachInput').click();
$('attachInput').onchange = (e) => { uploadFiles(e.target.files); e.target.value = ''; };
$('input').addEventListener('paste', (e) => {
  const files = e.clipboardData && e.clipboardData.files;
  if (files && files.length) { e.preventDefault(); uploadFiles(files); }
});
{
  const main = document.querySelector('.main'), dz = $('dropzone');
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  main.addEventListener('dragenter', (e) => { if (!hasFiles(e) || $('modalBg').classList.contains('open')) return; e.preventDefault(); depth++; dz.classList.add('show'); });
  main.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  main.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; dz.classList.remove('show'); } });
  main.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; dz.classList.remove('show');
    if (!$('modalBg').classList.contains('open')) uploadFiles(e.dataTransfer.files);
  });
}
$('resetBtn').onclick = async () => {
  const a = agentOf(current); if (!a || !confirm('清空與「' + a.name + '」的對話，重新開始？')) return;
  try { await api('/api/reset/' + a.id, { method: 'POST' }); } catch (e) { toast(e.message); }
};
const input = $('input');
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
});
function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, window.innerHeight * 0.4) + 'px'; }
input.addEventListener('input', autoGrow);
