'use strict';
// 💬 工作流程用說的（v3.63.0）：使用者寫一段話，請一位組員的 CLI 排成流程草稿。
//  - 一次性執行：不走 startRun（不進對話紀錄、不接續對話、不觸發轉交／動作行），在空的暫存資料夾跑，指令由引擎的 oneShot 組（唯讀）
//  - 只回草稿，不存檔；使用者在網頁按「套用」才走 PUT /api/team
//  - AI 不能動的東西由系統保住：🧪 自動檢查指令沿用原階段的；原本的 🔒 不會被拿掉，只列成建議（suggestUnlock）
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const runresult = require('./runresult');

const MAX_SAY = 4000, MAX_STAGES = 20;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

// 流程的版本：網頁開著的期間被別的分頁改過，就不能直接蓋掉
const rev = (wf) => crypto.createHash('sha1').update(JSON.stringify(wf || null)).digest('hex').slice(0, 12);
// 走不到的階段（lost）、走不到終點的階段（stuck）
function walk(stages) {
  const at = new Map(stages.map((s) => [s.id, s])), seen = new Set(stages.length ? [stages[0].id] : []);
  for (const id of seen) for (const n of at.get(id).next) if (at.has(n)) seen.add(n);
  const ends = new Set(stages.filter((s) => !s.next.length).map((s) => s.id));
  for (let grew = true; grew;) { grew = false; for (const s of stages) if (!ends.has(s.id) && s.next.some((n) => ends.has(n))) { ends.add(s.id); grew = true; } }
  return { lost: stages.filter((s) => !seen.has(s.id)), stuck: stages.filter((s) => !ends.has(s.id)) };
}

function prompt({ team, members, base, said, text }) {
  const nm = (id) => (members.find((m) => m.id === id) || {}).name || '';
  const stName = (id) => (base.stages.find((s) => s.id === id) || {}).name || '';
  const cur = base.stages.map((s) => ({ id: s.id, name: s.name, owner: nm(s.owner), goal: s.goal, deliverable: s.deliverable, approval: !!s.approval, next: s.next.map(stName).filter(Boolean) }));
  return [
    '你要幫使用者把「小組怎麼分工」的一段話排成工作流程。只回一個 JSON 物件，不要其他文字、不要使用任何工具。',
    '',
    '小組：' + team.name,
    '成員（負責人只能從這裡選，名稱要完全一樣）：',
    ...members.map((m) => '- ' + m.name + '：' + (str(m.role, 200) || '（沒有寫職責）')),
    '',
    cur.length ? '目前的流程（使用者要改的是這一份）：\n' + JSON.stringify(cur) : '目前還沒有流程，請從頭排。',
    said.length ? '\n使用者之前說過（已經反映在目前的流程裡）：\n' + said.map((x) => '- ' + x).join('\n') : '',
    '',
    '使用者現在說：',
    text,
    '',
    '回覆格式：',
    '{"stages":[{"id":"","name":"","owner":"","goal":"","deliverable":"","approval":false,"next":[]}]}',
    '規則：',
    '- 階段依執行順序排，第一個就是起點，最多 ' + MAX_STAGES + ' 個。使用者沒要求的步驟不要多加。',
    '- id：沿用目前流程的階段就填原本的 id；新的階段填空字串。使用者沒提到要改的階段，照原樣保留。',
    '- name：20 字以內，不可以重複。goal：這個階段要做什麼，寫給負責的成員看，一兩句話。deliverable：交出什麼。',
    '- owner：成員名稱。找不到適合的人就填空字串，不要硬派。',
    '- next：做完可以交給哪些階段（填階段名稱）；可以退回前面的階段；最後一個階段填 []。',
    '- approval：這個階段交出去之前，要不要先等使用者同意。使用者說「我看過才能做某件事」時，設在那件事的前一個階段。',
    '- 全部用繁體中文。',
  ].filter((x) => x !== null).join('\n');
}

// 從回覆裡找出 JSON 物件（有的模型會包在 ``` 裡或前後加一句話）
function extract(text) {
  const t = String(text || '');
  for (let i = t.indexOf('{'); i >= 0; i = t.indexOf('{', i + 1)) {
    let depth = 0, inStr = false, escd = false;
    for (let j = i; j < t.length; j++) {
      const c = t[j];
      if (inStr) { if (escd) escd = false; else if (c === '\\') escd = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try { const o = JSON.parse(t.slice(i, j + 1)); if (o && Array.isArray(o.stages)) return o; } catch {}
        break;
      }
    }
  }
  return null;
}

