// 工作流程與任務：依照「流程定義」推動 PM → Coder → QA 等階段的交接
'use strict';
const caps = require('./caps');
const fs = require('fs');
const path = require('path');
const jsonstore = require('./jsonstore');
const runresult = require('./runresult');
const { cleanChecks } = require('./harness');

const DEFAULT_STAGES = [
  { id: 'plan', name: '規劃', owner: 'hikari', approval: true, next: ['build'],
    goal: '釐清使用者的目標（不清楚就先問使用者）、訂出可驗證的驗收標準，把計畫寫進 PLAN.md。你不寫程式碼。',
    deliverable: 'PLAN.md：目標、任務清單、驗收標準' },
  { id: 'build', name: '實作', owner: 'kai', approval: false, next: ['test'],
    goal: '依照 PLAN.md 實作。完成後說明做了什麼、怎麼執行、要測什麼。',
    deliverable: '可以執行的成果與執行方式' },
  { id: 'test', name: '測試', owner: 'qa', approval: false, next: ['accept', 'build'],
    goal: '依照 PLAN.md 的驗收標準實際執行與測試，不要只讀程式碼。不通過就退回「實作」並列出重現步驟、預期與實際結果；通過就交給「驗收」。你不修改程式碼。',
    deliverable: '測試報告：測了哪些項目、結果、證據' },
  { id: 'accept', name: '驗收', owner: 'hikari', approval: false, next: [],
    goal: '對照 PLAN.md 的驗收標準確認成果，向使用者總結：完成了什麼、怎麼使用、還有什麼限制。',
    deliverable: '給使用者的總結' },
];
const ACTIVE = ['running', 'awaiting_approval', 'waiting_user'];
const STATUS_TEXT = {
  running: '進行中', awaiting_approval: '等你核准', waiting_user: '等你回覆',
  done: '已完成', stopped: '已停止', error: '出錯暫停',
};
const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', '.cache', '.agentchat']);
const SKIP_FILES = new Set(['TASK.md', 'WORKFLOW.md', 'GUIDES.md', 'MEMORY.md']);
const SKIP_DOC = /^(TASK|WORKFLOW)-.+\.md$/; // 共用資料夾時各小組自己的 TASK-小組.md、WORKFLOW-小組.md

// 任務卡 v2（v3.52）：owner（小組或成員）、criteria（完成標準，選填）、blocked（卡在哪裡）；
// 每一輪的執行紀錄另存 data/tasks/runs/<id>.jsonl（只增不改）；超過 100 件的舊任務搬到 data/tasks/archive.jsonl
const KEEP_TASKS = 100;
const ACCEPT_TEXT = '照這個結果繼續'; // 🤖 有子代理沒做完時，使用者接受目前結果的回覆
const BLOCK_TEXT = { user: '等使用者回覆', error: '執行出錯', budget: '超出預算', limit: '達到交接上限', restart: '伺服器重新啟動', approval: '等使用者核准', subagent: '有子代理沒做完', tool: '等工具跑完' };
const MAX_MEMBER_TASKS = 5; // 一位獨立成員同時進行的任務上限（一次只跑一件，其他排隊）
const DONE_MARK = /【任務完成】/;
function cleanCriteria(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(/\r?\n/);
  return list.map((x) => String(x || '').replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim().slice(0, 300)).filter(Boolean).slice(0, 12);
}
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const pad = (n) => String(n).padStart(2, '0');
const fmt = (ts) => { const d = new Date(ts); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };

// 舊版的 workflow 是一段文字；轉成有結構的流程
function normalizeWorkflow(raw, agents) {
  if (raw && typeof raw === 'object' && Array.isArray(raw.stages)) return cleanWorkflow(raw, agents);
  const ids = new Set(agents.map((a) => a.id));
  const notes = typeof raw === 'string' && !raw.startsWith('1. 使用者把目標交給 PM') ? raw : '';
  return cleanWorkflow({
    name: 'PM → Coder → QA 標準流程', notes,
    stages: DEFAULT_STAGES.map((s) => ({ ...s, owner: ids.has(s.owner) ? s.owner : '' })),
  }, agents);
}

function cleanWorkflow(input, agents) {
  agents = (agents || []).filter((a) => !a.standalone && a.engine !== 'openai'); // 獨立成員、本地 LLM（只做文字對話）不進工作流程
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const ids = new Set(agents.map((a) => a.id));
  const used = new Set();
  const stages = (Array.isArray(input.stages) ? input.stages : []).slice(0, 20).map((s, i) => {
    let id = str(s.id, 30).replace(/[^\w-]/g, '') || 's' + (i + 1);
    while (used.has(id)) id += 'x';
    used.add(id);
    return {
      id, name: str(s.name, 20) || '階段' + (i + 1),
      owner: ids.has(s.owner) ? s.owner : '',
      goal: str(s.goal, 2000), deliverable: str(s.deliverable, 300),
      approval: !!s.approval, next: Array.isArray(s.next) ? s.next.map(String) : [],
      checks: cleanChecks(s.checks),
    };
  });
  for (const s of stages) s.next = [...new Set(s.next)].filter((n) => n !== s.id && used.has(n));
  return { name: str(input.name, 40) || '團隊流程', notes: str(input.notes, 4000), stages };
}

// 新小組帶的原始範本，還沒有人動過（＝畫面上的「還沒有流程」）。使用者自己排、只是還沒指派負責人的流程不算
function isUntouched(w) {
  return !!w && !w.notes && Array.isArray(w.stages) && w.stages.length === DEFAULT_STAGES.length && w.stages.every((s, i) => {
    const d = DEFAULT_STAGES[i];
    return !s.owner && !(s.checks || []).length && s.id === d.id && s.name === d.name && s.goal === d.goal && s.deliverable === d.deliverable && !!s.approval === d.approval && String(s.next) === String(d.next);
  });
}

// ---------- 工作資料夾快照：比對一輪前後實際改了哪些檔案 ----------
// roots：[{ dir, prefix }]，工作資料夾的 prefix 是空字串，額外資料夾用資料夾名稱當前綴
function snapshot(roots) {
  if (typeof roots === 'string') roots = [{ dir: roots, prefix: '' }];
  const files = new Map();
  let budget = 30 * 1024 * 1024, count = 0;
  for (const { dir, prefix } of roots) walkRoot(dir, prefix);
  return files;
  function walkRoot(dir, prefix) {
  (function walk(d, rel) {
    let list; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (count > 3000) return;
      const p = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p, r); continue; }
      if (!e.isFile() || (rel === '' && (SKIP_FILES.has(e.name) || SKIP_DOC.test(e.name)))) continue;
      let st; try { st = fs.statSync(p); } catch { continue; }
      count++;
      const entry = { size: st.size, mtime: st.mtimeMs };
      if (st.size <= 1024 * 1024 && budget > st.size) {
        try {
          const buf = fs.readFileSync(p);
          if (!buf.subarray(0, 8000).includes(0)) { entry.text = buf.toString('utf8'); budget -= st.size; }
        } catch {}
      }
      files.set(r, entry);
    }
  })(dir, prefix);
  }
}
function rootsFor(agent) {
  const roots = [{ dir: agent.cwd, prefix: '' }];
  for (const d of agent.extraDirs || []) if (d.mode !== 'ro') roots.push({ dir: d.path, prefix: '[' + path.basename(d.path) + ']' });
  return roots;
}

function lineDelta(a, b) {
  const count = new Map();
  for (const l of a.split('\n')) count.set(l, (count.get(l) || 0) + 1);
  let plus = 0;
  for (const l of b.split('\n')) { const c = count.get(l); if (c) count.set(l, c - 1); else plus++; }
  let minus = 0; for (const c of count.values()) minus += c;
  return { plus, minus };
}

