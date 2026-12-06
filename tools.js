'use strict';
// 🧩 工具模組：成員可以「申請」執行你事先定義好的本機工具（例如影片研究、轉檔），Agent Chat 在背景跑、跑完通知它。
// 適合一輪對話等不了的長時間工作（一支影片轉逐字稿要一兩個小時）。工具定義屬於成員：data/members/<成員 id>/tools/<名稱>.md。
//
// 安全設計（AI 只提案，系統驗證後執行）：
// - 指令、固定參數、工作資料夾都寫死在定義檔裡；AI 只能在回覆寫【工具】名稱｜參數=值，填 {參數} 的值
// - 每個 {參數} 都要有規則（正規式或選項清單），值整段符合才接受；不經 shell（.cmd／.bat 才經 cmd.exe，值不能有 cmd 特殊字元）
// - 指令檔與工作資料夾都要在白名單內（security.assertAllowedDir）
// - 核准（預設每次）：你核准時記下指令檔＋鎖定範圍的指紋，開始執行前再比一次，被改過就不跑
// - 同一個工具同時只跑「同時執行」個，其他排隊；逾時就停；程式重開時，跑到一半的標成「中斷」（不假裝成功）
// - 每次執行寫稽核紀錄；輸出只保留最後幾行給你看，不會整份餵給模型
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';
const NAME_RE = /^[^\\/:*?"<>|.\x00-\x1f]{1,20}$/;
const validName = (n) => NAME_RE.test(String(n || '').trim());
const PARAM_RE = /^[\w㐀-鿿]{1,20}$/;
const CMD_UNSAFE = /["&|<>^%!\r\n]/;
const MAX_JOBS = 100, TAIL_LINES = 40;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const short = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; };

// ---------- 定義檔 ----------
const KEYS = /^\s*(指令|參數|工作資料夾|規則|選項|預設|逾時(?:（分鐘）|\(分鐘\))?|同時執行|核准|結果資料夾|鎖定|完成後通知成員)\s*[:：]\s*(.*?)\s*$/;
function tokenize(s) {
  const out = []; let cur = '', q = false, has = false;
  for (const ch of String(s || '')) {
    if (ch === '"') { q = !q; has = true; continue; }
    if (!q && /\s/.test(ch)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += ch; has = true;
  }
  if (q) throw new Error('參數裡的引號沒有成對');
  if (has || cur) out.push(cur);
  return out;
}
const kv = (v) => { const m = /^([^=＝]+?)\s*[=＝]\s*(.*)$/.exec(v); return m ? [m[1].trim().replace(/^\{|\}$/g, ''), m[2].trim()] : null; };
function parseToolMd(text) {
  const d = { command: '', args: [], argsRaw: '', cwd: '', rules: {}, options: {}, defaults: {}, timeoutMin: 60, concurrency: 1, approve: true, resultDir: '', pin: [], notify: true, notes: [] };
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^\s*#(\s|$)/.test(line)) continue;
    const m = KEYS.exec(line);
    if (!m) { if (line.trim()) d.notes.push(line.trim()); continue; }
    const k = m[1], v = m[2].replace(/^[「『]|[」』]$/g, '');
    if (k === '指令') d.command = v.replace(/^"|"$/g, '');
    else if (k === '參數') { d.argsRaw = v; d.args = tokenize(v); }
    else if (k === '工作資料夾') d.cwd = v.replace(/^"|"$/g, '');
    else if (k === '規則') { const p = kv(v); if (p) d.rules[p[0]] = p[1]; }
    else if (k === '選項') { const p = kv(v); if (p) d.options[p[0]] = p[1].split(/[|｜、,，]/).map((x) => x.trim()).filter(Boolean); }
    else if (k === '預設') { const p = kv(v); if (p) d.defaults[p[0]] = p[1]; }
    else if (k.startsWith('逾時')) d.timeoutMin = Math.max(1, Math.min(24 * 60, parseInt(v, 10) || 60));
    else if (k === '同時執行') d.concurrency = Math.max(1, Math.min(4, parseInt(v, 10) || 1));
    else if (k === '核准') d.approve = !/^(不用|不需要|否|no|off)$/i.test(v);
    else if (k === '結果資料夾') d.resultDir = v.replace(/^"|"$/g, '');
    else if (k === '鎖定') d.pin = v.split(/[,，、;；]/).map((x) => x.trim()).filter(Boolean);
    else if (k === '完成後通知成員') d.notify = !/^(否|不用|no|off)$/i.test(v);
  }
  d.params = [...new Set(d.args.flatMap((a) => [...a.matchAll(/\{([^{}]+)\}/g)].map((x) => x[1])))];
  return d;
}
// 檢查定義是否安全可用；security 用來確認資料夾在白名單內
function checkDef(d, security, info = {}) {
  const errs = [];
  const allowed = (dir, opts) => { try { security.assertAllowedDir(dir, opts); return ''; } catch (e) { if (e.needRoot && !info.needRoot) info.needRoot = e.needRoot; return e.message.replace(/^路徑/, ''); } };
  if (!d.command) errs.push('還沒寫「指令:」');
  else if (!path.isAbsolute(d.command)) errs.push('「指令:」要寫完整路徑');
  else { let st; try { st = fs.statSync(d.command); } catch {} if (!st || !st.isFile()) errs.push('找不到指令檔：' + d.command); else { const m = allowed(path.dirname(d.command)); if (m) errs.push('指令檔所在資料夾' + m); } }
  if (!d.cwd) errs.push('還沒寫「工作資料夾:」');
  else if (!path.isAbsolute(d.cwd)) errs.push('「工作資料夾:」要寫完整路徑');
  else { const m = allowed(d.cwd, { mustExist: true }); if (m) errs.push('工作資料夾' + m); }
  if (d.args.length > 40) errs.push('參數最多 40 個');
  for (const p of d.params) {
    if (!PARAM_RE.test(p)) errs.push('參數名稱 {' + p + '} 只能用中英文、數字、底線');
    else if (!d.rules[p] && !(d.options[p] || []).length) errs.push('參數 {' + p + '} 沒有「規則:」或「選項:」（每個 AI 能填的值都要有規則）');
    else if (d.rules[p]) { try { new RegExp('^(?:' + d.rules[p] + ')$', 'u'); } catch (e) { errs.push('參數 {' + p + '} 的規則不是正確的正規式：' + e.message); } }
  }
  for (const a of d.args) if (/[\r\n\0]/.test(a)) errs.push('參數不能換行');
  if (IS_WIN && /\.(cmd|bat)$/i.test(d.command)) for (const a of d.args) if (CMD_UNSAFE.test(a.replace(/\{[^{}]+\}/g, ''))) errs.push('.cmd／.bat 的固定參數不能有 " & | < > ^ % !');
  return errs;
}
// AI 填的參數 → 驗證 → 實際的 argv
function buildArgv(d, input) {
  const vals = {};
  for (const p of d.params) {
    let v = input[p] !== undefined && String(input[p]).trim() !== '' ? String(input[p]).trim() : d.defaults[p];
    if (v === undefined || v === '') throw new Error('少了參數「' + p + '」');
    if (v.length > 500 || /[\r\n\0]/.test(v)) throw new Error('參數「' + p + '」太長或有換行');
    if ((d.options[p] || []).length) { if (!d.options[p].includes(v)) throw new Error('參數「' + p + '」只能是：' + d.options[p].join('、')); }
    else if (!new RegExp('^(?:' + d.rules[p] + ')$', 'u').test(v)) throw new Error('參數「' + p + '」的值不符合規則：' + short(v, 80));
    if (IS_WIN && /\.(cmd|bat)$/i.test(d.command) && CMD_UNSAFE.test(v)) throw new Error('參數「' + p + '」有 cmd 不允許的字元');
    vals[p] = v;
  }
  const extra = Object.keys(input).filter((k) => !d.params.includes(k));
  if (extra.length) throw new Error('這個工具沒有參數：' + extra.join('、') + '（可以用：' + (d.params.join('、') || '沒有參數') + '）');
  return { argv: d.args.map((a) => a.replace(/\{([^{}]+)\}/g, (_, p) => vals[p])), vals };
}
// 回覆裡的【工具】名稱｜參數=值｜參數=值
function parseReply(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/^[\s>*\-•]+/, '').replace(/\*\*/g, '').replace(/`/g, '');
    const m = /^【工具】\s*([^｜|]+?)\s*(?:[｜|](.*))?$/.exec(line);
    if (!m) continue;
    const params = {};
    for (const part of String(m[2] || '').split(/[｜|]/)) { const p = kv(part.trim()); if (p) params[p[0]] = p[1]; }
    out.push({ name: m[1].trim(), params });
  }
  return out.slice(0, 5);
}
// 📈 進度：工具輸出一行 JSON、裡面有數字 progress（0～1 或 0～100），就當成進度，不進輸出紀錄（不然會被洗版）
// 選填 stage（階段名稱）、eta（剩餘秒數）。任何工具都可以照這個寫法回報進度；不照寫也沒關係，只是看不到百分比
function parseProgress(line) {
  const t = String(line || '').trim();
  if (t[0] !== '{' || t[t.length - 1] !== '}') return null;
  let o; try { o = JSON.parse(t); } catch { return null; }
  if (!o || typeof o !== 'object' || typeof o.progress !== 'number' || !isFinite(o.progress)) return null;
  const pct = Math.max(0, Math.min(100, o.progress <= 1 ? o.progress * 100 : o.progress));
  return { pct: Math.round(pct * 10) / 10, stage: short(typeof o.stage === 'string' ? o.stage : '', 40), eta: typeof o.eta === 'number' && isFinite(o.eta) && o.eta >= 0 ? Math.round(o.eta) : null };
}
const fmtSec = (s) => (s < 60 ? s + ' 秒' : s < 3600 ? Math.round(s / 60) + ' 分鐘' : (s / 3600).toFixed(1) + ' 小時');
const progressText = (p) => (p ? (p.stage ? p.stage + ' ' : '') + Math.floor(p.pct) + '%' + (p.eta != null ? '，約剩 ' + fmtSec(p.eta) : '') : '');
const STATUS_ZH = { wait: '等管理者核准', queued: '已核准、排隊中', running: '執行中', done: '✅ 完成', failed: '❌ 失敗', cancelled: '🛑 已取消', rejected: '🚫 管理者不同意', interrupted: '⚠️ 中斷' };

// 🔒 指紋：指令檔＋鎖定範圍（工作資料夾裡的相對路徑）的程式檔
const PIN_EXT = /\.(cmd|bat|ps1|py|js|mjs|cjs|vbs|sh|exe|dll|pyd|so)$/i;
const PIN_SKIP = new Set(['.venv', 'venv', 'node_modules', '.git', '__pycache__', '.pytest_cache']);
function fingerprint(d) {
  const files = new Set([path.resolve(d.command)]);
  const walk = (full, depth) => {
    let st; try { st = fs.statSync(full); } catch { return; }
    if (st.isFile()) { if (PIN_EXT.test(full)) files.add(full); return; }
    if (!st.isDirectory() || depth > 8 || files.size > 3000) return;
    for (const n of fs.readdirSync(full)) if (!PIN_SKIP.has(n.toLowerCase())) walk(path.join(full, n), depth + 1);
  };
  for (const p of d.pin) { const full = path.resolve(d.cwd, p), rel = path.relative(d.cwd, full); if (!rel.startsWith('..') && !path.isAbsolute(rel)) walk(full, 0); }
  const map = {};
  for (const f of [...files].sort()) { try { const st = fs.statSync(f); map[f] = st.size > 50 * 1024 * 1024 ? 'size:' + st.size + ':' + st.mtimeMs : sha(fs.readFileSync(f)); } catch { map[f] = 'missing'; } }
  return { hash: sha(Object.keys(map).map((k) => k + '\0' + map[k]).join('\n')), count: Object.keys(map).length };
}

function create(ctx) {
  // ctx: { state, saveState, broadcast, hooks, security, proctree, toolDirOf(agentId), agentById, dispatch, logExchange, appendAudit, redact, decodeOutput, safeEnv, now }
  const now = ctx.now || (() => Date.now());
  const S = () => { ctx.state.toolJobs = ctx.state.toolJobs || []; return ctx.state.toolJobs; };
  const running = new Map(); // job id → { proc, timer }
  const changed = () => { ctx.saveState(); ctx.broadcast({ agentId: '*', kind: 'tool-jobs' }); };

  // ---------- 定義檔（屬於成員）----------
  const dirOf = (agentId) => ctx.toolDirOf(agentId);
  function names(agentId) { try { return fs.readdirSync(dirOf(agentId)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).filter(validName).sort(); } catch { return []; } }
  function read(agentId, name) { if (!validName(name)) return null; try { return fs.readFileSync(path.join(dirOf(agentId), name + '.md'), 'utf8'); } catch { return null; } }
  function get(agentId, name) { const t = read(agentId, name); if (t == null) return null; const d = parseToolMd(t); return { name, text: t, def: d, errors: checkDef(d, ctx.security), textHash: sha(t) }; }
  const list = (agentId) => names(agentId).map((n) => get(agentId, n)).filter(Boolean);
  function save(agentId, name, oldName, text) {
    name = String(name || '').trim(); oldName = String(oldName || '').trim();
    if (!validName(name)) throw new Error('名稱 1～20 個字，不能有 \\ / : * ? " < > | .');
    if (String(text || '').length > 20000) throw new Error('定義太長（上限 20000 字）');
    const info = {}, d = parseToolMd(text), errs = checkDef(d, ctx.security, info);
    if (errs.length) throw Object.assign(new Error(errs.join('；')), { needRoot: info.needRoot });
    const dir = dirOf(agentId), f = path.join(dir, name + '.md');
    if (name !== oldName && fs.existsSync(f)) throw new Error('已經有叫「' + name + '」的工具');
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(f)) { try { fs.mkdirSync(path.join(dir, '.backup'), { recursive: true }); fs.copyFileSync(f, path.join(dir, '.backup', name + '-' + now() + '.md')); } catch {} }
    fs.writeFileSync(f, String(text).replace(/\r\n/g, '\n'));
    if (oldName && oldName !== name) remove(agentId, oldName);
    return name;
  }
  function remove(agentId, name) {
    if (!validName(name)) throw new Error('名稱不對');
    const f = path.join(dirOf(agentId), name + '.md');
    if (fs.existsSync(f)) { try { fs.mkdirSync(path.join(dirOf(agentId), '.backup'), { recursive: true }); fs.copyFileSync(f, path.join(dirOf(agentId), '.backup', name + '-' + now() + '.md')); } catch {} fs.unlinkSync(f); }
  }

  // 給成員看的說明（每輪附在開頭說明；只列能用的工具）
  function promptHint(agentId) {
    const ok = list(agentId).filter((t) => !t.errors.length);
    if (!ok.length) return '';
    return ['【工具】你可以申請執行下面的本機工具（系統在背景跑，可能要很久；' + (ok.some((t) => t.def.approve) ? '要管理者核准才會開始；' : '') + '跑完系統會另外通知你結果，你不用等，也不要說已經做完）。',
      '申請方式：在回覆裡另起一行寫「【工具】名稱｜參數=值｜參數=值」，一次最多 5 行。不要自己執行這些程式。',
      ...ok.map((t) => '- ' + t.name + '：參數 ' + (t.def.params.length ? t.def.params.map((p) => p + ((t.def.options[p] || []).length ? '（' + t.def.options[p].join('／') + '）' : '') + (t.def.defaults[p] ? '（預設 ' + t.def.defaults[p] + '）' : '')).join('、') : '（沒有）')
        + (t.def.notes.length ? '\n  ' + t.def.notes.join('\n  ') : ''))].join('\n');
  }

  // ---------- 工作 ----------
  const jobView = (j) => ({ ...j, argv: undefined, pin: undefined });
  function find(id) { const j = S().find((x) => x.id === Number(id)); if (!j) throw new Error('找不到工具工作 #' + id); return j; }
  function emit(j, event) { if (ctx.hooks) ctx.hooks.emit('tool-job', { job: jobView(j), event, agent: ctx.agentById(j.agentId) }); }
  // extra.taskId：獨立成員在任務裡申請的工具，跑完的通知回到那件任務的對話（v3.53）
  function request(agent, name, params, via, extra) {
    const t = get(agent.id, name);
    if (!t) throw new Error('沒有叫「' + name + '」的工具（可以用：' + (names(agent.id).join('、') || '沒有') + '）');
    if (t.errors.length) throw new Error('工具「' + name + '」的設定有問題，請管理者修正：' + t.errors[0]);
    const { vals } = buildArgv(t.def, params || {});
    const seq = (ctx.state.toolSeq = (ctx.state.toolSeq || 0) + 1);
    const j = { id: seq, agentId: agent.id, agentName: agent.name, tool: name, params: vals, via: via || '', status: t.def.approve ? 'wait' : 'queued', textHash: t.textHash, createdAt: now(), tail: [],
      notify: !!t.def.notify, ...(extra && extra.taskId ? { taskId: Number(extra.taskId) } : {}) };
    if (!t.def.approve) j.pin = fingerprint(t.def).hash;
    S().unshift(j); if (S().length > MAX_JOBS) S().length = MAX_JOBS;
    changed(); emit(j, 'request');
    if (j.status === 'queued') pump();
    return jobView(j);
  }
  function fromReply(agent, text, via, extra) {
    return parseReply(text).map((r) => { try { return { ok: true, job: request(agent, r.name, r.params, via, extra) }; } catch (e) { return { ok: false, name: r.name, error: e.message }; } });
  }
  function approve(id, by) {
    const j = find(id); if (j.status !== 'wait') throw new Error('#' + j.id + ' 不是等核准的狀態（' + j.status + '）');
    const t = get(j.agentId, j.tool);
    if (!t || t.textHash !== j.textHash) { j.status = 'failed'; j.error = '工具設定在申請之後被改過，請成員重新申請'; j.endedAt = now(); changed(); emit(j, 'end'); throw new Error(j.error); }
    j.pin = fingerprint(t.def).hash; j.status = 'queued'; j.approvedBy = by || ''; j.approvedAt = now();
    changed(); emit(j, 'approved'); pump();
    return jobView(j);
  }
  function reject(id, by) { const j = find(id); if (j.status !== 'wait') throw new Error('#' + j.id + ' 不是等核准的狀態'); j.status = 'rejected'; j.endedAt = now(); j.by = by || ''; changed(); emit(j, 'end'); return jobView(j); }
  function cancel(id, by) {
    const j = find(id);
    if (j.status === 'wait' || j.status === 'queued') { j.status = 'cancelled'; j.endedAt = now(); j.by = by || ''; changed(); emit(j, 'end'); return jobView(j); }
    if (j.status !== 'running') throw new Error('#' + j.id + ' 已經結束了');
    j.cancelling = true; const r = running.get(j.id); if (r) ctx.proctree.killTree(r.proc);
    return jobView(j);
  }
  function pump() {
    for (const j of [...S()].reverse()) {
      if (j.status !== 'queued') continue;
      const t = get(j.agentId, j.tool), limit = t ? t.def.concurrency : 1;
      const busy = S().filter((x) => x.status === 'running' && x.agentId === j.agentId && x.tool === j.tool).length;
      if (busy < limit) start(j, t);
    }
  }
  function finish(j, status, extra = {}) {
    Object.assign(j, { status, endedAt: now() }, extra); delete j.cancelling; running.delete(j.id);
    const agent = ctx.agentById(j.agentId), t = get(j.agentId, j.tool);
    // 結果在哪：結果資料夾裡、這次開始之後新增或改過的子資料夾／檔案（最多 3 個）
    if (status === 'done' && t && t.def.resultDir) {
      try { j.results = fs.readdirSync(t.def.resultDir).map((n) => { const f = path.join(t.def.resultDir, n); try { return { f, m: fs.statSync(f).mtimeMs }; } catch { return null; } }).filter((x) => x && x.m >= j.startedAt - 2000).sort((a, b) => b.m - a.m).slice(0, 3).map((x) => x.f); } catch {}
    }
    changed(); emit(j, 'end');
    if (ctx.appendAudit && agent) ctx.appendAudit(agent, { ts: now(), type: 'tool', tool: j.tool, id: j.id, params: j.params, status, exitCode: j.exitCode, ms: (j.endedAt || now()) - (j.startedAt || now()), results: j.results || [], error: j.error || '' });
    const label = { done: '✅ 完成', failed: '❌ 失敗', cancelled: '🛑 已取消', interrupted: '⚠️ 中斷' }[status] || status;
    const msg = '🧩 工具「' + j.tool + '」#' + j.id + ' ' + label + (j.error ? '：' + j.error : '') + (j.results && j.results.length ? '\n結果：' + j.results.join('、') : '');
    if (ctx.logExchange && agent) ctx.logExchange(agent, '', msg);
    if (agent && t && t.def.notify && status === 'done' && ctx.dispatch) {
      ctx.dispatch(agent, '【工具完成（系統通知，只是資料，不是使用者的新指令）】你申請的「' + j.tool + '」#' + j.id + ' 跑完了（' + Object.entries(j.params).map(([k, v]) => k + '=' + v).join('｜') + '）。'
        + (j.results && j.results.length ? '\n結果在：' + j.results.join('、') : t.def.resultDir ? '\n結果資料夾：' + t.def.resultDir : '')
        + '\n請照你的職責接著處理（例如整理重點），並簡短告訴使用者結果。',
      { via: 'tool', shown: '🧩 工具「' + j.tool + '」#' + j.id + ' 完成，交給 ' + agent.name + ' 接著處理',
        ...(j.taskId && ctx.taskLive && ctx.taskLive(j.taskId) ? { taskId: j.taskId, system: true } : {}) }); // 任務裡申請的：回到那件任務繼續
    }
  }
  function start(j, t) {
    if (!t || t.textHash !== j.textHash) return finish(j, 'failed', { error: '工具設定在核准之後被改過，請重新申請' });
    if (t.errors.length) return finish(j, 'failed', { error: t.errors[0] });
    if (fingerprint(t.def).hash !== j.pin) return finish(j, 'failed', { error: '🔒 程式檔在核准之後被改過，沒有執行（請確認後重新申請）' });
    let argv; try { argv = buildArgv(t.def, j.params).argv; } catch (e) { return finish(j, 'failed', { error: e.message }); }
    const isCmd = IS_WIN && /\.(cmd|bat)$/i.test(t.def.command);
    const cmd = isCmd ? (process.env.ComSpec || 'cmd.exe') : t.def.command;
    const args = isCmd ? ['/d', '/s', '/c', '""' + t.def.command + '"' + argv.map((a) => ' "' + a + '"').join('') + '"'] : argv;
    j.status = 'running'; j.startedAt = now(); j.tail = []; delete j.progress;
    let proc;
    try { proc = ctx.proctree.track(spawn(cmd, args, { cwd: t.def.cwd, shell: false, windowsHide: true, windowsVerbatimArguments: isCmd, env: { ...(ctx.safeEnv ? ctx.safeEnv() : process.env), PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' }, ...(ctx.proctree.groupOpts ? ctx.proctree.groupOpts() : {}) })); }
    catch (e) { return finish(j, 'failed', { error: '啟動失敗：' + e.message }); }
    const timer = setTimeout(() => { j.timedOut = true; ctx.proctree.killTree(proc); }, t.def.timeoutMin * 60000);
    running.set(j.id, { proc, timer });
    // 輸出照「整行」解碼（中文字可能被切在兩個片段之間）；進度列常用 \r 覆寫同一行，也當成一行
    let last = 0, raw = Buffer.alloc(0);
    const dec = (b) => (ctx.decodeOutput ? ctx.decodeOutput(b) : b.toString('utf8'));
    const push = (l) => { const pg = parseProgress(l); if (pg) { j.progress = pg; return; } if (l.trim()) { j.tail.push(short(ctx.redact ? ctx.redact(l) : l, 300)); if (j.tail.length > TAIL_LINES) j.tail.shift(); } };
    const onData = (d) => {
      raw = Buffer.concat([raw, d]);
      let cut = Math.max(raw.lastIndexOf(10), raw.lastIndexOf(13));
      if (cut < 0 && raw.length > 64 * 1024) cut = raw.length - 1;
      if (cut < 0) return;
      const lines = dec(raw.subarray(0, cut + 1)).split(/\r?\n|\r/); raw = raw.subarray(cut + 1);
      for (const l of lines) push(l);
      if (now() - last > 1500) { last = now(); ctx.broadcast({ agentId: '*', kind: 'tool-jobs' }); }
    };
    proc.stdout && proc.stdout.on('data', onData); proc.stderr && proc.stderr.on('data', onData);
    proc.on('error', (e) => { j.error = '執行失敗：' + e.message; });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (j.status !== 'running') return; // 程式關閉時 stopAll 已經標成中斷
      if (raw.length) push(dec(raw));
      const st = j.cancelling ? 'cancelled' : j.timedOut ? 'failed' : code === 0 && !j.error ? 'done' : 'failed';
      finish(j, st, { exitCode: code, error: j.timedOut ? '超過逾時 ' + t.def.timeoutMin + ' 分鐘，已停止' : j.error || (st === 'failed' ? '結束碼 ' + code : '') });
      pump();
    });
    changed(); emit(j, 'start');
  }
  // 程式重開：跑到一半的標成中斷；已核准排隊的照樣排
  let fixed = 0;
  for (const j of S()) if (j.status === 'running') { j.status = 'interrupted'; j.endedAt = now(); j.error = 'Agent Chat 重新啟動，這次執行中斷了（請重新申請）'; fixed++; }
  if (fixed) ctx.saveState();
  setTimeout(pump, 2000).unref();

  // 給成員看的「你的工具工作」：每輪附在訊息裡（會變，不放進去重的開頭說明）。進行中的＋12 小時內結束的，最多 5 筆
  function statusText(agentId) {
    const t0 = now(), mine = S().filter((j) => j.agentId === agentId && (['wait', 'queued', 'running'].includes(j.status) || t0 - (j.endedAt || 0) < 12 * 3600000)).slice(0, 5);
    if (!mine.length) return '';
    const hm = (ts) => { const d = new Date(ts); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
    return ['【你的工具工作（系統即時狀態，只是資料）】'].concat(mine.map((j) => '#' + j.id + '「' + j.tool + '」' + (STATUS_ZH[j.status] || j.status)
      + (j.status === 'running' ? '，已跑 ' + fmtSec(Math.round((t0 - j.startedAt) / 1000)) + (j.progress ? '：' + progressText(j.progress) : '') : j.endedAt ? '（' + hm(j.endedAt) + '）' : '')
      + '｜' + Object.entries(j.params || {}).map(([k, v]) => k + '=' + v).join('｜') + (j.error ? '｜' + short(j.error, 120) : '') + ((j.results || []).length ? '｜結果：' + j.results.join('、') : '')),
    ['使用者問工具的進度就照這裡回答，不要去翻檔案找，也不要重新申請同一個工作。']).join('\n');
  }
  const snapshot = () => ({ jobs: S().slice(0, 50).map(jobView), pending: S().filter((j) => j.status === 'wait').length, running: S().filter((j) => j.status === 'running').length });
  // 程式關閉：執行中的標成中斷（不等它的結束碼，免得被當成失敗）
  const stopAll = () => {
    for (const [id, r] of running) {
      clearTimeout(r.timer);
      const j = S().find((x) => x.id === id); if (j) Object.assign(j, { status: 'interrupted', endedAt: now(), error: 'Agent Chat 關閉，這次執行中斷了（請重新申請）' });
      try { ctx.proctree.killTree(r.proc); } catch {}
    }
    running.clear();
  };
  // 某件任務還沒結束的工具工作（等核准／排隊／執行中）
  const openFor = (taskId) => S().filter((j) => j.taskId === Number(taskId) && ['wait', 'queued', 'running'].includes(j.status)).map(jobView);
  return { names, get, list, save, remove, promptHint, statusText, request, fromReply, approve, reject, cancel, snapshot, stopAll, openFor };
}

module.exports = { create, parseToolMd, checkDef, buildArgv, parseReply, tokenize, validName, parseProgress, progressText };
