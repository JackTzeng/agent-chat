'use strict';
const mods = require('./modules');
// 🧰 能力一覽：一位成員「實際」能用什麼——系統替它準備的資料、它能寫的動作行（系統會不會執行、它有沒有被告知）、
// CLI 本身的權限／MCP／Skill。全部從設定與程式的同一份判斷產生（不是讀人設文字），落差標成 ⚠️。
// 動作行的「在哪裡執行」由 actionPolicy() 決定；server.js 收動作行、組提示詞都問同一個函式，說的跟做的就不會兩樣。

// 對話場合：一般（網頁、Telegram、管理者 LINE 一對一）／群組（LINE 群組、同事 LINE 一對一＝信任等級 group）
const isGroupTurn = (opts = {}) => opts.trust === 'group' || !!(opts.line && opts.line.group);

// 每種動作行在哪些場合會被系統執行：{ web, group }
function actionPolicy(agent, h = {}) {
  const a = agent || {};
  if (a.engine === 'openai') { // 🖥 本地 LLM：小模型寫不好固定格式，亂寫的動作行不能被系統當真，所以一種都不收
    const no = { web: false, group: false };
    return { todo: no, schedule: no, skill: no, lessons: no, mdProposal: no, handoff: no, urgent: no, tool: no, subagents: no };
  }
  return {
    todo: { web: !!h.todoKeeper, group: !!h.todoKeeper },
    schedule: { web: true, group: false },
    skill: { web: !a.standalone, group: false },
    lessons: { web: !a.standalone, group: false },
    mdProposal: { web: (a.maintains || []).length > 0, group: false },
    handoff: { web: (h.handoffTargets || []).length > 0, group: false },
    urgent: { web: !!h.canUrgent, group: false },
    tool: { web: !!h.hasTools, group: false }, // 🧩 群組裡不能叫電腦跑工具
    subagents: { web: mods.has(a, 'subagents') && ['claude', 'codex'].includes(a.engine), group: false }, // 🤖 群組裡一律不開子代理（一句話就能用掉很多額度）
  };
}
const allowAction = (agent, key, opts, h) => { const p = actionPolicy(agent, h)[key]; return !!p && (isGroupTurn(opts) ? p.group : p.web); };

// 🔒 一輪結束後，系統替這一輪做的「跟著回覆走」的事（v3.59.0 從 server.js close handler 收進來，唯一判斷）：
//  - relay：回覆裡 @ 同事 → 自動轉交。群組那一輪不轉交（回覆可能被群組裡的話誘導）；本地 LLM 不自己轉交
//  - giveBack：本地 LLM 的回覆交還派工的同事（例如劇組導演）；群組那一輪不交還
//  - lessons：收【守則建議】【決策】（同 actionPolicy.lessons）
// 「這一輪有沒有正常結束」「有沒有被停止」由 server.js 決定，這裡只管場合與成員
function turnRules(agent, opts = {}, h = {}) {
  const a = agent || {}, group = isGroupTurn(opts), local = a.engine === 'openai';
  return {
    group,
    relay: !group && !local && !opts.taskId,
    giveBack: local && !group && !opts.taskId && !!opts.from,
    lessons: allowAction(a, 'lessons', opts, h) && !opts.taskId,
  };
}

// 🤖 這一輪的子代理：'on'＝開（有模組）、'off'＝關（群組）、''＝沒加模組，照 CLI 原樣
const subagentsFor = (agent, opts) => (allowAction(agent, 'subagents', opts) ? 'on' : isGroupTurn(opts) ? 'off' : '');

const ACTIONS = [
  { key: 'todo', label: '【待辦】新增／更新／撤銷、【選項】', what: '系統檢查權限後寫進 Google Sheet', told: 'persona' },
  { key: 'schedule', label: '【排程建議】', what: '變成排程提案，你核准才生效', told: 'policy' },
  { key: 'skill', label: '【安裝 Skill】', what: '變成安裝申請，你核准才安裝', told: 'policy' },
  { key: 'lessons', label: '【守則建議】【決策】', what: '守則要你核准；決策存進專案記憶', told: 'policy' },
  { key: 'mdProposal', label: '【修改設定檔】', what: '變成修改提案，你核准才寫入', told: 'policy' },
  { key: 'handoff', label: '@同事 交接', what: '系統把回覆轉給同事', told: 'policy' },
  { key: 'urgent', label: '【緊急】插話', what: '中斷正在工作的同事', told: 'policy' },
  { key: 'subagents', label: '🤖 子代理', what: '自己開臨時幫手分頭做，做完由它彙整', told: 'policy' },
  { key: 'tool', label: '【工具】名稱｜參數=值', what: '申請執行本機工具：你核准後背景跑，跑完通知它', told: 'policy' },
];
const where = (p) => (p.web && p.group ? '所有對話' : p.web ? '網頁、Telegram、管理者 LINE 一對一' : p.group ? '只有 LINE 群組' : '');

