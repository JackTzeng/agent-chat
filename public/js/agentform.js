// Agent Chat 前端：成員設定表單
// 一般 <script>（不是 module）：所有檔案共用同一個全域範圍，依 index.html 的順序載入。
// 載入時就會執行的程式只能用「前面檔案」或本檔已定義的東西；函式裡面可以用任何檔案的。
// ---- 成員設定表單 ----
// 順序與各 CLI 官方的模型選單一致；清單外的模型可以選「自訂…」自己輸入
const MODELS = {
  claude: [
    ['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-5-5', 'Haiku 5.5'],
    ['claude-fable-5-2', 'Fable 5.2（需方案支援）'],
  ],
  // Antigravity：實際可用的模型請在 PowerShell 輸入 agy models 查看；要和 Claude／Codex 交叉檢查，請選 gemini 開頭的
  agy: [
    ['gemini-3.8-flash-high', 'Gemini 3.8 Flash（high）'], ['gemini-3.8-flash-medium', 'Gemini 3.8 Flash（medium）'], ['gemini-3.8-flash-low', 'Gemini 3.8 Flash（low）'],
    ['gemini-4-argon-high', 'Gemini 4 Argon（high，需方案支援）'], ['gemini-4-argon-medium', 'Gemini 4 Argon（medium，需方案支援）'],
  ],
  codex: [
    ['gpt-6.3-astra', 'GPT-6.3 Astra（旗艦）'], ['gpt-6.2-astra', 'GPT-6.2 Astra'], ['gpt-6.2-sol', 'GPT-6.2 Sol（日常）'],
    ['gpt-6.1-sol', 'GPT-6.1 Sol'], ['gpt-6-astra', 'GPT-6 Astra'], ['gpt-6.1-terra', 'GPT-6.1 Terra'],
    ['gpt-6-sol', 'GPT-6 Sol'], ['gpt-6-luna', 'GPT-6 Luna'],
    ['gpt-5.6-sol', 'GPT-5.6 Sol'], ['gpt-5.6-terra', 'GPT-5.6 Terra'], ['gpt-5.6-luna', 'GPT-5.6 Luna'],
  ],
};
const DEFAULT_MODEL = { claude: 'claude-opus-5-5', codex: 'gpt-6.2-sol', agy: 'gemini-3.8-flash-high', openai: '' };
MODELS.openai = []; // 🖥 本地 LLM：按「測試連線」後從伺服器的 /v1/models 帶入（llama-server 不檢查名稱，留「預設」也可以）
const ENGINE_LABEL = { claude: 'Claude Code', codex: 'Codex', agy: 'Google Antigravity（agy）', openai: '🖥 本地 LLM（OpenAI 相容）' };
const AGY_LABEL = {
  read: 'read：只讀、給意見，不改檔案也不執行指令（覆核者建議）',
  write: 'write：可以建立與修改檔案，也會執行指令（⚠️ 範圍是否限在工作資料夾還沒確認）',
};
const CUSTOM = '__custom';
// 機密欄位（bot token、channel secret 等）：不能用 type="password"，否則 Chrome／Edge 的密碼管理員會把「管理密碼」填進去、
// 把登入頁的帳號（agent-chat）填進前一個文字欄（例如「職責」）。改用一般文字欄＋遮蔽字元；不支援遮蔽的瀏覽器才退回 password＋new-password。
const SECRET_ATTR = (() => { try { if (CSS.supports('-webkit-text-security', 'disc')) return 'type="text" class="secret" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-form-type="other"'; } catch {} return 'type="password" autocomplete="new-password"'; })();
// Harness 守則面板的常用範本：只填進輸入框，使用者確認後按「新增」才會變成守則
const GUIDE_TEMPLATES = [
  { name: '📄 附件先轉 Markdown（markitdown）',
    text: '收到 PDF／Word／Excel／PowerPoint 附件時，先執行 markitdown "檔名" -o "檔名.md" 轉成 Markdown，再讀轉出來的 .md；表格、數字以原檔為準，轉檔結果有疑問時說明並回頭核對原檔。',
    note: '要先在這台電腦安裝：pip install "markitdown[all]"。只有能執行指令的成員做得到（Claude 的 auto、Codex 的 workspace-write、agy 的 write）；唯讀成員請把範圍設給負責轉檔的人。' },
];
const EFFORT_LABEL = { '': '預設', low: 'low：最快', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max：最強、最慢' };
const PERM_LABEL = {
  default: 'default：只做允許清單裡的事，其他一律拒絕（獨立成員建議）',
  plan: 'plan：只規劃，不動手', acceptEdits: 'acceptEdits：可改檔，不能執行指令',
  auto: 'auto：自己判斷風險（建議）', bypassPermissions: 'bypassPermissions：全部允許（危險）',
};
const SANDBOX_LABEL = {
  'read-only': 'read-only：只能讀', 'workspace-write': 'workspace-write：只能動工作資料夾（建議）',
  'danger-full-access': 'danger-full-access：不受限制（危險）',
};
let CFG = null;
let ROLES = [];
// 🧩 成員模組：不是每位成員都用得到的能力，需要才加（沒加的不出現在設定頁）。
// 後端模組（modules.js，存在 agent.modules）由 /api/config 的 options.modules 提供；下面是還沒搬到後端的（各自存原本的欄位）。
// on(a)＝這位成員目前有沒有開；bot＝某種 bot 專用（不出現在「加入模組」選單，只能由職務範本或成員 .md 設定檔開啟）；standalone＝只限獨立成員；keep(a)＝還有內容時不能直接移除
const LOCAL_MODULES = [
  { k: 'data', icon: '📊', name: '資料表、文件資料夾、工具', input: 'f_mod_data', first: true, on: (a) => (a.dataSources || []).length > 0 || (a.docFolders || []).length > 0,
    desc: '別人的 Google 試算表／Excel、本機文件資料夾（依問題附段落）、可以申請執行的本機工具。都只屬於這位成員。',
    llmName: '資料表、文件資料夾', llmDesc: '系統依每一則的問題查資料表／文件資料夾，把相關段落附給它（不超過上面的「附加資料上限」）。都只屬於這位成員。' },
  { k: 'maint', icon: '🔧', name: '維運（照顧其他成員）', input: 'f_mod_maint', on: (a) => (a.maintains || []).length > 0,
    desc: '勾選它負責照顧的成員：系統會附上那些成員的設定檔、錯誤回報、最近紀錄；它想改設定檔只能提出修改提案，<b>一定要你核准</b>才寫入。' },
  { k: 'after', icon: '⚙️', name: '每輪結束後執行（沙箱外）', input: 'f_mod_after', on: (a) => !!(a.afterTurn && a.afterTurn.command), standalone: true,
    desc: '成員每一輪結束後，由 Agent Chat 在沙箱外執行指定的指令（例如把資料同步到雲端）。只限獨立成員。' },
  { k: 'pfile', icon: '📄', name: '角色設定檔（工作資料夾裡的 .md）', input: 'f_mod_pfile', on: (a) => !!a.personaFile, standalone: true,
    desc: '每一輪重新讀取工作資料夾裡的一份人設檔，改檔案下一句就生效。只限獨立成員（例如記帳員）。',
    llmName: '角色設定檔（.md 完整路徑）', llmDesc: '每一輪重新讀取一份人設檔，改檔案下一句就生效。請填完整路徑，資料夾要在「額外可以存取的資料夾」裡；最多佔 context 上限的一半。' },
  { k: 'env', icon: '🔑', name: '成員專屬環境變數', input: 'f_mod_env', on: (a) => Object.keys(a.env || {}).length > 0,
    desc: '只有這位成員看得到；不能覆蓋 PATH、金鑰之類的系統或敏感變數（也確保不會改走付費 API）。' },
];
function memberModules() {
  const srv = ((CFG && CFG.options && CFG.options.modules) || []).map((m) => ({ k: m.key, icon: m.icon, name: m.name, desc: m.desc, bot: m.bot, standalone: m.standalone, server: true,
    input: 'f_mod_' + m.key, on: (a) => (a.modules || []).includes(m.key) }));
  return [...LOCAL_MODULES.filter((m) => m.first), ...srv.filter((m) => !m.bot), ...LOCAL_MODULES.filter((m) => !m.first), ...srv.filter((m) => m.bot)];
}
// 工作資料夾在不在 Agent Chat 程式資料夾裡（相對路徑一律算在裡面）
const inAppDir = (d) => { d = String(d || '').replace(/\\/g, '/'); const root = String((CFG && CFG.appRoot) || '').replace(/\\/g, '/').replace(/\/$/, ''); return !/^([a-zA-Z]:)?\//.test(d) || (!!root && (d.toLowerCase() === root.toLowerCase() || d.toLowerCase().startsWith(root.toLowerCase() + '/'))); };
async function moveSafe(id) {
  if (!confirm('把這位成員的工作資料夾搬到程式資料夾外面的安全位置？\n原本的檔案會複製過去、舊資料夾保留，之後會開新對話。')) return false;
  try { const r = await api('/api/agents/' + id + '/move-safe', { method: 'POST', body: '{}' }); toast('📦 已搬到 ' + r.cwd); return true; } catch (e) { toast(e.message); return false; }
} // 🎭 角色範本：從 templates/roles 與 data/roles 的 .md 讀來（/api/roles）
let CFG_H = null; // Harness 設定（換班門檻等）
const AVATAR_SETS = [
  ['人物與職業', '🧑‍💼 👩‍💼 👨‍💼 🧑‍💻 👩‍💻 👨‍💻 🧑‍🔬 👩‍🔬 🧑‍🏫 👩‍🏫 🧑‍⚕️ 👩‍⚕️ 🧑‍⚖️ 🕵️ 👷 🤵 💂 🧙 🦸 🥷 🧑‍🎨 🧑‍🚀 👩‍🍳 🧑‍🔧'],
  ['臉與角色', '🤖 👾 👽 😎 🤓 🧐 🤠 😺 👻 🎃 🦖 🐉'],
  ['動物', '🐱 🐶 🦊 🐼 🐨 🐯 🦁 🐻 🐰 🦉 🐧 🐢 🐙 🦄 🐝 🦋 🐬 🦜'],
  ['物品與符號', '🎩 📜 🔍 🛠️ ⚙️ 🧪 🧬 🔬 💊 📊 📈 📝 📚 💡 🚀 🛡️ 🎯 🧭 ⚖️ 📦 🧹 🗂️ 🔔 ⭐ 🌟 🔥 💎 🌈'],
];
// 圖片裁成正方形、縮成 128×128 PNG
function squareAvatar(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const size = 128, side = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas'); c.width = c.height = size;
      c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url); resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('讀不到這張圖')); };
    img.src = url;
  });
}