// AI 的回覆 → 流程草稿。不合格就丟錯（訊息給使用者看），不猜、不修
function build(text, base, members) {
  const o = extract(text);
  if (!o) throw bad('AI 沒有照格式回覆，請再試一次，或換一位成員來排');
  const src = o.stages.filter((s) => s && typeof s === 'object');
  if (!src.length) throw bad('AI 沒有排出任何階段，請把分工寫得更具體一點');
  if (src.length > MAX_STAGES) throw bad('AI 排了 ' + src.length + ' 個階段，太多了（上限 ' + MAX_STAGES + ' 個）');
  const old = new Map(base.stages.map((s) => [s.id, s])), used = new Set(), byName = new Map();
  const claimed = new Set(src.map((s) => String(s.id || '')).filter((id) => old.has(id)));
  const stages = src.map((s) => {
    const name = str(s.name, 20);
    if (!name) throw bad('AI 排的流程有階段沒有名稱，請再試一次');
    if (byName.has(name)) throw bad('排好的流程有兩個階段都叫「' + name + '」。如果現在的流程就有同名的階段，請先按「✏️ 細改」改名，再試一次');
    let id = String(s.id || '');
    if (!old.has(id)) id = (base.stages.find((x) => x.name === name && !claimed.has(x.id)) || {}).id || ''; // AI 漏填 id：同名的就是原本那個階段（🔒、🧪 才對得回來）
    if (!old.has(id) || used.has(id)) do { id = 's' + crypto.randomBytes(4).toString('hex'); } while (old.has(id) || used.has(id));
    used.add(id); byName.set(name, id);
    const was = old.get(id), who = str(s.owner, 60).replace(/^@/, '');
    const m = members.find((x) => x.name === who);
    const st = { id, name, owner: m ? m.id : '', goal: str(s.goal, 2000), deliverable: str(s.deliverable, 300), approval: s.approval === true, next: [], checks: (was && was.checks) || [] };
    if (was && was.approval && !st.approval) { st.approval = true; st.suggestUnlock = true; }
    if (who && !m) st.unknownOwner = who;
    return st;
  });
  src.forEach((s, i) => {
    for (const n of Array.isArray(s.next) ? s.next : []) {
      const id = byName.get(str(n, 20)) || (used.has(String(n)) ? String(n) : '');
      if (!id) throw bad('AI 排的「' + stages[i].name + '」要交給「' + str(n, 20) + '」，但沒有這個階段，請再試一次');
      if (id !== stages[i].id && !stages[i].next.includes(id)) stages[i].next.push(id);
    }
  });
  // 每個階段都要走得到，也都要走得完（原本就這樣的階段不擋，不然使用者永遠改不動；畫面會標出來）
  const now = walk(stages), was = walk(base.stages), names = (l) => l.map((s) => s.name).join('、');
  const fresh = (key) => now[key].filter((s) => !was[key].some((x) => x.id === s.id));
  if (fresh('lost').length) throw bad('AI 排的流程走不到「' + names(fresh('lost')) + '」，請再試一次');
  if (fresh('stuck').length) throw bad(now.stuck.length === stages.length ? 'AI 排的流程沒有最後一個階段，任務不會結束，請再試一次' : 'AI 排的流程在「' + names(fresh('stuck')) + '」會一直繞圈，請再試一次');
  return { name: str(base.name, 40), notes: str(base.notes, 4000), stages };
}