// h：server.js 提供的事實 { caps, todoKeeper, handoffTargets, canUrgent, sources:[{name,hasRules,own,keywords}], docs:[{name,exists,status,hasRules,own}],
//      folders:[{path,mode}], permission, mcp, skills, line:{group,dm}, telegram }
function build(agent, h = {}) {
  const a = agent || {}, warnings = [], pol = actionPolicy(a, h);
  const persona = String(a.persona || '');
  // ① 系統替它準備的資料
  const data = [];
  if (h.todoKeeper) data.push({ name: '📋 待辦清單（含系統篩好的「我的待辦」）', when: '每則都附', note: '寫入由系統代做' });
  for (const s of h.sources || []) {
    data.push({ name: '📊 資料表：' + s.name, when: s.keywords && s.keywords.length ? '問題提到：' + s.keywords.join('、') : '沒寫附上時機（有整理方式的用預設關鍵字，沒有的每則都附）', note: s.own ? '用人設裡自己的規則' : s.hasRules ? '用表格的判讀規則' : '沒有判讀規則' });
    if (!s.exists) warnings.push('勾了資料表「' + s.name + '」，但找不到它的設定檔');
    else if (!s.hasRules && !s.own) warnings.push('資料表「' + s.name + '」沒有判讀規則：AI 只會看到相關的原始資料列');
  }
  for (const d of h.docs || []) {
    data.push({ name: '📚 文件資料夾：' + d.name, when: d.keywords && d.keywords.length ? '問題提到：' + d.keywords.join('、') : '每則都查', note: (d.own ? '用人設裡自己的規則' : d.hasRules ? '用資料夾的規則' : '沒有使用規則') + (d.status && d.status.error ? '｜❌ ' + d.status.error : d.status && d.status.at ? '｜已讀 ' + d.status.files + ' 個檔案' : '') });
    if (!d.exists) warnings.push('勾了文件資料夾「' + d.name + '」，但找不到它的設定');
    else if (d.status && d.status.error) warnings.push('文件資料夾「' + d.name + '」讀不到：' + d.status.error);
  }
  if (mods.has(a, 'brief')) data.push({ name: '🗓 現況摘要（時間、排程、任務）', when: '每則都附', note: '' });
  if ((a.maintains || []).length) data.push({ name: '🔧 照顧的成員的設定檔、錯誤回報、紀錄', when: '每則都附（沒變就只送一行）', note: '' });
  // ② 動作行：系統會不會執行 vs 它有沒有被告知
  const actions = [];
  for (const x of ACTIONS) {
    const p = pol[x.key], runs = where(p);
    if (!runs) continue; // 這位成員用不到的動作行不列
    let told = runs, warn = '';
    if (x.told === 'persona') {
      told = /【待辦】/.test(persona) ? '人設（手寫）' : '';
      if (!told) warn = '系統會執行，但人設沒寫動作行的格式，它可能不知道怎麼寫';
    }
    actions.push({ key: x.key, label: x.label, what: x.what, runs, told, warn });
    if (warn) warnings.push(x.label + '：' + warn);
  }
  // ③ CLI 本身
  const c = h.caps || {};
  const engineName = { claude: 'Claude Code', codex: 'Codex', agy: 'Google agy', openai: '本地 LLM' }[a.engine] || a.engine;
  const noFilesByDesign = a.engine === 'agy' && h.agyReadNoFiles;
  const cli = {
    engine: engineName + (a.model ? '（' + a.model + (a.effort ? '・' + a.effort : '') + '）' : ''),
    permission: (h.permission || '') + (c.label ? '｜實際：' + c.label : ''),
    read: a.engine === 'openai' ? '不讀檔、不執行指令（只做文字對話）' : noFilesByDesign ? '不讀檔（系統把資料附上）' : '讀得到：工作資料夾' + ((h.folders || []).length ? '、' + h.folders.map((f) => f.path + (f.mode === 'ro' ? '（唯讀）' : '')).join('、') : ''),
    mcp: h.mcp || null,
    skills: h.skills || null,
  };
  if (!noFilesByDesign && /不能(讀|讀取|讀寫)[^。\n]{0,8}檔|不讀(任何)?檔/.test(persona)) warnings.push('人設寫「不能讀檔」，但 ' + engineName + ' 實際讀得到工作資料夾' + ((h.folders || []).length ? '和額外資料夾' : '') + '（要嘛改人設，要嘛收緊權限）');
  if (a.engine !== 'claude' && h.skills && (h.skills.skills || []).length) warnings.push(engineName + ' 不讀 Claude 的 Skill，裝了也用不到');
  // ④ 管道
  const channels = [];
  if (h.line && h.line.group) channels.push('💚 LINE 群組（同事一對一也由它回應）');
  if (h.line && h.line.dm) channels.push('💚 LINE 管理者一對一');
  if (h.telegram) channels.push(h.telegram);
  const tools = (h.tools || []).map((t) => ({ name: t.name, params: t.params || [], approve: t.approve !== false, ok: !(t.errors || []).length, error: (t.errors || [])[0] || '' }));
  for (const t of tools) if (!t.ok) warnings.push('工具「' + t.name + '」的設定有問題，成員看不到它：' + t.error);
  return { id: a.id, name: a.name, kind: a.standalone ? '獨立成員' : '小組成員', data, actions, tools, cli, channels, warnings };
}

module.exports = { subagentsFor, build, actionPolicy, allowAction, isGroupTurn, turnRules, ACTIONS };
