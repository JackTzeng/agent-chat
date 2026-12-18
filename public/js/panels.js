// Agent Chat 前端：能力一覽、錯誤回報、設定檔修改提案、通知補送
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---------- 🧰 能力一覽（只看不改）：系統從設定與程式產生，不是讀人設文字 ----------
async function openCapabilities(id) {
  let R; try { R = await api('/api/capabilities' + (id ? '?agent=' + encodeURIComponent(id) : '')); } catch (e) { toast(e.message); return; }
  const r = R.report; if (!r) { toast('還沒有成員'); return; }
  const row = (cells) => '<tr>' + cells.map((c) => `<td style="padding:4px 6px;vertical-align:top">${c}</td>`).join('') + '</tr>';
  const table = (head, rows) => rows.length ? `<table class="hn-table" style="width:100%;font-size:13px"><thead><tr>${head.map((h) => `<th style="text-align:left;padding:4px 6px">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>` : '<p class="help">（沒有）</p>';
  const mcp = r.cli.mcp, sk = r.cli.skills;
  openModal(`<h2>🧰 能力一覽</h2>
    <div class="sk-row"><select id="cap_agent">${R.agents.map((a) => `<option value="${esc(a.id)}" ${a.id === r.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select><span class="help">${esc(r.kind)}｜系統從實際設定與程式產生，不是讀人設文字</span></div>
    ${r.warnings.length ? `<div class="sk-bad" style="margin:8px 0">${r.warnings.map((w) => '⚠️ ' + esc(w)).join('<br>')}</div>` : '<p class="help">✅ 沒有發現人設與實際不一致的地方</p>'}
    <h3 class="sk-h">① 系統替它準備的資料</h3>
    ${table(['資料', '什麼時候附', '備註'], r.data.map((d) => row([esc(d.name), esc(d.when), esc(d.note)])))}
    <h3 class="sk-h">② 它能寫的動作行（系統執行）</h3>
    ${table(['動作行', '系統做什麼', '在哪裡會執行', '有沒有告訴它'], r.actions.map((x) => row([esc(x.label), esc(x.what), esc(x.runs), x.warn ? '⚠️ ' + esc(x.warn) : esc(x.told)])))}
    ${(r.tools || []).length ? `<h3 class="sk-h">🧩 工具</h3>${table(['工具', '參數', '核准'], r.tools.map((t) => row([esc(t.name) + (t.ok ? '' : ' ⚠️'), esc(t.params.join('、') || '（沒有）'), t.approve ? '每次' : '不用'])))}` : ''}
    <h3 class="sk-h">③ CLI 本身</h3>
    ${table(['項目', '狀態'], [row(['引擎', esc(r.cli.engine)]), row(['權限', esc(r.cli.permission)]), row(['檔案', esc(r.cli.read)]),
      row(['MCP', mcp ? (mcp.servers.length ? esc(mcp.servers.join('、')) : '（沒有）') + (mcp.note ? ' <span class="help">' + esc(mcp.note) + '</span>' : '') : '—']),
      row(['Skill', sk ? (sk.skills.length ? esc(sk.skills.join('、')) : '（沒有）') + (sk.note ? ' <span class="help">' + esc(sk.note) + '</span>' : '') : '—'])])}
    <h3 class="sk-h">④ 通訊管道</h3>
    <p class="help">${r.channels.length ? r.channels.map(esc).join('<br>') : '只有網頁'}</p>
    <div class="modal-actions"><span class="spacer"></span><button id="cap_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  $('cap_close').onclick = closeModal;
  $('cap_agent').onchange = () => openCapabilities($('cap_agent').value);
}
async function openDocs() {
  let R; try { R = await api('/api/docs'); } catch (e) { toast(e.message); return; }
  const st = (s) => !s ? '' : s.error ? '❌ ' + esc(s.error) : s.scanning ? '⏳ 整理中…' : s.at ? '✅ 已讀 ' + s.files + ' 個檔案（' + esc((s.exts || []).join('、')) + '），' + fmtTime(s.at) + ' 更新' : '還沒整理過';
  openModal(`<h2>📚 文件資料夾</h2>
    <p class="lead">Agent Chat 用<b>你的 Windows 帳號</b>唯讀讀取資料夾裡的文件（html、txt、md，例如內網的法規、SOP），依成員收到的問題找出相關段落附給它。成員本身<b>不需要任何檔案或指令權限</b>。讀哪個資料夾、讀哪些檔、怎麼用，都寫在這個資料夾自己的設定裡；某位成員要用不同規則，才在他的人設另寫「## 文件資料夾：名稱」。</p>
    <p class="help">🔒 讀取權限跟著成員：資料夾要在<b>使用它的成員</b>設定裡的「額外可以存取的資料夾」（選「唯讀」就好）。沒加的成員就算勾了也讀不到。</p>
    <div class="sk-row"><button class="primary" id="doc_new">＋ 新增文件資料夾</button></div>
    ${R.docs.length ? R.docs.map((x) => `<div style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
      <div><b>${esc(x.name)}</b>　<span class="help">${x.form ? esc(x.form.path || '') : '⚠️ 還沒有設定'}</span></div>
      <div class="help">${st(x.status)}｜${x.hasRules ? '有使用規則' : '⚠️ 還沒有使用規則'}｜使用的成員：${x.usedBy.length ? x.usedBy.map((a) => esc(a.name) + (a.ownRules ? '（用自己的規則）' : '')).join('、') : '（沒有）'}</div>
      <div class="sk-row" style="margin-top:6px"><button data-doced="${esc(x.name)}">✏️ 編輯／預覽搜尋</button><button data-docre="${esc(x.name)}">🔄 重建索引</button><button data-docdel="${esc(x.name)}">刪除</button></div></div>`).join('') : '<p class="help">還沒有任何文件資料夾。</p>'}
    <div class="modal-actions"><span class="spacer"></span><button id="doc_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  $('doc_close').onclick = closeModal;
  $('doc_new').onclick = () => openDocForm(null);
  document.querySelectorAll('[data-doced]').forEach((b) => (b.onclick = () => openDocForm(b.dataset.doced)));
  document.querySelectorAll('[data-docre]').forEach((b) => (b.onclick = async () => {
    b.disabled = true; b.textContent = '整理中…（內網檔案多會比較久）';
    try { const r = await api('/api/docs/' + encodeURIComponent(b.dataset.docre) + '/rebuild', { method: 'POST', body: '{}' }); toast('✅ 已重建：' + r.files + ' 個檔案'); } catch (e) { toast('❌ ' + e.message); }
    if (modalShowing('doc_close')) openDocs();
  }));
  document.querySelectorAll('[data-docdel]').forEach((b) => (b.onclick = async () => {
    const x = R.docs.find((y) => y.name === b.dataset.docdel);
    if (!confirm('刪除文件資料夾「' + x.name + '」？' + (x.usedBy.length ? '\n' + x.usedBy.map((a) => a.name).join('、') + ' 會不再查這個資料夾。' : '') + '\n（只刪 Agent Chat 的設定與索引，資料夾裡的檔案不受影響）')) return;
    try { await api('/api/docs/' + encodeURIComponent(x.name), { method: 'DELETE' }); toast('已刪除'); } catch (e) { toast(e.message); }
    openDocs();
  }));
}
async function openDocForm(name, { agentId, onSaved } = {}) {
  const q = agentId ? '?agent=' + encodeURIComponent(agentId) : ''; // 這位成員自己的資料夾
  let R; try { R = await api('/api/docs' + q); } catch (e) { toast(e.message); return; }
  const cur = name ? R.docs.find((x) => x.name === name) : null, f = (cur && cur.form) || {};
  openModal2(`<h2>📚 ${cur ? '編輯「' + esc(name) + '」' : '新增文件資料夾'}</h2>
    <div class="fgrid">
      <div class="field"><label>名稱（人設段落用這個名字）</label><input id="df_name" value="${esc(name || '')}" maxlength="20" placeholder="例如：USP"></div>
      <div class="field full"><label>資料夾路徑（本機或網路路徑，會連子資料夾一起讀）</label><input id="df_path" value="${esc(f.path || '')}" placeholder="\\\\192.168.4.11\\共用\\法規　或　D:\\法規"></div>
      <div class="field full"><div class="sk-row"><button type="button" class="primary" id="df_test">🔌 測試連線</button><span class="help">看看讀不讀得到、裡面有哪些檔案（不會存任何東西）</span></div><div id="df_testout" class="ln-check"></div></div>
      <div class="field full"><label>使用規則（讀哪些檔、多久更新、怎麼找、怎麼回答）</label>
        <div class="sk-row"><button type="button" id="df_ex">＋ 從範例開始</button><span class="help">系統讀得懂 ${esc(R.supported.join('、'))}。某位成員要用不同規則，才在他的人設另寫「## 文件資料夾：名稱」</span></div>
        <textarea id="df_rules" rows="10">${esc(f.rules || '')}</textarea></div>
      ${cur ? `<div class="field full"><label>🔎 預覽搜尋（照某位成員的規則段落）</label>
        <div class="sk-row"><input id="df_q" placeholder="例如：USP 665 萃取 E&L" style="flex:1"><select id="df_agent"><option value="">不套用規則</option>${cur.usedBy.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select><button type="button" id="df_search">搜尋</button></div>
        <div id="df_out" class="ln-check"></div></div>` : ''}
    </div>
    <p class="help">存成 <code>data/docs/名稱.md</code>（路徑＋使用規則，也可以用記事本改）。🔒 只讀不寫、不跟隨捷徑、要在允許清單內是固定的安全規則。</p>
    <div class="modal-actions"><span class="spacer"></span><button id="df_cancel">取消</button><button class="primary" id="df_save">儲存</button></div>`);
  $('df_ex').onclick = () => { if ($('df_rules').value.trim() && !confirm('用範例取代目前的規則？')) return; $('df_rules').value = DOC_RULE_EX($('df_name').value.trim() || '名稱'); };
  $('df_cancel').onclick = closeModal2;
  $('df_test').onclick = async () => {
    $('df_testout').textContent = '連線中…';
    try { const r = await api('/api/docs/test' + q, { method: 'POST', body: JSON.stringify({ form: { path: $('df_path').value } }) });
      $('df_testout').innerHTML = `✅ 讀得到${r.account ? '（用 ' + esc(r.account) + ' 帳號）' : ''}：${r.total} 個檔案${r.capped ? '（超過上限，只算前面的）' : ''}——${r.counts.map((c) => esc(c.ext) + ' ' + c.n + (c.readable ? '' : '（系統讀不了）')).join('、')}${r.skipped ? '｜略過 ' + r.skipped + ' 個捷徑' : ''}<br><span class="help">例如：${esc(r.sample.join('、'))}</span>`;
    } catch (e) { $('df_testout').innerHTML = '❌ ' + esc(e.message); }
  };
  if ($('df_search')) $('df_search').onclick = async () => {
    $('df_out').textContent = '搜尋中…（第一次要先整理資料夾，會比較久）';
    try { const r = await api('/api/docs/search' + q, { method: 'POST', body: JSON.stringify({ name, q: $('df_q').value, agentId: $('df_agent').value }) });
      $('df_out').innerHTML = r.building ? '⏳ 還在整理資料夾，稍後再試' : (r.error ? '⚠️ ' + esc(r.error) + '<br>' : '') + (r.hits.length ? r.hits.map((h, i) => `<div style="margin:6px 0"><b>[${i + 1}] ${esc(h.rel)}</b> <span class="help">分數 ${h.score}</span><br><span class="help" style="white-space:pre-wrap">${esc(h.text)}</span></div>`).join('') : '沒有找到相關內容');
    } catch (e) { $('df_out').innerHTML = '❌ ' + esc(e.message); }
  };
  $('df_save').onclick = async () => {
    try { const r = await api('/api/docs/form' + q, { method: 'PUT', body: JSON.stringify({ name: $('df_name').value.trim(), oldName: name || '', form: { path: $('df_path').value.trim(), rules: $('df_rules').value } }) });
      toast('✅ 已儲存「' + r.name + '」，背景整理中'); closeModal2(); if (onSaved) onSaved(r.name); else if (modalShowing('doc_close')) openDocs();
    } catch (e) { toast(e.message); }
  };
}
async function openSources() {
  let R; try { R = await api('/api/sources'); } catch (e) { toast(e.message); return; }
  openModal(`<h2>📊 資料表</h2>
    <p class="lead">讓成員查別人的 Google 試算表（或雲端硬碟上的 Excel 檔），<b>只讀不改</b>、那份表不用動。這裡只管<b>怎麼讀</b>（網址、分頁）；讀了之後怎麼判斷，寫在每位成員自己的人設裡（成員設定 →「📊 唯讀資料表」→「＋ 插入判讀規則」）。</p>
    ${R.todoConfigured ? '' : '<div class="sk-bad">⚠️ 讀表要透過你 Google Sheet 的 Apps Script：請先到「📡 通訊管道」→「💚 LINE」→「📋 待辦清單」連上 Google Sheet。</div>'}
    <div class="sk-row"><button class="primary" id="src_new">＋ 新增資料表</button><button id="src_chk">🔍 全部讀讀看</button></div>
    <div id="src_chkout" class="ln-check"></div>
    ${R.sources.length ? R.sources.map((x) => { const f = x.form || {}; return `<div style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
      <div><b>${esc(x.name)}</b>　<span class="help">${x.exists ? '' : '⚠️ 還沒有設定'}${(f.tabs || []).length ? '分頁：' + esc(f.tabs.map((t) => t.label).join('、')) : '第一個分頁'}</span></div>
      <div class="help">${f.url ? esc(f.url.replace(/^https:\/\/docs\.google\.com\/spreadsheets\/d\//, '…/d/').slice(0, 60)) : '（沒有網址）'}｜${x.hasRules ? '✅ 有判讀規則' : '⚠️ 還沒有判讀規則（AI 直接看相關的資料列）'}｜使用的成員：${x.usedBy.length ? x.usedBy.map((a) => esc(a.name) + (a.ownRules ? '（用自己的規則）' : '')).join('、') : '沒有'}</div>
      <div class="sk-row" style="margin-top:6px"><button data-srced="${esc(x.name)}">✏️ 編輯</button><button data-srcdel="${esc(x.name)}">刪除</button></div></div>`; }).join('') : '<p class="help">還沒有任何資料表。</p>'}
    <div class="modal-actions"><span class="spacer"></span><button id="src_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  $('src_close').onclick = closeModal;
  $('src_new').onclick = () => openSourceForm(null, { onSaved: () => openSources() });
  document.querySelectorAll('[data-srced]').forEach((b) => (b.onclick = () => openSourceForm(b.dataset.srced, { onSaved: () => openSources() })));
  document.querySelectorAll('[data-srcdel]').forEach((b) => (b.onclick = async () => {
    const x = R.sources.find((y) => y.name === b.dataset.srcdel);
    if (!confirm('刪除資料表「' + x.name + '」？' + (x.usedBy.length ? '\n' + x.usedBy.map((a) => a.name).join('、') + ' 會不再查這份表。' : '') + '\n（設定檔會備份在 data/sources/.backup，那份 Google 表本身不受影響）')) return;
    try { await api('/api/sources/' + encodeURIComponent(x.name), { method: 'DELETE' }); toast('已刪除'); } catch (e) { toast(e.message); }
    openSources();
  }));
  $('src_chk').onclick = async () => {
    $('src_chkout').textContent = '讀取中…';
    try { const r = await api('/api/todo/sources', { method: 'POST', body: '{}' });
      $('src_chkout').innerHTML = r.sources.map((s) => (s.ok ? `✅ <b>${esc(s.name)}</b>：讀到 ${s.rows} 筆（${esc(s.sheet)}）` : `❌ <b>${esc(s.name)}</b>：${esc(s.error)}`)).join('<br>') || '沒有資料表';
    } catch (e) { $('src_chkout').textContent = e.message; }
  };
}

// ＋ 新增／編輯資料表（第二層視窗）：只管「怎麼讀」——名稱、網址、分頁、標題列；讀了之後怎麼判斷，寫在各成員人設的「## 資料表：名稱」段落
async function openSourceForm(name, { onSaved, agentId } = {}) {
  const q = agentId ? '?agent=' + encodeURIComponent(agentId) : ''; // 這位成員自己的表
  let R; try { R = await api('/api/sources' + q); } catch (e) { toast(e.message); return; }
  const cur = name ? R.sources.find((x) => x.name === name) : null;
  const f = (cur && cur.form) || { tabs: [], headerRow: 0 };
  const tabLines = (tabs) => (tabs || []).map((t) => (t.label && t.label !== t.spec ? t.label + ' = ' + t.spec : t.spec)).join('\n');
  openModal2(`<h2>📊 ${cur ? '編輯「' + esc(name) + '」' : '新增資料表'}</h2>
    <p class="lead">上面是<b>怎麼讀</b>這張表，下面是<b>讀了之後怎麼判斷</b>（到期、未結案、要列哪些欄、怎麼回答）。表格的事都寫在這裡；某位成員要用不同規則，才在他的人設另寫一段「## 資料表：名稱」。</p>
    <div class="fgrid">
      <div class="field"><label>名稱（成員設定與人設裡用這個名字）</label><input id="sf_name" value="${esc(name || '')}" maxlength="20" placeholder="例如：儀器"></div>
      <div class="field"><label>標題列（選填）</label><input id="sf_hdr" type="number" min="0" max="50" value="${esc(String(f.headerRow || ''))}" placeholder="自動判斷"><span class="help">標題在第幾列；空白＝系統自己找（跳過上面的大標）</span></div>
      <div class="field"><label>最多附幾列（選填）</label><input id="sf_rows" type="number" min="1" max="1000" value="${esc(String(f.maxRows || ''))}" placeholder="40"><span class="help">沒寫「整理」的表：問題篩出的列最多附幾列給成員（空白＝40；60 列以內的表照舊整張附上）。每多 100 列，每則訊息大約多 5,000～10,000 tokens</span></div>
      <div class="field full"><label>網址（瀏覽器上方那串；Google 試算表或雲端硬碟上的 Excel 檔都可以）</label><input id="sf_url" value="${esc(f.url || '')}" placeholder="https://docs.google.com/spreadsheets/d/…"></div>
      <div class="field full"><label>分頁（一行一個；留空＝第一個分頁）</label>
        <textarea id="sf_tabs" rows="4" placeholder="照試算表下方分頁標籤上的字，一行一個，不用加引號&#10;報告上想換個名字可以寫：三廠OOS = 三廠+OOS（+ 表示名稱同時含這些字，有好幾頁時自動挑今年的）">${esc(tabLines(f.tabs))}</textarea></div>
      <div class="field full"><div class="sk-row"><button type="button" class="primary" id="sf_peek">📥 讀讀看</button><span class="help">照上面的設定讀一次，看抓到哪些分頁、哪些欄位（不會存任何東西）</span></div><div id="sf_peekout" class="ln-check"></div></div>
      <div class="field full"><label>判讀規則（這張表讀了之後怎麼判斷、怎麼回答）</label>
        <div class="sk-row"><select id="sf_ex"><option value="">＋ 從範例開始…</option>${Object.keys(R.ruleExamples || {}).map((k) => `<option>${esc(k)}</option>`).join('')}</select><span class="help">整理: 到期／未結案（系統先算好）、列出: 要列的欄、附上時機: 關鍵字（沒寫＝每則都附），其他文字是給成員的回答規則</span></div>
        <textarea id="sf_rules" rows="10" placeholder="整理: 到期｜日期欄=H｜完成欄=P｜完成字=已完成｜範圍=今日, 7天, 1個月&#10;列出: 儀器名稱, 預訂校驗日期 = H&#10;附上時機: 儀器, 校驗, 到期&#10;- 先講台數，再一台一行列出">${esc(f.rules || '')}</textarea></div>
    </div>
    ${cur && cur.usedBy.length ? `<p class="help">使用的成員：${cur.usedBy.map((u) => esc(u.name) + (u.ownRules ? '（人設裡有自己的規則，用自己的）' : '')).join('、')}</p>` : ''}
    <p class="help">存成 <code>data/sources/名稱.md</code>（舊版自動備份）。</p>
    <div class="modal-actions">${cur ? '<button id="sf_del">刪除</button>' : ''}<span class="spacer"></span><button id="sf_cancel">取消</button><button class="primary" id="sf_save">儲存</button></div>`);
  const letter = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const unq = (x) => x.trim().replace(/^[「『"]|[」』"]$/g, '').trim();
  const tabs = () => $('sf_tabs').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [a, b] = l.includes('=') ? l.split('=').map(unq) : [unq(l), unq(l)]; return { label: a, spec: b || a }; });
  $('sf_peek').onclick = async () => {
    $('sf_peekout').textContent = '讀取中…（Excel 檔比較久）';
    try {
      const r = await api('/api/sources/peek', { method: 'POST', body: JSON.stringify({ url: $('sf_url').value, tabs: tabs().map((t) => t.spec).join(','), headerRow: $('sf_hdr').value }) });
      $('sf_peekout').innerHTML = (r.excel ? '📗 這是 Excel 檔（' + esc(r.fileName) + '），由雲端硬碟原檔唯讀讀取。<br>' : '') +
        r.tabs.map((t) => `✅ ${t.spec ? esc(t.spec) + ' → ' : ''}分頁「<b>${esc(t.sheet)}</b>」${t.rows} 筆｜欄位：${esc(t.headers.map((h, i) => letter(i) + ' ' + h).join('、').slice(0, 500))}`).join('<br>') +
        (r.allSheets ? '<br><span class="help">檔案裡的分頁：' + esc(r.allSheets.join('、').slice(0, 600)) + '</span>' : '<br><span class="help">（重貼 Code.gs 1.0.9 後，這裡會列出所有分頁名稱）</span>');
    } catch (e) { $('sf_peekout').innerHTML = '❌ ' + esc(e.message); }
  };
  $('sf_ex').onchange = () => { const k = $('sf_ex').value; if (!k) return; if ($('sf_rules').value.trim() && !confirm('用範例取代目前的規則？')) { $('sf_ex').value = ''; return; } $('sf_rules').value = (R.ruleExamples || {})[k] || ''; $('sf_ex').value = ''; };
  $('sf_cancel').onclick = closeModal2;
  if ($('sf_del')) $('sf_del').onclick = async () => {
    if (!confirm('刪除資料表「' + name + '」？用到它的成員會不再查這份表（人設裡的規則段落會留著，你可以自己刪）。')) return;
    try { await api('/api/sources/' + encodeURIComponent(name) + q, { method: 'DELETE' }); toast('已刪除'); closeModal2(); if (onSaved) onSaved(null); } catch (e) { toast(e.message); }
  };
  $('sf_save').onclick = async () => {
    const form = { url: $('sf_url').value.trim(), tabs: tabs(), headerRow: parseInt($('sf_hdr').value, 10) || 0, maxRows: parseInt($('sf_rows').value, 10) || 0, rules: $('sf_rules').value };
    try {
      const r = await api('/api/sources/form' + q, { method: 'PUT', body: JSON.stringify({ name: $('sf_name').value.trim(), oldName: name || '', form }) });
      toast('✅ 已儲存資料表「' + r.name + '」'); closeModal2(); if (onSaved) onSaved(r.name);
    } catch (e) { toast(e.message); }
  };
}

// ---------- 🐞 錯誤回報列表（LINE／Telegram 使用者說的「錯誤回報」）----------
const FB_LABEL = { open: '🔴 未處理', doing: '🟡 處理中', done: '✅ 已解決' };
async function refreshFbBadge() { try { const c = (await api('/api/feedback')).counts; if (JSON.stringify(c) !== JSON.stringify(FB_COUNTS)) { FB_COUNTS = c; renderUsage(); } } catch {} }
async function openFeedback() {
  let R; try { R = await api('/api/feedback'); } catch (e) { toast(e.message); return; }
  FB_COUNTS = R.counts;
  const keep = modalShowing('fb_close') ? { scroll: ($('fb_list') || {}).scrollTop || 0 } : {};
  const pick = { todo: (f) => f.status !== 'done', open: (f) => f.status === 'open', doing: (f) => f.status === 'doing', done: (f) => f.status === 'done', all: () => true };
  const items = R.items.filter(pick[FB_FILTER] || pick.todo), c = R.counts;
  const tab = (k, label) => `<button type="button" data-fbf="${k}" class="${FB_FILTER === k ? 'primary' : ''}">${label}</button>`;
  openModal(`<h2>🐞 錯誤回報</h2>
    <p class="lead">同事在 LINE 群組或 Telegram 說「錯誤回報 …」會記在這裡（連同 bot 當時的回覆）。處理完標成「已解決」並寫一句備註，維修工程師也看得到狀態。Telegram：<code>/fb</code> 列表、<code>/fb 編號 done 備註</code>。</p>
    <div class="sk-row">${tab('todo', '還沒解決（' + (c.open + c.doing) + '）')}${tab('open', '未處理（' + c.open + '）')}${tab('doing', '處理中（' + c.doing + '）')}${tab('done', '已解決（' + c.done + '）')}${tab('all', '全部（' + c.total + '）')}</div>
    <div id="fb_list" style="max-height:60vh;overflow:auto">${items.length ? items.map((f) => `<div style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
      <div><b>#${f.id}</b> ${FB_LABEL[f.status]}　<span class="help">${fmtTime(f.ts)}｜${esc(f.via || '')}｜${esc(f.who || '')} → ${esc(f.agentName || '')}</span></div>
      <div style="margin:4px 0;white-space:pre-wrap">${esc(f.text)}</div>
      ${f.lastReply ? `<details><summary>bot 當時的回覆</summary><pre style="white-space:pre-wrap;font-size:12px;max-height:240px;overflow:auto">${esc(f.lastReply)}</pre></details>` : ''}
      <div class="sk-row" style="margin-top:6px"><select data-fbst="${f.id}">${Object.entries(FB_LABEL).map(([k, v]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <input data-fbnote="${f.id}" value="${esc(f.note || '')}" placeholder="備註，例如：已改 助理.md 的期限規則" maxlength="300" style="flex:1;min-width:160px"><button type="button" data-fbsave="${f.id}">儲存</button>
        ${f.statusAt ? `<span class="help">${fmtTime(f.statusAt)} 更新</span>` : ''}</div></div>`).join('') : '<p class="help">這裡沒有錯誤回報。</p>'}</div>
    <div class="modal-actions"><span class="spacer"></span><button id="fb_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  if (keep.scroll) $('fb_list').scrollTop = keep.scroll;
  $('fb_close').onclick = closeModal;
  document.querySelectorAll('[data-fbf]').forEach((b) => (b.onclick = () => { FB_FILTER = b.dataset.fbf; openFeedback(); }));
  document.querySelectorAll('[data-fbsave]').forEach((b) => (b.onclick = async () => {
    const id = b.dataset.fbsave;
    try { await api('/api/feedback/' + id, { method: 'POST', body: JSON.stringify({ status: document.querySelector('[data-fbst="' + id + '"]').value, note: document.querySelector('[data-fbnote="' + id + '"]').value }) }); toast('已更新錯誤回報 #' + id); }
    catch (e) { toast(e.message); }
    refreshFbBadge(); openFeedback();
  }));
}

// ---------- 📝 設定檔修改提案（維修工程師提出，你核准才寫入）----------
async function refreshToolBadge() { try { const r = await api('/api/tool-jobs'); const st = { pending: r.pending, running: r.running, any: r.jobs.length > 0 }; if (JSON.stringify(st) !== JSON.stringify(TOOL_ST)) { TOOL_ST = st; renderUsage(); } } catch {} }
// 🧩 工具工作：成員申請 → 你核准 → 背景執行 → 跑完通知它
async function openToolJobs() {
  let R; try { R = await api('/api/tool-jobs'); } catch (e) { toast(e.message); return; }
  const ST = { wait: '⏳ 等你核准', queued: '🕒 排隊中', running: '▶️ 執行中', done: '✅ 完成', failed: '❌ 失敗', cancelled: '🛑 已取消', rejected: '🚫 不執行', interrupted: '⚠️ 中斷' };
  const dur = (j) => { if (!j.startedAt) return ''; const m = Math.round(((j.endedAt || Date.now()) - j.startedAt) / 60000); return m < 1 ? '不到 1 分鐘' : m + ' 分鐘'; };
  openModal(`<h2>🧩 工具工作</h2>
    <p class="lead">成員用【工具】申請執行本機工具，你核准後在背景跑，跑完自動通知它。也可以在 Telegram 傳 <code>/tool</code>、LINE 一對一回「核准工具 編號」。</p>
    <div class="hn-list">${R.jobs.map((j) => `<div class="hn-item"><div class="grow" style="white-space:normal">
      <b>#${j.id} ${esc(j.agentName)}「${esc(j.tool)}」</b>　${ST[j.status] || esc(j.status)}${dur(j) ? '｜' + dur(j) : ''}<span class="help">｜${fmtTime(j.createdAt)}</span>
      <small>${esc(Object.entries(j.params || {}).map(([k, v]) => k + '=' + v).join('｜'))}</small>
      ${j.status === 'running' && j.progress ? `<div style="margin:4px 0"><div style="height:6px;background:var(--line,#ddd);border-radius:3px;overflow:hidden"><div style="height:100%;width:${Math.min(100, j.progress.pct)}%;background:var(--accent,#c96442)"></div></div><small>${esc(j.progress.stage || '')} ${Math.floor(j.progress.pct)}%${j.progress.eta != null ? '，約剩 ' + (j.progress.eta < 60 ? j.progress.eta + ' 秒' : Math.round(j.progress.eta / 60) + ' 分鐘') : ''}</small></div>` : ''}
      ${j.error ? `<small style="color:#e5484d">${esc(j.error)}</small>` : ''}${(j.results || []).length ? `<small>結果：${esc(j.results.join('、'))}</small>` : ''}
      ${(j.tail || []).length && ['running', 'failed', 'done'].includes(j.status) ? `<details><summary style="font-size:12px;cursor:pointer">輸出（最後 ${j.tail.length} 行）</summary><pre style="white-space:pre-wrap;font-size:12px;max-height:260px;overflow:auto">${esc(j.tail.join('\n'))}</pre></details>` : ''}
      <div class="sk-row" style="margin-top:4px">${j.status === 'wait' ? `<button class="primary" data-tj="${j.id}" data-act="approve">核准</button><button data-tj="${j.id}" data-act="reject">不要</button>` : ''}${['queued', 'running'].includes(j.status) ? `<button data-tj="${j.id}" data-act="cancel">取消</button>` : ''}</div>
    </div></div>`).join('') || '<p class="help">還沒有工具工作。</p>'}</div>
    <div class="modal-actions"><span class="spacer"></span><button id="tj_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  $('tj_close').onclick = closeModal;
  document.querySelectorAll('[data-tj]').forEach((b) => (b.onclick = async () => {
    if (b.dataset.act === 'cancel' && !confirm('取消 #' + b.dataset.tj + '？執行中的會被停止。')) return;
    try { await api('/api/tool-jobs/' + b.dataset.tj + '/' + b.dataset.act, { method: 'POST', body: '{}' }); } catch (e) { toast(e.message); }
    openToolJobs();
  }));
}
// 🧩 工具定義（屬於成員）
const TOOL_EX = ['指令: C:\\路徑\\.venv\\Scripts\\python.exe', '參數: -m 模組.cli youtube {網址} --process --model {模型} --language zh', '工作資料夾: C:\\路徑\\專案',
  '規則: 網址=https://(www\\.)?(youtube\\.com/watch\\?v=|youtu\\.be/)[\\w-]{6,}[^\\s]*', '選項: 模型=tiny|small|large-v3-turbo', '預設: 模型=small',
  '逾時（分鐘）: 240', '同時執行: 1', '核准: 每次', '結果資料夾: C:\\路徑\\輸出', '鎖定: 模組', '完成後通知成員: 是', '- 給成員的說明：什麼時候用這個工具、跑完怎麼讀結果'].join('\n');
async function openToolForm(agentId, name, { onSaved, draft } = {}) {
  let R; try { R = await api('/api/agents/' + encodeURIComponent(agentId) + '/tools'); } catch (e) { toast(e.message); return; }
  const cur = name ? R.tools.find((t) => t.name === name) : null;
  openModal2(`<h2>🧩 ${cur ? '編輯工具「' + esc(name) + '」' : '新增工具'}</h2>
    <p class="lead">成員可以申請執行這個工具；指令、固定參數、資料夾都寫死在這裡，<b>成員只能填 {參數} 的值</b>，每個值都要符合規則。</p>
    <div class="field"><label>名稱（成員申請時用這個名字）</label><input id="tf_name" value="${esc(name || '')}" maxlength="20" placeholder="例如：影片研究"></div>
    <div class="field full"><label>定義</label><div class="sk-row"><button type="button" id="tf_ex">＋ 從範例開始</button><span class="help">指令、參數、工作資料夾、規則／選項、預設、逾時、同時執行、核准（每次／不用）、結果資料夾、鎖定、完成後通知成員；其他文字是給成員的說明</span></div>
      <textarea id="tf_text" rows="14" style="font-family:monospace">${esc(cur ? cur.text : '')}</textarea></div>
    ${cur && cur.errors.length ? `<div class="sk-bad">⚠️ ${cur.errors.map(esc).join('<br>⚠️ ')}</div>` : ''}
    <p class="help">存在 data/members/成員/tools/名稱.md。指令檔與工作資料夾要在白名單內；🔒 核准時記下程式檔指紋，被改過就不執行。</p>
    <div class="modal-actions"><span class="spacer"></span><button id="tf_cancel">取消</button><button class="primary" id="tf_save">儲存</button></div>`);
  $('tf_cancel').onclick = closeModal2;
  $('tf_ex').onclick = () => { if ($('tf_text').value.trim() && !confirm('用範例取代目前的內容？')) return; $('tf_text').value = TOOL_EX; };
  if (draft) { $('tf_name').value = draft.name; $('tf_text').value = draft.text; }
  $('tf_save').onclick = async () => {
    const d = { name: $('tf_name').value.trim(), oldName: name || '', text: $('tf_text').value };
    const put = () => api('/api/agents/' + encodeURIComponent(agentId) + '/tools', { method: 'PUT', body: JSON.stringify(d) });
    const ok = (r) => { toast('✅ 已儲存工具「' + r.name + '」'); closeModal2(); if (onSaved) onSaved(r.name); };
    try { ok(await put()); }
    catch (e) {
      if (!(e.data && e.data.needRoot)) return toast(e.message);
      // 白名單視窗會蓋掉這個表單：加好後直接再存一次；失敗就把剛剛填的內容放回表單
      const added = await askAllowRoot(e.data.needRoot);
      if (added) { try { return ok(await put()); } catch (e2) { toast(e2.message); } }
      openToolForm(agentId, name, { onSaved, draft: d });
    }
  };
}
async function refreshMdBadge() { try { const n = (await api('/api/md-proposals')).proposals.length; if (n !== MD_BADGE) { MD_BADGE = n; renderUsage(); } } catch {} }
async function openMdProposals() {
  let P; try { P = (await api('/api/md-proposals')).proposals; } catch (e) { toast(e.message); return; }
  openModal(`<h2>📝 設定檔修改提案</h2>
    <p class="lead">維修工程師只能「提出」修改，<b>你核准了系統才會寫入</b>（寫入前備份舊版；提案之後檔案被別人改過就不會寫）。也可以在 Telegram 用 <code>/md 編號 ok</code> 核准。</p>
    ${P.length ? P.map((p) => `<div class="md-prop" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
      <div><b>#${p.id}</b> ${esc(p.byName)} → <code>${esc(p.file)}</code>（${esc(p.targetName)}）＋${p.add} －${p.del} 行　<span class="help">${fmtTime(p.at)}</span></div>
      ${p.reason ? `<div class="help">原因：${esc(p.reason)}</div>` : ''}
      <pre style="white-space:pre-wrap;font-size:12px;max-height:260px;overflow:auto;margin:6px 0">${esc(p.diff)}</pre>
      <details><summary>看完整的新內容</summary><pre data-mdfull="${p.id}" style="white-space:pre-wrap;font-size:12px;max-height:320px;overflow:auto">載入中…</pre></details>
      <div class="sk-row"><button class="primary" data-mdok="${p.id}">✅ 核准並寫入</button><button data-mdno="${p.id}">不採用</button></div></div>`).join('') : '<p class="help">目前沒有等你核准的修改。</p>'}
    <div class="modal-actions"><span class="spacer"></span><button id="md_close">關閉</button></div>`);
  $('modal').classList.add('wide');
  $('md_close').onclick = closeModal;
  document.querySelectorAll('[data-mdfull]').forEach((el) => el.closest('details').addEventListener('toggle', async () => { if (el.dataset.loaded) return; try { el.textContent = (await api('/api/md-proposals/' + el.dataset.mdfull)).text; el.dataset.loaded = 1; } catch (e) { el.textContent = e.message; } }));
  const act = (id, ok) => async () => { try { const r = await api('/api/md-proposals/' + id, { method: 'POST', body: JSON.stringify({ ok }) }); toast(ok ? '✅ 已寫入（舊版已備份），下一則訊息就生效' : '已不採用'); } catch (e) { toast(e.message); } refreshMdBadge(); openMdProposals(); };
  document.querySelectorAll('[data-mdok]').forEach((b) => (b.onclick = act(b.dataset.mdok, true)));
  document.querySelectorAll('[data-mdno]').forEach((b) => (b.onclick = act(b.dataset.mdno, false)));
}
// ---------- 📮 通知補送 ----------
const OB_STATUS = { sent: '✅ 已補送', failed: '❌ 放棄', dropped: '🗑 已移除' };
async function refreshOutbox() {
  try { const o = await api('/api/outbox'); if (o.pending.length !== OUTBOX_N) { OUTBOX_N = o.pending.length; renderUsage(); } if (modalShowing('ob_list')) openOutbox(o); } catch {}
}
async function openOutbox(data) {
  let o = data;
  if (!o) { try { o = await api('/api/outbox'); } catch (e) { toast(e.message); return; } }
  OUTBOX_N = o.pending.length;
  openModal(`<h2>📮 待重送的通知</h2>
    <p class="lead">LINE／Telegram 暫時送不出去（網路斷線、對方伺服器出錯）的訊息會先存在這裡，系統自動重送，程式重新啟動也不會丟。同一個對象會照順序送；超過 12 小時還送不出去就放棄。token 錯誤、被封鎖、額度用完這類問題重送也沒用，不會放進來。</p>
    <div id="ob_list" class="hn-list">${o.pending.length ? o.pending.map((x) => `
      <div class="hn-item" data-ob="${x.id}"><div class="grow"><b>#${x.id} ${esc(x.label || x.channel)}</b>｜試了 ${x.tries} 次｜${x.waiting ? '⏸ 這個頻道目前沒有啟動，啟動後會送' : '下次 ' + fmtTime(x.nextAt)}<br><span class="tmr-prompt">${esc(x.preview)}</span><br><small>建立 ${fmtTime(x.created)}｜${esc(x.lastError || '')}</small></div>
        <div class="acts"><button data-obretry title="現在就再送一次">🔁 重送</button><button data-obdrop title="不要送了">🗑</button></div></div>`).join('') : '<p class="help">目前沒有待重送的通知。</p>'}</div>
    ${o.history.length ? `<details class="tmr-runs"><summary>最近的紀錄（${o.history.length}）</summary>${o.history.map((h) => `<div>${fmtTime(h.at)}｜#${h.id} ${esc(h.label || h.channel)}｜${OB_STATUS[h.status] || h.status}（試了 ${h.tries} 次）｜${esc(h.preview)}${h.error ? '｜' + esc(h.error) : ''}</div>`).join('')}</details>` : ''}
    <div class="modal-actions"><span class="spacer"></span><button id="ob_close">關閉</button></div>`);
  renderUsage();
  $('ob_close').onclick = closeModal;
  const act = async (id, what) => { try { openOutbox(await api('/api/outbox/' + id + '/' + what, { method: 'POST', body: '{}' })); } catch (e) { toast(e.message); refreshOutbox(); } };
  document.querySelectorAll('[data-ob]').forEach((el) => {
    el.querySelector('[data-obretry]').onclick = () => act(el.dataset.ob, 'retry');
    el.querySelector('[data-obdrop]').onclick = () => act(el.dataset.ob, 'drop');
  });
}
async function refreshTimerBadge() {
  try { const t = await api('/api/timers'); const n = t.proposals.length; if (n !== TIMER_BADGE) { TIMER_BADGE = n; renderUsage(); } } catch {}
}
async function openTimers(keepScroll) {
  let T;
  try { T = await api('/api/timers'); } catch (e) { toast(e.message); return; }
  TIMER_BADGE = T.proposals.length;
  const box = document.querySelector('.modal-body, .modal'); const top = keepScroll && box ? box.scrollTop : 0;
  const last = (t) => t.last ? `<small>上次 ${fmtTime(t.last.at)}｜${TIMER_STATUS[t.last.status] || t.last.status}${t.last.summary ? '：' + esc(t.last.summary.slice(0, 120)) : ''}${t.last.status === 'ok' || t.last.quietReason ? '' : t.last.notified ? '｜📱 已通知' : ''}</small>` : '<small>還沒執行過</small>';
  openModal(`<h2>⏰ 排程</h2>
    <p class="lead">定時叫成員做一件事，例如每小時檢查有沒有新的超標資料、每天早上整理昨天的帳。成員回「【無異常】」就不會打擾你；有異常或失敗才傳到 Telegram，而且和上次一樣的內容不重複發。每次執行都會用到 CLI 額度。</p>
    ${T.proposals.length ? `<h3 class="tmr-h">💡 成員提出的排程（要你核准）</h3><div class="hn-list">${T.proposals.map((p) => `
      <div class="hn-item" data-p="${p.id}"><div class="grow"><b>${esc(p.agentName)}</b>：${esc(p.desc)}<br>${esc(p.prompt)}${p.precheck ? '<br><span class="tmr-prompt">🔍 先檢查：<code>' + esc(p.precheck) + '</code>（沒有輸出就不叫醒成員）</span><br><span class="sk-bad" style="display:inline-block;margin-top:4px">⚠️ 這個指令核准後每次到點都會在 AI 沙箱外、以你的電腦帳號執行。看不懂指令在做什麼就不要核准；指令用到的腳本會鎖定，之後被改過就不執行。</span>' : ''}</div>
        <div class="acts"><button class="primary" data-pok>✅ 核准</button><button data-pedit>✏️ 修改後核准</button><button data-pno>略過</button></div></div>`).join('')}</div>` : ''}
    <div id="tmr_list" class="hn-list">${T.timers.length ? T.timers.map((t) => `
      <div class="hn-item ${t.enabled ? '' : 'off'}" data-t="${t.id}"><div class="grow"><b>${esc(t.name)}</b>｜${esc(t.agentName)}｜${esc(t.desc)}${t.active ? (t.active.checking ? '｜🔍 前置檢查中' : '｜⚙️ 進行中') : t.enabled && t.nextRun ? '｜下次 ' + fmtTime(t.nextRun) : t.paused ? '｜⏸ 成員暫停：' + esc(t.paused.reason) + '（有新任務時自動恢復）' : t.enabled ? '' : '｜⏸ 已暫停'}
        <br><span class="tmr-prompt">${esc(t.prompt.slice(0, 140))}</span>${t.precheck ? `<br><span class="tmr-prompt">🔍 先檢查：<code>${esc(t.precheck)}</code>${t.checks ? '｜沒事跳過 ' + t.checks + ' 次' : ''}${t.last && t.last.checkedAt ? '｜最近檢查 ' + fmtTime(t.last.checkedAt) : ''}</span>` : ''}${t.precheckBlocked ? `<br><span class="sk-bad" style="display:inline-block;margin-top:4px">🔒 前置檢查用到的檔案跟核准時不一樣（${esc((t.precheckBlocked.files || []).join('、') || '指令')}），這個排程先不執行。請打開檔案確認內容沒問題，再按「重新核准」。</span> <button data-trepin>🔒 重新核准</button>` : ''}${last(t)}</div>
        <div class="acts"><button data-trun title="現在就執行一次">▶ 執行</button><button data-ton title="${t.enabled ? '暫停' : '開啟'}">${t.enabled ? '⏸' : '▶️'}</button><button data-tedit>✏️</button><button data-tdel>🗑</button></div></div>`).join('')
      : '<p class="help">還沒有排程。按「＋ 新增排程」，或請成員在回覆中用【排程建議】提出（例如：【排程建議】每天 08:30｜整理昨天的帳）。</p>'}</div>
    ${T.runs.length ? `<details class="tmr-runs"><summary>最近的執行紀錄（${T.runs.length}）</summary>${T.runs.slice(0, 40).map((r) => `<div>${fmtTime(r.ts)}｜#${r.timerId} ${esc(r.name || '')}｜${TIMER_STATUS[r.status] || r.status}${r.manual ? '（手動）' : ''}${r.summary ? '：' + esc(String(r.summary).slice(0, 100)) : ''}${r.notified ? '｜📱 已通知' : r.quietReason ? '｜🔕 ' + esc(r.quietReason) : ''}</div>`).join('')}</details>` : ''}
    <div class="modal-actions"><span class="spacer"></span><button id="tmr_close">關閉</button><button class="primary" id="tmr_new">＋ 新增排程</button></div>`);
  if (keepScroll && box) box.scrollTop = top;
  renderUsage();
  const act = async (url, method, body) => { try { const r = await api(url, { method, body: body ? JSON.stringify(body) : undefined }); openTimers(true); return r; } catch (e) { toast(e.message); } };
  $('tmr_close').onclick = closeModal;
  $('tmr_new').onclick = () => openTimerForm();
  document.querySelectorAll('[data-p]').forEach((el) => {
    const p = T.proposals.find((x) => x.id === Number(el.dataset.p));
    el.querySelector('[data-pok]').onclick = () => act('/api/timers/proposals/' + p.id + '/accept', 'POST', {});
    el.querySelector('[data-pno]').onclick = () => act('/api/timers/proposals/' + p.id, 'DELETE');
    el.querySelector('[data-pedit]').onclick = () => openTimerForm(p, true);
  });
  document.querySelectorAll('[data-t]').forEach((el) => {
    const t = T.timers.find((x) => x.id === Number(el.dataset.t));
    el.querySelector('[data-trun]').onclick = async () => { const r = await act('/api/timers/' + t.id + '/run', 'POST'); if (r) toast(r.result === 'skipped' ? '上一次還沒做完，先略過' : r.result === 'queued' ? '成員正在忙，已排隊' : '已開始執行'); };
    el.querySelector('[data-ton]').onclick = () => act('/api/timers/' + t.id + (t.enabled ? '/disable' : '/enable'), 'POST');
    el.querySelector('[data-tedit]').onclick = () => openTimerForm(t);
    el.querySelector('[data-tdel]').onclick = () => { if (confirm('刪除排程「' + t.name + '」？')) act('/api/timers/' + t.id, 'DELETE'); };
    if (el.querySelector('[data-trepin]')) el.querySelector('[data-trepin]').onclick = () => { if (confirm('確定看過「' + (t.precheckBlocked.files || []).join('、') + '」的內容沒問題？核准後會照新的內容在沙箱外執行。')) act('/api/timers/' + t.id + '/repin', 'POST'); };
  });
}
// t：要修改的排程；fromProposal：成員的建議（修改後核准）
function openTimerForm(t, fromProposal) {
  t = t || { schedule: { kind: 'every', minutes: 60 }, days: [1, 2, 3, 4, 5], hours: { from: '08:00', to: '18:00' }, notify: 'changes', ownSession: true, agentId: current && current !== ALL && current !== OFFICE ? current : (agents[0] || {}).id };
  const sc = t.schedule || {};
  const local = (ts) => { const d = new Date(ts || Date.now() + 3600000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const days = t.days && t.days.length ? t.days : [0, 1, 2, 3, 4, 5, 6];
  openModal(`<h2>${t.id && !fromProposal ? '✏️ 修改排程' : fromProposal ? '✏️ 修改後核准' : '＋ 新增排程'}</h2>
    <div class="form-grid">
      <div class="field"><label>名稱</label><input id="tf_name" maxlength="40" value="${esc(t.name || '')}" placeholder="例如：檢查新的超標資料"></div>
      <div class="field"><label>交給哪位成員</label><select id="tf_agent">${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === t.agentId ? 'selected' : ''}>${esc(label(a))}</option>`).join('')}</select></div>
      <div class="field full"><label>要做什麼</label><textarea id="tf_prompt" rows="4" placeholder="例如：檢查 C:\EM_reports_copy\EM_DATA 有沒有新的超標資料；有的話整理成表格，寫明位置、項目、數值與規格">${esc(t.prompt || '')}</textarea></div>
      <div class="field"><label>多久一次</label><select id="tf_kind">
        <option value="every" ${sc.kind === 'every' ? 'selected' : ''}>每隔一段時間</option>
        <option value="daily" ${sc.kind === 'daily' ? 'selected' : ''}>每天固定時間</option>
        <option value="once" ${sc.kind === 'once' ? 'selected' : ''}>只做一次</option></select></div>
      <div class="field tf-every"><label>每隔幾分鐘（最少 15）</label><input id="tf_min" type="number" min="15" step="15" value="${sc.minutes || 60}"></div>
      <div class="field tf-every"><label>只在這段時間（可留空 = 全天）</label><div class="tf-row"><input id="tf_from" type="time" value="${t.hours ? t.hours.from : ''}"> ～ <input id="tf_to" type="time" value="${t.hours ? t.hours.to : ''}"></div></div>
      <div class="field tf-daily"><label>時間</label><input id="tf_time" type="time" value="${sc.time || '08:30'}"></div>
      <div class="field tf-once"><label>執行時間</label><input id="tf_at" type="datetime-local" value="${local(sc.at)}"></div>
      <div class="field full tf-days"><label>哪幾天</label><div class="tf-days-row">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="opt"><input type="checkbox" data-day="${d}" ${days.includes(d) ? 'checked' : ''}> ${WEEKDAYS[d]}</label>`).join('')}
        <button type="button" id="tf_wk">平日</button><button type="button" id="tf_all">每天</button></div></div>
      <div class="field"><label>什麼時候通知你（Telegram）</label><select id="tf_notify">
        <option value="changes" ${t.notify === 'changes' ? 'selected' : ''}>只在有異常或失敗時（建議）</option>
        <option value="always" ${t.notify === 'always' ? 'selected' : ''}>每次都通知</option>
        <option value="never" ${t.notify === 'never' ? 'selected' : ''}>不通知（只記錄）</option></select></div>
      <div class="field"><label class="opt"><input type="checkbox" id="tf_own" ${t.ownSession !== false ? 'checked' : ''}> 用獨立的對話</label><span class="help">建議勾選：排程有自己的對話，不會把你和成員的主對話越拉越長</span></div>
      <div class="field"><label class="opt"><input type="checkbox" id="tf_keep" ${t.keepSession ? 'checked' : ''}> 記得上次的對話</label><span class="help">預設不勾：每次都開全新的對話，只帶上次結果的摘要，不會一個鐘頭一輪地越堆越長、越花額度。勾了會一直接著同一段對話（要靠它記住很多細節才勾）</span></div>
      <div class="field full"><label>🔍 前置檢查（選填，不花 AI 額度）</label><input id="tf_pre" maxlength="500" value="${esc(t.precheck || '')}" placeholder="例如 node pm/check_dispatch.mjs">
        <span class="help">到點先在成員的工作資料夾跑這個指令：<b>沒有輸出 = 沒事，直接跳過、不叫醒成員</b>；有輸出才叫醒成員並把輸出給他看。腳本可以請成員幫你寫（沒有待辦時不要印任何東西）。手動「▶ 執行」不會先檢查。</span></div>
      <div class="field full"><label class="opt"><input type="checkbox" id="tf_pause" ${t.allowPause !== false ? 'checked' : ''}> 事情都做完時，讓成員可以先暫停這個排程（有新任務開始時自動恢復）</label></div>
    </div>
    <p class="help" id="tf_est"></p>
    <div class="modal-actions"><span class="spacer"></span><button id="tf_cancel">取消</button><button class="primary" id="tf_save">${fromProposal ? '✅ 核准' : '儲存'}</button></div>`);
  const sync = () => {
    const k = $('tf_kind').value;
    document.querySelectorAll('.tf-every').forEach((e) => (e.style.display = k === 'every' ? '' : 'none'));
    document.querySelectorAll('.tf-daily').forEach((e) => (e.style.display = k === 'daily' ? '' : 'none'));
    document.querySelectorAll('.tf-once').forEach((e) => (e.style.display = k === 'once' ? '' : 'none'));
    document.querySelector('.tf-days').style.display = k === 'once' ? 'none' : '';
    const nd = document.querySelectorAll('[data-day]:checked').length;
    let est = '';
    if (k === 'every') {
      const m = Math.max(15, Number($('tf_min').value) || 60);
      const f = $('tf_from').value, to = $('tf_to').value;
      const span = f && to ? Math.max(0, (Number(to.slice(0, 2)) * 60 + Number(to.slice(3))) - (Number(f.slice(0, 2)) * 60 + Number(f.slice(3)))) : 1440;
      const perDay = Math.floor(span / m) + 1;
      est = '大約每天 ' + perDay + ' 次、每週 ' + perDay * nd + ' 次（每次都會用到一點 CLI 額度）';
    } else if (k === 'daily') est = '每週 ' + nd + ' 次';
    $('tf_est').textContent = est;
  };
  ['tf_kind', 'tf_min', 'tf_from', 'tf_to'].forEach((id) => ($(id).oninput = $(id).onchange = sync));
  document.querySelectorAll('[data-day]').forEach((e) => (e.onchange = sync));
  $('tf_wk').onclick = () => { document.querySelectorAll('[data-day]').forEach((e) => (e.checked = ['1', '2', '3', '4', '5'].includes(e.dataset.day))); sync(); };
  $('tf_all').onclick = () => { document.querySelectorAll('[data-day]').forEach((e) => (e.checked = true)); sync(); };
  sync();
  $('tf_cancel').onclick = () => openTimers();
  $('tf_save').onclick = async () => {
    const k = $('tf_kind').value;
    const body = { name: $('tf_name').value, agentId: $('tf_agent').value, prompt: $('tf_prompt').value, notify: $('tf_notify').value, ownSession: $('tf_own').checked, keepSession: $('tf_keep').checked, precheck: $('tf_pre').value, allowPause: $('tf_pause').checked,
      schedule: k === 'every' ? { kind: k, minutes: Number($('tf_min').value) } : k === 'daily' ? { kind: k, time: $('tf_time').value } : { kind: k, at: new Date($('tf_at').value).getTime() },
      days: [...document.querySelectorAll('[data-day]:checked')].map((e) => Number(e.dataset.day)),
      hours: k === 'every' && $('tf_from').value && $('tf_to').value ? { from: $('tf_from').value, to: $('tf_to').value } : null };
    if (k !== 'once' && !body.days.length) { toast('至少選一天'); return; }
    try {
      if (fromProposal) await api('/api/timers/proposals/' + t.id + '/accept', { method: 'POST', body: JSON.stringify(body) });
      else if (t.id) await api('/api/timers/' + t.id, { method: 'PUT', body: JSON.stringify(body) });
      else await api('/api/timers', { method: 'POST', body: JSON.stringify(body) });
      openTimers();
    } catch (e) { toast(e.message); }
  };
}
