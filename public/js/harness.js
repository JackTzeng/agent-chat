// Agent Chat 前端：🧭 Harness：守則、自動檢查、預算、記憶、權限、觀測
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---- 🧭 Harness：守則、自動檢查、預算、記憶、權限、觀測 ----
let HARNESS = null, hnTimer = null, hnTab = 'overview';
async function loadHarness(debounce) {
  if (debounce) { clearTimeout(hnTimer); hnTimer = setTimeout(() => loadHarness(false), 1500); return; }
  const before = HARNESS ? HARNESS.proposals.length : -1;
  try { HARNESS = await api('/api/harness'); } catch { return; }
  if (HARNESS.proposals.length !== before && current === ALL) updateTop();
}
const fmtMs = (ms) => ms >= 3600000 ? (ms / 3600000).toFixed(1) + ' 小時' : ms >= 60000 ? Math.round(ms / 60000) + ' 分' : Math.round(ms / 1000) + ' 秒';
const fmtTok = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n || 0);

// 📏 上下文用量：每位成員每一輪固定帶的說明有多大、省了多少、目前的對話用了多少
function rtkHtml(r) {
  if (!r) return '';
  const used = r.members.filter((m) => m.active).map((m) => m.name), skip = r.members.filter((m) => !m.active);
  return `<div class="hn-ctx"><div class="${r.bin ? '' : 'over'}">🗜 <b>rtk 指令輸出精簡</b>（只限 Claude 成員）：${r.bin ? '已安裝' + (r.version ? '（' + esc(r.version) + '）' : '') + (used.length ? '，' + esc(used.join('、')) + ' 使用中' : '，目前沒有成員使用') : '找不到 rtk，勾選的成員還不會壓縮：在 PowerShell 跑 <code>winget install rtk-ai.rtk</code>，再重新整理這頁'}
    ${skip.length ? `<small>｜${skip.map((m) => esc(m.name) + '：' + esc(m.why)).join('、')}</small>` : ''}
    ${r.global ? '<br><small>⚠️ 你的 ~/.claude/settings.json 裡也有全域的 rtk hook（rtk init -g 裝的）：你自己的 Claude Code 也會被壓縮，舊版 rtk 還會自動核准改寫後的指令。只想給成員用的話，可以跑 <code>rtk init -g --uninstall</code> 移除全域設定（照 rtk 說明為準）。</small>' : ''}
    ${r.bin ? '<br><button id="rtkGain" style="margin-top:4px">📊 看 rtk 省了多少</button><pre id="rtkGainOut" style="display:none;white-space:pre-wrap;font-size:12px;margin:6px 0 0"></pre>' : ''}</div></div>`;
}
function ctxLoadHtml(H) {
  const rows = H.contextLoad || [];
  if (!rows.length) return rtkHtml(H.rtk);
  const kc = (n) => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
  return `<h3 style="margin:14px 0 6px;font-size:15px">📏 上下文用量（每輪固定帶的說明）</h3>
    <p class="help">每一輪都會附給成員的開頭說明：身分、團隊、守則、記憶。內容沒變時，同一段對話只在第一輪、有變動、或每 ${H.headerRefresh || '（已關閉）'} 輪完整送一次，其餘只送一行，不會讓對話越堆越長。超過 4k 字會標黃，可以到下面精簡守則或記憶。</p>
    <div class="hn-ctx">${rows.map((r) => `<div class="${r.header > 4000 ? 'over' : ''}"><b>${esc(r.name)}</b>　每輪 ${kc(r.header)} 字
      <small>（角色 ${kc(r.persona)}・守則 ${kc(r.guides)}・記憶 ${kc(r.memory)}・其他 ${kc(r.other)}）</small>
      ${r.skipped ? `<small>｜已省略 ${r.skipped} 輪、少送約 ${kc(r.saved)} 字</small>` : ''}
      ${r.ctx ? `<small>｜🧠 對話 ${r.ctx.pct}%（${Math.round(r.ctx.tokens / 1000)}k）</small>` : ''}</div>`).join('')}</div>` + rtkHtml(H.rtk);
}