function diffSnapshots(before, after) {
  const out = [];
  for (const [p, n] of after) {
    const o = before.get(p);
    if (!o) { out.push({ path: p, kind: 'add', plus: n.text != null ? n.text.split('\n').length : null }); continue; }
    if (o.size === n.size && o.mtime === n.mtime) continue;
    if (o.text != null && n.text != null) {
      if (o.text === n.text) continue;
      out.push({ path: p, kind: 'mod', ...lineDelta(o.text, n.text) });
    } else out.push({ path: p, kind: 'mod' });
  }
  for (const p of before.keys()) if (!after.has(p)) out.push({ path: p, kind: 'del' });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

// 同一個階段可能跑好幾輪（例如先問使用者），把每輪的變更合併成「這個階段的變更」
function mergeChanges(prev, cur) {
  const m = new Map((prev || []).map((c) => [c.path, { ...c }]));
  for (const c of cur) {
    const o = m.get(c.path);
    if (!o) { m.set(c.path, { ...c }); continue; }
    if (o.kind === 'add' && c.kind === 'del') m.delete(c.path);
    else if (o.kind === 'add') m.set(c.path, { path: c.path, kind: 'add', plus: null });
    else if (c.kind === 'del') m.set(c.path, { path: c.path, kind: 'del' });
    else if (o.kind === 'del') m.set(c.path, { path: c.path, kind: 'mod' });
    else m.set(c.path, { path: c.path, kind: 'mod', plus: o.plus != null && c.plus != null ? o.plus + c.plus : null, minus: o.minus != null && c.minus != null ? o.minus + c.minus : null });
  }
  return [...m.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function changesText(changes) {
  if (!changes || !changes.length) return '（沒有檔案變更）';
  const lines = changes.slice(0, 40).map((c) =>
    c.kind === 'add' ? '- 新增 ' + c.path + (c.plus != null ? '（' + c.plus + ' 行）' : '')
      : c.kind === 'del' ? '- 刪除 ' + c.path
        : '- 修改 ' + c.path + (c.plus != null ? '（+' + c.plus + ' / −' + c.minus + ' 行）' : ''));
  if (changes.length > 40) lines.push('- ……另外 ' + (changes.length - 40) + ' 個檔案');
  return lines.join('\n');
}

// 回覆最後的【交接】區塊
function parseHandoff(text) {
  const i = text.lastIndexOf('【交接】');
  if (i < 0) return null;
  const block = text.slice(i + 4).trim();
  const toLine = block.match(/^\s*(?:給|交給|to)\s*[:：]\s*(.+)$/im);
  const content = block.replace(/^\s*(?:給|交給|to)\s*[:：].*$/im, '').replace(/^\s*內容\s*[:：]\s*/m, '').trim();
  return { to: toLine ? toLine[1].trim().replace(/^@/, '') : '', content };
}

// tasks.json 的結構檢查：不對就當壞檔（保留原檔、用備份），不會被空白資料覆蓋
function validateStore(d) {
  const tasks = d.tasks == null ? [] : d.tasks;
  if (!Array.isArray(tasks)) throw new Error('tasks 不是陣列');
  if (!tasks.every((t) => t && typeof t === 'object' && Number.isFinite(Number(t.id)))) throw new Error('有任務的格式不對');
  return { ...d, seq: Number(d.seq) || 0, tasks };
}
exports.validateStore = validateStore;

exports.create = function create(ctx) {
  const FILE = path.join(ctx.DATA_DIR, 'tasks.json');
  const HIST = path.join(ctx.DATA_DIR, 'workflow-history');
  const TDIR = path.join(ctx.DATA_DIR, 'tasks'), RUNS = path.join(TDIR, 'runs'), ARCHIVE = path.join(TDIR, 'archive.jsonl');
  // 💾 v3.57.1：壞掉的 tasks.json 不會再被空白資料蓋掉（jsonstore：保留壞檔、用 .bak 還原、讀不到就唯讀）
  const box = jsonstore.open(FILE, { defaults: { seq: 0, tasks: [] }, validate: validateStore, label: '任務檔 tasks.json' });
  const store = box.data;
  const runsFile = (id) => path.join(RUNS, Number(id) + '.jsonl');
  // 序號從所有看得到的編號接下去（執行紀錄、封存、現有任務），還原後新任務不會寫進舊任務的紀錄
  {
    let top = Number(store.seq) || 0;
    for (const t of store.tasks) top = Math.max(top, Number(t.id) || 0);
    try { for (const f of fs.readdirSync(RUNS)) { const n = parseInt(f, 10); if (n > top) top = n; } } catch {}
    try { for (const l of fs.readFileSync(ARCHIVE, 'utf8').split('\n')) { let id = 0; try { id = Number(JSON.parse(l).id) || 0; } catch {} if (id > top) top = id; } } catch {}
    store.seq = top;
  }
  // 超過 100 件：最舊、已結束的任務搬到 archive.jsonl（不再默默消失）；進行中的任務一律留著
  function archiveOverflow() {
    let extra = store.tasks.length - KEEP_TASKS;
    if (extra <= 0) return;
    const out = [];
    store.tasks = store.tasks.filter((t) => {
      if (extra > 0 && !ACTIVE.includes(t.status)) { extra--; out.push(t); return false; }
      return true;
    });
    if (!out.length) return;
    try { fs.mkdirSync(TDIR, { recursive: true }); fs.appendFileSync(ARCHIVE, out.map((t) => JSON.stringify(t)).join('\n') + '\n'); }
    catch (e) { store.tasks = out.concat(store.tasks); console.error('[tasks] 封存舊任務失敗：' + e.message); }
  }
  const save = () => {
    archiveOverflow();
    if (box.readOnly) { if (!roWarned) { roWarned = true; console.error('[tasks] 任務檔唯讀中（啟動時讀不到原檔），變動只留在記憶體'); } return; }
    box.save(store);
  };
  let roWarned = false;
  // 執行紀錄：每一輪一行，只增不改
  function addRun(task, entry) {
    if (entry.type === 'turn') entry.n = task.runCount = (task.runCount || 0) + 1;
    const rec = { ts: Date.now(), ...entry };
    try { fs.mkdirSync(RUNS, { recursive: true }); fs.appendFileSync(runsFile(task.id), JSON.stringify(rec) + '\n'); }
    catch (e) { console.error('[tasks] 寫入執行紀錄失敗：' + e.message); }
    return rec;
  }
  function readRuns(id, limit) {
    let raw = ''; try { raw = fs.readFileSync(runsFile(id), 'utf8'); } catch { return []; }
    const out = [];
    for (const line of raw.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch {} }
    return limit ? out.slice(-limit) : out;
  }
  function readArchived(id) {
    let raw = ''; try { raw = fs.readFileSync(ARCHIVE, 'utf8'); } catch { return null; }
    let found = null;
    for (const line of raw.split('\n')) { if (!line.includes('"id":' + Number(id) + ',')) continue; try { const t = JSON.parse(line); if (t.id === Number(id)) found = t; } catch {} }
    return found;
  }
  const block = (task, kind, text) => { task.blocked = { kind, text: short(text || BLOCK_TEXT[kind] || '', 300), since: Date.now() }; };

  // 一次性遷移（v1 → v2）：先備份 tasks.json，補 owner，用舊的 log 重建執行紀錄
  if (store.v !== 2) {
    if (store.tasks.length) { try { fs.copyFileSync(FILE, FILE + '.v1.bak'); } catch {} }
    for (const t of store.tasks) {
      if (!t.owner) { let tid = t.teamId; if (!tid) { try { tid = (ctx.teams()[0] || {}).id; } catch {} } t.owner = { type: 'team', id: tid || '' }; }
      if (!Array.isArray(t.criteria)) t.criteria = [];
      if (t.runCount || fs.existsSync(runsFile(t.id))) continue;
      const lines = [];
      const lg = t.log || [];
      lg.forEach((e, i) => {
        if (e.type === 'turn') {
          const nx = lg[i + 1] || {};
          const outcome = nx.type === 'error' ? 'error' : nx.type === 'stopped' ? 'stopped' : 'ok';
          lines.push({ ts: e.ts, type: 'turn', n: lines.filter((x) => x.type === 'turn').length + 1, agent: e.agent, stage: e.stage,
            outcome, summary: e.text || '', changes: e.changes || [], legacy: true });
        } else if (e.type === 'checks') lines.push({ ts: e.ts, type: 'checks', agent: e.agent, stage: e.stage, ok: !!e.ok, text: e.text || '', legacy: true });
        else if (e.type === 'interject') lines.push({ ts: e.ts, type: 'turn', n: lines.filter((x) => x.type === 'turn').length + 1, agent: e.to, stage: null, outcome: 'interrupted', summary: '', note: e.text || '', legacy: true });
      });
      if (!lines.length) continue;
      try { fs.mkdirSync(RUNS, { recursive: true }); fs.writeFileSync(runsFile(t.id), lines.map((x) => JSON.stringify(x)).join('\n') + '\n'); t.runCount = lines.filter((x) => x.type === 'turn').length; }
      catch (e) { console.error('[tasks] 重建任務 #' + t.id + ' 的執行紀錄失敗：' + e.message); }
    }
    store.v = 2;
    if (store.tasks.length) { try { save(); } catch (e) { console.error('[tasks] 遷移後存檔失敗：' + e.message); } }
  }
  // 伺服器重開時，還在跑的任務已經沒有對應的程式了
  let restarted = false;
  for (const t of store.tasks) if (t.status === 'running') {
    t.checking = null; t.status = 'waiting_user'; t.note = '伺服器重新啟動，任務暫停，請回覆讓它繼續或停止任務';
    block(t, 'restart'); addRun(t, { type: 'restart', stage: t.stageId, text: '伺服器重新啟動，進行中的那一輪沒有完成' }); restarted = true;
  }
  if (restarted) { try { save(); } catch {} }

  // 小組：每個小組有自己的工作流程；任務屬於某個小組（舊任務沒有 teamId → 第一個小組）
  const teams = () => ctx.teams();
  const teamOf = (t) => (t && ctx.teamById(t.teamId)) || teams()[0];
  const wf = (t) => teamOf(t).workflow;
  const stageIn = (t, id) => wf(t).stages.find((s) => s.id === id);
  const name = (id) => (ctx.agentById(id) || {}).name || '（未指定）';
  const get = (id) => store.tasks.find((t) => t.id === Number(id));
  // 任務屬於小組（走工作流程）或一位獨立成員（v3.53：沒有階段，寫【任務完成】→ 使用者驗收）
  const isMember = (t) => !!(t && t.owner && t.owner.type === 'member');
  const memberOf = (t) => (isMember(t) ? ctx.agentById(t.owner.id) : null);
  const activeOf = (teamId) => store.tasks.find((t) => ACTIVE.includes(t.status) && !isMember(t) && teamOf(t).id === teamId);
  const memberActives = (agentId) => store.tasks.filter((t) => ACTIVE.includes(t.status) && isMember(t) && t.owner.id === agentId);
  const actives = () => store.tasks.filter((t) => ACTIVE.includes(t.status));
  const maxTurns = (t) => Number(teamOf(t).maxRelayHops) || Number(ctx.CONFIG.maxRelayHops) || 12;
  const teamMembers = (teamId) => ctx.AGENTS.filter((a) => !a.standalone && a.team === teamId);
  // 同一個資料夾有好幾個小組在用時：排第一的小組用 TASK.md／WORKFLOW.md，其他小組用 TASK-小組名.md，不會互相覆蓋
  const sameDir = (a, b) => path.resolve(a || '').toLowerCase() === path.resolve(b || '').toLowerCase();
  const teamsInDir = (dir) => teams().filter((t) => teamMembers(t.id).some((a) => sameDir(a.cwd, dir)) || (t.cwd && sameDir(t.cwd, dir)));
  function docName(dir, team, base) {
    const users = teamsInDir(dir);
    if (!team || users.length < 2 || users[0].id === team.id) return base;
    const tag = String(team.name || team.id).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 20) || team.id;
    return base.replace(/\.md$/, '-' + tag + '.md');
  }
  // 獨立成員可能同時有好幾件任務：各自寫在工作資料夾的 .agentchat/TASK-編號.md（.agentchat 不算進檔案變更）
  const taskDocName = (task) => (isMember(task) ? '.agentchat/TASK-' + task.id + '.md' : docName(task.workspace, teamOf(task), 'TASK.md'));

  function changed(task, event, message) {
    task.updatedAt = Date.now();
    // 結束了、或在跑（不是等工具）就沒有卡住；等工具時任務還是「進行中」，blocked 留著說明在等哪個工具
    if (!ACTIVE.includes(task.status) || (task.status === 'running' && !(task.blocked && task.blocked.kind === 'tool'))) task.blocked = null;
    save(); writeTaskFile(task);
    ctx.broadcast({ agentId: '*', kind: 'task', taskId: task.id });
    if (event) ctx.hooks.emit('task', { task, event, message, statusText: STATUS_TEXT[task.status] });
  }
  function log(task, entry) { task.log.push({ ts: Date.now(), ...entry }); }

  // ---------- 每一輪送給成員的說明（身分、流程、目前階段、交接方式）----------
  function memberRules(task) {
    return ['【任務模式：任務 #' + task.id + '】這段對話只用來做使用者交辦的這件任務；目標、完成標準與進度在每則訊息前面的「任務簡報」。',
      '- 全部做完、完成標準都達到時：在回覆裡另起一行寫【任務完成】，接著寫給使用者的總結（做了什麼、成果檔案在哪、每項完成標準怎麼達到）。系統會請使用者驗收，退回時會附修改意見。',
      '- 需要使用者決定或提供資料：直接提問，不要寫【任務完成】；系統會等使用者回覆。',
      '- 這一輪先做到一段落：說明做到哪、下一步是什麼，不要寫【任務完成】；使用者回覆後會接著做。',
      '- 申請了工具：系統會等工具跑完，再把結果交給你繼續這件任務，你不用等。',
      '- 任務紀錄在工作資料夾的 ' + taskDocName(task) + '（系統維護，可以讀，不要修改）。'].join('\n');
  }
  function promptHeader(agent, opts) {
    const task0 = get(opts.taskId);
    if (isMember(task0)) return (ctx.freeHeader ? ctx.freeHeader(agent) + '\n\n' : '') + memberRules(task0);
    const task = task0, w = wf(task), st = stageIn(task, opts.stageId), stage = (id) => stageIn(task, id), team = teamOf(task);
    const lines = [];
    lines.push('【你的身分】你是「' + agent.name + '」' + (agent.role ? '，職責：' + agent.role : ''));
    const persona = require('./todo').stripSourceSections(agent.persona); // 「## 資料表：…」段落只在附上資料時一起附
    if (persona) lines.push(persona);
    if (ctx.accessText) lines.push('', ctx.accessText(agent));
    lines.push('', '【團隊成員（' + team.name + '）】');
    for (const a of teamMembers(team.id)) lines.push('- ' + a.name + '：' + (a.role || a.engine) + (a.id === agent.id ? '（就是你）' : ''));
    // 任務的目標、完成標準、使用者補充指示與進度每輪都可能變，放在訊息裡的「任務簡報」（brief），不放進會被去重的開頭說明
    if (task) lines.push('', '【目前任務 #' + task.id + '】目標、完成標準、使用者的補充指示與目前進度，在每則訊息前面的「任務簡報」。');
    lines.push('', '【工作流程：' + w.name + '】');
    w.stages.forEach((s, i) => {
      const nx = s.next.map((n) => (stage(n) || {}).name).filter(Boolean);
      lines.push((i + 1) + '. ' + s.name + '（負責：' + name(s.owner) + '）：' + (s.goal || '') +
        (s.deliverable ? '｜交付物：' + s.deliverable : '') + '｜完成後交給：' + (nx.length ? nx.join(' 或 ') : '（最後階段）') +
        (s.approval ? '｜交出前需要使用者核准' : ''));
    });
    if (w.notes) lines.push('其他規則：' + w.notes);
    if (ctx.harness) { const hb = ctx.harness.promptBlock(agent, { stageId: st ? st.id : null }); if (hb) lines.push('', hb); }
    if (ctx.urgentHint) { const uh = ctx.urgentHint(agent); if (uh) lines.push('', uh); }
    if (st) {
      lines.push('', '【你現在負責的階段：' + st.name + '】');
      if (st.goal) lines.push('要做什麼：' + st.goal);
      if (st.deliverable) lines.push('交付物：' + st.deliverable);
      if (st.checks && st.checks.length) lines.push('自動檢查：你寫好交接（或總結）後，系統會在你的工作資料夾執行 ' +
        st.checks.map((c) => '「' + c.command + '」').join('、') + '，全部通過才會交出；交出前請自己先跑過。');
      const nx = st.next.map(stage).filter(Boolean);
      if (nx.length) {
        lines.push('', '【交接方式】完成這個階段後，在回覆的最後加上交接區塊，格式要完全一樣：', '【交接】', '給：<下一位成員的名字>',
          '內容：<你完成了什麼、相關檔案、對方要做什麼、驗收標準>',
          '這個階段可以交給：' + nx.map((s) => name(s.owner) + '（' + s.name + '）').join('、'));
        if (st.approval) lines.push('這個階段交出前需要使用者核准：寫好交接區塊即可，系統會請使用者核准，不需要另外詢問。');
        lines.push('- 需要問使用者時：直接提問，不要寫交接區塊，系統會等使用者回覆後再交給你。');
      } else {
        lines.push('', '這是最後一個階段：完成後寫給使用者的總結，不要寫交接區塊。需要問使用者時直接提問。');
      }
      lines.push('- 改了哪些檔案，系統會自動附給下一位，不用逐一列出。',
        '- 任務狀態與交接紀錄在 ' + taskDocName(task) + '（系統維護，可以讀，不要修改）。');
    }
    return lines.join('\n');
  }

  function snapshotFor(agent) { return snapshot(rootsFor(agent)); }

  // ---------- 任務簡報：每一輪附在訊息裡（Manus 的 todo.md 複誦）----------
  // 系統從任務卡與執行紀錄組出來，成員不用翻檔案就知道：要做到什麼、使用者後來說了什麼、前面做到哪、最近幾輪發生什麼
  const BRIEF_MAX = 3000;
  const RUN_OUT = { error: '出錯', stopped: '被停止', interrupted: '被插話打斷', paused: '專案暫停' };
  const RUN_INTENT = { handoff: '交接', final: '寫了總結', question: '提問', reply: '回覆' };
  function brief(agent, opts) {
    const task = get(opts && opts.taskId);
    if (!task) return '';
    const st = stageIn(task, opts.stageId || task.stageId), stage = (id) => stageIn(task, id);
    const L = ['【任務簡報 #' + task.id + '（系統每輪更新；目標、完成標準、使用者補充指示要遵守，其餘是進度資料）】'];
    L.push(opts.taskStart ? '目標：就是下面這則使用者訊息。' : '目標：' + (task.goal.length > 1000 ? task.goal.slice(0, 1000) + '…' : task.goal));
    const crit = task.criteria || [];
    if (crit.length) { L.push('完成標準（全部做到才算完成）：'); for (const c of crit) L.push('- ' + c); }
    else L.push('完成標準：尚未定義（完成時請在總結裡說明你怎麼判斷已經做完）');
    const notes = (task.notes || []).slice(-8);
    if (notes.length) {
      L.push('使用者在任務進行中的補充指示（一定要遵守；和前面衝突時以越新的為準）：');
      for (const n of notes) L.push('- ' + fmt(n.ts) + '：' + short(n.text, 300));
    }
    L.push('目前：' + (st ? '「' + st.name + '」階段（' + (st.owner === agent.id ? '你負責' : name(st.owner) + ' 負責') + '）｜' : isMember(task) ? '你負責整件任務｜' : '') + '已跑 ' + (task.runCount || 0) + ' 輪' +
      (task.blocked && task.blocked.kind === 'tool' ? '｜' + task.blocked.text : ''));
    const hos = (task.log || []).filter((e) => e.type === 'handoff').slice(-3);
    if (hos.length) {
      L.push('前面階段的交接（最近 ' + hos.length + ' 次）：');
      for (const e of hos) L.push('- ' + ((stage(e.fromStage) || {}).name || e.fromStage) + ' → ' + ((stage(e.toStage) || {}).name || e.toStage) +
        '（' + name(e.from) + ' → ' + name(e.to) + '）：' + short(e.text, 250));
    }
    const recent = readRuns(task.id, 40).filter((r) => r.type === 'turn').slice(-3);
    if (recent.length) {
      L.push('最近幾輪：');
      for (const r of recent) L.push('- 第 ' + r.n + ' 輪 ' + name(r.agent) + ((stage(r.stage) || {}).name ? '（' + stage(r.stage).name + '）' : '') + '：' +
        (r.outcome === 'ok' ? RUN_INTENT[r.intent] || '回覆' : RUN_OUT[r.outcome] || r.outcome || '') +
        ((r.changes || []).length ? '·改了 ' + r.changes.length + ' 個檔案' : '') + (r.error ? '｜' + short(r.error, 120) : r.summary ? '｜' + short(r.summary, 150) : ''));
    }
    L.push('完整的交接紀錄在工作資料夾的 ' + taskDocName(task) + '（系統維護，可以讀，不要修改）。');
    let out = L.join('\n');
    if (out.length > BRIEF_MAX) out = out.slice(0, BRIEF_MAX - 1) + '…';
    return out;
  }

  // ---------- 一輪結束：判斷要交接、等使用者、還是完成 ----------
  function onTurnDone(agent, run, opts, before) {
    const task = get(opts.taskId);
    if (!task || !ACTIVE.includes(task.status)) return;
    const changes = before ? diffSnapshots(before, snapshot(rootsFor(agent))) : [];
    const res = runresult.of(run); // 📦 統一的執行結果
    const text = res.text;
    const errors = res.errors;
    const stage = (id) => stageIn(task, id);
    const st = stage(opts.stageId);
    task.turns = (task.turns || 0) + 1;
    task.stageChanges = mergeChanges(task.stageChanges, changes);
    log(task, { type: 'turn', agent: agent.id, stage: opts.stageId, changes, text: short(text, 300) });
    {
      // 執行紀錄：這一輪的結果與「它想做什麼」（交接／完成／提問／一般回覆）
      const failed = run.outcome === 'error' || (!text && errors.length);
      const outcome = run.stopped ? 'stopped' : failed ? 'error' : 'ok';
      const ho0 = parseHandoff(text), asks = /[?？]\s*$/.test(text.trim());
      const intent = outcome !== 'ok' ? null : isMember(task) ? (DONE_MARK.test(text) ? 'final' : asks ? 'question' : 'reply') : st && !st.next.length && text && !asks ? 'final'
        : ho0 && st && !/使用者|^你$/.test(ho0.to) ? 'handoff' : asks ? 'question' : 'reply';
      const stt = run.stats || {};
      addRun(task, { type: 'turn', agent: agent.id, stage: opts.stageId || null, via: opts.via || (opts.system ? 'system' : opts.from ? 'handoff' : ''),
        outcome, intent, to: intent === 'handoff' ? ho0.to : undefined,
        ms: run.startedAt ? Date.now() - run.startedAt : null, tokens: (stt.inTok || 0) + (stt.outTok || 0) || null, costUsd: stt.costUsd || null,
        exitCode: run.exitCode != null ? run.exitCode : null, summary: short(text, 600),
        error: failed ? short(errors[0] || ('CLI 結束碼 ' + run.exitCode), 300) : undefined, subs: res.subs || undefined,
        changes: changes.slice(0, 40), moreChanges: changes.length > 40 ? changes.length - 40 : undefined });
    }

    if (run.stopped) { task.status = 'stopped'; log(task, { type: 'stopped' }); return changed(task, 'stopped', '任務已停止'); }
    // 這一輪沒有正常結束（CLI 結束碼不是 0、有錯誤）：就算有部分文字也不能推進任務；部分文字保留在紀錄裡供查閱
    if (run.outcome === 'error' || (!text && errors.length)) {
      task.status = 'error'; task.waitingFor = agent.id;
      const msg0 = short(errors[0] || ('CLI 結束碼 ' + run.exitCode), 300);
      block(task, 'error', agent.name + '：' + msg0);
      const msg = agent.name + ' 執行出錯：' + short(errors[0] || ('CLI 結束碼 ' + run.exitCode), 300) + (text ? '（已有部分回覆，保留在對話紀錄裡，但這一輪沒有正常結束）' : '');
      log(task, { type: 'error', agent: agent.id, text: msg });
      return changed(task, 'error', msg + '\n回覆內容會交給 ' + agent.name + ' 重試，或停止任務。');
    }
    // 🤖 有子代理沒做完：結論可能缺一塊，不自動往下交，停下來等使用者決定
    // 已經停在這裡時，工具完成等系統通知又讓它跑了一輪（不是使用者的意思）→ 一樣停著，只更新等確認的內容
    const held = task.subHold && opts.system;
    if (held || (res.subs && res.subs.bad)) {
      if (!isMember(task) && ctx.harness && text) ctx.harness.collect(agent, text, task.id);
      const why = res.subs && res.subs.bad ? agent.name + ' 有 ' + res.subs.bad + ' 個子代理沒做完，結論可能不完整' : task.subHold.why;
      const mark = (x) => DONE_MARK.test(x || '') || !!parseHandoff(x || '');
      const keep = held && (!text || (mark(task.subHold.text) && !mark(text))); // 新的一輪沒有完成／交接標記：留著原本那份
      task.subHold = { agent: agent.id, stageId: opts.stageId || null, text: keep ? task.subHold.text : text, why };
      task.status = 'waiting_user'; task.waitingFor = agent.id; block(task, 'subagent', why);
      log(task, { type: 'wait', agent: agent.id, text: why });
      return changed(task, 'waiting_user', '🤖 ' + why + '，任務先停下來等你確認。\n可以接受就回覆「' + ACCEPT_TEXT + '」（會直接用這份結果往下走）；要補查就直接說要補哪一部分。\n\n' + short(text, 600));
    }
    task.subHold = null;
    if (!isMember(task) && ctx.harness && text) ctx.harness.collect(agent, text, task.id);
    return advance(task, agent, text, st);
  }
  // 這一輪的結果可以用了：完成、交接，或等使用者
  function advance(task, agent, text, st) {
    if (isMember(task)) return memberTurnDone(task, agent, text);
    const stage = (id) => stageIn(task, id);
    const ho = parseHandoff(text);
    if (st && !st.next.length && text && !/[?？]\s*$/.test(text.trim())) { // 最後階段：寫完總結就完成（結尾是問句則視為在問使用者）
      return withChecks(task, agent, st, (checks) => {
        // 🔒 最後階段勾了「需要核准」：等使用者驗收，不自動完成
        if (st.approval) {
          task.status = 'awaiting_approval'; block(task, 'approval', agent.name + ' 完成最後階段，等你驗收');
          task.pending = { from: agent.id, fromStage: st.id, final: true, content: text, changes: task.stageChanges, ts: Date.now(),
            checks: checks && checks.length ? ctx.harness.checksText(checks) : '' };
          log(task, { type: 'awaiting', from: agent.id, stage: st.id, final: true });
          return changed(task, 'awaiting_approval', agent.name + ' 完成最後階段「' + st.name + '」，等你驗收。\n\n' + short(text, 1200));
        }
        finishTask(task, agent, text);
      });
    }
    // 預算：任務總時間
    const minutes = Number(hcfg().maxTaskMinutes) || 0;
    if (minutes > 0 && Date.now() - task.createdAt - (task.pausedMs || 0) > minutes * 60000 * (1 + (task.extraBudget || 0))) {
      return overBudget(task, agent, '任務已經進行超過 ' + minutes + ' 分鐘的時間預算');
    }
    if (!ho || !st || /使用者|^你$/.test(ho.to)) {
      task.status = 'waiting_user'; task.waitingFor = agent.id; block(task, 'user', agent.name + '：' + short(text, 200));
      log(task, { type: 'wait', agent: agent.id, text: short(text, 300) });
      return changed(task, 'waiting_user', agent.name + '：' + short(text, 600));
    }
    const nexts = st.next.map(stage).filter(Boolean);
    const target = nexts.find((s) => ho.to.includes(s.name)) ||
      nexts.find((s) => s.owner && ho.to.includes(name(s.owner))) || (nexts.length === 1 && !ho.to ? nexts[0] : null);
    if (task.turns >= maxTurns(task)) {
      task.status = 'waiting_user'; task.waitingFor = agent.id; block(task, 'limit', '已達交接上限（' + maxTurns(task) + ' 次）');
      log(task, { type: 'limit' });
      return changed(task, 'waiting_user', '已達每件任務的交接上限（' + maxTurns(task) + ' 次），請你決定下一步。');
    }
    if (!target || !target.owner || !ctx.agentById(target.owner)) {
      const allowed = nexts.map((s) => name(s.owner) + '（' + s.name + '）').join('、') || '（無）';
      log(task, { type: 'reject_target', agent: agent.id, text: ho.to });
      changed(task);
      return ctx.dispatch(agent, '交接對象不符合流程：「' + st.name + '」階段只能交給 ' + allowed + '。請重新寫交接區塊。',
        { taskId: task.id, stageId: st.id, system: true });
    }
    withChecks(task, agent, st, (checks) => {
      const pend = { from: agent.id, fromStage: st.id, toStage: target.id, content: ho.content || text, changes: task.stageChanges, ts: Date.now(),
        checks: checks && checks.length ? ctx.harness.checksText(checks) : '' };
      const nextAgent = ctx.agentById(target.owner);
      const writableNext = !!nextAgent && caps.of(nextAgent).acts; // 實際能力（含 agy write、Codex 沒填 sandbox 的預設可寫）
      // 團隊設定「交給可寫入的成員一律要核准」打開時，才對每次寫入型交接要求核准（預設只在 🔒 階段核准）
      const strict = typeof teamOf(task).approveWritableHandoffs === 'boolean' ? teamOf(task).approveWritableHandoffs : ctx.CONFIG.approveWritableHandoffs === true;
      if (st.approval || (strict && writableNext)) {
        task.status = 'awaiting_approval'; task.pending = pend; block(task, 'approval', agent.name + ' 要交給 ' + name(target.owner));
        log(task, { type: 'awaiting', from: agent.id, to: target.owner, stage: target.id });
        return changed(task, 'awaiting_approval', agent.name + ' 完成「' + st.name + '」，要交給 ' + name(target.owner) +
          '（' + target.name + '）。\n\n' + short(pend.content, 1200));
      }
      transition(task, pend);
    });
  }

  // 獨立成員的任務：寫了【任務完成】→ 等使用者驗收；有工具在跑 → 等工具；其他 → 等使用者回覆
  const openToolsText = (jobs) => jobs.map((j) => '「' + j.tool + '」#' + j.id + '（' + ({ wait: '等核准', queued: '排隊中', running: '執行中' }[j.status] || j.status) + '）').join('、');
  function memberTurnDone(task, agent, text) {
    if (DONE_MARK.test(text)) {
      const content = text.replace(/^[ \t>*]*【任務完成】[ \t]*/m, '').trim() || text;
      task.status = 'awaiting_approval'; block(task, 'approval', agent.name + ' 說做完了，等你驗收');
      task.pending = { from: agent.id, fromStage: null, final: true, member: true, content, changes: task.stageChanges || [], ts: Date.now() };
      log(task, { type: 'awaiting', from: agent.id, final: true });
      return changed(task, 'awaiting_approval', agent.name + ' 說任務 #' + task.id + ' 做完了，等你驗收。\n\n' + short(content, 1200));
    }
    const minutes = Number(hcfg().maxTaskMinutes) || 0;
    if (minutes > 0 && Date.now() - task.createdAt - (task.pausedMs || 0) > minutes * 60000 * (1 + (task.extraBudget || 0))) {
      return overBudget(task, agent, '任務已經進行超過 ' + minutes + ' 分鐘的時間預算');
    }
    const jobs = ctx.toolJobsFor ? ctx.toolJobsFor(task.id) : [];
    if (jobs.length && !/[?？]\s*$/.test(text.trim())) {
      task.status = 'running'; task.waitingFor = null; block(task, 'tool', '等工具 ' + openToolsText(jobs));
      log(task, { type: 'wait_tool', agent: agent.id, text: openToolsText(jobs) });
      return changed(task, 'waiting_tool', agent.name + '：' + short(text, 400) + '\n\n🧩 等工具 ' + openToolsText(jobs) + ' 跑完會自動接著做');
    }
    task.status = 'waiting_user'; task.waitingFor = agent.id; block(task, 'user', agent.name + '：' + short(text, 200));
    log(task, { type: 'wait', agent: agent.id, text: short(text, 300) });
    return changed(task, 'waiting_user', agent.name + '：' + short(text, 600));
  }
  // 工具工作結束（hook tool-job 'end'）：任務在等它 → 成功且會通知成員就等那一輪；失敗／被拒絕／取消 → 交給使用者決定
  function onToolEnd(job) {
    const task = get(job.taskId);
    if (!task || !ACTIVE.includes(task.status) || !task.blocked || task.blocked.kind !== 'tool') return;
    const rest = (ctx.toolJobsFor ? ctx.toolJobsFor(task.id) : []).filter((j) => j.id !== job.id);
    addRun(task, { type: 'tool', job: job.id, tool: job.tool, status: job.status, error: job.error ? short(job.error, 300) : undefined });
    if (job.status === 'done' && job.notify) {
      if (rest.length) block(task, 'tool', '等工具 ' + openToolsText(rest));
      else task.blocked = null;
      return changed(task);
    }
    if (rest.length && job.status === 'done') { block(task, 'tool', '等工具 ' + openToolsText(rest)); return changed(task); }
    const label = { done: '完成', failed: '失敗', rejected: '被拒絕', cancelled: '被取消', interrupted: '中斷' }[job.status] || job.status;
    task.status = 'waiting_user'; task.waitingFor = task.owner.id;
    block(task, 'tool', '工具「' + job.tool + '」#' + job.id + ' ' + label + (job.error ? '：' + job.error : ''));
    log(task, { type: 'wait', agent: task.owner.id, text: task.blocked.text });
    changed(task, 'waiting_user', '🧩 任務 #' + task.id + ' 的' + task.blocked.text + '。\n回覆會交給 ' + name(task.owner.id) + ' 決定怎麼繼續，或停止任務。');
  }

  const hcfg = () => (ctx.harness ? ctx.harness.cfg() : { maxReworks: 3, maxTaskMinutes: 0 });
  // 超出預算：暫停，交給使用者決定（Agentic Loop 的「轉交人類」）
  function overBudget(task, agent, why) {
    task.status = 'waiting_user'; task.waitingFor = agent ? agent.id : task.waitingFor;
    task.note = why + '，已暫停。回覆會讓它繼續（並多給一次預算），或停止任務。'; task.budgetHold = true; block(task, 'budget', why);
    log(task, { type: 'budget', agent: agent && agent.id, text: why });
    if (ctx.harness) ctx.harness.record({ type: 'budget', agent: agent && agent.id, taskId: task.id, stage: task.stageId, text: why });
    return changed(task, 'budget', '⏸ ' + why + '，任務暫停，請你決定下一步。');
  }

  // 自動檢查（Sensors）：階段要交出時執行，全部通過才繼續；沒通過就退回同一位成員修正
  function withChecks(task, agent, st, proceed) {
    const checks = (st && st.checks) || [];
    if (!checks.length || !ctx.harness) return proceed(null);
    task.checking = { stageId: st.id, agent: agent.id, startedAt: Date.now() };
    log(task, { type: 'checking', agent: agent.id, stage: st.id });
    changed(task, 'checking', '🧪 ' + agent.name + ' 完成「' + st.name + '」，正在執行自動檢查（' + checks.length + ' 項）');
    ctx.harness.runChecks(agent, checks, task.id, (results) => {
      task.checking = null;
      if (!ACTIVE.includes(task.status) || task.stageId !== st.id) return changed(task);
      const failed = results.filter((r) => !r.ok);
      for (const r of results) ctx.harness.record({ type: 'sensor', agent: agent.id, taskId: task.id, stage: st.id, name: r.name || r.command, ok: r.ok, ms: r.ms, code: r.code });
      log(task, { type: 'checks', agent: agent.id, stage: st.id, ok: !failed.length, text: ctx.harness.checksText(results) });
      addRun(task, { type: 'checks', n: task.runCount || 0, agent: agent.id, stage: st.id, ok: !failed.length, text: short(ctx.harness.checksText(results), 1500) });
      if (!failed.length) return proceed(results);
      task.checkFails = task.checkFails || {};
      const n = task.checkFails[st.id] = (task.checkFails[st.id] || 0) + 1;
      const max = (Number(hcfg().maxReworks) || 3) + (task.extraBudget || 0);
      if (n > max) return overBudget(task, agent, '「' + st.name + '」的自動檢查已經連續失敗 ' + n + ' 次（上限 ' + max + ' 次）');
      changed(task, 'checks_failed', '❌ 自動檢查沒通過（第 ' + n + ' 次），退回給 ' + agent.name + ' 修正：\n' + ctx.harness.checksText(results));
      const detail = failed.map((r) => '### ' + (r.name || r.command) + '\n指令：' + r.command + '\n' +
        (r.timedOut ? '結果：超過時間上限，被強制停止' : '結束碼：' + r.code) + '\n輸出（最後一段）：\n```\n' + (r.output || '（沒有輸出）') + '\n```').join('\n\n');
      ctx.dispatch(agent, '【自動檢查沒通過（第 ' + n + ' 次，上限 ' + max + ' 次）】你的交接還沒有送出。\n\n' + detail +
        '\n\n請找出原因並修正，自己重新執行確認通過後，再寫一次交接區塊（最後階段則重新寫總結）。如果這是以後應該避免的錯誤，加一行【守則建議】。',
      { taskId: task.id, stageId: st.id, system: true });
    });
  }

  function transition(task, pend, note) {
    const stage = (id) => stageIn(task, id);
    const to = stage(pend.toStage), from = ctx.agentById(pend.from), owner = ctx.agentById(to.owner);
    // 預算：同一個階段被退回重做的次數
    task.visits = task.visits || {};
    const visits = task.visits[to.id] = (task.visits[to.id] || 0) + 1;
    const max = (Number(hcfg().maxReworks) || 3) + (task.extraBudget || 0);
    if (visits > max + 1) {
      task.visits[to.id]--;
      task.pending = null;
      return overBudget(task, from, '「' + to.name + '」已經重做 ' + (visits - 1) + ' 次（上限 ' + max + ' 次），可能卡在同一個問題');
    }
    task.stageId = to.id; task.status = 'running'; task.pending = null; task.waitingFor = null; task.stageChanges = []; task.blocked = null;
    if (task.checkFails) delete task.checkFails[pend.fromStage];
    log(task, { type: 'handoff', from: pend.from, fromStage: pend.fromStage, to: to.owner, toStage: to.id, text: pend.content, changes: pend.changes, checks: pend.checks || '' });
    changed(task, 'handoff', (from ? from.name : '') + ' → ' + owner.name + '（' + to.name + '）' + (visits > 1 ? '｜第 ' + visits + ' 次' : ''));
    const msg = '【交接：' + (from ? from.name : '使用者') + '（' + ((stage(pend.fromStage) || {}).name || '') + '）→ 你（' + to.name + '）】\n' +
      pend.content + (note ? '\n\n【使用者核准時的補充】\n' + note : '') +
      (pend.checks ? '\n\n【系統附註：交出前的自動檢查】\n' + pend.checks : '') +
      '\n\n【系統附註：上一個階段實際變更的檔案】\n' + changesText(pend.changes) +
      (visits > 1 ? '\n\n【系統附註】這個階段第 ' + visits + ' 次被交回給你（上限 ' + (max + 1) + ' 次）。' : '');
    ctx.dispatch(owner, msg, { taskId: task.id, stageId: to.id, from: pend.from });
  }

  // 使用者插話中斷了某一輪：把那一輪的檔案變更記進這個階段，並記下插話內容
  // run：被中斷的那一輪（有的話記下花了多久）；kind：'paused'（專案暫停）或 'interrupted'（插話、緊急派工）
  function noteInterrupt(agent, opts, before, text, run, kind) {
    const task = get(opts.taskId);
    if (!task || !ACTIVE.includes(task.status)) return;
    const changes = before ? diffSnapshots(before, snapshot(rootsFor(agent))) : [];
    task.stageChanges = mergeChanges(task.stageChanges, changes);
    log(task, { type: 'interject', to: agent.id, text: short(text, 300) });
    const ptext = run ? runresult.of(run).text : '';
    addRun(task, { type: 'turn', agent: agent.id, stage: opts.stageId || null, via: opts.via || '', outcome: kind === 'paused' ? 'paused' : 'interrupted',
      ms: run && run.startedAt ? Date.now() - run.startedAt : null, summary: short(ptext, 600), note: short(text, 300), changes: changes.slice(0, 40) });
    changed(task);
  }
  // 不中斷：加入任務指示，之後每位成員的每一輪都會看到
  function addNote(id, text, via) {
    const t = need(id, ACTIVE);
    t.notes = t.notes || [];
    t.notes.push({ ts: Date.now(), text: String(text).trim().slice(0, 2000), via });
    log(t, { type: 'note', text: short(text, 300) });
    changed(t, 'note', '📌 已加入任務指示：' + short(text, 200));
    return t;
  }

  // ---------- 使用者操作 ----------
  function start(goal, via, teamId, extra) {
    goal = String(goal || '').trim();
    const criteria = cleanCriteria((extra || {}).criteria);
    if (extra && extra.memberId) return startMember(goal, via, extra.memberId, criteria);
    if (!goal) throw new Error('請輸入任務目標');
    const team = (teamId && ctx.teamById(teamId)) || teams()[0];
    if (teamId && team.id !== teamId) throw new Error('找不到這個小組');
    const cur = activeOf(team.id);
    if (cur) throw new Error(team.name + ' 已經有進行中的任務 #' + cur.id + '，請先完成或停止（不同小組可以同時進行）');
    const first = team.workflow.stages[0];
    if (!first) throw new Error('「' + team.name + '」還沒有定義工作流程，請到「⚙️ 工作流程」新增階段');
    const owner = ctx.agentById(first.owner);
    if (!owner) throw new Error('「' + first.name + '」階段還沒有指定負責成員');
    const task = {
      id: ++store.seq, title: short(goal.split('\n')[0], 40), goal, status: 'running', stageId: first.id, teamId: team.id,
      owner: { type: 'team', id: team.id }, criteria, blocked: null, runCount: 0,
      workspace: owner.cwd, createdAt: Date.now(), turns: 0, log: [{ ts: Date.now(), type: 'start', via }],
      visits: { [first.id]: 1 },
    };
    store.tasks.push(task);
    writeWorkflowDocs();
    changed(task, 'started', '任務 #' + task.id + '（' + team.name + '）開始：' + task.title + '\n交給 ' + owner.name + '（' + first.name + '）');
    ctx.dispatch(owner, goal, { taskId: task.id, stageId: first.id, via, taskStart: true }); // taskStart：簡報不再重複目標
    return task;
  }
  function startMember(goal, via, memberId, criteria) {
    const m = ctx.agentById(memberId);
    if (!m) throw new Error('找不到這位成員');
    if (!m.standalone) throw new Error('「' + m.name + '」是小組成員：小組的任務請在「全員」頁交給小組，照工作流程進行');
    if (m.engine === 'openai') throw new Error('「' + m.name + '」是本地 LLM 成員，只做文字對話，不能交辦任務（它寫不出【任務完成】這類固定格式）');
    const open = memberActives(m.id);
    if (open.length >= MAX_MEMBER_TASKS) throw new Error('「' + m.name + '」已經有 ' + open.length + ' 件進行中的任務（上限 ' + MAX_MEMBER_TASKS + ' 件），請先完成或停止一些');
    const task = {
      id: ++store.seq, title: short(goal.split('\n')[0], 40), goal, status: 'running', stageId: null, teamId: null,
      owner: { type: 'member', id: m.id }, criteria, blocked: null, runCount: 0,
      workspace: m.cwd, createdAt: Date.now(), turns: 0, log: [{ ts: Date.now(), type: 'start', via }], visits: {},
    };
    store.tasks.push(task);
    const busy = ctx.isBusy && ctx.isBusy(m.id);
    changed(task, 'started', '任務 #' + task.id + ' 交給 ' + m.name + '：' + task.title + (busy ? '\n' + m.name + ' 正在忙，輪到時開始' : ''));
    ctx.dispatch(m, goal, { taskId: task.id, via, taskStart: true });
    return task;
  }
  // 成員對話裡寫「#編號 內容」：等回覆就回覆；進行中就加入任務指示；等驗收要先核准或退回
  function memberMessage(agentId, id, text, via) {
    const t = get(id);
    if (!t || !ACTIVE.includes(t.status) || !isMember(t) || t.owner.id !== agentId) return null; // 不是這位成員進行中的任務：當一般訊息
    if (t.status === 'waiting_user' || t.status === 'error') { reply(t.id, text, via); return { task: t, action: 'reply' }; }
    if (t.status === 'awaiting_approval') return { task: t, action: 'awaiting' };
    addNote(t.id, text, via); return { task: t, action: 'note' };
  }
  function need(id, statuses) {
    const t = get(id);
    if (!t) throw new Error('找不到任務 #' + id);
    if (statuses && !statuses.includes(t.status)) throw new Error('任務 #' + t.id + ' 目前是「' + STATUS_TEXT[t.status] + '」');
    return t;
  }
  function finishTask(task, agent, text) {
    task.status = 'done'; task.summary = text; task.pending = null; task.waitingFor = null;
    log(task, { type: 'done', agent: agent.id });
    if (ctx.harness && !isMember(task)) { try { ctx.harness.addMemory('result', '任務 #' + task.id + '「' + task.title + '」完成：' + short(text, 400), agent.id, task.id, teamOf(task).id); } catch {} }
    changed(task, 'done', text);
  }
  function approve(id, note) {
    const t = need(id, ['awaiting_approval']);
    log(t, { type: 'approved', text: note || '' });
    addRun(t, { type: 'decision', decision: 'approved', stage: (t.pending || {}).fromStage || t.stageId, final: !!(t.pending && t.pending.final), text: short(note || '', 600) });
    if (t.pending && t.pending.final) { finishTask(t, ctx.agentById(t.pending.from) || { id: t.pending.from }, t.pending.content); return t; }
    transition(t, t.pending, note);
    return t;
  }
  function reject(id, feedback) {
    const t = need(id, ['awaiting_approval']);
    feedback = String(feedback || '').trim() || '請修改後重新交接。';
    const p = t.pending, back = ctx.agentById(p.from);
    t.status = 'running'; t.pending = null; t.stageId = p.fromStage; t.blocked = null;
    log(t, { type: 'rejected', text: feedback });
    addRun(t, { type: 'decision', decision: 'rejected', stage: p.fromStage, text: short(feedback, 600) });
    // 使用者的退回意見是「失敗經驗」：放進守則建議，由使用者決定要不要變成永久守則
    if (ctx.harness && feedback !== '請修改後重新交接。') ctx.harness.propose(feedback, null, t.id, '使用者退回 ' + back.name + ' 的' + (p.member ? '成果' : '交接'), back.id); // 預設只給被退回的成員
    changed(t, 'rejected', '已退回給 ' + back.name);
    if (p.member) ctx.dispatch(back, '【使用者驗收沒通過，任務還沒完成】\n' + feedback + '\n\n請依照意見修改，全部做到後再寫【任務完成】和總結。', { taskId: t.id, system: true });
    else ctx.dispatch(back, '【使用者退回你的交接】\n' + feedback + '\n\n請依照意見修改，完成後重新寫交接區塊。', { taskId: t.id, stageId: p.fromStage });
    return t;
  }
  function reply(id, text, via) {
    const t = need(id, ['waiting_user', 'error']);
    const who = ctx.agentById(t.waitingFor) || ctx.agentById((stageIn(t, t.stageId) || {}).owner) || memberOf(t);
    if (!who) throw new Error('找不到要回覆的成員');
    const hold = t.subHold; t.subHold = null;
    if (t.budgetHold) { t.budgetHold = false; t.extraBudget = (t.extraBudget || 0) + 1; }
    t.status = 'running'; t.waitingFor = null; t.note = null; t.blocked = null;
    log(t, { type: 'reply', to: who.id, text: short(text, 300) });
    addRun(t, { type: 'reply', to: who.id, stage: t.stageId, via: via || '', text: short(text, 600) });
    // 🤖 接受有缺的結果：直接用保留下來的那份往下走，不再叫成員重寫
    if (hold && hold.text && hold.agent === who.id && String(text).trim().replace(/[。.!！]$/, '') === ACCEPT_TEXT) {
      changed(t); advance(t, who, hold.text, stageIn(t, hold.stageId)); return t;
    }
    changed(t);
    ctx.dispatch(who, String(text), { taskId: t.id, stageId: t.stageId, via });
    return t;
  }
  function stop(id) {
    const t = need(id, ACTIVE);
    t.status = 'stopped'; t.pending = null; t.checking = null;
    log(t, { type: 'stopped' });
    addRun(t, { type: 'stopped', stage: t.stageId });
    ctx.cancelTask(t.id);
    if (ctx.harness) ctx.harness.cancelChecks(t.id);
    changed(t, 'stopped', '任務 #' + t.id + ' 已停止');
    return t;
  }

  // ---------- 文件：TASK.md（任務狀態）與 WORKFLOW.md（流程定義）----------
  function taskMarkdown(t) {
    const w = isMember(t) ? { name: '', stages: [] } : wf(t), stage = (id) => stageIn(t, id), cur = stage(t.stageId);
    const doneStages = new Set(t.log.filter((e) => e.type === 'handoff').map((e) => e.fromStage));
    const L = ['# 任務 #' + t.id + '：' + t.title, '',
      '- 狀態：' + STATUS_TEXT[t.status] + (cur && ACTIVE.includes(t.status) ? '｜目前階段：' + cur.name + '（' + name(cur.owner) + '）' : ''),
      (isMember(t) ? '- 負責：' + name(t.owner.id) : '- 小組：' + teamOf(t).name) + '｜建立：' + fmt(t.createdAt) + (isMember(t) ? '｜已跑 ' + (t.runCount || 0) + ' 輪' : '｜交接次數：' + (t.turns || 0)), '', '## 目標', '', t.goal, '', '## 完成標準', '',
      ...((t.criteria || []).length ? t.criteria.map((c) => '- ' + c) : ['（尚未定義）']),
      ...(t.blocked && ACTIVE.includes(t.status) ? ['', '> 目前卡在：' + (BLOCK_TEXT[t.blocked.kind] || t.blocked.kind) + (t.blocked.text ? '｜' + t.blocked.text : '')] : []),
      ...(isMember(t) ? [] : ['', '## 流程進度（' + w.name + '）', ''])];
    for (const s of w.stages) {
      const mark = t.status === 'done' ? '✅' : s.id === t.stageId ? '▶' : doneStages.has(s.id) ? '✅' : '○';
      L.push('- ' + mark + ' ' + s.name + '（' + name(s.owner) + '）');
    }
    L.push('', isMember(t) ? '## 紀錄' : '## 交接紀錄', '');
    for (const e of t.log) {
      if (e.type === 'handoff') {
        L.push('### ' + fmt(e.ts) + '　' + ((stage(e.fromStage) || {}).name || '') + ' → ' + ((stage(e.toStage) || {}).name || '') +
          '（' + name(e.from) + ' → ' + name(e.to) + '）', '', e.text || '', '', '**實際變更的檔案**', '', changesText(e.changes), '');
        if (e.checks) L.push('**自動檢查**', '', e.checks, '');
      } else if (e.type === 'approved') L.push('- ' + fmt(e.ts) + ' ✅ 使用者核准' + (e.text ? '：' + e.text : ''));
      else if (e.type === 'rejected') L.push('- ' + fmt(e.ts) + ' ↩️ 使用者退回：' + e.text);
      else if (e.type === 'reply') L.push('- ' + fmt(e.ts) + ' 💬 使用者回覆 ' + name(e.to) + '：' + e.text);
      else if (e.type === 'interject') L.push('- ' + fmt(e.ts) + ' ⚡ 使用者插話給 ' + name(e.to) + '：' + e.text);
      else if (e.type === 'note') L.push('- ' + fmt(e.ts) + ' 📌 使用者加入任務指示：' + e.text);
      else if (e.type === 'awaiting' && e.final && isMember(t)) L.push('- ' + fmt(e.ts) + ' 🔔 ' + name(e.from) + ' 說做完了，等使用者驗收');
      else if (e.type === 'wait_tool') L.push('- ' + fmt(e.ts) + ' 🧩 等工具：' + e.text);
      else if (e.type === 'wait') L.push('- ' + fmt(e.ts) + ' ⏳ ' + name(e.agent) + ' 在等使用者：' + e.text);
      else if (e.type === 'error') L.push('- ' + fmt(e.ts) + ' ⚠️ ' + e.text);
      else if (e.type === 'checks') L.push('- ' + fmt(e.ts) + ' 🧪 自動檢查' + (e.ok ? '通過' : '沒通過') + '（' + name(e.agent) + '）：' + String(e.text || '').replace(/\n/g, '；'));
      else if (e.type === 'budget') L.push('- ' + fmt(e.ts) + ' ⏸ 超出預算：' + e.text);
      else if (e.type === 'done') L.push('- ' + fmt(e.ts) + ' 🎉 任務完成');
      else if (e.type === 'stopped') L.push('- ' + fmt(e.ts) + ' ⏹ 任務停止');
    }
    if (t.summary) L.push('', '## 最終總結', '', t.summary);
    return L.join('\n') + '\n';
  }
  function writeTaskFile(t) {
    try { const f = path.join(t.workspace, taskDocName(t)); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, taskMarkdown(t)); } catch {}
    try { fs.mkdirSync(path.join(ctx.DATA_DIR, 'tasks'), { recursive: true }); fs.writeFileSync(path.join(ctx.DATA_DIR, 'tasks', 'task-' + t.id + '.md'), taskMarkdown(t)); } catch {}
  }
  function workflowMarkdown(team) {
    const w = team.workflow, stage = (id) => w.stages.find((s) => s.id === id);
    const L = ['# 工作流程：' + w.name + '（' + team.name + '）', '', '> 由 Agent Chat 的「⚙️ 工作流程」產生，請在網頁上修改。', '', '## 成員', ''];
    for (const a of teamMembers(team.id)) L.push('- ' + a.name + '：' + (a.role || '') + '（' + [a.engine, a.model || '預設模型', a.effort].filter(Boolean).join(' · ') + '）');
    L.push('', '## 階段', '');
    w.stages.forEach((s, i) => {
      L.push('### ' + (i + 1) + '. ' + s.name + '（負責：' + name(s.owner) + '）', '');
      if (s.goal) L.push('- 要做什麼：' + s.goal);
      if (s.deliverable) L.push('- 交付物：' + s.deliverable);
      L.push('- 完成後交給：' + (s.next.length ? s.next.map((n) => (stage(n) || {}).name).join('、') : '（最後階段，向使用者總結）'));
      if (s.approval) L.push('- 交出前需要使用者核准');
      if (s.checks && s.checks.length) L.push('- 自動檢查（全部通過才交出）：' + s.checks.map((c) => '`' + c.command + '`').join('、'));
      L.push('');
    });
    if (w.notes) L.push('## 其他規則', '', w.notes, '');
    L.push('## 交接格式', '', '```', '【交接】', '給：<下一位成員的名字>', '內容：<完成了什麼、相關檔案、對方要做什麼、驗收標準>', '```', '');
    return L.join('\n');
  }
  function writeWorkflowDocs() {
    // 每個小組寫進自己成員的工作資料夾；共用資料夾時第二個以後的小組寫 WORKFLOW-小組名.md
    for (const team of teams()) {
      const md = workflowMarkdown(team);
      for (const dir of new Set(teamMembers(team.id).map((a) => a.cwd))) {
        try { fs.writeFileSync(path.join(dir, docName(dir, team, 'WORKFLOW.md')), md); } catch {}
      }
    }
  }
  // 套用新流程之前：把現在的版本存進 workflow-history（失敗就丟錯，呼叫端不套用）
  function backupWorkflow(teamId) {
    const team = ctx.teamById(teamId);
    if (!team || !team.workflow) return;
    fs.mkdirSync(HIST, { recursive: true });
    const d = new Date();
    const stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '-' + String(d.getMilliseconds()).padStart(3, '0');
    jsonstore.writeFileAtomic(path.join(HIST, 'workflow-' + team.id + '-' + stamp + '.json'), JSON.stringify(team.workflow, null, 2));
  }
  // 上一版流程：備份裡最新、而且和現在不一樣的那一份（沒有就 null）
  function previousWorkflow(teamId) {
    const team = ctx.teamById(teamId);
    if (!team) return null;
    const re = /^workflow-(.+?)-(\d{8}-\d{6}(?:-\d{3})?)\.json$/, now = JSON.stringify(team.workflow);
    let files = []; try { files = fs.readdirSync(HIST); } catch { return null; }
    const mine = files.map((f) => { const m = re.exec(f); return m && m[1] === team.id ? { f, at: m[2] } : null; }).filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : -1));
    for (const { f, at } of mine) {
      try {
        const w = JSON.parse(fs.readFileSync(path.join(HIST, f), 'utf8'));
        if (!w || !Array.isArray(w.stages) || !w.stages.length || isUntouched(w) || JSON.stringify(w) === now) continue;
        return { at: at.slice(0, 4) + '/' + at.slice(4, 6) + '/' + at.slice(6, 8) + ' ' + at.slice(9, 11) + ':' + at.slice(11, 13), workflow: cleanWorkflow(w, teamMembers(team.id)) };
      } catch {}
    }
    return null;
  }
  // 新流程會不會弄壞進行中的任務：任務正在用的階段（目前的、等核准的兩邊、正在檢查的）被刪掉或沒有負責人
  function workflowConflict(teamId, next) {
    const t = activeOf(teamId);
    if (!t) return '';
    const used = new Set([t.stageId, t.pending && t.pending.fromStage, t.pending && t.pending.toStage, t.checking && t.checking.stageId].filter(Boolean));
    const cur = wf(t).stages;
    const broken = cur.filter((s) => used.has(s.id) && s.owner && !(next.stages.find((x) => x.id === s.id) || {}).owner).map((s) => '「' + s.name + '」');
    return broken.length ? '任務 #' + t.id + ' 正在用' + broken.join('、') + '階段，新的流程把它刪掉或沒有指定負責人。請等任務結束（或先停止任務）再套用' : '';
  }

  const summary = (t) => t && ({
    id: t.id, title: t.title, goal: t.goal, status: t.status, statusText: STATUS_TEXT[t.status], stageId: t.stageId,
    teamId: isMember(t) ? null : teamOf(t).id, teamName: isMember(t) ? '' : teamOf(t).name, memberId: isMember(t) ? t.owner.id : null,
    waitingFor: t.waitingFor || null, pending: t.pending || null, turns: t.turns || 0, note: t.note || null,
    createdAt: t.createdAt, updatedAt: t.updatedAt, notes: t.notes || [], checking: t.checking || null,
    visits: t.visits || {}, checkFails: t.checkFails || {}, extraBudget: t.extraBudget || 0,
    owner: t.owner || { type: 'team', id: teamOf(t).id }, ownerName: isMember(t) ? name(t.owner.id) : teamOf(t).name,
    criteria: t.criteria || [], blocked: t.blocked || null, blockedText: t.blocked ? BLOCK_TEXT[t.blocked.kind] || t.blocked.kind : '', runCount: t.runCount || 0,
    done: [...new Set(t.log.filter((e) => e.type === 'handoff').map((e) => e.fromStage))],
  });

  return {
    promptHeader, brief, snapshotFor, onToolEnd, memberMessage,
    isMemberTask: (id) => isMember(get(id)),
    isLive: (id) => { const t = get(id); return !!t && ACTIVE.includes(t.status); },
    memberActives: (agentId) => memberActives(agentId).map(summary), onTurnDone, docName,
    // 唯讀成員的檢查：工作資料夾與所有額外資料夾一輪前後有沒有檔案被改
    snapshotAll: (agent) => snapshot([{ dir: agent.cwd, prefix: '' }, ...(agent.extraDirs || []).map((d) => ({ dir: d.path, prefix: '[' + path.basename(d.path) + ']' }))]),
    diffSnapshots,
    taskDocName: (id) => { const t = get(id); return t ? taskDocName(t) : 'TASK.md'; }, noteInterrupt, addNote, start, approve, reject, reply, stop, backupWorkflow, previousWorkflow, workflowConflict, writeWorkflowDocs,
    // 相容舊介面：active() 是最近更新的一件；actives() 是所有小組進行中的任務
    active: () => summary(actives().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]),
    actives: () => actives().map(summary),
    // 專案暫停的時間不算進任務的時間預算（teamId 空白 = 所有小組）
    addPausedTime: (ms, teamId) => { for (const t of actives()) if (!teamId || t.teamId === teamId) { t.pausedMs = (t.pausedMs || 0) + ms; } save(); },
    activeOf: (teamId) => summary(activeOf(teamId)),
    list: () => store.tasks.slice(-20).reverse().map(summary),
    // 詳細：含執行紀錄（最近 300 筆）；已封存的任務從 archive.jsonl 找
    detail: (id) => {
      const t = get(id) || readArchived(id);
      return t ? { task: { ...summary(t), archived: !get(id) }, markdown: taskMarkdown(t), runs: readRuns(t.id, 300) } : null;
    },
    runs: (id, limit) => readRuns(id, limit),
    STATUS_TEXT,
  };
};

exports.normalizeWorkflow = normalizeWorkflow;
exports.cleanCriteria = cleanCriteria;
exports.cleanWorkflow = cleanWorkflow;
exports.isUntouched = isUntouched;
exports.DEFAULT_STAGES = DEFAULT_STAGES;