function openModal(html) { $('modal').innerHTML = html; $('modal').classList.remove('wide'); $('modalBg').classList.add('open'); }
function closeModal() { if (document.body.classList.contains('locked')) return; $('modalBg').classList.remove('open'); } // 上鎖中不能關掉密碼視窗
// 第二層視窗：疊在原本的視窗上面（例如在成員設定裡按「＋ 新增資料表」），關掉後原本的視窗和還沒存的內容都還在
function openModal2(html) { $('modal2').innerHTML = html; $('modal2Bg').classList.add('open'); }
function closeModal2() { $('modal2Bg').classList.remove('open'); }
// 視窗關掉後內容還留在頁面上（只是隱藏），所以「要不要重新整理某個視窗」要看它是不是真的開著，不能只看元素在不在
const modalShowing = (id) => !!$(id) && $('modalBg').classList.contains('open');
$('modalBg').addEventListener('mousedown', (e) => { if (e.target === $('modalBg')) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if ($('modal2Bg').classList.contains('open')) closeModal2(); else closeModal(); });
$('modal2Bg').addEventListener('mousedown', (e) => { if (e.target === $('modal2Bg')) closeModal2(); });

function opts(list, labels, selected) {
  return list.map((v) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(labels[v] || v)}</option>`).join('');
}

async function openAgentForm(id, teamId) {
  const newTeam = typeof teamId === 'string' ? teamId : TEAM_SEL; // 新成員預設的小組（小組卡的「＋ 把成員加進這組」）
  try { CFG = await api('/api/config'); } catch (e) { toast(e.message); return; }
  try { ROLES = (await api('/api/roles')).roles || []; } catch { ROLES = []; }
  let LN = null; try { LN = await api('/api/line'); } catch {} // 💚 LINE：這位成員負責一對一／群組嗎
  const editing = id ? CFG.agents.find((x) => x.id === id) : null;
  if (id && !editing) { toast('找不到這位成員'); return; }
  const a = editing || { name: '', avatar: '🤖', role: '', engine: 'claude', model: DEFAULT_MODEL.claude, effort: 'high',
    permissionMode: 'auto', sandbox: 'workspace-write', cwd: teamCwd(newTeam) || './workspace', persona: '' };
  const others = CFG.agents.filter((x) => x.id !== id);
  const unrestricted = !Array.isArray(a.canHandoffTo);
  const live = agentOf(id);

  const MODULES = memberModules();
  const LLM_INFO = CFG.localLlm || {}, LLM_DEF = LLM_INFO.defaults || { baseUrl: 'http://127.0.0.1:8080/v1', temperature: 0.8, top_p: 0.9, repeat_penalty: 1.1, max_tokens: 300, contextLimit: 8192, timeoutSec: 300, refsTokens: 1500 };
  const LLM = { ...LLM_DEF, ...(a.llm || {}) };
  openModal(`
    <h2>${editing ? '⚙️ 編輯成員' : '＋ 新增成員'}</h2>
    <p class="lead">${editing ? '模型、強度、權限下一句就生效；名稱、職責、人設要「開新對話」才會生效。' : '新成員會出現在左邊。其他成員要開新對話後，才會知道有這位新同事。'}</p>
    <div class="fgrid">
      <div class="field full">
        <label>快速套用職務範本</label>
        <div class="tpl">${ROLES.map((t, i) => t.kind === 'team' ? `<button type="button" data-tpl="${i}" title="${esc(t.file)}">${esc(t.button)}</button>` : '').join('')}</div>
      </div>
      <div class="field">
        <label>頭像與名稱</label>
        <div class="namerow"><button type="button" class="av-pick" id="f_avbtn" title="選擇頭像"></button><input id="f_name" value="${esc(a.name)}" placeholder="例如：小安" maxlength="30"></div>
        <input type="hidden" id="f_avatar" value="${esc(a.avatar || '🤖')}">
        <span class="help">點頭像可以更換；同事會用「@名稱」呼叫，不能有空白</span>
      </div>
      <div class="av-panel" id="f_avpanel">
        ${AVATAR_SETS.map(([title, list]) => `<h4>${title}</h4><div class="av-grid">${[...list.matchAll(/\S+/g)].map((m) => `<button type="button" data-av="${m[0]}">${m[0]}</button>`).join('')}</div>`).join('')}
        <div class="av-tools">
          <button type="button" id="f_avupload">📁 上傳圖片</button>
          <input type="file" id="f_avfile" accept="image/*" style="display:none">
          <div class="av-drop" id="f_avdrop">在這裡按 Ctrl+V 貼上圖片，或把圖片拖進來</div>
          <input type="text" id="f_avtext" placeholder="輸入 emoji" maxlength="16" title="也可以自己輸入或貼上 emoji，按 Enter">
        </div>
      </div>
      <div class="field">
        <label>職責（簡短）</label>
        <input id="f_role" value="${esc(a.role || '')}" placeholder="例如：QA · 測試與驗證" maxlength="60">
        <span class="help">會告訴其他成員這位負責什麼</span>
      </div>
      <div class="field">
        <label>引擎</label>
        <select id="f_engine">${opts(['claude', 'codex', 'agy', 'openai'], ENGINE_LABEL, a.engine)}</select>
      </div>
      <div class="field">
        <label>模型</label>
        <select id="f_model_sel"></select>
        <input id="f_model" value="${esc(a.model || '')}" placeholder="輸入模型代號，例如 gpt-6.2-sol" style="display:none">
        <span class="help" id="f_model_help">「預設」= 該 CLI 目前設定的預設模型</span>
      </div>
      <div class="field nollm">
        <label>推理強度</label>
        <select id="f_effort">${opts(CFG.options.efforts, EFFORT_LABEL, a.effort || '')}</select>
        <span class="help">越高越聰明，也越慢、越耗額度</span>
      </div>
      <div class="field nollm">
        <label>權限</label>
        <select id="f_perm"></select>
        <span class="help" id="f_permNote" style="color:var(--err)"></span>
      </div>
      <div class="field full llm-only" style="display:none">
        <label>🖥 本地 LLM 伺服器</label>
        <div class="sk-row"><input id="f_llm_url" value="${esc(LLM.baseUrl)}" placeholder="${esc(LLM_DEF.baseUrl)}" style="flex:1;min-width:220px"><button type="button" id="f_llm_test">🔌 測試連線</button></div>
        <div class="help" id="f_llm_res"></div>
        <div class="llm-grid">
          <label>溫度 temperature<input id="f_llm_temperature" type="number" step="0.05" min="0" max="2" value="${esc(String(LLM.temperature))}"></label>
          <label>top_p<input id="f_llm_top_p" type="number" step="0.05" min="0" max="1" value="${esc(String(LLM.top_p))}"></label>
          <label>重複懲罰 repeat_penalty<input id="f_llm_repeat_penalty" type="number" step="0.05" min="0.5" max="2" value="${esc(String(LLM.repeat_penalty))}"></label>
          <label>回覆長度上限 max_tokens<input id="f_llm_max_tokens" type="number" step="50" min="16" max="8192" value="${esc(String(LLM.max_tokens))}"></label>
          <label>context 上限（token）<input id="f_llm_contextLimit" type="number" step="1024" min="1024" value="${esc(String(LLM.contextLimit))}"></label>
          <label>附加資料上限（token）<input id="f_llm_refsTokens" type="number" step="100" min="0" value="${esc(String(LLM.refsTokens))}" title="文件資料夾、資料表的段落最多佔多少；放不下就少附幾段，最近 3 輪對話一定留著"></label>
          <label>逾時（秒，沒有新輸出就停）<input id="f_llm_timeoutSec" type="number" step="30" min="10" max="3600" value="${esc(String(LLM.timeoutSec))}"></label>
        </div>
        <span class="help">只做文字對話：不讀寫檔、不執行指令，也不收任何動作行（排程、待辦、Skill…）。不自己轉交：同事派給它的事，回覆一律交還給那位同事。<br>
        每一輪附上人設、命中的文件資料夾／資料表段落（不超過「附加資料上限」，0＝不附）和最近的對話，超過 context 上限就先少附資料、再從最舊的對話開始裁（context 上限請跟 llama-server 的 <code>-c</code> 一樣）。同一台伺服器一次只送一個請求，其他的排隊。<br>
        位址只能是這台電腦（127.0.0.1／localhost）${(LLM_INFO.hosts || []).length > 3 ? '，或 local-settings.txt 的 LOCAL_LLM_HOSTS：' + esc(LLM_INFO.hosts.slice(3).join('、')) : '；區網的位址要先寫進 local-settings.txt 的 <code>LOCAL_LLM_HOSTS</code>'}。llama-server 有設 <code>--api-key</code> 的話，把同一個值寫進 <code>LOCAL_LLM_KEY</code>${LLM_INFO.hasKey ? '（已設定）' : ''}。</span>
      </div>
      <div class="field full agy-only" style="display:none">
        <span class="help">🔑 第一次使用前，要在這台電腦的 PowerShell 輸入 <code>agy</code>，用 Google 帳號登入一次。想看有哪些模型：<code>agy models</code>。<br>
        🔍 要「不同模型互相檢查」，模型請選 gemini 開頭的（agy 也能跑 Claude／GPT，但那就不是不同家了）。<br>
        ⚠️ 免費方案的資料可能被 Google 人工審閱，並有每週用量上限。<br>
        🛡 「read」成員每一輪結束後，系統會檢查資料夾有沒有檔案被改；有的話會自動暫停這位成員並通知你。</span>
      </div>
      <div class="field full">
        <label class="opt"><input type="checkbox" id="f_standalone" ${a.standalone ? 'checked' : ''}> 🧍 獨立成員（不進工作流程）</label>
        <span class="help">訊息直接交給它處理、直接回覆：不建立任務、不交接、不需要核准，也不會被其他成員 @ 轉交。適合記帳員這種常駐助手。</span>
        <div class="tpl nollm" style="margin-top:6px">${ROLES.map((t, i) => t.kind === 'team' ? '' : `<button type="button" data-tpl="${i}" title="${esc(t.file)}">${esc(t.button)}</button>`).join('')}</div>
        <span class="help nollm">範本來自 <code>templates/roles</code> 的 .md 檔；想自訂就把 .md 複製到 <code>data/roles</code> 再修改（同檔名會取代內建的，更新程式也不會被蓋掉）。</span>
      </div>
      <div class="field full">
        <label>📡 通訊管道</label>
        <div class="help" id="f_chsum">${esc(channelSummary(a, LN))}</div>
        ${editing ? '<div class="sk-row" style="margin-top:4px"><button type="button" id="f_ch_open">📡 設定這位成員的 Telegram／LINE</button><span class="help">在新的小視窗設定，這裡還沒存的內容不會不見。所有成員的管道在左下「📡 通訊管道」一起看。</span></div>' : '<span class="help">新增成員後，再到「📡 通訊管道」設定 Telegram、LINE。</span>'}
        <input type="hidden" id="f_tgprefix" value="${esc((a.telegram || {}).prefix || '')}">
      </div>
      <div class="field full nollm">
        <label>工作資料夾</label>
        <input id="f_cwd" value="${esc(a.cwd || teamCwd(a.team || newTeam) || './workspace')}" placeholder="./workspace 或 C:/Users/你/專案">
        <span class="help">同一小組的成員用同一個資料夾才能交接檔案（預設是小組的資料夾）；不同小組請分開。換資料夾後會開新的對話</span>
        ${editing && CFG.safeRoot && inAppDir(a.cwd || './workspace') ? `<div class="sk-row" style="margin-top:6px"><button type="button" id="f_movesafe">📦 一鍵搬到安全資料夾</button><span class="help">搬到 <code>${esc(CFG.safeRoot)}</code> 底下（程式資料夾外面，不跟存密鑰的設定檔放一起；會對外的成員建議搬）。原本的檔案會複製過去，舊資料夾保留。</span></div>` : ''}
      </div>
      <div class="field full">
        <label>額外可以存取的資料夾</label>
        <span class="help llm-only" style="display:none">🖥 本地 LLM 自己讀不到檔案：這裡的資料夾只讓系統讀「文件資料夾」，一律唯讀。</span>
        <div id="f_dirs"></div>
        <div><button type="button" id="f_adddir">＋ 新增資料夾</button></div>
        <span class="help nollm">填完整路徑，例如 C:\\EM_reports_copy\\EM_DATA（在檔案總管對資料夾按右鍵「複製為路徑」再貼上）。
          「唯讀」對 Codex 是沙箱強制擋下寫入；對 Claude 是明確規則要求不可修改。重要的原始資料建議只給唯讀，或先複製一份再給可讀寫。</span>
      </div>
      <div class="field full team-only">
        <label>小組</label>
        <select id="f_team">${(CFG.teams || []).map((tm) => `<option value="${esc(tm.id)}" ${tm.id === (a.team || newTeam) ? 'selected' : ''}>${esc((tm.icon || '') + ' ' + tm.name)}</option>`).join('')}</select>
        <span class="help">成員只和同一小組的人交接、輪流；不同小組的任務可以同時進行</span>
      </div>
      <div class="field full team-only nollm">
        <label class="opt"><input type="checkbox" id="f_turns" ${a.takeTurns ? 'checked' : ''}> 🔁 和團隊輪流工作</label>
        <span class="help">勾選的成員之間，同一時間只有一位在動手，其他的排隊（適合 PM / Coder / QA 這種會改同一批檔案的團隊）。不勾就不受限制，隨時都能和任何人同時工作。</span>
      </div>
      <div class="field full team-only nollm">
        <label class="opt"><input type="checkbox" id="f_urgent" ${(a.canInterrupt !== undefined ? a.canInterrupt : /\bPM\b|專案經理/i.test(a.role || '')) ? 'checked' : ''}> ⚡ 可以緊急插話同事</label>
        <span class="help">派工訊息寫「【緊急】」時，會立刻中斷正在工作的同事，先處理這件事，再回頭做原本的工作。預設只有角色寫了 PM 的成員有；同一位同事冷卻時間內只能被插話一次（在「⚙️ 工作流程」設定）。</span>
      </div>
      <div class="field full team-only nollm">
        <label>可以把工作交給誰</label>
        <label class="opt"><input type="checkbox" id="f_unres" ${unrestricted ? 'checked' : ''}> 不限制（可以交給所有同事）</label>
        <div class="checks ${unrestricted ? 'disabled' : ''}" id="f_handoff">
          ${others.length ? others.map((o) => `<label><input type="checkbox" value="${esc(o.id)}" ${!unrestricted && a.canHandoffTo.includes(o.id) ? 'checked' : ''}> ${esc(label(o))}</label>`).join('') : '<span class="help">目前沒有其他成員</span>'}
        </div>
      </div>
      <div class="field full">
        <label>人設與工作說明</label>
        ${editing ? (a.configMd ? `<div class="help" style="margin:0 0 6px">📄 這位成員的<b>人設、職責、唯讀資料表、勾選項目</b>以設定檔 <code>data/agents/${esc(a.configMd)}</code> 為準：用記事本（或請維修工程師）改完存檔，幾秒內生效；在這裡按儲存也會寫回那份檔案，舊版自動備份在 <code>data/agents/.backup</code>。 <button type="button" id="f_md_off">不再使用設定檔</button></div>`
          : `<div class="help" style="margin:0 0 6px"><button type="button" id="f_md_on">📄 把行為設定集中到一份 .md</button> 人設、職責、唯讀資料表、勾選項目改用一份文字檔管理（記事本就能改，存檔幾秒內生效，不用更新 Agent Chat）。</div>`) : ''}
        <textarea id="f_persona" rows="7" placeholder="例如：你叫小安，是 QA。依 PLAN.md 的驗收標準實際測試，不通過就退回工程師……">${esc(a.persona || '')}</textarea>
      </div>
      <div class="field full">
        <label>🧩 模組（需要才加，沒加的不會出現）</label>
        <span class="help llm-only" style="display:none">🖥 本地 LLM 只能加「系統先準備好資料」的模組：文件資料夾／資料表、角色設定檔、每則開新對話。需要它寫動作行的模組（待辦、工具、維運、Skill 審查）不開放。</span>
        <div id="f_mods">
          ${MODULES.map((m) => `<div class="modcard" data-mod="${m.k}"><div class="modhead"><b class="modname">${m.icon} ${esc(m.name)}</b>${m.bot ? '<span class="modtag">' + esc(m.bot) + '</span>' : ''}<span class="spacer"></span><button type="button" data-modrm="${m.k}" title="從這位成員移除">✕ 移除</button></div><span class="help moddesc">${m.desc}</span></div>`).join('')}
          <span class="help" id="f_mods_empty">（目前沒有加入任何模組，這位成員就是一般對話）</span>
        </div>
        <div id="f_modbody_maint">
          <div class="tpl" id="f_maint">${others.length ? others.map((o) => `<label class="opt" style="margin-right:10px"><input type="checkbox" value="${esc(o.id)}" ${(a.maintains || []).includes(o.id) ? 'checked' : ''}> ${esc(o.name)}</label>`).join('') : '<span class="help">（還沒有其他成員）</span>'}</div>
        </div>
        <div id="f_modbody_after">
            <div class="sk-row"><input id="f_at_cmd" value="${esc((a.afterTurn || {}).command || '')}" placeholder="指令（工作資料夾裡的相對路徑），例如 ledger/ledger.cmd" style="flex:2;min-width:200px">
              <input id="f_at_args" value="${esc(((a.afterTurn || {}).args || []).join(' '))}" placeholder="參數，例如 sync" style="flex:1;min-width:100px"></div>
            <div class="sk-row" style="margin-top:6px"><input id="f_at_if" value="${esc((a.afterTurn || {}).ifChanged || '')}" placeholder="只有這個檔案有變動才執行（選填），例如 ledger/data/ledger.db" style="flex:2;min-width:200px">
              <input id="f_at_to" type="number" min="5" max="600" value="${esc(String((a.afterTurn || {}).timeoutSec || 60))}" title="逾時秒數" style="width:80px"><span class="help">秒</span></div>
            <input id="f_at_pin" value="${esc(((a.afterTurn || {}).pin || []).join(', '))}" placeholder="🔒 鎖定範圍（選填，預設＝指令所在資料夾的程式檔）" style="margin-top:6px">
            ${a.afterTurn ? `<div class="sk-row" style="margin-top:6px"><span class="help" id="f_at_status">讀取狀態中…</span><button type="button" id="f_at_approve">🔒 重新核准</button><button type="button" id="f_at_run">▶️ 現在執行一次</button></div>` : ''}
            <span class="help">成員每一輪結束後，由 Agent Chat 在<b>沙箱外</b>執行這個指令（例如沙箱不能連網時，用來把資料同步到雲端）。指令與參數只能在這裡設定，模型的輸出不會變成指令；結果記在稽核紀錄，不會傳回給成員、也不會傳到 Telegram／LINE。<br>🔒 <b>鎖定檔案</b>：儲存時記下指令與同資料夾程式檔的指紋；之後只要有任何一個被改過（例如成員改了程式），就<b>不會執行</b>，等你確認後按「重新核准」。.venv、data、backups 這些資料夾不在鎖定範圍內。</span>
        </div>
        <div id="f_modbody_data">
            <label style="margin-top:4px;display:block">📊 這位成員的資料表</label>
            <div id="f_srclist" class="tpl"></div>
            <div class="sk-row"><button type="button" id="f_src_add">＋ 新增資料表</button><span class="help">別人的 Google 試算表或雲端硬碟上的 Excel 檔，只讀不改。<b>只屬於這位成員</b>：怎麼讀、怎麼判斷都寫在表格自己的設定裡，只在問題符合「附上時機」時附給它。</span></div>
            <label style="margin-top:10px;display:block">📚 這位成員的文件資料夾</label>
            <div id="f_doclist" class="tpl"></div>
            <div class="sk-row"><button type="button" id="f_doc_add">＋ 新增文件資料夾</button><span class="help">Agent Chat 用你的帳號唯讀讀資料夾裡的文件，依問題附相關段落給它。資料夾要先加在上面的「額外可以存取的資料夾」（唯讀即可）。</span></div>
            <label class="nollm" style="margin-top:10px;display:block">🧩 這位成員的工具</label>
            <div id="f_toollist" class="tpl nollm"></div>
            <div class="sk-row nollm"><button type="button" id="f_tool_add">＋ 新增工具</button><span class="help">讓它申請執行本機工具（例如影片轉逐字稿），你核准後在背景跑、跑完通知它；適合一輪對話等不了的長時間工作。</span></div>
        </div>
        <div id="f_modbody_pfile"><input id="f_pfile" value="${esc(a.personaFile || '')}" placeholder="相對於工作資料夾，例如 ledger/agent/記帳員.md"><span class="help llm-only" style="display:none">🖥 本地 LLM 沒有工作資料夾：請填完整路徑，例如 C:\\Users\\你\\bahamut\\角色\\艾琳.md（資料夾要在允許清單裡）。檔案太長會擠掉對話，建議 2,000 字以內。</span></div>
        <div id="f_modbody_env"><textarea id="f_env" rows="2" placeholder="名稱=值，一行一個，例如：LEDGER_SHEET_ID=1hPF…">${esc(Object.entries(a.env || {}).map(([k, v]) => k + '=' + v).join('\n'))}</textarea></div>
        <div style="display:none">${MODULES.map((m) => `<input type="checkbox" id="${m.input}" ${m.on(a) ? 'checked' : ''}>`).join('')}</div>
        <div class="sk-row" style="margin-top:6px"><select id="f_mod_pick"></select><span class="help">專用模組（例如部門助理的「待辦清單」）不在這個選單，由職務範本或成員的 .md 設定檔開啟。</span></div>
      </div>
      <details class="field full fsec cl-only"><summary>🟠 Claude 專屬設定（工具限制、rtk 壓縮）<span class="help">${(a.tools || (a.allowedTools || []).length || (a.disallowedTools || []).length || a.rtk) ? '已設定' : '沒設定＝不限制'}</span></summary>
            <input id="f_tools" value="${esc(a.tools || '')}" placeholder="只開放這些工具，例如 Bash,Read（留空 = 不限制）">
            <textarea id="f_allow" rows="2" placeholder="允許的規則，一行一個，例如：&#10;Bash(ledger/ledger.cmd *)" style="margin-top:6px">${esc((a.allowedTools || []).join('\n'))}</textarea>
            <textarea id="f_deny" rows="2" placeholder="禁止的規則，一行一個，例如：&#10;Bash(rm *)" style="margin-top:6px">${esc((a.disallowedTools || []).join('\n'))}</textarea>
            <span class="help">搭配權限「default」：不在允許清單的指令會直接被拒絕。這是 Claude Code 本身強制的，不是只靠提示詞。</span>
        <div class="claude-only" style="margin-top:8px">
            <label class="opt" style="margin-top:8px"><input type="checkbox" id="f_rtk" ${a.rtk ? 'checked' : ''}> 🗜 壓縮指令輸出（rtk，只限 Claude 成員）</label>
            <span class="help" id="f_rtkhelp">成員在 Bash 執行的 git、測試、建置等指令，輸出會先經過 rtk 精簡再交給它，省 token、對話也不會被長長的紀錄撐大。要先在這台電腦裝 rtk（PowerShell：<code>winget install rtk-ai.rtk</code>）。只影響勾選的成員，不會改你自己的 Claude Code 設定；rtk 不能替成員核准指令，權限照原本的設定。獨立成員和有「限制工具」的成員不會使用。</span>
        </div>
      </details>
    </div>
    <div class="modal-actions">
      ${editing ? `<button class="danger" id="f_delete">刪除成員</button>` : ''}
      ${editing ? `<label class="opt"><input type="checkbox" id="f_reset"> 儲存後開新對話</label>` : ''}
      <span class="spacer"></span>
      <button id="f_cancel">取消</button>
      <button class="primary" id="f_save">${editing ? '儲存' : '新增'}</button>
    </div>`);

  // ---- 頭像選擇 ----
  const avBtn = $('f_avbtn'), avPanel = $('f_avpanel');
  function setAvatar(v) { $('f_avatar').value = v; avBtn.innerHTML = avatarHTML(v); }
  setAvatar(a.avatar || '🤖');
  avBtn.onclick = () => avPanel.classList.toggle('open');
  avPanel.querySelectorAll('[data-av]').forEach((b) => (b.onclick = () => { setAvatar(b.dataset.av); avPanel.classList.remove('open'); }));
  $('f_avtext').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.target.value.trim()) { e.preventDefault(); setAvatar(e.target.value.trim()); avPanel.classList.remove('open'); }
  });
  async function useImage(file) {
    if (!file || !/^image\//.test(file.type)) { toast('請選擇圖片檔'); return; }
    try {
      const dataUrl = await squareAvatar(file);
      const r = await api('/api/avatar', { method: 'POST', body: JSON.stringify({ dataUrl }) });
      setAvatar(r.avatar); avPanel.classList.remove('open'); toast('✅ 頭像已更新，記得按儲存');
    } catch (e) { toast('圖片處理失敗：' + e.message); }
  }
  $('f_avupload').onclick = () => $('f_avfile').click();
  $('f_avfile').onchange = (e) => useImage(e.target.files[0]);
  const drop = $('f_avdrop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); useImage(e.dataTransfer.files[0]); });
  // 表單開著時，任何地方按 Ctrl+V 貼上圖片都會當成頭像
  $('modal').onpaste = (e) => {
    const item = [...(e.clipboardData || {}).items || []].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); useImage(item.getAsFile()); }
  };

  // ---- 額外資料夾 ----
  const dirs = (a.extraDirs || []).map((d) => ({ ...d }));
  function renderDirs() {
    $('f_dirs').innerHTML = dirs.map((d, i) => `<div class="dirrow">
        <input data-dir="${i}" value="${esc(d.path)}" placeholder="C:\\資料夾\\完整路徑">
        <select data-dmode="${i}" ${$('f_engine').value === 'openai' ? 'disabled title="本地 LLM 一律唯讀"' : ''}><option value="rw" ${d.mode !== 'ro' ? 'selected' : ''}>可讀寫</option><option value="ro" ${d.mode === 'ro' ? 'selected' : ''}>唯讀</option></select>
        <button type="button" data-drm="${i}" title="移除">✕</button></div>`).join('') || '<span class="help">目前只能存取工作資料夾。</span>';
    $('f_dirs').querySelectorAll('[data-dir]').forEach((x) => (x.oninput = () => { dirs[+x.dataset.dir].path = x.value.trim().replace(/^"|"$/g, ''); }));
    $('f_dirs').querySelectorAll('[data-dmode]').forEach((x) => (x.onchange = () => { dirs[+x.dataset.dmode].mode = x.value; }));
    $('f_dirs').querySelectorAll('[data-drm]').forEach((x) => (x.onclick = () => { dirs.splice(+x.dataset.drm, 1); renderDirs(); }));
  }
  renderDirs();
  $('f_adddir').onclick = () => { dirs.push({ path: '', mode: 'ro' }); renderDirs(); const ins = $('f_dirs').querySelectorAll('[data-dir]'); ins[ins.length - 1].focus(); };

  const engineSel = $('f_engine');
  const modelSel = $('f_model_sel'), modelInput = $('f_model');
  function syncModel() {
    const custom = modelSel.value === CUSTOM;
    modelInput.style.display = custom ? '' : 'none';
    if (!custom) modelInput.value = modelSel.value;
  }
  function buildModels(value) {
    const list = MODELS[engineSel.value];
    const known = value === '' || list.some(([v]) => v === value);
    modelSel.innerHTML = '<option value="">預設</option>' +
      list.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('') +
      `<option value="${CUSTOM}">自訂…</option>`;
    modelSel.value = known ? value : CUSTOM;
    modelInput.value = value;
    syncModel();
  }
  modelSel.onchange = () => { syncModel(); if (modelSel.value === CUSTOM) { modelInput.value = ''; modelInput.focus(); } };
  function syncEngine(changed) {
    const eng = engineSel.value;
    if (!changed) buildModels(a.model || '');
    else {
      // 換引擎時，原本的模型一定不適用，改成新引擎的預設（原本選「預設」就維持預設）
      buildModels(modelSel.value === '' ? '' : DEFAULT_MODEL[eng]);
    }
    $('f_perm').innerHTML = eng === 'claude'
      ? opts(CFG.options.permissionModes, PERM_LABEL, a.permissionMode || 'auto')
      : eng === 'agy' ? opts(CFG.options.agyAccess || ['read', 'write'], AGY_LABEL, a.agyAccess || 'read')
      : opts(CFG.options.sandboxes, SANDBOX_LABEL, a.sandbox || 'workspace-write');
    document.querySelectorAll('.agy-only').forEach((x) => (x.style.display = eng === 'agy' ? '' : 'none'));
    document.querySelectorAll('.llm-only').forEach((x) => (x.style.display = eng === 'openai' ? '' : 'none'));
    $('f_model_help').textContent = eng === 'openai' ? '按「🔌 測試連線」會從伺服器帶入模型名稱；llama-server 不檢查名稱，留「預設」也可以' : '「預設」= 該 CLI 目前設定的預設模型';
    syncPermNote();
  }
  // agy 可寫：提醒它會執行指令；工作資料夾在 Agent Chat 程式資料夾裡面時特別警告
  function syncPermNote() {
    const el = $('f_permNote'); if (!el) return;
    if (engineSel.value !== 'agy' || $('f_perm').value !== 'write') { el.textContent = ''; return; }
    const cwd = ($('f_cwd') ? $('f_cwd').value : '').trim() || './workspace', root = String(CFG.appRoot || '');
    const norm = (s) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const inside = !/^([a-zA-Z]:)?[\\/]/.test(cwd) ? !/^\.\.([\\/]|$)/.test(cwd) : !!root && (norm(cwd) === norm(root) || norm(cwd).startsWith(norm(root) + '/'));
    el.textContent = '⚠️ write 等級會真的執行指令，能不能限制在工作資料夾內還沒確認。' +
      (inside ? '目前的工作資料夾在 Agent Chat 程式資料夾裡面，它可能動到 Agent Chat 本身；建議把工作資料夾改到 Agent Chat 外面，或先用 read。' : '');
  }
  $('f_perm').onchange = syncPermNote;
  $('f_cwd').addEventListener('input', syncPermNote);
  syncEngine(false);
  const syncKind = () => {
    const sa = $('f_standalone').checked, cl = engineSel.value === 'claude', llm = engineSel.value === 'openai';
    document.querySelectorAll('.sa-only').forEach((x) => (x.style.display = sa ? '' : 'none'));
    document.querySelectorAll('.team-only').forEach((x) => (x.style.display = sa ? 'none' : ''));
    document.querySelectorAll('.nollm').forEach((x) => { if (llm) x.style.display = 'none'; else if (!x.classList.contains('team-only')) x.style.display = ''; }); // 🖥 本地 LLM 用不到的選項
    document.querySelectorAll('.cl-only').forEach((x) => (x.style.display = cl ? '' : 'none'));
    document.querySelectorAll('.claude-only').forEach((x) => (x.style.display = cl && !sa ? '' : 'none'));
  };
  // 🧩 模組：只顯示已加入的；「加入模組」選單只列通用、適用這位成員的
  const modOk = (m) => engineSel.value === 'openai' ? ['data', 'pfile', 'fresh'].includes(m.k) : !m.standalone || $('f_standalone').checked; // 🖥 本地 LLM：只開放系統先準備好資料的模組
  document.querySelectorAll('[id^="f_modbody_"]').forEach((b) => { const card = document.querySelector('.modcard[data-mod="' + b.id.slice(10) + '"]'); if (card) card.appendChild(b); else b.remove(); });
  const LLM_FRESH = { llmName: '每則訊息開新對話', llmDesc: '只帶最近 3 輪（6 則）對話，不會越聊越長；適合一問一答的角色。' };
  const mName = (m) => { const x = m.k === 'fresh' ? LLM_FRESH : m; return engineSel.value === 'openai' && x.llmName ? x.llmName : m.name; };
  function renderMods() {
    let n = 0;
    MODULES.forEach((m) => { const card = document.querySelector('.modcard[data-mod="' + m.k + '"]'), x = m.k === 'fresh' ? LLM_FRESH : m, llm = engineSel.value === 'openai' && x.llmName;
      card.querySelector('.modname').textContent = m.icon + ' ' + (llm ? x.llmName : m.name); card.querySelector('.moddesc').innerHTML = llm ? x.llmDesc : m.desc; });
    MODULES.forEach((m) => { const on = $(m.input).checked && modOk(m); if (on) n++;
      document.querySelector('.modcard[data-mod="' + m.k + '"]').style.display = on ? '' : 'none'; });
    $('f_mods_empty').style.display = n ? 'none' : '';
    const can = MODULES.filter((m) => !m.bot && !$(m.input).checked && modOk(m));
    $('f_mod_pick').innerHTML = '<option value="">＋ 加入模組…</option>' + can.map((m) => `<option value="${m.k}">${m.icon} ${esc(mName(m))}</option>`).join('');
    $('f_mod_pick').style.display = can.length ? '' : 'none';
  }
  $('f_mod_pick').onchange = (e) => { const m = MODULES.find((x) => x.k === e.target.value); if (!m) return; $(m.input).checked = true; renderMods(); };
  document.querySelectorAll('[data-modrm]').forEach((b) => (b.onclick = () => {
    const m = MODULES.find((x) => x.k === b.dataset.modrm);
    if (m.k === 'data' && Object.entries(dataCnt).some(([k, n]) => n > 0 && !(k === 'tool' && engineSel.value === 'openai'))) { toast('這位成員還有資料表／文件資料夾／工具，先在卡片裡刪掉再移除'); return; }
    if (m.bot && !confirm('「' + m.name + '」是' + m.bot + '的模組，移除後只能用職務範本或 .md 設定檔再開啟。確定移除？')) return;
    $(m.input).checked = false; renderMods();
  }));
  renderMods();
  syncKind();
  $('f_standalone').onchange = () => { syncKind(); renderMods(); };
  engineSel.onchange = () => { syncEngine(true); syncKind(); renderMods(); if (engineSel.value === 'openai') dirs.forEach((d) => (d.mode = 'ro')); renderDirs(); };
  // 🖥 測試連線：/health＋/v1/models；有模型名稱就放進模型選單
  $('f_llm_test').onclick = async () => {
    const btn = $('f_llm_test'), out = $('f_llm_res');
    btn.disabled = true; out.style.color = ''; out.textContent = '連線中…';
    try {
      const r = await api('/api/local-llm/test', { method: 'POST', body: JSON.stringify({ baseUrl: $('f_llm_url').value }) });
      if (r.models && r.models.length) { MODELS.openai = r.models.map((m) => [m, m]); buildModels($('f_model').value || r.models[0]); } // 還沒填模型就用伺服器回報的
      out.style.color = r.ok ? 'var(--ok, #16a34a)' : 'var(--err)';
      out.textContent = r.ok ? '✅ 連上了（' + (r.health || 'ok') + '）' + (r.models && r.models.length ? '｜模型：' + r.models.join('、') : '') + (r.queue && r.queue.busy ? '｜正在回覆別人，另有 ' + r.queue.waiting + ' 個排隊' : '') : (r.error || '❌ 連不上');
    } catch (e) { out.style.color = 'var(--err)'; out.textContent = '❌ ' + e.message; }
    btn.disabled = false;
  };
  // 換小組時，工作資料夾還是預設值（空白、./workspace 或原本小組的資料夾）就跟著換成新小組的資料夾
  let prevTeam = $('f_team').value;
  $('f_team').onchange = () => {
    const cur = $('f_cwd').value.trim(), next = teamCwd($('f_team').value) || './workspace';
    if (!cur || cur === './workspace' || (teamCwd(prevTeam) && cur === teamCwd(prevTeam))) $('f_cwd').value = next;
    prevTeam = $('f_team').value;
  };
  $('f_unres').onchange = (e) => $('f_handoff').classList.toggle('disabled', e.target.checked);
  if (editing) ['f_name', 'f_role', 'f_persona', 'f_engine'].forEach((fid) =>
    $(fid).addEventListener('change', () => { $('f_reset').checked = true; }));
  // 🎭 套用角色範本（.md）：team＝只填職責與人設；member＝連引擎、權限、資料夾、功能一起設好
  document.querySelectorAll('[data-tpl]').forEach((b) => (b.onclick = () => {
    const t = ROLES[Number(b.dataset.tpl)]; if (!t) return;
    if (t.kind === 'team' && $('f_persona').value.trim() && !confirm('要用範本取代目前的人設嗎？')) return;
    if (t.name && !$('f_name').value.trim()) $('f_name').value = t.name;
    const name = $('f_name').value.trim() || '（名稱）';
    if (t.avatar) setAvatar(t.avatar);
    if (t.role) $('f_role').value = t.role;
    if (t.persona) $('f_persona').value = t.persona.replace(/\{name\}/g, name);
    if (t.kind !== 'team') {
      if (t.standalone !== undefined) $('f_standalone').checked = !!t.standalone;
      if (t.engine && t.engine in DEFAULT_MODEL) { engineSel.value = t.engine; syncEngine(true); buildModels(t.model || DEFAULT_MODEL[t.engine]); }
      if (t.perm) $('f_perm').value = t.perm;
      if (t.cwd) $('f_cwd').value = t.cwd;
      $('f_pfile').value = t.personaFile || ''; $('f_tools').value = t.tools || ''; $('f_allow').value = t.allow || ''; $('f_tgprefix').value = t.tgPrefix || '';
      if (t.env && !$('f_env').value.trim()) $('f_env').value = t.env;
      MODULES.filter((m) => m.server).forEach((m) => { $(m.input).checked = (t.modules || []).includes(m.k); });
      $('f_mod_pfile').checked = !!t.personaFile; if (t.env) $('f_mod_env').checked = true;
      if (t.afterTurn) { const [c0, ...rest] = String(t.afterTurn).trim().split(/\s+/); $('f_at_cmd').value = c0; $('f_at_args').value = rest.join(' '); $('f_at_if').value = t.afterTurnIfChanged || ''; $('f_mod_after').checked = true; }
      syncKind(); renderMods(); syncPermNote();
    }
    if (editing) $('f_reset').checked = true;
    toast(t.toast || '已套用「' + t.button + '」');
  }));
  // 📊📚 這位成員自己的資料表、文件資料夾（屬於它，不會出現在別的成員的設定裡；存了就用、刪了就不用）
  const dataCnt = {};
  const setDataSum = (k, n) => { dataCnt[k] = n; if (n > 0 && !$('f_mod_data').checked) { $('f_mod_data').checked = true; renderMods(); } };
  const renderSrcList = async () => {
    if (!editing) { $('f_srclist').innerHTML = '<span class="help">先儲存成員，才能新增它的資料表。</span>'; return; }
    let R; try { R = await api('/api/sources?agent=' + encodeURIComponent(id)); } catch { R = { sources: [] }; }
    setDataSum('src', R.sources.length);
    RULE_EX = R.ruleExamples || {};
    $('f_srclist').innerHTML = R.sources.length ? R.sources.map((x) => `<div class="sk-row" style="margin:2px 0"><b>${esc(x.name)}</b><span class="help">${x.exists ? (x.ownRules ? '用人設裡自己的規則' : x.hasRules ? '有判讀規則' : '⚠️ 還沒有判讀規則') : '⚠️ 找不到設定檔'}</span><button type="button" data-srcedit="${esc(x.name)}">✏️ 編輯</button><button type="button" data-srcdel="${esc(x.name)}">刪除</button></div>`).join('') : '<span class="help">（還沒有）</span>';
    document.querySelectorAll('[data-srcedit]').forEach((b) => (b.onclick = () => openSourceForm(b.dataset.srcedit, { agentId: id, onSaved: renderSrcList })));
    document.querySelectorAll('[data-srcdel]').forEach((b) => (b.onclick = async () => {
      if (!confirm('刪除這位成員的資料表「' + b.dataset.srcdel + '」？（設定檔會備份，那份 Google 表本身不受影響）')) return;
      try { await api('/api/sources/' + encodeURIComponent(b.dataset.srcdel) + '?agent=' + encodeURIComponent(id), { method: 'DELETE' }); toast('已刪除'); } catch (e) { toast(e.message); }
      renderSrcList();
    }));
  };
  const renderDocList = async () => {
    if (!editing) { $('f_doclist').innerHTML = '<span class="help">先儲存成員，才能新增它的文件資料夾。</span>'; return; }
    let R; try { R = await api('/api/docs?agent=' + encodeURIComponent(id)); } catch { R = { docs: [] }; }
    setDataSum('doc', R.docs.length);
    const st = (s) => !s ? '' : s.error ? '❌ ' + esc(s.error) : s.scanning ? '⏳ 整理中' : s.at ? '已讀 ' + s.files + ' 個檔案' : '';
    $('f_doclist').innerHTML = R.docs.length ? R.docs.map((x) => `<div class="sk-row" style="margin:2px 0"><b>${esc(x.name)}</b><span class="help">${x.ownRules ? '用人設裡自己的規則' : x.hasRules ? '有使用規則' : '⚠️ 還沒有使用規則'}｜${st(x.status)}</span><button type="button" data-docedit="${esc(x.name)}">✏️ 編輯</button><button type="button" data-docdel="${esc(x.name)}">刪除</button></div>`).join('') : '<span class="help">（還沒有）</span>';
    document.querySelectorAll('[data-docedit]').forEach((b) => (b.onclick = () => openDocForm(b.dataset.docedit, { agentId: id, onSaved: renderDocList })));
    document.querySelectorAll('[data-docdel]').forEach((b) => (b.onclick = async () => {
      if (!confirm('刪除這位成員的文件資料夾「' + b.dataset.docdel + '」？（只刪 Agent Chat 的設定與索引，資料夾裡的檔案不受影響）')) return;
      try { await api('/api/docs/' + encodeURIComponent(b.dataset.docdel) + '?agent=' + encodeURIComponent(id), { method: 'DELETE' }); toast('已刪除'); } catch (e) { toast(e.message); }
      renderDocList();
    }));
  };
  const renderToolList = async () => {
    if (!editing) { $('f_toollist').innerHTML = '<span class="help">先儲存成員，才能新增它的工具。</span>'; return; }
    let R; try { R = await api('/api/agents/' + encodeURIComponent(id) + '/tools'); } catch { R = { tools: [] }; }
    setDataSum('tool', R.tools.length);
    $('f_toollist').innerHTML = R.tools.length ? R.tools.map((t) => `<div class="sk-row" style="margin:2px 0"><b>${esc(t.name)}</b><span class="help">${t.errors.length ? '⚠️ ' + esc(t.errors[0]) : '參數：' + esc(t.params.join('、') || '沒有') + (t.approve ? '｜每次核准' : '｜不用核准')}</span><button type="button" data-tooledit="${esc(t.name)}">✏️ 編輯</button><button type="button" data-tooldel="${esc(t.name)}">刪除</button></div>`).join('') : '<span class="help">（還沒有）</span>';
    document.querySelectorAll('[data-tooledit]').forEach((b) => (b.onclick = () => openToolForm(id, b.dataset.tooledit, { onSaved: renderToolList })));
    document.querySelectorAll('[data-tooldel]').forEach((b) => (b.onclick = async () => { if (!confirm('刪除工具「' + b.dataset.tooldel + '」？（定義會備份）')) return; try { await api('/api/agents/' + encodeURIComponent(id) + '/tools/' + encodeURIComponent(b.dataset.tooldel), { method: 'DELETE' }); } catch (e) { toast(e.message); } renderToolList(); }));
  };
  renderSrcList(); renderDocList(); renderToolList();
  $('f_tool_add').onclick = () => (editing ? openToolForm(id, null, { onSaved: renderToolList }) : toast('先儲存成員'));
  $('f_src_add').onclick = () => (editing ? openSourceForm(null, { agentId: id, onSaved: renderSrcList }) : toast('先儲存成員'));
  $('f_doc_add').onclick = () => (editing ? openDocForm(null, { agentId: id, onSaved: renderDocList }) : toast('先儲存成員'));
  if ($('f_md_on')) $('f_md_on').onclick = async () => { try { const r = await api('/api/agents/' + id + '/md', { method: 'POST', body: '{}' }); toast('📄 已建立 ' + r.file); openAgentForm(id); } catch (e) { toast(e.message); } };
  if ($('f_md_off')) $('f_md_off').onclick = async () => { if (!confirm('不再使用設定檔？（檔案會保留，之後只在網頁改）')) return; try { await api('/api/agents/' + id + '/md', { method: 'DELETE' }); toast('已停用設定檔'); openAgentForm(id); } catch (e) { toast(e.message); } };
  // ⚙️ 每輪結束後執行：狀態、重新核准、手動執行
  const atStatus = async () => { if (!$('f_at_status')) return; try { const s = await api('/api/agents/' + id + '/afterturn');
    $('f_at_status').textContent = (s.needsApproval ? '🔒 暫停中：鎖定的檔案被改過（' + s.changed.slice(0, 3).join('、') + '），確認後按「重新核准」' : '✅ 已核准 ' + (s.approvedAt ? fmtTime(s.approvedAt) : '')) +
      (s.lastAt ? '｜上次 ' + fmtTime(s.lastAt) + ' ' + (s.lastExit === 0 ? '成功' : '失敗（結束碼 ' + s.lastExit + '）') + (s.fails > 1 ? '，連續 ' + s.fails + ' 次' : '') : '｜還沒執行過') + (s.running ? '｜執行中…' : ''); } catch (e) { $('f_at_status').textContent = e.message; } };
  atStatus();
  if ($('f_at_approve')) $('f_at_approve').onclick = async () => { if (!confirm('確認鎖定的程式檔沒問題，用目前的內容重新核准？\n（如果不是你自己改的，請先查清楚是誰改的）')) return; try { const r = await api('/api/agents/' + id + '/afterturn/approve', { method: 'POST', body: '{}' }); toast('🔒 已重新核准（鎖定 ' + r.pinned + ' 個檔）'); atStatus(); } catch (e) { toast(e.message); } };
  if ($('f_at_run')) $('f_at_run').onclick = async () => { try { await api('/api/agents/' + id + '/afterturn/run', { method: 'POST', body: '{}' }); toast('▶️ 已開始執行'); setTimeout(atStatus, 1500); } catch (e) { toast(e.message); } };
  if ($('f_movesafe')) $('f_movesafe').onclick = async () => { if (await moveSafe(id)) openAgentForm(id); };
  $('f_cancel').onclick = closeModal;

  // 📡 通訊管道：在第二層視窗設定，存好更新這裡的摘要
  if ($('f_ch_open')) $('f_ch_open').onclick = () => openMemberChannels(id, { onSaved: async () => { try { const [C, L] = await Promise.all([api('/api/config'), api('/api/line')]); const x = C.agents.find((y) => y.id === id); if (x) $('f_chsum').textContent = channelSummary(x, L); } catch {} } });
  $('f_save').onclick = async () => {
    const body = {
      name: $('f_name').value, avatar: $('f_avatar').value, role: $('f_role').value, engine: engineSel.value,
      model: $('f_model').value, effort: $('f_effort').value, cwd: $('f_cwd').value, persona: $('f_persona').value,
      canHandoffTo: $('f_unres').checked ? null : [...document.querySelectorAll('#f_handoff input:checked')].map((x) => x.value),
      extraDirs: dirs.filter((d) => d.path),
      rtk: engineSel.value === 'claude' && !$('f_standalone').checked && $('f_rtk').checked,
      modules: MODULES.filter((m) => m.server && $(m.input).checked && (!m.standalone || $('f_standalone').checked)).map((m) => m.k),
      afterTurn: { command: $('f_mod_after').checked && $('f_standalone').checked ? $('f_at_cmd').value : '', args: $('f_at_args').value, ifChanged: $('f_at_if').value, timeoutSec: $('f_at_to').value, pin: $('f_at_pin').value },
      maintains: $('f_mod_maint').checked ? [...document.querySelectorAll('#f_maint input:checked')].map((x) => x.value) : [],
      takeTurns: $('f_turns').checked && !$('f_standalone').checked, canInterrupt: $('f_urgent').checked && !$('f_standalone').checked, team: $('f_team').value,
      standalone: $('f_standalone').checked, personaFile: $('f_mod_pfile').checked && $('f_standalone').checked ? $('f_pfile').value : '', env: $('f_mod_env').checked ? $('f_env').value : '',
      tools: $('f_tools').value, allowedTools: $('f_allow').value, disallowedTools: $('f_deny').value,
      // 通訊設定在「📡 通訊管道」改；成員設定只在新增時帶範本的前綴（編輯時不送＝沿用原本的）
      ...(editing ? {} : { telegram: { prefix: $('f_tgprefix').value, userIds: $('f_tgprefix').value && TG && TG.allowedIds && TG.allowedIds.length === 1 ? String(TG.allowedIds[0]) : '' } }),
    };
    if (engineSel.value === 'claude') body.permissionMode = $('f_perm').value; else if (engineSel.value === 'agy') body.agyAccess = $('f_perm').value; else if (engineSel.value === 'openai') {
      body.llm = { baseUrl: $('f_llm_url').value };
      for (const k of ['temperature', 'top_p', 'repeat_penalty', 'max_tokens', 'contextLimit', 'refsTokens', 'timeoutSec']) body.llm[k] = $('f_llm_' + k).value;
      body.effort = ''; body.extraDirs = body.extraDirs.map((d) => ({ ...d, mode: 'ro' })); body.maintains = []; body.afterTurn = { command: '' };
      body.modules = body.modules.filter((k) => k === 'fresh'); body.personaFile = $('f_mod_pfile').checked ? $('f_pfile').value : '';
    } else body.sandbox = $('f_perm').value;
    // 名稱若改了，人設裡的舊名字也一起換
    if (editing && editing.name && body.name.trim() && editing.name !== body.name.trim()) body.persona = body.persona.split(editing.name).join(body.name.trim());
    $('f_save').disabled = true;
    try {
      if (editing) {
        await api('/api/agents/' + id, { method: 'PUT', body: JSON.stringify(body) });
        if ($('f_reset').checked) {
          try { await api('/api/reset/' + id, { method: 'POST' }); }
          catch (e) { toast('已儲存，但' + (live && live.busy ? '成員工作中，' : '') + '沒辦法開新對話：' + e.message); }
        }
        closeModal(); toast('✅ 已儲存');
      } else {
        const r = await api('/api/agents', { method: 'POST', body: JSON.stringify(body) });
        closeModal(); await refreshAgents(); selectAgent(r.id);
        toast('✅ 已新增「' + body.name.trim() + '」。其他成員要開新對話才會認識它');
      }
    } catch (e) {
      $('f_save').disabled = false;
      if (e.data && e.data.needRoot && await askAllowRoot(e.data.needRoot)) { $('f_save').click(); return; } // 加進白名單後自動再存一次
      toast(e.message);
    }
  };
  if (editing) $('f_delete').onclick = async () => {
    if (!confirm('確定刪除「' + editing.name + '」？\n（對話記錄檔會保留在 data 資料夾，但介面上不會再顯示）')) return;
    try { await api('/api/agents/' + id, { method: 'DELETE' }); closeModal(); toast('已刪除'); }
    catch (e) { toast(e.message); }
  };
  setTimeout(() => $(editing ? 'f_persona' : 'f_name').focus(), 50);
}
