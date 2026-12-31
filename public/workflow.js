// ⚙️ 工作流程視窗（v3.63.0）：💬 用說的，AI 排成草稿 → 按「套用」才存。
// 一般 <script>，共用 index.html 的 $、api、esc、toast、openModal…（都在函式裡才用到，載入順序不影響）
const WF_TEMPLATE = () => ({
  name: 'PM → Coder → QA 標準流程', notes: '',
  stages: [
    { id: 'plan', name: '規劃', owner: '', approval: true, next: ['build'], goal: '釐清使用者的目標（不清楚就先問使用者）、訂出可驗證的驗收標準，把計畫寫進 PLAN.md。你不寫程式碼。', deliverable: 'PLAN.md：目標、任務清單、驗收標準' },
    { id: 'build', name: '實作', owner: '', approval: false, next: ['test'], goal: '依照 PLAN.md 實作。完成後說明做了什麼、怎麼執行、要測什麼。', deliverable: '可以執行的成果與執行方式' },
    { id: 'test', name: '測試', owner: '', approval: false, next: ['accept', 'build'], goal: '依照 PLAN.md 的驗收標準實際執行與測試，不要只讀程式碼。不通過就退回「實作」並列出重現步驟、預期與實際結果；通過就交給「驗收」。你不修改程式碼。', deliverable: '測試報告：測了哪些項目、結果、證據' },
    { id: 'accept', name: '驗收', owner: '', approval: false, next: [], goal: '對照 PLAN.md 的驗收標準確認成果，向使用者總結：完成了什麼、怎麼使用、還有什麼限制。', deliverable: '給使用者的總結' },
  ],
});
const wfCopy = (x) => JSON.parse(JSON.stringify(x));
const wfChecks = (list) => (list || []).map((c) => (typeof c === 'string' ? c : (c.name ? c.name + ': ' : '') + c.command));
// 只比使用者看得到的內容（系統標記不算）
const wfPlain = (st) => JSON.stringify([st.name, st.owner, st.goal, st.deliverable, !!st.approval, st.next, wfChecks(st.checks)]);
const wfSame = (a, b) => a.name === b.name && a.notes === b.notes && a.stages.map((s) => s.id + wfPlain(s)).join() === b.stages.map((s) => s.id + wfPlain(s)).join();
// 兩版流程差在哪（系統比對，不是 AI 自己說的）
function wfDiff(prev, cur) {
  const old = new Map(prev.stages.map((s) => [s.id, s])), tags = {};
  let added = 0, changed = 0;
  const nm = (w, ids) => ids.map((id) => (w.stages.find((x) => x.id === id) || {}).name).join('、');
  for (const s of cur.stages) {
    const o = old.get(s.id);
    if (!o) { tags[s.id] = '新增'; added++; continue; }
    const d = [];
    if (o.name !== s.name) d.push('改名稱');
    if (o.owner !== s.owner) d.push('換負責人');
    if (o.goal !== s.goal || o.deliverable !== s.deliverable) d.push('改工作內容');
    if ([...o.next].sort().join() !== [...s.next].sort().join() && nm(prev, o.next) !== nm(cur, s.next)) d.push('改交接對象');
    if (!!o.approval !== !!s.approval) d.push(s.approval ? '加 🔒' : '拿掉 🔒');
    if (wfChecks(o.checks).join('\n') !== wfChecks(s.checks).join('\n')) d.push('改 🧪');
    if (d.length) { tags[s.id] = d.join('、'); changed++; }
  }
  return { tags, added, changed, removed: prev.stages.filter((s) => !cur.stages.some((x) => x.id === s.id)) };
}