async function openHarness(tab) {
  if (tab) hnTab = tab;
  let cfg;
  try { [HARNESS, cfg] = await Promise.all([api('/api/harness'), api('/api/config')]); } catch (e) { toast(e.message); return; }
  const H = HARNESS, members = cfg.agents, wf = cfg.workflow || { stages: [] };
  const who = (id) => { const a = members.find((m) => m.id === id); return a ? a.name : id ? id : '使用者'; };
  // 適用範圍：成員／階段／小組／全體（越上面越窄）
  const teamsAll = cfg.teams || [];
  const scopeSel = (val, attr) => {
    const o = (v, t) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(t)}</option>`;
    const people = members.map((m) => o(m.id, '👤 ' + m.name + (m.standalone ? '（獨立成員）' : ''))).join('');
    const stages = teamsAll.map((t) => ((t.workflow || {}).stages || []).map((st) => o('stage:' + t.id + ':' + st.id, '🧩 ' + t.name + '・' + st.name)).join('')).join('');
    const groups = teamsAll.map((t) => o('team:' + t.id, (t.icon || '👥') + ' ' + t.name + '（整組）')).join('');
    return `<select ${attr}><optgroup label="成員">${people}</optgroup>${stages ? `<optgroup label="階段（只在這個階段）">${stages}</optgroup>` : ''}<optgroup label="小組">${groups}</optgroup><optgroup label="全體">${o('all', '🌐 所有小組的成員')}</optgroup></select>`;
  };
  const writable = (m) => !!(m.caps && m.caps.acts); // 伺服器 caps.js 算的實際能力（和任務交接、LINE 群組檢查同一套）
  const checkedStages = wf.stages.filter((s) => (s.checks || []).length);
  const S = H.stats, turns = S.agents.reduce((n, a) => n + a.turns, 0), errs = S.agents.reduce((n, a) => n + a.errors, 0);
  const tabs = [['overview', '總覽'], ['guides', '📏 守則' + (H.proposals.length ? '<span class="hn-dot">' + H.proposals.length + '</span>' : '')],
    ['memory', '🧠 記憶'], ['perm', '🔐 權限'], ['obs', '📊 紀錄']];
  let body = '';
  if (hnTab === 'overview') {
    body = `<div class="hn-six">
      <div><b>📏 守則 Guides</b>${H.guides.length} 條守則${H.proposals.length ? '，<a href="#" data-go="guides">' + H.proposals.length + ' 則建議等你核准</a>' : ''}<br><span class="help">把過去的失敗變成規則，只告訴適用範圍內的成員</span></div>
      <div><b>🧪 自動檢查 Sensors</b>${checkedStages.length ? checkedStages.map((s) => esc(s.name) + '（' + s.checks.length + ' 項）').join('、') : '還沒有階段設定自動檢查'}<br><span class="help">在「⚙️ 工作流程」的每個階段設定測試指令</span></div>
      <div><b>🔁 循環與預算 Agentic Loop</b>同一階段最多重做 ${cfg.harness.maxReworks} 次｜交接上限 ${cfg.maxRelayHops} 次｜時間 ${cfg.harness.maxTaskMinutes ? cfg.harness.maxTaskMinutes + ' 分鐘' : '不限'}<br><span class="help">超過就暫停交給你；在「⚙️ 工作流程」調整</span></div>
      <div><b>🧠 外部記憶 Memory</b>${H.memory.length} 筆決策與任務成果｜最近 ${S.days} 天換班 ${S.shifts || 0} 次<br><span class="help">每一輪附上同小組最近 10 筆；對話用到 ${cfg.harness.shiftPercent ? cfg.harness.shiftPercent + '%' : '（已關閉）'} 會寫交班筆記、換新對話</span></div>
      <div><b>🔐 權限 Permissions</b>${members.filter(writable).length}/${members.length} 位成員可寫入｜🔒 階段 ${wf.stages.filter((s) => s.approval).length} 個${cfg.approveWritableHandoffs ? '｜寫入型交接一律核准' : ''}</div>
      <div><b>📊 觀測 Observability</b>最近 ${S.days} 天：${turns} 輪、${errs} 次出錯、檢查 ${S.sensorsRun} 次（失敗 ${S.sensorsFailed}）、預算暫停 ${S.budgetStops} 次</div>
    </div>
    <p class="help">Agent = Model + Harness。模型是大腦，這裡是讓它可靠工作的執行系統。成員在回覆中寫「【守則建議】…」會出現在守則分頁等你核准；寫「【決策】…」會存進專案記憶；你退回交接時寫的意見也會變成守則建議。建議預設只給被提報的對象（被退回的成員、成員點名的人），你可以在核准前改範圍。</p>`;
  } else if (hnTab === 'guides') {
    body = (H.proposals.length ? `<h3 style="margin:4px 0 6px;font-size:15px">💡 等你核准的守則建議</h3><div class="hn-list">${H.proposals.map((p) => `
      <div class="hn-item prop" data-p="${p.id}"><div class="grow"><input data-ptext value="${esc(p.text)}" style="width:100%">
        <small>${esc(p.from ? who(p.from) + ' 提出' : p.reason || '使用者意見')}${p.taskId ? '｜任務 #' + p.taskId : ''}｜${fmtTime(p.createdAt)}</small></div>
        <div class="acts">${scopeSel(p.scope || 'all', 'data-pscope')}<button class="primary" data-pacc>✅ 變成守則</button><button data-pdis>略過</button></div></div>`).join('')}</div>` : '') +
      ctxLoadHtml(H) + `<h3 style="margin:14px 0 6px;font-size:15px">📏 守則（只告訴適用範圍內的成員）</h3>
      <p class="help">每一輪只放和那位成員有關的守則：👤 指定給他的、🧩 他現在負責的階段、他的小組、🌐 全體；📌 必讀和越具體的越優先，最多 ${H.config.guideChars || 1200} 字，放不下的留在他工作資料夾的 GUIDES.md（別的小組的資料夾不會有）。</p>
      <div class="hn-load">${(H.load || []).filter((l) => l.total).map((l) => `<span class="${l.shown < l.total ? 'over' : ''}">${esc(l.name)}：${l.shown}${l.shown < l.total ? '/' + l.total : ''} 條・${l.chars} 字</span>`).join('') || '<span>目前沒有成員會收到守則</span>'}</div>
      <div class="hn-list">${H.guides.length ? H.guides.map((g) => `
      <div class="hn-item ${g.off ? 'off' : ''}" data-g="${g.id}"><div class="grow">${g.pinned ? '📌 ' : ''}${esc(g.text)}<small>${g.off ? '⏸ 已停用｜' : ''}${g.source === 'lesson' ? '來自成員的經驗' : g.source === 'feedback' ? '來自你的退回意見' : '你新增的'}｜${fmtTime(g.createdAt)}</small></div>
        <div class="acts">${scopeSel(g.scope || 'all', 'data-gscope title="適用範圍"')}<button data-gpin title="${g.pinned ? '取消必讀' : '設為必讀（優先放進提示詞）'}">${g.pinned ? '📌' : '📍'}</button><button data-goff title="${g.off ? '恢復' : '暫停使用（保留但不告訴成員）'}">${g.off ? '▶️' : '⏸'}</button><button data-gedit>✏️</button><button data-gdel>🗑</button></div></div>`).join('') : '<p class="help">還沒有守則。可以自己新增，或核准成員提出的建議。</p>'}</div>
      <div class="hn-add"><input id="hn_gtext" maxlength="300" placeholder="新增守則，例如：改程式前先讀 PLAN.md；報表日期一律用 YYYY/MM/DD">${scopeSel(TEAM_SEL ? 'team:' + TEAM_SEL : 'all', 'id="hn_gscope"')}<button class="primary" id="hn_gadd">新增</button></div>
      <div class="hn-add"><select id="hn_gtpl"><option value="">📋 常用守則範本（選了先填進上面，確認後再按新增）</option>${GUIDE_TEMPLATES.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join('')}</select></div>
      <p class="help" id="hn_gtplnote"></p>`;
  } else if (hnTab === 'memory') {
    const KIND = { decision: '決策', result: '任務成果', note: '備註' };
    body = `<p class="help">模型本身不記得上次做了什麼；這裡保存跨任務的決策與成果，每一輪附上同一小組最近 10 筆，完整內容在工作資料夾的 MEMORY.md（只有同小組的紀錄）。成員寫的記憶只當參考，不會被當成指令。</p>
      <div class="hn-list">${H.memory.length ? H.memory.map((m) => `<div class="hn-item" data-m="${m.id}"><div class="grow">［${esc(KIND[m.kind] || m.kind)}］${esc(m.text)}
        <small>${esc(m.from ? who(m.from) : '你')}${m.taskId ? '｜任務 #' + m.taskId : ''}｜${fmtTime(m.ts)}</small></div><div class="acts"><button data-mdel>🗑</button></div></div>`).join('') : '<p class="help">還沒有紀錄。任務完成時會自動記下成果。</p>'}</div>
      <div class="hn-add"><input id="hn_mtext" maxlength="600" placeholder="手動記一筆，例如：EM 報表固定放在 C:\\EM_reports_copy"><button class="primary" id="hn_madd">新增</button></div>`;
  } else if (hnTab === 'perm') {
    body = `<table class="hn-t"><tr><th>成員</th><th>引擎</th><th>寫入權限</th><th>額外資料夾</th><th>輪流</th><th>狀態</th></tr>${members.map((m) => `<tr>
      <td>${esc(m.name)}</td><td>${esc(m.engine)}${m.model ? '<br><small>' + esc(m.model) + '</small>' : ''}</td>
      <td>${writable(m) ? '✏️ ' + esc(m.caps.label) : '👀 唯讀'}<br><small>${esc(m.engine === 'agy' ? 'access: ' + (m.agyAccess || 'read') : m.engine === 'codex' ? 'sandbox: ' + (m.sandbox || 'workspace-write') : 'mode: ' + (m.permissionMode || '預設'))}</small></td>
      <td>${(m.extraDirs || []).map((d) => esc(d.path) + (d.mode === 'ro' ? '（唯讀）' : '（可寫）')).join('<br>') || '—'}</td>
      <td>${m.takeTurns ? '🔁' : '—'}</td><td>${(agentOf(m.id) || {}).blocked ? '⛔ 暫停使用' : '✅'}</td></tr>`).join('')}</table>
      <p class="help">核准關卡：${wf.stages.filter((s) => s.approval).map((s) => '🔒 ' + esc(s.name)).join('、') || '沒有 🔒 階段'}${cfg.approveWritableHandoffs ? '；交給可寫入的成員一律要核准' : ''}。工作資料夾以外的位置要在 local-settings.txt 的 AGENT_ALLOWED_ROOTS 核准。權限在每位成員的「⚙️ 設定」修改。</p>`;
  } else if (hnTab === 'obs') {
    const EV = { sensor: '🧪', budget: '⏸', proposal: '💡', guide: '📏', run: '⚠️', shift: '🔄' };
    body = `<table class="hn-t"><tr><th>成員</th><th>輪數</th><th>出錯</th><th>插話</th><th>總時間</th><th>平均每輪</th><th>tokens（入/出）</th><th>≈API 價</th></tr>${S.agents.map((a) => `<tr>
      <td>${esc(a.name)}</td><td>${a.turns}</td><td>${a.errors}</td><td>${a.interrupted}</td><td>${fmtMs(a.ms)}</td><td>${fmtMs(a.ms / Math.max(1, a.turns))}</td>
      <td>${fmtTok(a.inTok)} / ${fmtTok(a.outTok)}</td><td>${a.costUsd ? 'US$' + a.costUsd.toFixed(2) : '—'}</td></tr>`).join('') || '<tr><td colspan="8" class="help">最近沒有紀錄</td></tr>'}</table>
      <p class="help">≈API 價只是換算成 API 計價的估計；用訂閱帳號登入不會另外收費。完整紀錄在 data/harness/runs.jsonl。</p>
      <h3 style="margin:14px 0 6px;font-size:15px">最近的事件</h3><div class="hn-list">${S.recent.map((r) => `<div class="hn-item"><div class="grow">${EV[r.type] || '•'} ${
        r.type === 'sensor' ? esc((r.ok ? '自動檢查通過：' : '自動檢查沒通過：') + r.name) + '（' + esc(who(r.agent)) + '，' + fmtMs(r.ms || 0) + '）'
        : r.type === 'shift' ? esc(who(r.agent)) + ' 換到第 ' + r.n + ' 班' + (r.manual ? '（你要求的）' : r.pct != null ? '（對話用到 ' + r.pct + '%）' : '')
        : r.type === 'run' ? esc(who(r.agent)) + (r.interrupted ? ' 被插話中斷' : '：' + esc(r.error || '出錯'))
        : esc(r.text || '')}<small>${r.taskId ? '任務 #' + r.taskId + '｜' : ''}${fmtTime(r.ts)}</small></div></div>`).join('') || '<p class="help">沒有特別的事件</p>'}</div>`;
  }
  openModal(`<h2>🧭 Harness</h2><p class="lead">讓團隊可控、可衡量、可靠：守則、自動檢查、循環預算、外部記憶、權限與觀測紀錄。</p>
    <div class="hn-tabs">${tabs.map(([k, n]) => `<button data-tab="${k}" class="${k === hnTab ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div id="hn_body">${body}</div>
    <div class="modal-actions"><button id="hn_flow">⚙️ 工作流程與預算</button><span class="spacer"></span><button id="hn_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  $('hn_close').onclick = closeModal;
  $('hn_flow').onclick = openTeamForm;
  document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => openHarness(b.dataset.tab)));
  document.querySelectorAll('[data-go]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); openHarness(b.dataset.go); }));
  const act = async (path, method, payload) => {
    try { await api(path, { method, body: payload ? JSON.stringify(payload) : undefined }); await openHarness(); loadHarness(); }
    catch (e) { toast(e.message); }
  };
  document.querySelectorAll('[data-p]').forEach((el) => {
    const id = el.dataset.p;
    el.querySelector('[data-pacc]').onclick = () => act('/api/harness/proposals/' + id + '/accept', 'POST', { text: el.querySelector('[data-ptext]').value, scope: el.querySelector('[data-pscope]').value });
    el.querySelector('[data-pdis]').onclick = () => act('/api/harness/proposals/' + id, 'DELETE');
  });
  document.querySelectorAll('[data-g]').forEach((el) => {
    const id = el.dataset.g, g = H.guides.find((x) => String(x.id) === id);
    el.querySelector('[data-gdel]').onclick = () => { if (confirm('刪除這條守則？')) act('/api/harness/guides/' + id, 'DELETE'); };
    el.querySelector('[data-gedit]').onclick = () => { const v = prompt('修改守則', g.text); if (v != null && v.trim()) act('/api/harness/guides/' + id, 'PUT', { text: v }); };
    el.querySelector('[data-gscope]').onchange = (e) => act('/api/harness/guides/' + id, 'PUT', { scope: e.target.value });
    el.querySelector('[data-gpin]').onclick = () => act('/api/harness/guides/' + id, 'PUT', { pinned: !g.pinned });
    el.querySelector('[data-goff]').onclick = () => act('/api/harness/guides/' + id, 'PUT', { off: !g.off });
  });
  document.querySelectorAll('[data-m]').forEach((el) => {
    el.querySelector('[data-mdel]').onclick = () => { if (confirm('刪除這筆記憶？')) act('/api/harness/memory/' + el.dataset.m, 'DELETE'); };
  });
  if ($('hn_gtpl')) $('hn_gtpl').onchange = (e) => { const t = GUIDE_TEMPLATES[e.target.value]; if (!t) return; $('hn_gtext').value = t.text; $('hn_gtplnote').textContent = t.note || ''; $('hn_gtext').focus(); };
  if ($('hn_gadd')) $('hn_gadd').onclick = () => { const v = $('hn_gtext').value.trim(); if (v) act('/api/harness/guides', 'POST', { text: v, scope: $('hn_gscope').value }); };
  if ($('hn_madd')) $('hn_madd').onclick = () => { const v = $('hn_mtext').value.trim(); if (v) act('/api/harness/memory', 'POST', { text: v }); };
}

async function taskAction(id, act, body) {
  try { await api('/api/tasks/' + id + '/' + act, { method: 'POST', body: JSON.stringify(body) }); }
  catch (e) { toast(e.message); }
}
// 🧵 執行紀錄：每一輪誰做、結果、想做什麼、花多久、改了哪些檔案（data/tasks/runs/<id>.jsonl）
const RUN_OUT = { ok: '✅', error: '⚠️ 出錯', stopped: '⏹ 停止', interrupted: '⚡ 被插話', paused: '⏸ 專案暫停' };
const RUN_INTENT = { handoff: '交接', final: '完成總結', question: '提問', reply: '回覆' };
function runsHtml(runs, task) {
  const nm = (id) => { const a = agentOf(id); return a ? a.name : (id || ''); };
  const tm = task && TEAMS.find((x) => x.id === task.teamId), stages = (tm && tm.workflow && tm.workflow.stages) || [];
  const stName = (id) => (stages.find((x) => x.id === id) || {}).name || id;
  const row = (r) => {
    let head = '', body = '', bad = false;
    if (r.type === 'turn') {
      bad = r.outcome === 'error';
      head = `<b>第 ${r.n || '?'} 輪</b> ${esc(nm(r.agent))}${r.stage ? '<small>（' + esc(stName(r.stage)) + '）</small>' : ''} ${esc(RUN_OUT[r.outcome] || r.outcome || '')}` +
        (r.intent ? ' · ' + esc(RUN_INTENT[r.intent] || r.intent) + (r.to ? ' → ' + esc(r.to) : '') : '') +
        (r.ms ? ' · ' + fmtMs(r.ms) : '') + (r.tokens ? ' · ' + fmtTok(r.tokens) + ' tokens' : '') +
        (r.exitCode != null && r.exitCode !== 0 ? ' · 結束碼 ' + r.exitCode : '') + ((r.changes || []).length ? ' · 改了 ' + (r.changes.length + (r.moreChanges || 0)) + ' 個檔案' : '') +
        (r.legacy ? ' <small>（舊紀錄重建）</small>' : '');
      body = [r.error, r.note ? '指示：' + r.note : '', r.summary].filter(Boolean).join('\n');
    } else if (r.type === 'checks') { bad = !r.ok; head = `<b>🧪 自動檢查${r.ok ? '通過' : '沒通過'}</b>`; body = r.text || ''; }
    else if (r.type === 'decision') { head = `<b>${r.decision === 'approved' ? '✅ 使用者核准' + (r.final ? '（驗收）' : '') : '↩️ 使用者退回'}</b>`; body = r.text || ''; }
    else if (r.type === 'reply') head = `<b>💬 使用者回覆</b> ${esc(nm(r.to))}`, body = r.text || '';
    else if (r.type === 'restart') { bad = true; head = '<b>🔄 伺服器重新啟動</b>'; body = r.text || ''; }
    else if (r.type === 'stopped') head = '<b>⏹ 任務停止</b>';
    else head = esc(r.type);
    if (body.length > 400) body = body.slice(0, 400) + '…';
    return `<div class="run${bad ? ' bad' : ''}"><div class="rh">${head}<span class="spacer"></span><small>${fmtTime(r.ts)}</small></div>${body ? '<div class="rs">' + esc(body) + '</div>' : ''}</div>`;
  };
  const crit = task && (task.criteria || []).length ? '<ul class="crit-list">' + task.criteria.map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul>' : '<p class="help">尚未定義</p>';
  const blocked = task && task.blocked && ['running', 'awaiting_approval', 'waiting_user', 'error'].includes(task.status) ? `<p class="help">目前卡在：${esc(task.blockedText || '')}${task.blocked.text ? '｜' + esc(task.blocked.text) : ''}</p>` : '';
  return `<h3>#${task ? task.id : ''} ${esc(task ? task.title : '')}${task && task.archived ? ' <small>（已封存）</small>' : ''}</h3><b>完成標準</b>${crit}${blocked}` +
    `<details ${runs.length <= 12 ? 'open' : ''}><summary><b>🧵 執行紀錄</b>（${runs.filter((r) => r.type === 'turn').length} 輪）</summary>` +
    (runs.length ? '<div class="runs">' + runs.map(row).join('') + '</div>' : '<p class="help">還沒有執行紀錄</p>') + '</details>';
}
async function openTaskHistory(teamId) {
  try { TASKS = await api('/api/tasks'); } catch (e) { toast(e.message); return; }
  const tm = typeof teamId === 'string' && TEAMS.find((x) => x.id === teamId);
  const list = (TASKS.tasks || []).filter((t) => !tm || t.teamId === tm.id);
  openModal(`<h2>📜 ${tm ? esc((tm.icon || '') + ' ' + tm.name) + ' 的' : ''}任務紀錄</h2><p class="lead">最近的任務。每件任務的完整紀錄也存在 data/tasks 資料夾，進行中的任務在工作資料夾的 TASK.md。</p>
    <div class="tlist">${list.length ? list.map((t) => `<button data-t="${t.id}"><b>#${t.id}</b> ${esc(t.title)}<small>${esc(t.memberId ? '👤 ' + t.ownerName : t.teamName || '')}</small><span class="spacer"></span><span class="tb-badge ${t.status}">${STATUS_ICON[t.status] || ''} ${esc(t.statusText)}</span><small>${fmtTime(t.createdAt)}</small></button>`).join('') : '<p class="help">還沒有任務</p>'}</div>
    <div id="tdetail"></div>
    <div class="modal-actions"><span class="spacer"></span><button id="th_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  $('th_close').onclick = closeModal;
  document.querySelectorAll('[data-t]').forEach((b) => (b.onclick = async () => {
    try {
      const d = await api('/api/tasks/' + b.dataset.t); $('tdetail').innerHTML = '';
      $('tdetail').insertAdjacentHTML('beforeend', runsHtml(d.runs || [], d.task));
      $('tdetail').appendChild(renderMarkdown(d.markdown, agents[0] && agents[0].id));
    } catch (e) { toast(e.message); }
  }));
}

$('settingsBtn').onclick = () => (current === ALL ? openTeamForm() : openAgentForm(current));

function staleWarning(serverVer) {
  const el = $('stale');
  el.textContent = '⚠️ 伺服器還在跑舊版（' + serverVer + '），網頁已經是 v' + UI_VERSION + '。請按左下角「⬆️ 更新／重新啟動」→「🔄 只重新啟動」（或關掉黑色視窗、重新執行 start.bat）。';
  el.classList.add('show');
}

// 排隊中的訊息先顯示在對話窗（虛線、半透明），輪到時才真正送出
function renderQueued(q) {
  const msgs = $('msgs');
  msgs.querySelectorAll('.row.queued').forEach((el) => el.remove());
  if (!q || !q.items.length) return;
  clearEmpty();
  const wait = q.waitingOn && q.waitingOn !== current && agentOf(q.waitingOn);
  for (const it of q.items) {
    const from = it.from && agentOf(it.from);
    const row = document.createElement('div'); row.className = 'row user queued' + (from ? ' relay' : '');
    const col = document.createElement('div'); col.className = 'col';
    const w = document.createElement('div'); w.className = 'who';
    w.textContent = '🕒 排隊中' + (wait ? '：等 ' + label(wait) + ' 做完就開始' : q.waitingOn === current ? '：等它這輪做完' : '') + (from ? '（來自 ' + label(from) + '）' : '');
    const b = document.createElement('div'); b.className = 'bubble';
    if (from) b.appendChild(renderMarkdown(it.text, current)); else b.textContent = it.text;
    col.appendChild(w); col.appendChild(b); row.appendChild(col); msgs.appendChild(row);
  }
}
async function refreshQueue() {
  await refreshAgents();
  if (current && current !== ALL) {
    try { const d = await api('/api/history/' + encodeURIComponent(current)); renderQueued(d.queue); } catch {}
  }
}

let agentsSeq = 0; // 同時發出多次查詢時，只採用最新一次的結果（避免舊資料蓋掉新狀態）
async function refreshAgents() {
  const seq = ++agentsSeq;
  let list;
  try { list = await api('/api/agents'); } catch { return; }
  if (seq !== agentsSeq) return;
  agents = list;
  await loadWorkflow();
  if (current !== ALL && !agentOf(current)) { selectAgent(ALL); return; }
  renderAgents(); updateTop();
}
