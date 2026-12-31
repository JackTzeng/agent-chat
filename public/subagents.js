'use strict';
// 🤖 子代理模組的畫面（v3.62.0）：成員設定的卡片、對話裡收成一組的顯示。後端規則在 subagents.js（repo 根目錄）
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = `
  .subbox { border: 1px solid var(--line); border-radius: 10px; margin: 8px 0; overflow: hidden; }
  .subhead { padding: 8px 12px; background: var(--accent-soft); font-size: 13.5px; } .subnote { padding: 6px 12px; font-size: 12px; color: var(--muted); border-top: 1px solid var(--line); }
  .subcard { border-top: 1px solid var(--line); } .subcard summary { cursor: pointer; padding: 8px 12px; font-size: 13.5px; display: flex; gap: 8px; align-items: baseline; list-style: none; }
  .subcard summary::-webkit-details-marker { display: none; } .subcard summary b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 0 1 auto; min-width: 5em; }
  .subnow { color: var(--muted); font-size: 12.5px; margin-left: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .substeps { padding: 0 12px 10px 36px; } .subres { margin-top: 6px; font-size: 13.5px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .subset { display: flex; gap: 12px; margin: 8px 0; } .subset label { flex: 1; font-size: 13px; display: flex; flex-direction: column; gap: 4px; } #f_sub_acts .opt { display: block; margin: 4px 0; }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  // ---- 對話 ----
  const ICON = { run: '⏳', ok: '✅', bad: '⚠️', unknown: '❔', stop: '⏹', refused: '↩️' };
  const WORD = { run: '進行中', ok: '完成', bad: '沒做完', unknown: '結果不明', stop: '已中斷', refused: '沒有開成' };
  function head(box) {
    const h = box.querySelector('.subhead'), c = [...box.querySelectorAll('.subcard')], n = (k) => c.filter((x) => x.dataset.st === k).length;
    const parts = Object.keys(ICON).filter((k) => n(k)).map((k) => ICON[k] + ' ' + n(k) + ' ' + WORD[k]);
    const b = box._bare;
    if (b) {
      const open = Math.max(0, b.start - b.ok - b.stop - b.unknown);
      if (b.ok) parts.push('✅ 已回報完成 ' + Math.min(b.ok, b.start) + ' 個');
      if (b.stop) parts.push('⏹ ' + b.stop + ' 個已中斷');
      if (b.unknown) parts.push('❔ ' + b.unknown + ' 個沒有回報結果');
      if (b.refused) parts.push('↩️ ' + b.refused + ' 個沒有開成');
      if (open && !parts.length) parts.push('已開始');
    }
    h.innerHTML = '🤖 <b>' + (c.length - n('refused') + (b ? b.start : 0)) + ' 個子代理</b>　' + parts.join('　');
  }
  // b＝對話泡泡；before＝要插在哪個元素前面（工作中）；同一輪的子代理都收在第一個出現的位置
  function place(b, s, before) {
    let box = b.querySelector(':scope > .subbox');
    if (!box) { box = document.createElement('div'); box.className = 'subbox'; box.innerHTML = '<div class="subhead"></div>'; b.insertBefore(box, before || null); }
    if (s.bare) { // Codex：只有數量
      const c = box._bare = box._bare || { start: 0, ok: 0, stop: 0, unknown: 0, refused: 0 };
      if (s.event === 'start') c.start++; else if (s.st in c) c[s.st] += s.n || 1;
      if (!box.querySelector('.subnote')) { const d = document.createElement('div'); d.className = 'subnote'; d.textContent = 'Codex 只提供數量，看不到每個子代理的名稱、步驟和用量。'; box.appendChild(d); }
      return head(box);
    }
    let c = [...box.querySelectorAll('.subcard')].find((x) => x.dataset.id === String(s.id));
    if (!c) {
      c = document.createElement('details'); c.className = 'subcard'; c.dataset.id = String(s.id); c.dataset.st = 'run'; c.dataset.n = 0;
      c.innerHTML = '<summary><span class="st">⏳</span><b>' + esc(s.name || '子代理') + '</b><span class="subnow">開始</span></summary><div class="substeps"></div>';
      c.querySelector('b').title = s.name || '';
      box.appendChild(c);
    }
    const now = c.querySelector('.subnow'), steps = c.querySelector('.substeps');
    if (s.event === 'step') {
      c.dataset.n = Number(c.dataset.n) + 1; now.textContent = s.text;
      const d = document.createElement('div'); d.className = 'seg-tool'; d.textContent = s.text; steps.appendChild(d);
    }
    if (s.event === 'end') {
      c.dataset.st = ICON[s.st] ? s.st : 'unknown'; c.querySelector('.st').textContent = ICON[c.dataset.st];
      now.textContent = [c.dataset.st === 'ok' ? '' : WORD[c.dataset.st], c.dataset.n + ' 個步驟', s.secs ? s.secs + ' 秒' : '', s.tokens ? (s.tokens / 1000).toFixed(1) + 'k tokens' : ''].filter(Boolean).join(' · ');
      if (s.text) { const d = document.createElement('div'); d.className = 'subres'; d.textContent = s.text; steps.appendChild(d); }
    }
    head(box);
  }

  // ---- 成員設定 ----
  const $ = (id) => document.getElementById(id);
  let want = {};
  function formHtml(cfg) {
    want = { max: 3, model: null, acts: false, ...(cfg || {}) };
    const ns = [...new Set([1, 2, 3, 4, 5, 8, want.max])].sort((a, b) => a - b);
    return `<div class="subset"><label>最多同時幾個<select id="f_sub_max">${ns.map((n) => `<option ${n === want.max ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>子代理用的模型<select id="f_sub_model"></select></label></div>
      <div id="f_sub_acts"><label class="opt"><input type="radio" name="f_sub_acc" value="read" ${want.acts ? '' : 'checked'}> 🔒 只查資料、審查（建議）</label>
        <label class="opt"><input type="radio" name="f_sub_acc" value="acts" ${want.acts ? 'checked' : ''}> ✏️ 也可以動手（權限和這位成員一樣）</label></div>
      <span class="help" id="f_sub_note"></span>`;
  }
  // 引擎或權限變了：換模型清單、說明
  function syncForm(engine, perm, codexModels) {
    const sel = $('f_sub_model'); if (!sel) return;
    const cx = engine === 'codex';
    if (sel.dataset.engine !== engine) {
      const list = [['', '和成員一樣'], ...(cx ? codexModels || [] : [['sonnet', 'Sonnet（較省）'], ['haiku', 'Haiku（最省）'], ['opus', 'Opus']])].filter((m, i, a) => a.findIndex((x) => x[0] === m[0]) === i);
      const first = !sel.dataset.engine; // 還沒設定過：Claude 預設用較省的 Sonnet，Codex 和成員一樣
      const v = first && want.model !== null ? want.model : cx ? '' : 'sonnet';
      if (v && !list.some((m) => m[0] === v)) { if (first) list.push([v, v]); }
      sel.innerHTML = list.map((m) => `<option value="${esc(m[0])}" ${m[0] === v ? 'selected' : ''}>${esc(m[1])}</option>`).join('');
      sel.dataset.engine = engine;
    }
    const ro = perm === 'plan';
    $('f_sub_acts').style.display = cx || ro ? 'none' : '';
    $('f_sub_note').innerHTML = (cx ? '⚠️ Codex 的子代理<b>權限一定和這位成員一樣</b>，沒辦法單獨設成唯讀。系統會請它只查資料，但這是提醒，不是硬限制。要完全擋住改檔，請把這位成員的沙箱設成唯讀。'
      : ro ? '這位成員是唯讀，子代理也只能讀檔、搜尋和查網頁。開啟後，這位成員不能把指令放到背景執行。'
        : '選「只查資料」時，子代理只能讀檔、搜尋和查網頁，不能改檔、也不能執行指令；改檔由成員自己做。開啟後，這位成員不能把指令放到背景執行。') + '<br>LINE 群組的對話一律不開子代理。';
  }
  function readForm() {
    const r = document.querySelector('input[name="f_sub_acc"]:checked');
    return { max: Number($('f_sub_max').value), model: $('f_sub_model').value, acts: !!r && r.value === 'acts' };
  }
  window.Subagents = { place, formHtml, syncForm, readForm };
})();