// ctx：{ engines, agentById, spawn(cmd, args, { cwd, env }), killTree, redact, isPaused(agent), cleanWorkflow, record }
function create(ctx) {
  const jobs = new Map(); // 小組 id → 目前／最後一次的結果（只在記憶體；草稿本身由網頁保管）
  const TIMEOUT = Number(process.env.FLOW_DRAFT_TIMEOUT_MS) || 180000;
  const view = (j) => (j ? { id: j.id, status: j.status, startedAt: j.startedAt, agentId: j.agentId, text: j.text, workflow: j.workflow || null, error: j.error || '' } : { status: 'none' });
  const canDraft = (agent) => !!agent && ctx.engines.canOneShot(agent.engine);

  function start({ team, members, agentId, text, said, base }) {
    text = str(text, MAX_SAY);
    if (!text) throw bad('請先寫下你想怎麼分工');
    const cur = jobs.get(team.id);
    if (cur && cur.status === 'running') throw bad('這個小組正在排流程，請等它排完或按「停止」', 409);
    members = members.filter((m) => m.engine !== 'openai'); // 本地 LLM 只做文字對話，不進工作流程（和 cleanWorkflow 一致）
    const agent = members.some((m) => m.id === agentId) ? ctx.agentById(agentId) : null; // 用執行中的成員設定（含「暫停使用」）
    if (!agent) throw bad('請選一位這個小組的成員來排');
    if (!canDraft(agent)) throw bad('目前只能請 Claude 或 Codex 成員排流程');
    if (agent.blocked) throw bad(agent.name + ' 目前暫停使用：' + agent.blocked, 409);
    if (ctx.isPaused(agent)) throw bad('專案暫停中，按「▶ 重啟」後再排流程', 409);
    const b = ctx.cleanWorkflow(base && Array.isArray(base.stages) ? base : { stages: [] }, members);
    const job = { id: crypto.randomBytes(6).toString('hex'), teamId: team.id, agentId: agent.id, text, status: 'running', startedAt: Date.now() };
    jobs.set(team.id, job);
    said = (Array.isArray(said) ? said : []).map((x) => str(x, 500)).filter(Boolean).slice(-8);
    run(job, agent, prompt({ team, members, base: b, said, text })).then((out) => {
      if (job.status !== 'running') return;
      job.workflow = build(out, b, members); job.status = 'done';
    }).catch((e) => {
      if (job.status !== 'running') return;
      job.status = 'error'; job.error = ctx.redact(e.message);
      if (!e.status) console.error('💬 排流程失敗：' + job.error);
    });
    return view(job);
  }

  function run(job, agent, input) {
    return new Promise((resolve, reject) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-flow-')); // 空的資料夾：讀不到成員的專案檔案與 CLAUDE.md
      const segments = []; let stats = {}, buf = '', err = '', timer = null, ended = false;
      const clean = () => fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }, () => {});
      const finish = (fn, v) => {
        if (ended) return; ended = true;
        clearTimeout(timer);
        clean();
        ctx.record({ type: 'run', agent: agent.id, engine: agent.engine, model: agent.model || '', taskId: null, stage: null, ms: Date.now() - job.startedAt, tools: 0, ...stats, error: fn === reject ? str(ctx.redact(v.message), 160) : null, flowDraft: true });
        fn(v);
      };
      let proc;
      try {
        const { cmd, args } = ctx.engines.oneShot(agent);
        if (!cmd) throw bad('找不到 ' + agent.engine + ' 指令，請先到「🧰 CLI 狀態」確認已經安裝');
        proc = ctx.spawn(cmd, args, { cwd: dir, env: agent.env || {} });
      } catch (e) { return finish(reject, e); }
      job.proc = proc;
      const emit = (e) => {
        if (e.kind === 'text' || e.kind === 'error' || e.kind === 'tool') segments.push({ type: e.kind, text: e.text });
        else if (e.kind === 'done' && e.stats) stats = e.stats;
      };
      const parse = ctx.engines.parser(agent);
      const line = (l) => { l = l.trim(); if (!l) return; let ev; try { ev = JSON.parse(l); } catch { return; } parse(ev, emit); };
      timer = setTimeout(() => { ctx.killTree(proc); finish(reject, bad(agent.name + ' 超過 ' + Math.round(TIMEOUT / 1000) + ' 秒還沒排好，已經停止。可以再試一次，或換一位成員')); }, TIMEOUT);
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (c) => { buf += c; let nl; while ((nl = buf.indexOf('\n')) >= 0) { line(buf.slice(0, nl)); buf = buf.slice(nl + 1); } });
      proc.stderr.on('data', (c) => { err = (err + c).slice(-2000); });
      proc.on('error', (e) => finish(reject, bad('沒辦法啟動 ' + agent.engine + '：' + e.message)));
      proc.on('close', (code) => {
        if (ended) return clean(); // 逾時：程式真的關掉後再清一次暫存資料夾（Windows 執行中刪不掉）
        line(buf);
        const r = runresult.of({ segments });
        if (r.errors.length || code !== 0) {
          const why = r.errors.join('；') || (err.trim() ? str(err.trim().split('\n').slice(-3).join(' '), 400) : '結束碼 ' + code);
          return finish(reject, bad(agent.name + ' 沒有正常完成（可能是沒登入或額度用完）：' + str(why, 500)));
        }
        finish(resolve, r.text);
      });
      proc.stdin.on('error', () => {});
      proc.stdin.end(input);
    });
  }

  function cancel(teamId) {
    const j = jobs.get(teamId);
    if (!j || j.status !== 'running') return false;
    j.status = 'cancelled';
    if (j.proc) ctx.killTree(j.proc);
    return true;
  }
  return {
    start, cancel, canDraft,
    status: (teamId) => view(jobs.get(teamId)),
    // 「立即暫停」：範圍內正在排的一起停（scope＝'all' 或小組 id）
    cancelScope: (scope) => { for (const id of jobs.keys()) if (scope === 'all' || scope === id) cancel(id); },
  };
}

module.exports = { create, build, extract, prompt, rev };
