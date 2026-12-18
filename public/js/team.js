// Agent Chat 前端：團隊設定（工作流程編輯器）、任務
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---- 團隊設定：工作流程編輯器 ----
const FLOW_TEMPLATE = () => ({
  name: 'PM → Coder → QA 標準流程', notes: '',
  stages: [
    { id: 'plan', name: '規劃', owner: '', approval: true, next: ['build'], goal: '釐清使用者的目標（不清楚就先問使用者）、訂出可驗證的驗收標準，把計畫寫進 PLAN.md。你不寫程式碼。', deliverable: 'PLAN.md：目標、任務清單、驗收標準' },
    { id: 'build', name: '實作', owner: '', approval: false, next: ['test'], goal: '依照 PLAN.md 實作。完成後說明做了什麼、怎麼執行、要測什麼。', deliverable: '可以執行的成果與執行方式' },
    { id: 'test', name: '測試', owner: '', approval: false, next: ['accept', 'build'], goal: '依照 PLAN.md 的驗收標準實際執行與測試，不要只讀程式碼。不通過就退回「實作」並列出重現步驟、預期與實際結果；通過就交給「驗收」。你不修改程式碼。', deliverable: '測試報告：測了哪些項目、結果、證據' },
    { id: 'accept', name: '驗收', owner: '', approval: false, next: [], goal: '對照 PLAN.md 的驗收標準確認成果，向使用者總結：完成了什麼、怎麼使用、還有什麼限制。', deliverable: '給使用者的總結' },
  ],
});
function openNewTeam() {
  openModal(`<h2>＋ 新增小組</h2>
    <p class="lead">每個小組有自己的成員、工作流程和辦公室；不同小組的任務可以同時進行。建立後再把成員加進來（新增成員，或在成員設定換小組），然後設定流程。</p>
    <div class="fgrid">
      <div class="field"><label>名稱</label><input id="nt_name" maxlength="20" placeholder="例如：EM 報表組"></div>
      <div class="field"><label>圖示（一個 emoji）</label><input id="nt_icon" maxlength="4" value="📊"></div>
      <div class="field full"><label>📁 工作資料夾</label><input id="nt_cwd" value="./workspace/team${(TEAMS || []).length + 1}">
        <span class="help">系統會自動建立這個資料夾；之後加進這個小組的成員預設都在這裡工作，和其他小組的檔案分開。可以改成好記的名字，例如 ./workspace/em</span></div>
    </div>
    <div class="modal-actions"><span class="spacer"></span><button id="nt_cancel">取消</button><button class="primary" id="nt_ok">建立</button></div>`);
  $('nt_cancel').onclick = closeModal;
  $('nt_ok').onclick = async () => {
    try {
      const r = await api('/api/teams', { method: 'POST', body: JSON.stringify({ name: $('nt_name').value, icon: $('nt_icon').value, cwd: $('nt_cwd').value }) });
      TEAM_SEL = r.id; await loadWorkflow(); closeModal(); openTeamPage(r.id);
      toast('✅ 已建立小組，接著新增成員並設定流程');
    } catch (e) { toast(e.message); }
  };
  // 名稱有英文或數字時，資料夾名稱跟著變（例如「EM 報表組」→ ./workspace/em）；使用者改過資料夾就不再自動改
  let autoCwd = $('nt_cwd').value;
  $('nt_name').oninput = () => {
    if ($('nt_cwd').value !== autoCwd) return;
    const slug = ($('nt_name').value.match(/[A-Za-z0-9]+/g) || []).join('-').toLowerCase();
    if (slug) $('nt_cwd').value = autoCwd = './workspace/' + slug;
  };
  setTimeout(() => $('nt_name').focus(), 50);
}
async function openTeamForm(teamId) {
  try { CFG = await api('/api/config'); } catch (e) { toast(e.message); return; }
  const want = typeof teamId === 'string' ? teamId : TEAM_SEL;
  const team = (CFG.teams || []).find((x) => x.id === want) || (CFG.teams || [])[0];
  const wf = JSON.parse(JSON.stringify((team && team.workflow) || CFG.workflow || { name: '', notes: '', stages: [] }));
  const members = CFG.agents.filter((m) => !m.standalone && m.team === team.id && m.engine !== 'openai'); // 只有這個小組的成員；獨立成員、本地 LLM（只做文字對話）不進工作流程
  const sName = (id) => (wf.stages.find((x) => x.id === id) || {}).name || '?';
  const strict = typeof team.approveWritableHandoffs === 'boolean' ? team.approveWritableHandoffs : CFG.approveWritableHandoffs;
  openModal(`
    <h2>⚙️ ${esc((team.icon || '') + ' ' + team.name)}：工作流程</h2>
    <p class="lead">定義這個小組怎麼合作：每個階段由誰負責、要做什麼、做完交給誰、哪裡需要你核准。開始任務時，系統會依照這份流程推動交接，每一輪都會告訴成員目前的階段與規則。儲存後也會寫成小組工作資料夾裡的 WORKFLOW.md。</p>
    ${(CFG.teams || []).length > 1 ? `<div class="team-tabs">${CFG.teams.map((x) => `<button data-tf="${esc(x.id)}" class="${x.id === team.id ? 'on' : ''}">${esc((x.icon || '🏢') + ' ' + x.name)}</button>`).join('')}</div>` : ''}
    <div class="fgrid">
      <div class="field"><label>小組名稱</label><input id="tm_name" value="${esc(team.name)}" maxlength="20"></div>
      <div class="field"><label>小組圖示</label><input id="tm_icon" value="${esc(team.icon || '')}" maxlength="4"></div>
      <div class="field full"><label>📁 小組工作資料夾</label><input id="tm_cwd" value="${esc(team.cwd || '')}" placeholder="例如 ./workspace/em（空白 = 成員各自設定）">
        <span class="help">新加入這個小組的成員預設用這個資料夾。</span>
        ${members.length ? `<label class="opt"><input type="checkbox" id="tm_move"> 把組內成員的工作資料夾也改成這裡（原本資料夾裡的檔案不會搬過去，成員會開新的對話）</label>` : ''}
        ${(team.sharedWith || []).length ? `<span class="help warn-line">⚠️ 和「${esc(team.sharedWith.join('、'))}」用同一個資料夾。系統會把任務檔分開命名（例如 TASK-${esc(team.name)}.md），不會互相覆蓋，但兩組的檔案會混在一起，建議分開。</span>` : ''}</div>
      <div class="field"><label>流程名稱</label><input id="w_name" value="${esc(wf.name)}" maxlength="40"></div>
      <div class="field"><label>每件任務最多交接幾次</label><input id="t_hops" type="number" min="1" max="50" value="${CFG.maxRelayHops}"><span class="help">超過會暫停，請你決定下一步</span></div>
      <div class="field"><label>緊急插話冷卻（分鐘）</label><input id="t_urgent" type="number" min="0" max="240" value="${CFG.urgentCooldownMin == null ? 5 : CFG.urgentCooldownMin}"><span class="help">PM 用【緊急】插話同事後，同一位同事要隔這麼久才能再被插話；填 0 ＝ 關閉這個功能</span></div>
      <div class="field"><label>🔁 同一階段最多重做幾次</label><input id="h_rework" type="number" min="1" max="20" value="${CFG.harness.maxReworks}"><span class="help">被退回或自動檢查失敗超過這個次數，就暫停交給你決定</span></div>
      <div class="field"><label>⏱ 每件任務時間上限（分鐘，0 = 不限）</label><input id="h_minutes" type="number" min="0" max="1440" value="${CFG.harness.maxTaskMinutes}"><span class="help">超過會暫停；回覆後會再給一次同樣的時間</span></div>
      <div class="field"><label>🧪 每個自動檢查最多跑幾秒</label><input id="h_timeout" type="number" min="10" max="3600" value="${CFG.harness.checkTimeoutSec}"></div>
      <div class="field"><label>🔄 對話用到幾 % 就換班（0 = 不自動換班）</label><input id="h_shift" type="number" min="0" max="95" value="${CFG.harness.shiftPercent}"><span class="help">建議 40：對話越長越容易漏掉細節、也越花額度。成員先寫交班筆記，再換成全新的對話接手，避免被自動壓縮而忘記細節</span></div>
      <div class="field"><label>📦 開頭說明每幾輪完整重送一次（0 = 每輪都送）</label><input id="h_hdr" type="number" min="0" max="100" value="${CFG.harness.headerRefresh == null ? 10 : CFG.harness.headerRefresh}"><span class="help">身分、團隊、守則、記憶沒變時，同一段對話只送一行「說明沒有變動」，省下每輪重複的字數；每隔這麼多輪、或內容有變就完整重送</span></div>
      <div class="field"><label>📏 每輪最多放多少字的守則</label><input id="h_gchars" type="number" min="200" max="8000" value="${CFG.harness.guideChars || 1200}"><span class="help">只放和這位成員有關的守則，📌 必讀與越具體的越優先；放不下的留在 GUIDES.md</span></div>
      <div class="field full"><label>🔁 輪流工作的成員</label>
        <div class="checks" id="w_turns">${members.map((m) => `<label><input type="checkbox" value="${esc(m.id)}" ${m.takeTurns ? 'checked' : ''}> ${esc(label(m))}</label>`).join('') || '<span class="help">這個小組還沒有成員：按左邊「＋ 新增成員」，小組選這一組</span>'}</div>
        <span class="help">勾選的成員同一時間只有一位在動手，其他的排隊（只和同一小組比）。沒勾的成員不受限制。上方的次數、時間、換班設定是所有小組共用的。</span></div>
      <div class="field full"><label class="opt"><input type="checkbox" id="w_strict" ${strict ? 'checked' : ''}> 🛡️ 交給「有寫入權限」的成員時，一律要我核准</label>
        <span class="help">打開後，除了 🔒 階段，只要下一位成員能修改檔案，每次交接都會先等你核准（例如 QA 退回給 Coder）。比較安全，可以防止成員讀到的惡意內容自動連鎖執行，但每件任務要多按幾次核准。關閉時只在 🔒 階段核准。</span></div>
      <div class="field full"><label>流程預覽</label><div class="flow-preview" id="w_preview"></div></div>
      <div class="field full"><label>階段</label><div id="w_stages"></div>
        <div class="tb-row"><button type="button" id="w_add">＋ 新增階段</button><button type="button" id="w_tpl">套用範本：PM → Coder → QA</button></div>
      </div>
      <div class="field full"><label>其他規則（所有成員都會看到）</label>
        <textarea id="w_notes" rows="4" placeholder="例如：所有文件用繁體中文；程式要附使用說明；不要刪除 data 資料夾">${esc(wf.notes || '')}</textarea></div>
    </div>
    <div class="modal-actions">
      ${(CFG.teams || []).length > 1 ? '<button class="danger" id="tm_del">刪除小組</button>' : ''}
      <button id="tm_new">＋ 新增小組</button>
      <span class="help">下一輪交接就會套用新流程。</span>
      <span class="spacer"></span>
      <button id="t_cancel">取消</button>
      <button class="primary" id="t_save">儲存</button>
    </div>`);
  $('modal').classList.add('wide');

  function preview() {
    if (!wf.stages.length) { $('w_preview').innerHTML = '<span class="help">還沒有階段</span>'; return; }
    const main = [], back = [];
    wf.stages.forEach((st, i) => {
      const o = members.find((m) => m.id === st.owner);
      main.push(`<span class="chip">${esc((o ? (isImgAv(o.avatar) ? '👤' : o.avatar || '🤖') + ' ' : '❓ ') + st.name)}${st.approval ? ' 🔒' : ''}${(st.checks || []).length ? ' 🧪' : ''}</span>`);
      for (const n of st.next) {
        const j = wf.stages.findIndex((x) => x.id === n);
        if (j !== i + 1) back.push(st.name + ' → ' + sName(n));
      }
    });
    $('w_preview').innerHTML = main.join('<span class="arr">→</span>') +
      (back.length ? `<div class="back">其他路線：${esc(back.join('、'))}</div>` : '') +
      '<div class="back">🔒 = 交出前需要你核准；🧪 = 交出前自動檢查；最後一個階段做完就是任務完成</div>';
  }
  function renderStages() {
    $('w_stages').innerHTML = wf.stages.map((st, i) => `
      <div class="stage" data-i="${i}">
        <div class="stage-head">
          <span class="num">${i + 1}</span>
          <input data-k="name" value="${esc(st.name)}" placeholder="階段名稱，例如：實作" maxlength="20">
          <select data-k="owner"><option value="">（選擇負責成員）</option>${members.map((m) => `<option value="${esc(m.id)}" ${m.id === st.owner ? 'selected' : ''}>${esc(label(m))}</option>`).join('')}</select>
          <span class="mini"><button type="button" data-act="up" title="上移">↑</button><button type="button" data-act="down" title="下移">↓</button><button type="button" data-act="del" title="刪除">🗑</button></span>
        </div>
        <div class="field"><label>要做什麼</label><textarea data-k="goal" rows="2" placeholder="這個階段的工作內容與規則">${esc(st.goal)}</textarea></div>
        <div class="field"><label>交付物</label><input data-k="deliverable" value="${esc(st.deliverable)}" placeholder="例如：PLAN.md、測試報告"></div>
        <div class="field"><label>完成後可以交給（都不勾 = 最後階段）</label>
          <div class="checks">${wf.stages.filter((x) => x.id !== st.id).map((x) => `<label><input type="checkbox" data-next="${esc(x.id)}" ${st.next.includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('') || '<span class="help">新增其他階段後才能選</span>'}</div>
        </div>
        <div class="field"><label>🧪 自動檢查（交出前在負責成員的工作資料夾執行，全部通過才交出；每行一個指令，可寫「名稱: 指令」，最多 5 個）</label><textarea data-checks rows="2" placeholder="例如：\n單元測試: npm test\n語法檢查: python -m py_compile main.py">${esc((st.checks || []).map((c) => (c.name ? c.name + ': ' : '') + c.command).join('\n'))}</textarea></div>
        <label class="opt"><input type="checkbox" data-k="approval" ${st.approval ? 'checked' : ''}> 🔒 交出前需要你核准</label>
      </div>`).join('') || '<p class="help">還沒有階段，按「＋ 新增階段」或套用範本。</p>';
    $('w_stages').querySelectorAll('.stage').forEach((el) => {
      const st = wf.stages[+el.dataset.i];
      el.querySelectorAll('[data-k]').forEach((inp) => {
        const k = inp.dataset.k;
        inp.addEventListener(inp.type === 'checkbox' || inp.tagName === 'SELECT' ? 'change' : 'input', () => {
          st[k] = inp.type === 'checkbox' ? inp.checked : inp.value;
          if (k === 'name') { renderNextLabels(); }
          preview();
        });
      });
      el.querySelector('[data-checks]').addEventListener('input', (e) => { st.checks = e.target.value.split('\n').map((x) => x.trim()).filter(Boolean); preview(); });
      el.querySelectorAll('[data-next]').forEach((cb) => cb.addEventListener('change', () => {
        st.next = cb.checked ? [...st.next, cb.dataset.next] : st.next.filter((n) => n !== cb.dataset.next); preview();
      }));
      el.querySelectorAll('[data-act]').forEach((btn) => (btn.onclick = () => {
        const i = +el.dataset.i, act = btn.dataset.act;
        if (act === 'del') {
          if (!confirm('刪除「' + (st.name || '這個階段') + '」？')) return;
          wf.stages.splice(i, 1); wf.stages.forEach((x) => (x.next = x.next.filter((n) => n !== st.id)));
        } else {
          const j = act === 'up' ? i - 1 : i + 1; if (j < 0 || j >= wf.stages.length) return;
          [wf.stages[i], wf.stages[j]] = [wf.stages[j], wf.stages[i]];
        }
        renderStages(); preview();
      }));
    });
  }
  function renderNextLabels() { // 階段改名時，其他卡片上的勾選文字跟著更新
    $('w_stages').querySelectorAll('[data-next]').forEach((cb) => { cb.parentElement.lastChild.textContent = ' ' + sName(cb.dataset.next); });
  }
  renderStages(); preview();
  $('w_add').onclick = () => {
    const id = 's' + Date.now().toString(36);
    const last = wf.stages[wf.stages.length - 1];
    if (last && !last.next.length && confirm('要讓「' + last.name + '」做完後交給新階段嗎？')) last.next.push(id);
    wf.stages.push({ id, name: '新階段', owner: '', goal: '', deliverable: '', approval: false, next: [] });
    renderStages(); preview();
    const cards = $('w_stages').querySelectorAll('.stage'); cards[cards.length - 1].scrollIntoView({ block: 'nearest' });
  };
  $('w_tpl').onclick = () => {
    if (wf.stages.length && !confirm('用範本取代目前所有階段？')) return;
    const t = FLOW_TEMPLATE();
    // 依職責自動配對成員：PM / Coder / QA
    const find = (re) => (members.find((m) => re.test(m.role || '')) || {}).id || '';
    const pm = find(/PM|經理|規劃/i), coder = find(/Coder|工程|實作/i), qa = find(/QA|測試|品質/i);
    t.stages[0].owner = pm; t.stages[1].owner = coder; t.stages[2].owner = qa; t.stages[3].owner = pm;
    wf.name = t.name; wf.stages = t.stages; $('w_name').value = t.name;
    renderStages(); preview();
  };
  $('t_cancel').onclick = closeModal;
  document.querySelectorAll('[data-tf]').forEach((b) => (b.onclick = () => openTeamForm(b.dataset.tf)));
  $('tm_new').onclick = openNewTeam;
  if ($('tm_del')) $('tm_del').onclick = async () => {
    if (!confirm('刪除小組「' + team.name + '」？（小組裡不能還有成員或進行中的任務）')) return;
    try { await api('/api/teams/' + team.id, { method: 'DELETE' }); if (team.id === TEAM_SEL) TEAM_SEL = null; await loadWorkflow(); rememberTeamPage(); closeModal(); renderAgents(); updateTop(); toast('已刪除小組'); }
    catch (e) { toast(e.message); }
  };
  $('t_save').onclick = async () => {
    wf.name = $('w_name').value; wf.notes = $('w_notes').value;
    const missing = wf.stages.filter((x) => !x.owner).map((x) => x.name);
    if (missing.length && !confirm('這些階段還沒指定負責成員：' + missing.join('、') + '\n還是要儲存嗎？')) return;
    try {
      const takeTurns = [...document.querySelectorAll('#w_turns input:checked')].map((x) => x.value);
      const harness = { maxReworks: $('h_rework').value, maxTaskMinutes: $('h_minutes').value, checkTimeoutSec: $('h_timeout').value, shiftPercent: $('h_shift').value, guideChars: $('h_gchars').value, headerRefresh: $('h_hdr').value };
      await api('/api/team', { method: 'PUT', body: JSON.stringify({ teamId: team.id, name: $('tm_name').value, icon: $('tm_icon').value, cwd: $('tm_cwd').value, moveMembers: !!($('tm_move') && $('tm_move').checked), workflow: wf, maxRelayHops: $('t_hops').value, urgentCooldownMin: $('t_urgent').value, takeTurns, approveWritableHandoffs: $('w_strict').checked, harness }) });
      await loadWorkflow(); closeModal(); renderAgents(); updateTop(); toast('✅ ' + $('tm_name').value + ' 的工作流程已儲存');
    } catch (e) { toast(e.message); }
  };
}

// ---- 任務 ----
let TASKS = null, WF = null;
async function loadTasks() {
  try { TASKS = await api('/api/tasks'); } catch { return; }
  // 任務剛完成 → 辦公室撒彩帶
  const now = (TASKS.actives || []).map((t) => t.id);
  if (window.Office) for (const id of lastActiveTasks) if (!now.includes(id)) {
    const t = (TASKS.tasks || []).find((x) => x.id === id);
    if (t && t.status === 'done' && t.teamId) Office.taskEvent({}, t);
  }
  lastActiveTasks = now;
  renderAgents();
  if (current === ALL || (agentOf(current) || {}).standalone) updateTop(); // 獨立成員的畫面也有任務列
}
// 小組：TEAM_SEL 是目前的小組（任務列、送出、工作流程都以它為準）
// v3.55：每個小組有自己的「小組任務頁」＝ current === ALL 且 teamPage；👥 全員頁（teamPage = false）只看對話＋各小組任務總覽
let TEAMS = [], TEAM_SEL = null, teamPage = false, RENDERED_KEY = null;
try { teamPage = localStorage.getItem('agentchat_team_page') === '1'; TEAM_SEL = localStorage.getItem('agentchat_team') || null; } catch {}
const onTeamPage = () => current === ALL && !officeMode && (teamPage || TEAMS.length === 1);
// 全員／小組頁要載入哪些成員的對話；pageKey 變了（換組、小組數、成員換組）就重新載入
const allPageIds = () => agents.filter((a) => !onTeamPage() || teamIdOf(a) === TEAM_SEL).map((a) => a.id);
const pageKey = () => (onTeamPage() ? 'team:' + TEAM_SEL : 'all') + '|' + allPageIds().join(',');
// 成員屬於哪個小組：沒有分組（或小組已刪除）的算第一組，和左側列表一致
const teamIdOf = (a) => !a || a.standalone ? null : TEAMS.some((t) => t.id === a.team) ? a.team : (TEAMS[0] && TEAMS[0].id) || a.team || null;
function openTeamPage(id) {
  if (id) TEAM_SEL = id;
  WF = (curTeam() || {}).workflow || null;
  teamPage = true; setOffice(false); rememberTeamPage();
  selectAgent(ALL);
}
function rememberTeamPage() { try { localStorage.setItem('agentchat_team_page', teamPage ? '1' : '0'); localStorage.setItem('agentchat_team', TEAM_SEL || ''); } catch {} }
const teamCwd = (id) => { const t = TEAMS.find((x) => x.id === id) || ((typeof CFG !== 'undefined' && CFG && CFG.teams) || []).find((x) => x.id === id); return (t && t.cwd) || ''; };
const curTeam = () => TEAMS.find((t) => t.id === TEAM_SEL) || TEAMS[0] || null;
const teamTask = (tid) => ((TASKS && TASKS.actives) || []).find((t) => t.teamId === tid) || null;
// 獨立成員的任務（v3.53）：一位成員可以有好幾件，成員畫面上點選其中一件（MT_SEL）再回覆或加指示
let MT_SEL = null;
const TNOTE = {}; // 驗收意見草稿（任務列重畫時保留）
const memberTasks = (id) => ((TASKS && TASKS.actives) || []).filter((t) => t.memberId === id);
const selTask = () => current !== ALL ? (memberTasks(current).find((t) => t.id === MT_SEL) || null)
  : (curTeam() ? teamTask(curTeam().id) : (TASKS && TASKS.active)) || null;
async function loadWorkflow() {
  try {
    const c = await api('/api/config'); TEAMS = c.teams || []; CFG_H = c.harness || null;
    if (!TEAMS.some((t) => t.id === TEAM_SEL)) TEAM_SEL = TEAMS[0] ? TEAMS[0].id : null;
    WF = (curTeam() || {}).workflow || c.workflow;
  } catch {}
}
const STATUS_ICON = { running: '▶', awaiting_approval: '🔔', waiting_user: '⏳', done: '🎉', stopped: '⏹', error: '⚠️' };

function renderTaskbar() {
  const el = $('taskbar');
  if (current !== ALL) { el.classList.remove('show'); return; }
  el.classList.add('show');
  const t = selTask(), stages = (WF && WF.stages) || [];
  const hp = HARNESS ? HARNESS.proposals.length : 0;
  const hnBtn = `<button id="tbHarness" title="守則、自動檢查、預算、記憶、權限、觀測紀錄">🧭 Harness${hp ? '<span class="hn-dot">' + hp + '</span>' : ''}</button>`;
  if (!onTeamPage()) { // 👥 全員：各小組任務總覽，點一列打開那個小組的任務頁
    el.innerHTML = `<div class="tb-row"><span class="tb-title">📋 各小組的任務</span><span class="tb-hint">點一下打開那個小組的任務頁</span><span class="spacer"></span>${hnBtn}<button id="tbHistory">📜 全部任務紀錄</button><button id="tbNewTeam" title="新增一個小組（自己的成員、流程與辦公室）">＋ 小組</button></div>` +
      TEAMS.map((x) => { const tt = teamTask(x.id);
        return `<div class="tb-row ov" data-teampage="${esc(x.id)}" title="打開「${esc(x.name)}」的任務頁"><span class="tb-title">${esc((x.icon || '🏢') + ' ' + x.name)}</span>${tt ? `<span class="tb-badge ${tt.status}">${STATUS_ICON[tt.status] || ''} ${esc(tt.statusText)}</span><span class="tb-hint">#${tt.id} ${esc(tt.title)}</span>` : '<span class="tb-hint">沒有進行中的任務</span>'}<span class="spacer"></span><span class="go">打開 →</span></div>`; }).join('');
    el.querySelectorAll('[data-teampage]').forEach((r) => (r.onclick = () => openTeamPage(r.dataset.teampage)));
    $('tbHistory').onclick = () => openTaskHistory(); $('tbNewTeam').onclick = openNewTeam; $('tbHarness').onclick = () => openHarness();
    return;
  }
  const tm = curTeam();
  const tools = `${hnBtn}<button id="tbHistory">📜 任務紀錄</button><button id="tbFlow">⚙️ 工作流程</button><button id="tbTg">📱 Telegram</button>`;
  if (!t) {
    const last = TASKS && TASKS.tasks && TASKS.tasks[0];
    el.innerHTML = `<div class="tb-row"><span class="tb-title">📋 目前沒有進行中的任務</span>
      <span class="tb-hint">${stages.length && stages[0].owner ? '在下方輸入目標就會交給 ' + esc(tm ? tm.name : '') + ' 開始' : '請先按「⚙️ 工作流程」定義這個小組的流程'}${last ? '｜最近：#' + last.id + ' ' + esc(last.title) + '（' + esc(last.statusText) + '）' : ''}</span>
      <span class="spacer"></span>${tools}</div>`;
  } else {
    const pipe = stages.map((st) => {
      const o = agentOf(st.owner), cls = st.id === t.stageId ? 'cur' : t.done.includes(st.id) ? 'done' : '';
      return `<span class="chip ${cls}"><span class="av-mini">${o ? avatarHTML(o.avatar) : '❓'}</span>${t.done.includes(st.id) && st.id !== t.stageId ? '✅ ' : ''}${esc(st.name)}</span>`;
    }).join('<span class="arr">→</span>');
    let card = '';
    if (t.status === 'awaiting_approval' && t.pending) {
      const p = t.pending, from = agentOf(p.from), toSt = stages.find((x) => x.id === p.toStage), to = toSt && agentOf(toSt.owner);
      const ch = (p.changes || []).map((c) => (c.kind === 'add' ? '新增 ' : c.kind === 'del' ? '刪除 ' : '修改 ') + c.path).join('\n');
      card = p.final ? `<div class="tb-card"><b>🔔 ${esc(label(from))} 完成了最後階段，等你驗收</b>
        <div id="tbPending"></div>
        ${ch ? `<div class="changes">變更的檔案：\n${esc(ch)}</div>` : ''}
        <textarea id="tbNote" rows="2" placeholder="驗收時的補充，或退回的修改意見（退回時必填）"></textarea>
        <div class="tb-actions"><button class="primary" id="tbApprove">✅ 驗收通過，任務完成</button><button id="tbReject">↩️ 退回給 ${esc(from ? from.name : '')}</button></div></div>` : `<div class="tb-card"><b>🔔 ${esc(label(from))} 要把工作交給 ${esc(to ? label(to) : '?')}（${esc(toSt ? toSt.name : '')}），需要你核准</b>
        <div id="tbPending"></div>
        ${ch ? `<div class="changes">變更的檔案：\n${esc(ch)}</div>` : ''}
        <textarea id="tbNote" rows="2" placeholder="核准時的補充，或退回的修改意見（退回時必填）"></textarea>
        <div class="tb-actions"><button class="primary" id="tbApprove">✅ 核准，交給 ${esc(to ? to.name : '')}</button><button id="tbReject">↩️ 退回給 ${esc(from ? from.name : '')}</button></div></div>`;
    } else if (t.checking) {
      const who = agentOf(t.checking.agent), st = stages.find((x) => x.id === t.checking.stageId);
      card = `<div class="tb-card"><b>🧪 正在執行「${esc(st ? st.name : '')}」的自動檢查</b><div class="tb-hint">${esc(who ? who.name : '')} 已經寫好交接；全部通過才會交出，沒通過會退回修正。</div></div>`;
    } else if (t.status === 'waiting_user' || t.status === 'error') {
      const who = agentOf(t.waitingFor);
      card = `<div class="tb-card"><b>${t.status === 'error' ? '⚠️ 執行出錯，任務暫停' : '⏳ ' + esc(who ? label(who) : '成員') + ' 在等你回覆'}</b>
        <div class="tb-hint">${esc(t.note || '在下方輸入框回覆，任務就會繼續；或停止任務。')}</div></div>`;
    }
    el.innerHTML = `<div class="tb-row"><span class="tb-title">📋 任務 #${t.id}：${esc(t.title)}</span>
      <span class="tb-badge ${t.status}">${STATUS_ICON[t.status] || ''} ${esc(t.statusText)}</span><span class="tb-hint">交接 ${t.turns} 次｜完成標準：${(t.criteria || []).length ? t.criteria.length + ' 項' : '尚未定義'}</span>
      <span class="spacer"></span><button class="danger" id="tbStop">⏹ 停止任務</button>${tools}</div>
      <div class="pipe">${pipe}</div>${card}`;
    if ($('tbPending')) $('tbPending').appendChild(renderMarkdown(t.pending.content || '', t.pending.from));
    if ($('tbApprove')) $('tbApprove').onclick = () => taskAction(t.id, 'approve', { note: $('tbNote').value });
    if ($('tbReject')) $('tbReject').onclick = () => {
      const fb = $('tbNote').value.trim(); if (!fb) { toast('請填寫退回的修改意見'); $('tbNote').focus(); return; }
      taskAction(t.id, 'reject', { feedback: fb });
    };
    $('tbStop').onclick = () => { if (confirm('停止任務 #' + t.id + '？')) taskAction(t.id, 'stop', {}); };
  }
  $('tbHistory').onclick = () => openTaskHistory(TEAM_SEL);
  $('tbHarness').onclick = () => openHarness();
  $('tbFlow').onclick = () => openTeamForm();
  $('tbTg').onclick = openTelegramForm;
}