async function openTeamForm(teamId) {
  try { CFG = await api('/api/config'); } catch (e) { toast(e.message); return; }
  const want = typeof teamId === 'string' ? teamId : TEAM_SEL;
  const team = (CFG.teams || []).find((x) => x.id === want) || (CFG.teams || [])[0];
  const members = CFG.agents.filter((m) => !m.standalone && m.team === team.id && m.engine !== 'openai'); // 獨立成員、本地 LLM（只做文字對話）不進工作流程
  const drafters = members.filter((m) => m.engine === 'claude' || m.engine === 'codex');
  const saved = Object.assign({ name: '', notes: '', stages: [] }, wfCopy(team.workflow || {}));
  if (team.workflowBlank) saved.stages = []; // 新小組帶的原始範本、還沒有人動過＝還沒有流程
  const strict = typeof team.approveWritableHandoffs === 'boolean' ? team.approveWritableHandoffs : CFG.approveWritableHandoffs;
  const H = CFG.harness, num = (l, id, v, min, max, help) => `<div class="field"><label>${l}</label><input id="${id}" type="number" min="${min}" max="${max}" value="${v}">${help ? `<span class="help">${help}</span>` : ''}</div>`;

  // 草稿暫存在這個分頁（關掉視窗、閒置上鎖都不會不見）；流程在別處改過就不沿用
  const KEY = 'agentchat_flow_' + team.id;
  const fresh = () => ({ rev: team.workflowRev, wf: wfCopy(saved), draft: false, title: '', said: [], hist: [], say: '', who: '', job: '' });
  let st = fresh(), openId = null, busy = false, err = '', other = '';
  try {
    const old = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (old && old.rev === team.workflowRev) st = Object.assign(fresh(), old);
    else if (old && old.draft) { sessionStorage.removeItem(KEY); toast('流程在別的地方改過了，之前的草稿已經不能用'); }
  } catch {}
  const keep = () => { try { if (st.draft || st.job || st.say || st.said.length) sessionStorage.setItem(KEY, JSON.stringify(st)); else sessionStorage.removeItem(KEY); } catch {} };
  const forget = () => { st = fresh(); openId = null; err = ''; keep(); };

  openModal(`
    <h2 id="wfTitle" data-team="${esc(team.id)}">⚙️ ${esc((team.icon || '') + ' ' + team.name)}：工作流程</h2>
    ${CFG.teams.length > 1 ? `<div class="team-tabs">${CFG.teams.map((x) => `<button data-tf="${esc(x.id)}" class="${x.id === team.id ? 'on' : ''}">${esc((x.icon || '🏢') + ' ' + x.name)}</button>`).join('')}</div>` : ''}
    <div id="w_say"></div>
    <div id="w_flow"></div>
    <details class="wf-fold"><summary>小組資料<span>名稱、圖示、工作資料夾、所有成員都要遵守的規則</span></summary><div class="fgrid">
      <div class="field"><label>小組名稱</label><input id="tm_name" value="${esc(team.name)}" maxlength="20"></div>
      <div class="field"><label>小組圖示</label><input id="tm_icon" value="${esc(team.icon || '')}" maxlength="4"></div>
      <div class="field full"><label>📁 小組工作資料夾</label><input id="tm_cwd" value="${esc(team.cwd || '')}" placeholder="例如 ./workspace/em（空白 = 成員各自設定）">
        <span class="help">新加入這個小組的成員預設用這個資料夾。</span>
        ${members.length ? `<label class="opt"><input type="checkbox" id="tm_move"> 把組內成員的工作資料夾也改成這裡（原本資料夾裡的檔案不會搬過去，成員會開新的對話）</label>` : ''}
        ${(team.sharedWith || []).length ? `<span class="help warn-line">⚠️ 和「${esc(team.sharedWith.join('、'))}」用同一個資料夾。系統會把任務檔分開命名（例如 TASK-${esc(team.name)}.md），不會互相覆蓋，但兩組的檔案會混在一起，建議分開。</span>` : ''}</div>
      <div class="field full"><label>其他規則（所有成員都會看到）</label><textarea id="w_notes" rows="4" placeholder="例如：所有文件用繁體中文；不要刪除 data 資料夾"></textarea></div>
    </div></details>
    <details class="wf-fold"><summary>進階<span>交接與重做次數、時間上限、換班、輪流工作…（已有預設值，通常不用改）</span></summary><div class="fgrid">
      <div class="field"><label>流程名稱</label><input id="w_name" maxlength="40"></div>
      ${num('每件任務最多交接幾次', 't_hops', CFG.maxRelayHops, 1, 50, '超過會暫停，請你決定下一步')}
      ${num('緊急插話冷卻（分鐘）', 't_urgent', CFG.urgentCooldownMin == null ? 5 : CFG.urgentCooldownMin, 0, 240, '成員用【緊急】插話同事後，同一位同事要隔這麼久才能再被插話；填 0 ＝ 關閉這個功能')}
      ${num('🔁 同一階段最多重做幾次', 'h_rework', H.maxReworks, 1, 20, '被退回或自動檢查失敗超過這個次數，就暫停交給你決定')}
      ${num('⏱ 每件任務時間上限（分鐘，0 = 不限）', 'h_minutes', H.maxTaskMinutes, 0, 1440, '超過會暫停；回覆後會再給一次同樣的時間')}
      ${num('🧪 每個自動檢查最多跑幾秒', 'h_timeout', H.checkTimeoutSec, 10, 3600)}
      ${num('🔄 對話用到幾 % 就換班（0 = 不自動換班）', 'h_shift', H.shiftPercent, 0, 95, '建議 40：對話越長越容易漏掉細節、也越花額度。成員先寫交班筆記，再換成全新的對話接手')}
      ${num('📦 開頭說明每幾輪完整重送一次（0 = 每輪都送）', 'h_hdr', H.headerRefresh == null ? 10 : H.headerRefresh, 0, 100, '身分、團隊、守則沒變時只送一行，省下每輪重複的字數')}
      ${num('📏 每輪最多放多少字的守則', 'h_gchars', H.guideChars || 1200, 200, 8000, '📌 必讀與越具體的越優先；放不下的留在 GUIDES.md')}
      <div class="field full"><label>🔁 輪流工作的成員</label>
        <div class="checks" id="w_turns">${members.map((m) => `<label><input type="checkbox" value="${esc(m.id)}" ${m.takeTurns ? 'checked' : ''}> ${esc(label(m))}</label>`).join('') || '<span class="help">這個小組還沒有成員</span>'}</div>
        <span class="help">勾選的成員同一時間只有一位在動手，其他的排隊（只和同一小組比）。上方的次數、時間、換班設定是所有小組共用的。</span></div>
      <div class="field full"><label class="opt"><input type="checkbox" id="w_strict" ${strict ? 'checked' : ''}> 🛡️ 交給「有寫入權限」的成員時，一律要我核准</label>
        <span class="help">打開後，除了 🔒 階段，只要下一位成員能修改檔案，每次交接都會先等你核准。比較安全，但每件任務要多按幾次。</span></div>
    </div></details>
    <div class="modal-actions">
      ${CFG.teams.length > 1 ? '<button class="danger" id="tm_del">刪除小組</button>' : ''}
      <button id="tm_new">＋ 新增小組</button>
      <span class="help" id="w_sum"></span>
      <span class="spacer"></span>
      <button id="t_cancel">取消</button>
      <button class="primary" id="t_save">儲存</button>
    </div>`);
  $('modal').classList.add('wide');
  const here = () => modalShowing('wfTitle') && $('wfTitle').dataset.team === team.id && $('w_flow') === flowEl; // 視窗還開著，而且是這一次打開的
  const flowEl = $('w_flow');
  const nameOf = (id) => (st.wf.stages.find((x) => x.id === id) || {}).name || '?';
  const edited = () => { st.draft = st.draft || !wfSame(st.wf, saved); keep(); };

  function drawSay() {
    const ex = members.length > 1 ? `${members[0].name}先做，${members[1].name}檢查，我看過才算完成，有問題就退回${members[0].name}。` : '先查資料，再寫初稿，我看過才定稿。';
    if (!drafters.length) { $('w_say').innerHTML = `<p class="lead">${members.length ? '這個小組沒有 Claude 或 Codex 成員，沒辦法請 AI 排流程；可以在下面自己填。' : '這個小組還沒有成員：先按左邊「＋ 把成員加進這組」，再回來設定流程。'}</p>`; return; }
    const has = st.wf.stages.length > 0;
    $('w_say').innerHTML = `<div class="wf-say"><b>💬 ${has ? '要改哪裡？用說的就好' : '用說的，AI 幫你排流程'}</b>
      ${st.said.length ? '<div class="wf-said">' + st.said.map((x) => '<span>你說：</span>' + esc(x)).join('\n') + '</div>' : ''}
      <textarea id="w_text" maxlength="4000" ${busy ? 'disabled' : ''} placeholder="${esc(has ? '例如：最後交出去之前多一次檢查' : '誰先做、交給誰、哪裡要你看過，照平常講話的方式寫就好。\n例如：' + ex)}">${esc(st.say)}</textarea>
      <div class="tb-row">${busy ? '<button class="primary" disabled>⏳ 正在排流程…</button><button id="w_stop">⏹ 停止</button><span class="help">通常不到一分鐘；關掉視窗也會繼續排</span>'
        : `<button class="primary" id="w_go">${has ? '✨ 照這樣改' : '✨ 請 AI 排流程'}</button><span class="help">請 <select id="w_who">${drafters.map((m) => `<option value="${esc(m.id)}" ${m.id === st.who ? 'selected' : ''}>${esc(m.name)}（${esc(m.engine)}）</option>`).join('')}</select> 排，會用一點它的額度</span>`}</div>
      ${other ? `<div class="wf-err">⏳ 別的分頁正在排這個小組的流程（「${esc(other)}」）。<button id="w_stop2">⏹ 停止那一份</button></div>` : ''}
      ${err ? `<div class="wf-err">⚠️ ${esc(err)}</div>` : ''}</div>`;
    $('w_text').oninput = () => { st.say = $('w_text').value; keep(); };
    if ($('w_who')) $('w_who').onchange = () => { st.who = $('w_who').value; keep(); };
    if ($('w_go')) $('w_go').onclick = ask;
    const stop = async () => { try { await api('/api/flow/' + team.id + '/cancel', { method: 'POST', body: '{}' }); return true; } catch (e) { toast(e.message); } };
    if ($('w_stop')) $('w_stop').onclick = stop;
    if ($('w_stop2')) $('w_stop2').onclick = async () => { if (await stop() && here()) { other = ''; err = ''; drawSay(); } };
  }

  function drawFlow() {
    const wf = st.wf, S = wf.stages, prev = st.hist.length ? st.hist[st.hist.length - 1].wf : saved;
    const d = st.draft && prev.stages.length ? wfDiff(prev, wf) : { tags: {}, removed: [] };
    const at = (id) => S.findIndex((x) => x.id === id);
    const reach = new Set(S.length ? [S[0].id] : []); for (const id of reach) for (const n of (S[at(id)] || { next: [] }).next) if (at(n) >= 0) reach.add(n);
    $('w_flow').innerHTML = (S.length ? `<div class="wf-head">${st.draft ? '<span class="wf-tag">草稿</span>' + esc(st.title || '改過的流程') + '<span class="help">按「套用」之前，不會動到現在的流程</span>' : '現在的流程'}</div>`
      : '<p class="wf-none">還沒有流程。可以在上面用說的，也可以按「＋ 新增階段」自己填。</p>') +
      d.removed.map((s) => `<p class="wf-del">🗑 拿掉了「${esc(s.name)}」${s.approval ? '（原本有 🔒）' : ''}${(s.checks || []).length ? '（原本有 🧪 自動檢查）' : ''}</p>`).join('') +
      `<div class="wf-list ${busy ? 'busy' : ''}">` + S.map((s, i) => {
        const o = members.find((m) => m.id === s.owner), fw = s.next.filter((n) => at(n) > i), bk = s.next.filter((n) => at(n) >= 0 && at(n) < i), nc = wfChecks(s.checks).length;
        return `<div class="wf-st ${d.tags[s.id] ? 'new' : ''}" data-id="${esc(s.id)}">
          <div class="r1"><span class="num">${i + 1}</span><b>${esc(s.name)}</b><span class="own ${o ? '' : 'no'}">${o ? esc(label(o)) : '❓ 還沒有人負責' + (s.unknownOwner ? '（小組裡沒有「' + esc(s.unknownOwner) + '」）' : '')}</span>
            ${nc ? `<span class="own">🧪 ${nc} 項檢查</span>` : ''}${d.tags[s.id] ? `<span class="chg">${esc(d.tags[s.id])}</span>` : ''}<span class="spacer"></span>
            <label class="lk" title="做完要交給下一位、或要退回之前，先停下來等你核准"><input type="checkbox" data-lock ${s.approval ? 'checked' : ''}> 🔒 交出前等我同意</label><button type="button" data-act="edit">${openId === s.id ? '收起' : '✏️ 細改'}</button></div>
          ${s.goal ? `<div class="gl">${esc(s.goal)}</div>` : ''}
          <div class="nx">${fw.length ? '做完 → ' + esc(fw.map(nameOf).join(' 或 ')) : bk.length ? '' : '✅ 做完就是任務完成'}${fw.length && bk.length ? '　｜　' : ''}${bk.length ? '↩️ 可以退回 ' + esc(bk.map(nameOf).join('、')) : ''}</div>
          ${reach.has(s.id) ? '' : '<div class="nx warn-line">⚠️ 沒有階段會交到這裡，任務不會走到這一步。請在前面的階段按「✏️ 細改」，勾選可以交給它</div>'}
          ${s.suggestUnlock && s.approval ? '<div class="tip">💡 AI 覺得這一步可以不用等你同意。<button type="button" data-act="unlock">拿掉 🔒</button>　不按就維持要等你</div>' : ''}
          ${openId === s.id ? `<div class="ed fgrid">
            <div class="field full"><div class="tb-row"><button type="button" data-act="up">↑ 上移</button><button type="button" data-act="down">↓ 下移</button><button type="button" data-act="del">🗑 刪除階段</button></div></div>
            <div class="field"><label>階段名稱</label><input data-k="name" value="${esc(s.name)}" maxlength="20"></div>
            <div class="field"><label>負責成員</label><select data-k="owner"><option value="">（選擇負責成員）</option>${members.map((m) => `<option value="${esc(m.id)}" ${m.id === s.owner ? 'selected' : ''}>${esc(label(m))}</option>`).join('')}</select></div>
            <div class="field full"><label>要做什麼</label><textarea data-k="goal" rows="2" placeholder="這個階段的工作內容與規則">${esc(s.goal)}</textarea></div>
            <div class="field"><label>交付物</label><input data-k="deliverable" value="${esc(s.deliverable)}" placeholder="例如：測試報告"></div>
            <div class="field"><label>做完可以交給（都不勾 = 最後階段）</label><div class="checks">${S.filter((x) => x !== s).map((x) => `<label><input type="checkbox" data-next="${esc(x.id)}" ${s.next.includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('') || '<span class="help">新增其他階段後才能選</span>'}</div></div>
            <div class="field full"><label>🧪 自動檢查指令（選填，一行一個，最多 5 個）</label><textarea data-checks rows="2" placeholder="例如：單元測試: npm test">${esc(wfChecks(s.checks).join('\n'))}</textarea>
              <span class="help">交出前在負責成員的工作資料夾執行，全部通過才交出。這裡的指令會直接在你的電腦上執行，所以 AI 不會代填。</span></div></div>` : ''}</div>`; }).join('') + '</div>' +
      `<div class="tb-row wf-list ${busy ? 'busy' : ''}"><button type="button" id="w_add">＋ 新增階段</button>
        ${st.hist.length ? '<button type="button" id="w_back">↩️ 回上一版草稿</button>' : ''}
        ${st.draft ? '<button type="button" id="w_drop">不要這份草稿</button>' : '<button type="button" id="w_prev" title="把上一次套用前的流程拿回來看，按「套用」才會換回去">↩️ 復原上一版流程</button><button type="button" id="w_tpl">套用範本：PM → Coder → QA</button>'}</div>`;
    const redraw = () => { edited(); draw(); };
    $('w_flow').querySelectorAll('.wf-st').forEach((el) => {
      const s = S.find((x) => x.id === el.dataset.id);
      el.querySelector('[data-lock]').onchange = (e) => { s.approval = e.target.checked; delete s.suggestUnlock; redraw(); };
      el.querySelectorAll('[data-k]').forEach((inp) => {
        // 打字時只記下來、不重畫（會搶走游標）；離開欄位才重畫
        inp.oninput = () => { s[inp.dataset.k] = inp.value; if (inp.dataset.k === 'owner') delete s.unknownOwner; edited(); foot(); };
        if (inp.tagName === 'SELECT') inp.onchange = redraw;
      });
      el.querySelectorAll('[data-next]').forEach((cb) => (cb.onchange = () => { s.next = cb.checked ? [...s.next, cb.dataset.next] : s.next.filter((n) => n !== cb.dataset.next); redraw(); }));
      const ck = el.querySelector('[data-checks]'); if (ck) ck.oninput = () => { s.checks = ck.value.split('\n').map((x) => x.trim()).filter(Boolean); edited(); foot(); };
      el.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => {
        const i = S.indexOf(s), act = b.dataset.act;
        if (act === 'edit') { openId = openId === s.id ? null : s.id; return draw(); }
        if (act === 'unlock') { s.approval = false; delete s.suggestUnlock; return redraw(); }
        if (act === 'del') {
          if (!confirm('刪除「' + (s.name || '這個階段') + '」？')) return;
          S.splice(i, 1);
          for (const x of S) if (x.next.includes(s.id)) { // 前一個階段只交給它的話，改成直接交給它後面的階段，流程不會斷掉
            x.next = x.next.filter((n) => n !== s.id);
            if (!x.next.some((n) => S.findIndex((y) => y.id === n) > S.indexOf(x))) x.next.push(...s.next.filter((n) => S.findIndex((y) => y.id === n) > S.indexOf(x) && !x.next.includes(n)));
          }
        } else { const j = act === 'up' ? i - 1 : i + 1; if (j < 0 || j >= S.length) return; [S[i], S[j]] = [S[j], S[i]]; }
        redraw();
      }));
    });
    $('w_add').onclick = () => {
      const id = 's' + Date.now().toString(36), last = S[S.length - 1];
      if (last && !last.next.length) last.next.push(id); // 接在最後一個階段後面；不要的話到上一個階段取消勾選
      S.push({ id, name: '新階段', owner: '', goal: '', deliverable: '', approval: false, next: [] });
      openId = id; redraw(); $('w_flow').querySelector('.ed').scrollIntoView({ block: 'nearest' });
    };
    if ($('w_back')) $('w_back').onclick = () => { const h = st.hist.pop(); st.wf = { ...h.wf, name: st.wf.name, notes: st.wf.notes }; st.said = h.said; st.title = h.title; st.draft = h.draft; keep(); draw(); fields(); };
    if ($('w_drop')) $('w_drop').onclick = () => { if (!confirm('丟掉這份草稿，回到現在的流程？')) return; forget(); draw(); fields(); };
    if ($('w_prev')) $('w_prev').onclick = async () => {
      let r; try { r = await api('/api/flow/' + team.id + '/previous'); } catch (e) { return toast(e.message); }
      if (!here()) return;
      if (!r.previous) return toast('沒有更早的流程可以復原');
      st.wf = r.previous.workflow; st.draft = true; st.title = r.previous.at + ' 的流程'; keep(); draw(); fields();
    };
    if ($('w_tpl')) $('w_tpl').onclick = () => {
      if (S.length && !confirm('用範本取代目前所有階段？（按「套用」才會生效）')) return;
      const t = WF_TEMPLATE(), find = (re) => (members.find((m) => re.test(m.role || '')) || {}).id || ''; // 依職責自動配對成員
      const pm = find(/PM|經理|規劃/i); [pm, find(/Coder|工程|實作/i), find(/QA|測試|品質/i), pm].forEach((x, i) => (t.stages[i].owner = x));
      if (S.length) { // 取代現有流程：換成新的 id，舊階段算「被刪除」，套用前會提醒 🔒 🧪 不見了
        const tag = Date.now().toString(36); for (const x of t.stages) { x.id += '-' + tag; x.next = x.next.map((n) => n + '-' + tag); }
      }
      st.wf = { ...t, notes: st.wf.notes }; st.title = '範本'; st.draft = true; keep(); draw(); fields();
    };
  }
  // 存檔鈕旁邊的摘要：和現在的流程比
  function foot() {
    const S = st.wf.stages, dirty = st.draft && !wfSame(st.wf, saved);
    $('t_save').textContent = dirty ? '✅ 套用這個流程' : '儲存'; $('t_save').disabled = busy;
    if (!dirty) { $('w_sum').textContent = ''; return; }
    const d = wfDiff(saved, st.wf), none = S.filter((s) => !s.owner).length;
    $('w_sum').textContent = '共 ' + S.length + ' 個階段' + (saved.stages.length ? '：新增 ' + d.added + '、修改 ' + d.changed + '、刪除 ' + d.removed.length : '') + '；🔒 ' + S.filter((s) => s.approval).length + ' 個' + (none ? '；❓ ' + none + ' 個還沒有人負責' : '');
  }
  const draw = () => { drawSay(); drawFlow(); foot(); };
  const fields = () => { $('w_name').value = st.wf.name || ''; $('w_notes').value = st.wf.notes || ''; };
  $('w_name').oninput = () => { st.wf.name = $('w_name').value; edited(); foot(); };
  $('w_notes').oninput = () => { st.wf.notes = $('w_notes').value; edited(); foot(); };

  // ---- 請 AI 排：送出後定時問結果；視窗關掉再打開會接著等 ----
  async function ask() {
    const text = st.say.trim(); if (!text) { $('w_text').focus(); return toast('先寫下你想怎麼分工'); }
    busy = true; err = ''; other = ''; draw();
    try { const j = await api('/api/flow/' + team.id + '/draft', { method: 'POST', body: JSON.stringify({ agentId: st.who || drafters[0].id, text, said: st.said, workflow: st.wf }) }); st.job = j.id; keep(); }
    catch (e) { busy = false; err = e.message; if (here()) draw(); if (e.status === 409) checkOther(); return; }
    wait();
  }
  // 別的分頁（或關掉的分頁）還在排：顯示出來，讓你可以停掉
  async function checkOther() {
    try { const j = await api('/api/flow/' + team.id + '/draft'); if (!here() || busy) return; other = j.status === 'running' ? j.text.slice(0, 60) : ''; if (other) { err = ''; drawSay(); } } catch {}
  }
  async function wait() {
    let j;
    try { j = await api('/api/flow/' + team.id + '/draft'); } catch (e) { if (e.status === 401 || !here()) return; return setTimeout(wait, 3000); }
    if (!here()) return;
    if (j.id !== st.job) { busy = false; st.job = ''; err = '這次排流程的結果不見了（伺服器重新啟動，或在別的分頁又排了一次），請再試一次'; keep(); return draw(); }
    if (j.status === 'running') return setTimeout(wait, 1500);
    busy = false; st.job = '';
    if (j.status === 'done') {
      st.hist.push({ wf: wfCopy(st.wf), said: st.said.slice(), title: st.title, draft: st.draft }); st.hist = st.hist.slice(-10);
      st.wf = { ...j.workflow, name: st.wf.name, notes: st.wf.notes }; st.said = [...st.said, j.text]; st.say = ''; st.draft = true; st.title = 'AI 排好的流程'; openId = null; err = '';
    } else err = j.status === 'cancelled' ? '已經停止，流程沒有改變' : j.error;
    keep(); draw(); fields();
  }
  if (st.job) busy = true;
  draw(); fields();
  if (st.job) wait(); else checkOther();

  $('t_cancel').onclick = closeModal;
  document.querySelectorAll('[data-tf]').forEach((b) => (b.onclick = () => openTeamForm(b.dataset.tf)));
  $('tm_new').onclick = openNewTeam;
  if ($('tm_del')) $('tm_del').onclick = async () => {
    if (!confirm('刪除小組「' + team.name + '」？（小組裡不能還有成員或進行中的任務）')) return;
    try { await api('/api/teams/' + team.id, { method: 'DELETE' }); if (team.id === TEAM_SEL) TEAM_SEL = null; await loadWorkflow(); rememberTeamPage(); closeModal(); renderAgents(); updateTop(); toast('已刪除小組'); }
    catch (e) { toast(e.message); }
  };
  $('t_save').onclick = async () => {
    const changed = !wfSame(st.wf, saved), S = st.wf.stages;
    if (changed && !S.length && saved.stages.length && !confirm('所有階段都刪掉了，這個小組會沒有流程、不能開始任務。確定嗎？')) return;
    if (changed && S.length) {
      if (!S[0].owner) return toast('第一個階段「' + S[0].name + '」還沒有負責人，任務會開始不了。請按「✏️ 細改」選一位');
      const lost = wfDiff(saved, st.wf).removed.filter((s) => s.approval || (s.checks || []).length);
      if (lost.length && !confirm('這些階段會被刪掉，上面的 🔒 核准或 🧪 自動檢查也會一起不見：' + lost.map((s) => s.name).join('、') + '\n確定要套用嗎？')) return;
      const missing = S.filter((x) => !x.owner).map((x) => x.name);
      if (missing.length && !confirm('這些階段還沒指定負責成員：' + missing.join('、') + '\n還是要套用嗎？')) return;
    }
    try {
      const takeTurns = [...document.querySelectorAll('#w_turns input:checked')].map((x) => x.value);
      const harness = { maxReworks: $('h_rework').value, maxTaskMinutes: $('h_minutes').value, checkTimeoutSec: $('h_timeout').value, shiftPercent: $('h_shift').value, guideChars: $('h_gchars').value, headerRefresh: $('h_hdr').value };
      const body = { teamId: team.id, name: $('tm_name').value, icon: $('tm_icon').value, cwd: $('tm_cwd').value, moveMembers: !!($('tm_move') && $('tm_move').checked), maxRelayHops: $('t_hops').value, urgentCooldownMin: $('t_urgent').value, takeTurns, approveWritableHandoffs: $('w_strict').checked, harness };
      if (changed) Object.assign(body, { workflow: st.wf, workflowRev: team.workflowRev });
      await api('/api/team', { method: 'PUT', body: JSON.stringify(body) });
      forget(); await loadWorkflow(); closeModal(); renderAgents(); updateTop(); toast(changed ? '✅ 已套用新流程' : '✅ 已儲存');
    } catch (e) { toast(e.message); }
  };
}
