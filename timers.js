// ⏰ 排程：定時叫某位成員做一件事（例如每小時檢查派工、每天 08:30 整理昨天的帳）
// 依照 Claude 常駐代理指南的做法：
// - 排程表（data/timers.json）只放「未來要做的事」；到期時變成一則普通訊息交給成員（和你傳訊息走同一條路）
// - 每次觸發都記下「哪一次」（firedKey），重新啟動後不會重複觸發同一次；錯過的（電腦或程式沒開）補做一次
// - 上一次還沒做完就略過這一次，不會疊在一起
// - 「做完」和「要不要通知」分開判斷：成員回【無異常】就安靜，【通知】才傳到 Telegram；跟上次一樣的通知不重複發
// - 成員可以用【排程建議】提出排程，要你核准才會生效
// - 沒事就不要叫醒成員：
//   · 前置檢查（precheck）：到點先跑一個小指令，沒有輸出 = 沒有待辦 → 跳過，不花 AI 額度；有輸出才叫醒成員並附上輸出
//   · 成員回【排程暫停】→ 排程先暫停，有新任務開始時自動恢復
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jsonstore = require('./jsonstore');
const runresult = require('./runresult');

const MIN_EVERY = 15;          // 最短每 15 分鐘一次（每次都會用到 CLI 額度）
const MAX_TIMERS = 50;
const MAX_RUNS_LOG = 300;
const DAY = 86400000;
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const fmt = (ts) => { if (!ts) return '—'; const d = new Date(ts); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm(d); };
const short = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const parseHM = (s) => { const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/); if (!m || +m[1] > 23 || +m[2] > 59) return null; return +m[1] * 60 + +m[2]; };

// ---------- 排程規則 ----------
// schedule：{ kind:'every', minutes } | { kind:'daily', time:'08:30' } | { kind:'once', at: 時間戳 }
// days：允許的星期（0=日 … 6=六），空 = 每天；hours：{ from:'08:00', to:'18:00' } 只用在 every
function cleanSchedule(input) {
  const s = input && input.schedule || {};
  const kind = ['every', 'daily', 'once'].includes(s.kind) ? s.kind : null;
  if (!kind) throw new Error('請選擇排程方式');
  const out = { kind };
  if (kind === 'every') {
    const m = Math.round(Number(s.minutes));
    if (!(m >= MIN_EVERY && m <= 7 * 24 * 60)) throw new Error('間隔要在 ' + MIN_EVERY + ' 分鐘到 7 天之間');
    out.minutes = m;
  } else if (kind === 'daily') {
    if (parseHM(s.time) == null) throw new Error('時間格式要像 08:30');
    out.time = String(s.time).padStart(5, '0');
  } else {
    const at = typeof s.at === 'number' ? s.at : Date.parse(s.at);
    if (!at || Number.isNaN(at)) throw new Error('請填寫執行時間');
    out.at = at;
  }
  const days = Array.isArray(input.days) ? [...new Set(input.days.map(Number).filter((d) => d >= 0 && d <= 6))].sort() : [];
  let hours = null;
  if (kind === 'every' && input.hours && (input.hours.from || input.hours.to)) {
    const f = parseHM(input.hours.from), t = parseHM(input.hours.to);
    if (f == null || t == null || f >= t) throw new Error('工作時間要像 08:00～18:00，而且開始要早於結束');
    hours = { from: input.hours.from.padStart(5, '0'), to: input.hours.to.padStart(5, '0') };
  }
  return { schedule: out, days: days.length === 7 ? [] : days, hours };
}

// 前置檢查指令：一行、不超過 500 字、不能有控制字元
function cleanPrecheck(v) {
  const c = String(v || '').trim();
  if (!c) return '';
  if (c.length > 500 || /[\u0000-\u001f]/.test(c)) throw new Error('前置檢查要是一行指令（500 字以內）');
  return c;
}

function describe(t) {
  const s = t.schedule || {};
  const days = t.days && t.days.length ? (t.days.join() === '1,2,3,4,5' ? '平日' : '每週' + t.days.map((d) => WEEK[d]).join('、')) : '';
  if (s.kind === 'every') {
    const every = s.minutes % 60 === 0 ? (s.minutes === 60 ? '每小時' : '每 ' + s.minutes / 60 + ' 小時') : '每 ' + s.minutes + ' 分鐘';
    return (days ? days + ' ' : '') + every + (t.hours ? '（' + t.hours.from + '～' + t.hours.to + '）' : '');
  }
  if (s.kind === 'daily') return (days || '每天') + ' ' + s.time;
  if (s.kind === 'once') return '只做一次：' + fmt(s.at);
  return '?';
}

// 在 from 之後、符合星期與工作時間的最早時間
function allowed(t, ts) {
  const d = new Date(ts);
  if (t.days && t.days.length && !t.days.includes(d.getDay())) return false;
  if (t.hours) { const m = d.getHours() * 60 + d.getMinutes(); if (m < parseHM(t.hours.from) || m > parseHM(t.hours.to)) return false; }
  return true;
}
function windowStart(t, ts) {
  // 從 ts 往後找下一個允許的時段開頭（最多看 8 天）
  for (let i = 0; i < 9; i++) {
    const d = new Date(ts); d.setDate(d.getDate() + i);
    const start = t.hours ? parseHM(t.hours.from) : 0;
    d.setHours(Math.floor(start / 60), start % 60, 0, 0);
    const cand = Math.max(d.getTime(), i === 0 ? ts : 0);
    if (allowed(t, cand)) return cand;
  }
  return null;
}
function computeNext(t, from) {
  const s = t.schedule;
  if (s.kind === 'once') return t.done ? null : s.at;
  if (s.kind === 'daily') {
    const min = parseHM(s.time);
    for (let i = 0; i < 9; i++) {
      const d = new Date(from); d.setDate(d.getDate() + i); d.setHours(Math.floor(min / 60), min % 60, 0, 0);
      if (d.getTime() > from && allowed({ days: t.days }, d.getTime())) return d.getTime();
    }
    return null;
  }
  // 能整除一小時或一天的間隔（15、30、60 分鐘、2 小時…）對齊整點：每小時 → 10:00、11:00，而不是從建立的時間開始算
  let next;
  if (60 % s.minutes === 0 || (s.minutes % 60 === 0 && 1440 % s.minutes === 0)) {
    const mid = new Date(from); mid.setHours(0, 0, 0, 0);
    const minNow = Math.floor((from - mid.getTime()) / 60000);
    next = mid.getTime() + (Math.floor(minNow / s.minutes) + 1) * s.minutes * 60000;
  } else next = from + s.minutes * 60000;
  return allowed(t, next) ? next : windowStart(t, next);
}

// 時間：15:00、下午3點、早上9點30分、晚上8點半、中午12點 → 當天的第幾分鐘（看不懂回 null）
function parseClock(s) {
  let m = /(上午|早上|早晨|中午|下午|晚上|傍晚|凌晨)?(\d{1,2})[:：](\d{2})/.exec(s) || /(上午|早上|早晨|中午|下午|晚上|傍晚|凌晨)?(\d{1,2})[點时時](半|(\d{1,2})分?)?/.exec(s);
  if (!m) return null;
  let h = +m[2], mi = 0;
  if (m[3] === '半') mi = 30; else if (m[4] != null) mi = +m[4]; else if (m[3] && /^\d+$/.test(m[3])) mi = +m[3];
  const ap = m[1] || '';
  if (/下午|晚上|傍晚/.test(ap) && h < 12) h += 12;
  else if (/中午/.test(ap) && h < 11) h += 12;
  else if (/凌晨|上午|早上|早晨/.test(ap) && h === 12) h = 0;
  return h > 23 || mi > 59 ? null : h * 60 + mi;
}
// 單次：「明天 15:00」「後天下午3點」「11/20 15:00」「2026-11-20 09:30」「週五 10:00」「下週一 09:00」「30 分鐘後」「2 小時後」
// 週的算法：週一～週日算一週；只說「週五」＝最近的一個週五（今天這個時間已過就是下週）；「下週五」＝下一週的週五
function parseOnce(s, now) {
  let m, base = null, bareWeekday = false;
  s = s.replace(/半小時/g, '30分鐘').replace(/一小時/g, '1小時').replace(/兩小時/g, '2小時');
  const rel = /(?:(\d+(?:\.\d+)?)(?:個)?小時)?(?:(\d+)分鐘?)?後$/.exec(s);
  if (rel && (rel[1] || rel[2]) && !/[明後今隔]天|週|周|禮拜|星期|\d[\/\-月]\d/.test(s)) {
    const ms = ((+rel[1] || 0) * 60 + (+rel[2] || 0)) * 60000;
    return ms >= 60000 ? { schedule: { kind: 'once', at: Math.round((now + ms) / 60000) * 60000 }, days: [] } : null;
  }
  const d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  const day = (n) => { const d = new Date(d0); d.setDate(d.getDate() + n); return d; };
  if ((m = /(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?/.exec(s))) base = new Date(+m[1], +m[2] - 1, +m[3]);
  else if ((m = /(?:^|\D)(\d{1,2})[\/月](\d{1,2})日?/.exec(s))) {
    base = new Date(d0.getFullYear(), +m[1] - 1, +m[2]);
    if (base.getTime() < d0.getTime()) base.setFullYear(base.getFullYear() + 1);
  }
  else if (/大後天/.test(s)) base = day(3);
  else if (/後天/.test(s)) base = day(2);
  else if (/明天|明日|隔天/.test(s)) base = day(1);
  else if (/今天|今日|今晚|今早/.test(s)) base = day(0);
  else if ((m = /(下*)(?:週|周|禮拜|星期)([一二三四五六日天])/.exec(s))) {
    const want0 = ('一二三四五六日'.indexOf(m[2] === '天' ? '日' : m[2]) + 7) % 7, mon0 = (d0.getDay() + 6) % 7;
    let add = want0 - mon0;
    if (m[1]) add += 7 * m[1].length; else { bareWeekday = true; if (add < 0) add += 7; }
    base = day(add);
  }
  if (!base || Number.isNaN(base.getTime())) return null;
  let min = parseClock(s);
  if (min == null) { if (/今晚/.test(s)) min = 20 * 60; else if (/今早/.test(s)) min = 9 * 60; else return null; }
  base.setHours(Math.floor(min / 60), min % 60, 0, 0);
  if (bareWeekday && base.getTime() < now - 60000) { base.setDate(base.getDate() + 7); base.setHours(Math.floor(min / 60), min % 60, 0, 0); }
  const at = base.getTime();
  if (at < now - 60000) return null;
  return { schedule: { kind: 'once', at }, days: [] };
}
// 「每小時」「每 30 分鐘」「每 2 小時」「每天 08:30」「平日 08:30」＋單次「明天 15:00」「11/20 15:00」「30 分鐘後」→ 排程（給【排程建議】用）
function parsePhrase(text, now = Date.now()) {
  const s = String(text || '').replace(/\s+/g, '');
  let m;
  const days = /^平日|工作日/.test(s) ? [1, 2, 3, 4, 5] : [];
  if ((m = s.match(/(\d{1,2})[:：](\d{2})/)) && /每天|每日|平日|工作日|每週/.test(s)) return { schedule: { kind: 'daily', time: pad(+m[1]) + ':' + m[2] }, days };
  if (/每小時|每一小時/.test(s)) return { schedule: { kind: 'every', minutes: 60 }, days };
  if ((m = s.match(/每(\d+)(小時|分鐘|分)/))) return { schedule: { kind: 'every', minutes: m[2] === '小時' ? +m[1] * 60 : +m[1] }, days };
  if (/每|平日|工作日/.test(s)) return null;
  // 單次要保留「數字和數字之間」的空白（1/5 09:00 不能變成 1/509:00），其他空白拿掉
  return parseOnce(String(text || '').trim().replace(/\s*([^\d\s])\s*/g, '$1').replace(/\s+/g, ' '), now);
}

exports.describe = describe;
exports.computeNext = computeNext;
exports.parsePhrase = parsePhrase;

// timers.json 的結構檢查：不對就當壞檔（保留原檔、用備份），不會被空白資料覆蓋
function validateStore(d) {
  const timers = d.timers == null ? [] : d.timers, proposals = d.proposals == null ? [] : d.proposals;
  if (!Array.isArray(timers) || !Array.isArray(proposals)) throw new Error('timers／proposals 不是陣列');
  const ok = (x) => x && typeof x === 'object' && Number.isFinite(Number(x.id)) && x.schedule && typeof x.schedule === 'object';
  if (!timers.every(ok) || !proposals.every(ok)) throw new Error('有排程的格式不對');
  return { ...d, seq: Number(d.seq) || 0, timers, proposals };
}
exports.validateStore = validateStore;

exports.create = function create(ctx) {
  const FILE = path.join(ctx.DATA_DIR, 'timers.json');
  const RUNS = path.join(ctx.DATA_DIR, 'timer-runs.jsonl');
  // 💾 v3.57.1：壞掉的 timers.json 不會再被空白資料蓋掉（jsonstore：保留壞檔、用 .bak 還原、讀不到就唯讀）
  const box = jsonstore.open(FILE, { defaults: { seq: 0, timers: [], proposals: [] }, validate: validateStore, label: '排程檔 timers.json' });
  const S = box.data;
  const save = () => box.save(S);
  const byId = (id) => S.timers.find((t) => t.id === Number(id));
  // 背景的變動（觸發、做完、恢復）：存不進去只記錄，第一次失敗通知你
  let saveWarned = false;
  const changed = () => {
    try { save(); saveWarned = false; }
    catch (e) {
      console.error('排程存檔失敗：' + e.message);
      if (!saveWarned && ctx.notify) { saveWarned = true; try { ctx.notify({ timer: { id: 0, name: '排程存檔' }, agent: null, status: 'failed', summary: '⚠️ 排程存檔失敗（' + e.message + '），重新啟動後最近的變動可能不見。請檢查 data 資料夾能不能寫入。' }); } catch {} }
    }
    if (ctx.onChange) ctx.onChange();
  };
  // 你做的修改（新增、修改、刪除、開關、核准）：存不進去就還原記憶體並回報失敗，不會顯示「已儲存」
  function commit(undo) {
    try { save(); }
    catch (e) { try { undo(); } catch {} throw Object.assign(new Error('排程存檔失敗，這次的修改沒有生效：' + e.message), { code: 'SAVE_FAILED' }); }
    if (ctx.onChange) ctx.onChange();
  }
  const snap = (t) => JSON.parse(JSON.stringify(t));
  const restore = (t, before) => { for (const k of Object.keys(t)) delete t[k]; Object.assign(t, before); };
  let recent = [];
  try { recent = fs.readFileSync(RUNS, 'utf8').trim().split('\n').slice(-MAX_RUNS_LOG).map((l) => JSON.parse(l)); } catch {}
  // 還原或空白重來時：序號從所有看得到的編號接下去，不會重複用到舊的編號
  S.seq = Math.max(Number(S.seq) || 0, ...S.timers.map((t) => Number(t.id) || 0), ...S.proposals.map((p) => Number(p.id) || 0), ...recent.map((r) => Number(r && r.timerId) || 0));
  function logRun(entry) {
    const e = { ts: Date.now(), ...entry };
    recent.push(e); if (recent.length > MAX_RUNS_LOG) recent.splice(0, recent.length - MAX_RUNS_LOG);
    try { fs.appendFileSync(RUNS, JSON.stringify(e) + '\n'); if (fs.statSync(RUNS).size > 1024 * 1024) fs.writeFileSync(RUNS, recent.map((x) => JSON.stringify(x)).join('\n') + '\n'); } catch {}
  }

  function clean(input, existing) {
    const name = String(input.name || '').trim().slice(0, 40);
    if (!name) throw new Error('請幫排程取個名字');
    const prompt = String(input.prompt || '').trim().slice(0, 3000);
    if (!prompt) throw new Error('請寫下要成員做什麼');
    const agent = ctx.agentById(String(input.agentId || ''));
    if (!agent) throw new Error('找不到這位成員');
    const sch = cleanSchedule(input);
    return {
      name, prompt, agentId: agent.id, ...sch,
      notify: ['changes', 'always', 'never'].includes(input.notify) ? input.notify : 'changes',
      ownSession: input.ownSession !== false,
      keepSession: !!input.keepSession,
      precheck: cleanPrecheck(input.precheck),
      allowPause: input.allowPause !== false,
      enabled: input.enabled !== false,
      ...(existing ? {} : { createdAt: Date.now(), createdBy: input.createdBy || 'user' }),
    };
  }
  // 🔒 前置檢查的指紋：建立、修改（你在網頁存檔）、核准建議時記下；執行前比對
  function pinOf(t) {
    if (!t.precheck || !ctx.pinPrecheck) return null;
    const agent = ctx.agentById(t.agentId);
    return agent ? ctx.pinPrecheck(agent, t.precheck) : null;
  }
  function repin(t) { const p = pinOf(t); if (p) { t.precheckPin = { hash: p.hash, files: p.files, at: Date.now() }; } else delete t.precheckPin; delete t.precheckBlocked; }
  function build(input) {
    if (S.timers.length >= MAX_TIMERS) throw new Error('排程最多 ' + MAX_TIMERS + ' 個');
    const t = { id: S.seq + 1, ...clean(input), runs: 0, done: false, rev: 1 };
    repin(t);
    t.nextRun = t.enabled ? computeNext(t, Date.now() - 1) : null;
    if (t.schedule.kind === 'once' && t.schedule.at < Date.now() - 60000) throw new Error('執行時間已經過了');
    return t;
  }
  function create(input) {
    const t = build(input);
    const seq0 = S.seq;
    S.seq = t.id; S.timers.push(t);
    commit(() => { S.timers.splice(S.timers.indexOf(t), 1); S.seq = seq0; });
    return t;
  }
  // 🔒 排程被修改、刪除、開關、重新核准：版本 +1，正在跑的前置檢查作廢（回來時不會派工）。
  // 成員已經在做（不是在檢查）就不動 t.active——它同時是「上一次還沒做完」的防護，清掉會重複觸發
  // 回傳「存檔成功後要寫的紀錄」：存檔失敗會還原，不能先記成已取消
  function invalidate(t, why) {
    t.rev = (Number(t.rev) || 1) + 1;
    if (t.active && t.active.checking) {
      const e = { timerId: t.id, name: t.name, agentId: t.active.agentId, status: 'cancelled', summary: '前置檢查進行中' + why + '，這次不叫醒成員' };
      delete t.active;
      return () => logRun(e);
    }
    return () => {};
  }
  // 改動 t：中途出錯（例如算指紋失敗）或存檔失敗都還原；成功才寫紀錄
  function change(t, why, fn, undo) {
    const before = snap(t);
    let log = () => {};
    try { log = invalidate(t, why); fn(); }
    catch (e) { restore(t, before); throw e; }
    commit(() => { restore(t, before); if (undo) undo(); });
    log();
  }
  function update(id, input) {
    const t = byId(id);
    if (!t) throw new Error('找不到這個排程');
    const merged = { ...t, ...input, schedule: input.schedule || t.schedule, days: input.days || t.days, hours: 'hours' in input ? input.hours : t.hours };
    const next = clean(merged, t);
    change(t, '排程被修改了', () => {
      Object.assign(t, next);
      repin(t); // 你在網頁存檔＝看過並核准這個指令
      if (input.schedule) t.done = false;
      t.nextRun = t.enabled ? computeNext(t, Date.now() - 1) : null;
    });
    return t;
  }
  function remove(id) {
    const i = S.timers.findIndex((t) => t.id === Number(id));
    if (i < 0) throw new Error('找不到這個排程');
    const t = S.timers[i];
    change(t, '排程被刪除了', () => S.timers.splice(i, 1), () => S.timers.splice(i, 0, t));
  }
  function setEnabled(id, on) {
    const t = byId(id);
    if (!t) throw new Error('找不到這個排程');
    if (on && t.schedule.kind === 'once' && t.done) throw new Error('這個只做一次的排程已經做過了');
    const apply = () => { t.enabled = !!on; delete t.paused; t.nextRun = on ? computeNext(t, Date.now() - 1) : null; };
    if (on) { const before = snap(t); apply(); commit(() => restore(t, before)); }
    else change(t, '排程被停用了', apply);
    return t;
  }

  // 有新任務開始：恢復「被成員暫停」的排程（只限那個小組的成員；你自己暫停的不會被恢復）
  function resumePaused(agentIds, why) {
    const ids = new Set(agentIds);
    const back = [];
    for (const t of S.timers) {
      if (!t.paused || t.enabled || !ids.has(t.agentId)) continue;
      delete t.paused; t.enabled = true;
      t.nextRun = computeNext(t, Date.now());
      back.push(t);
      logRun({ timerId: t.id, name: t.name, agentId: t.agentId, status: 'resumed', summary: why || '有新任務' });
    }
    if (back.length) changed();
    return back;
  }

  // ---------- 觸發 ----------
  function header(t, why, checkOut) {
    const lines = ['【⏰ 排程：' + t.name + '】第 ' + (t.runs + 1) + ' 次' + (why ? '（' + why + '）' : '') +
      (t.last ? '｜上次 ' + fmt(t.last.at) + '：' + (t.last.summary ? short(t.last.summary, t.keepSession ? 120 : 400) : t.last.status) : '')];
    lines.push(t.prompt);
    if (checkOut) lines.push('', '【前置檢查 ' + t.precheck + ' 的輸出】', checkOut);
    if (t.notify !== 'never') {
      lines.push('', '回覆規則（系統會依這個決定要不要通知使用者）：',
        '- 沒有需要使用者注意的事：第一行寫「【無異常】」再簡短說明，系統不會打擾使用者。',
        '- 有需要使用者知道或處理的事：寫一行「【通知】一句話重點」，系統會把這句話傳到使用者的 Telegram。');
    }
    if (t.allowPause) lines.push('- 如果所有工作都已完成、短期內不會有新的事，這個排程繼續跑只是浪費額度：另起一行寫「【排程暫停】原因」，系統會暫停這個排程，有新任務開始時自動恢復。');
    return lines.join('\n');
  }
  // ---------- 前置檢查 ----------
  function runPrecheck(t, agent) {
    if (!ctx.runCheck) return Promise.resolve({ code: 0, out: 'X' });
    return ctx.runCheck(agent, t.precheck).catch((e) => ({ code: -1, out: '', error: e.message }));
  }

  // why：'補做' 之類的說明；manual：手動「立即執行」
  function fire(t, { why = '', manual = false, slot = null } = {}) {
    const agent = ctx.agentById(t.agentId);
    const key = slot != null ? String(slot) : 'm' + Date.now();
    if (!agent) { t.last = { at: Date.now(), status: 'failed', summary: '找不到成員（可能被刪除了）', key }; logRun({ timerId: t.id, name: t.name, status: 'failed', summary: t.last.summary }); return 'failed'; }
    if (t.active && Date.now() - t.active.at < 6 * 3600000) {
      logRun({ timerId: t.id, name: t.name, agentId: agent.id, status: 'skipped', summary: '上一次還沒做完，這次略過' });
      t.last = { ...(t.last || {}), skippedAt: Date.now() };
      return 'skipped';
    }
    // 這一次觸發的憑證：前置檢查回來時要排程還在、憑證相同、版本沒變才派工（v3.57.1）
    const token = crypto.randomBytes(6).toString('hex');
    const rev = t.rev = Number(t.rev) || 1;
    t.active = { at: Date.now(), key, manual, token, agentId: agent.id };
    t.firedKey = key;
    const plan = snap({ agentId: agent.id, prompt: t.prompt, ownSession: t.ownSession, keepSession: t.keepSession }); // 觸發當下的設定
    const wake = (checkOut, who = agent) => {
      const r = ctx.dispatch(who, header({ ...t, prompt: plan.prompt }, why, checkOut), { via: 'timer', timerId: t.id, timerRun: token + ':' + rev, sessionTag: plan.ownSession ? 'x' + t.id : null, fresh: !!plan.ownSession && !plan.keepSession, manual: !!manual, system: false });
      logRun({ timerId: t.id, name: t.name, agentId: who.id, status: r === 'queued' ? 'queued' : 'started', manual, why });
      return r;
    };
    // 手動執行一定叫醒成員；自動執行有前置檢查就先檢查
    if (!t.precheck || manual) return wake('');
    // 🔒 指令或它用到的腳本跟核准時不一樣：不執行，等你重新核准（成員可能改了自己資料夾裡的腳本，這裡是在沙箱外執行）
    const now = pinOf(t);
    if (now && !t.precheckPin) { t.precheckPin = { hash: now.hash, files: now.files, at: Date.now() }; console.log('⏰ 排程「' + t.name + '」：第一次記下前置檢查的指紋（升級前就存在的排程）'); }
    else if (now && now.hash !== t.precheckPin.hash) {
      delete t.active;
      const files = ctx.pinDiff ? ctx.pinDiff(t.precheckPin.files, now.files) : [];
      const first = !t.precheckBlocked;
      t.precheckBlocked = { at: Date.now(), files };
      t.last = { ...(t.last || {}), at: Date.now(), status: 'failed', summary: '🔒 前置檢查的指令或腳本跟核准時不一樣，沒有執行' };
      logRun({ timerId: t.id, name: t.name, agentId: agent.id, status: 'blocked', summary: '前置檢查被改過（' + (files.join('、') || '指令') + '），等重新核准' });
      if (first && ctx.notify) ctx.notify({ timer: t, agent, status: 'failed', summary: '🔒 前置檢查「' + t.precheck + '」用到的檔案跟核准時不一樣（' + (files.join('、') || '指令') + '），這個排程先不執行。請到網頁「⏰ 排程」看過後按「重新核准」。' });
      changed();
      return 'blocked';
    }
    t.active.checking = true;
    // 檢查期間排程被刪除、停用、修改或改派：作廢（invalidate 已記錄），什麼都不做
    const stale = () => byId(t.id) !== t || !t.active || t.active.token !== token || (Number(t.rev) || 1) !== rev || t.agentId !== plan.agentId;
    runPrecheck(t, agent).then((res) => {
      if (stale()) { console.log('⏰ 排程「' + t.name + '」：前置檢查期間排程被改過，這次的結果作廢'); return; }
      const out = String(res.out || '').trim();
      if (res.code === 0 && !out) {
        delete t.active;
        t.checks = (t.checks || 0) + 1;
        t.last = { ...(t.last || {}), checkedAt: Date.now(), idle: true };
        logRun({ timerId: t.id, name: t.name, agentId: agent.id, status: 'idle', summary: '前置檢查沒有發現待辦，沒有叫醒成員' });
        changed();
        return;
      }
      // 成員要重新查：檢查的這段時間可能被刪掉或改了設定
      const who = ctx.agentById(plan.agentId);
      if (!who) {
        delete t.active;
        t.last = { at: Date.now(), status: 'failed', summary: '找不到成員（可能被刪除了）', key };
        logRun({ timerId: t.id, name: t.name, status: 'failed', summary: t.last.summary });
        changed(); return;
      }
      delete t.active.checking;
      const note = res.code !== 0 ? '（前置檢查結束碼 ' + res.code + (res.timedOut ? '，逾時' : '') + (res.error ? '：' + res.error : '') + '）\n' : '';
      wake((note + out).slice(0, 4000) || '（沒有輸出）', who);
      changed();
    }).catch((e) => {
      // 派工或存檔出錯：不要讓排程卡在「進行中」6 小時
      console.error('⏰ 排程「' + t.name + '」前置檢查後處理失敗：' + e.message);
      if (t.active && t.active.token === token && t.active.checking) delete t.active;
      logRun({ timerId: t.id, name: t.name, agentId: plan.agentId, status: 'failed', summary: '前置檢查後處理失敗：' + e.message });
    });
    return 'checking';
  }
  function runNow(id) {
    const t = byId(id);
    if (!t) throw new Error('找不到這個排程');
    const r = fire(t, { manual: true, why: '手動執行' });
    changed();
    return r;
  }

  // 每 20 秒看一次：到期的就觸發，並算出下一次
  function tick(now = Date.now()) {
    let dirty = false;
    for (const t of S.timers) {
      if (!t.enabled || !t.nextRun || t.nextRun > now) continue;
      const slot = t.nextRun;
      if (t.firedKey === String(slot)) { t.nextRun = computeNext(t, now); dirty = true; continue; } // 這一次已經觸發過（例如重新啟動前）
      const late = now - slot;
      const ag = ctx.agentById(t.agentId);
      if (ag && ctx.isPaused && ctx.isPaused(ag)) {
        // 專案暫停中：這一次直接略過（重啟後從下一次開始，不會一口氣補做）
        t.firedKey = String(slot); t.nextRun = computeNext(t, now); dirty = true;
        logRun({ timerId: t.id, name: t.name, agentId: t.agentId, status: 'skipped', summary: '專案暫停中，這次略過' });
        if (t.schedule.kind === 'once') { t.done = true; t.enabled = false; t.nextRun = null; }
        continue;
      }
      fire(t, { slot, why: late > 5 * 60000 ? '補做：原本 ' + fmt(slot) + ' 該執行，當時電腦或程式沒開' : '' });
      if (t.schedule.kind === 'once') { t.done = true; t.enabled = false; t.nextRun = null; }
      else t.nextRun = computeNext(t, now); // 錯過好幾次也只補做一次
      dirty = true;
    }
    if (dirty) changed();
  }

  // 成員做完：記下結果，決定要不要通知
  function onDone(e) {
    const { timerId, timerRun, agent } = e;
    const res = e.result || runresult.of(e); // 📦 統一的執行結果
    const stopped = !!e.stopped || res.stopped;   // 暫停（now）時 done 事件帶 stopped，run 本身沒標
    const t = byId(timerId);
    if (!t) return;
    // v3.57.1：舊的一輪（已經有新的一輪在跑）做完，不覆蓋新一輪的狀態
    const [runToken, runRev] = String(timerRun || '').split(':');
    if (runToken && t.active && t.active.token && t.active.token !== runToken) { console.log('⏰ 排程「' + t.name + '」：舊的一輪做完了，結果不套用'); return; }
    const sameRev = !runRev || Number(runRev) === (Number(t.rev) || 1);
    const text = res.text.trim();
    const err = res.errors.join(' / ');
    const quiet = /【無異常】/.test(text);
    const pause = t.allowPause && (text.match(/【排程暫停】\s*[:：]?\s*(.*)/) || null);
    const tag = (text.match(/【通知】\s*[:：]?\s*(.+)/) || [])[1];
    let status, summary;
    if (stopped) { status = 'stopped'; summary = '被手動停止'; }
    else if (err && !text) { status = 'failed'; summary = short(err, 300); }
    else if (quiet) { status = 'ok'; summary = short(text.replace(/【無異常】/, ''), 200) || '無異常'; }
    else { status = 'alert'; summary = short(tag || text, 300) || '（沒有回覆內容）'; }
    // 要不要通知：失敗一定通知；有異常依設定；跟上次通知的內容一樣就不重複發
    let notify = false, why = '';
    if (t.notify === 'never') why = '設定為不通知';
    else if (status === 'failed') notify = true;
    else if (status === 'stopped') why = '手動停止';
    else if (t.notify === 'always') notify = true;
    else if (status === 'ok') why = '無異常';
    else notify = true;
    if (notify && t.lastNotified && t.lastNotified.summary === summary && Date.now() - t.lastNotified.at < DAY) { notify = false; why = '和上次通知的內容一樣，不重複發'; }
    t.runs = (t.runs || 0) + 1;
    t.last = { at: Date.now(), status, summary, notified: notify, quietReason: why };
    delete t.active;
    t.last.idle = false;
    if (pause && status !== 'failed' && sameRev) { // 成員做的期間你改過排程：它的「暫停」是針對舊設定，不套用
      t.enabled = false; t.nextRun = null;
      t.paused = { by: agent ? agent.id : null, reason: short(pause[1] || '所有工作都完成了', 200), at: Date.now() };
      t.last.paused = true;
      logRun({ timerId: t.id, name: t.name, agentId: agent && agent.id, status: 'paused', summary: t.paused.reason });
      if (ctx.notify && t.notify !== 'never') ctx.notify({ timer: t, agent, status: 'paused', summary: t.paused.reason });
    }
    if (notify) {
      t.lastNotified = { at: Date.now(), summary };
      if (ctx.notify) ctx.notify({ timer: t, agent, status, summary });
    }
    logRun({ timerId: t.id, name: t.name, agentId: agent && agent.id, status, summary, notified: notify, quietReason: why });
    changed();
  }

  // 重新啟動後：上次「進行中」的不會回來了（排隊的訊息在記憶體裡），標成中斷，等下一次
  for (const t of S.timers) {
    if (t.active) { t.last = { at: Date.now(), status: 'interrupted', summary: '程式重新啟動，這次中斷了' }; delete t.active; }
    if (t.enabled && !t.nextRun && t.schedule.kind !== 'once') t.nextRun = computeNext(t, Date.now());
  }
  try { save(); } catch (e) { console.error('排程存檔失敗：' + e.message); } // 唯讀（讀不到原檔）時不會寫

  // ---------- 成員提出的排程建議（要使用者核准）----------
  // 【排程建議】每天 08:30｜整理昨天的帳並寫進表單
  function propose(agent, line, taskId) {
    // 【排程建議】每小時｜要做的事｜先檢查：node pm/check.mjs
    // 回傳：排程建議本身、{ error } 說明為什麼沒送出（讓成員知道，不要悄悄丟掉）、或 null（和已有的建議重複）
    const parts = String(line).split(/[｜|]/).map((x) => x.trim());
    if (parts.length < 2) return { error: '格式是「【排程建議】時間｜要做的事」，中間用「｜」隔開' };
    const m = [line, parts[0], parts.slice(1).filter((x) => !/^先檢查\s*[:：]/.test(x)).join('｜')];
    const pre = (parts.find((x) => /^先檢查\s*[:：]/.test(x)) || '').replace(/^先檢查\s*[:：]\s*/, '');
    const sch = parsePhrase(m[1]);
    if (!sch) return { error: '看不懂時間「' + short(m[1], 30) + '」。可以寫：每天 08:30、平日 09:00、每小時、每 30 分鐘；單次要寫在未來：明天 15:00、11/20 15:00、週五 10:00、30 分鐘後' };
    if (!m[2]) return { error: '「｜」後面要寫要做的事' };
    let precheck = '';
    try { precheck = cleanPrecheck(pre); } catch (e) { return { error: '「先檢查」的指令不合法：' + e.message }; }
    const prompt = m[2].trim().slice(0, 1000);
    const norm = (s) => s.replace(/\s+/g, '');
    if (S.proposals.some((p) => norm(p.prompt) === norm(prompt) && p.agentId === agent.id)) return null;
    const p = { id: ++S.seq, agentId: agent.id, name: short(prompt, 20), prompt, ...sch, notify: sch.schedule.kind === 'once' ? 'always' : 'changes', ownSession: true, allowPause: true, precheck, taskId: taskId || null, createdAt: Date.now(), phrase: m[1].trim() };
    S.proposals.push(p); changed();
    if (ctx.onProposal) ctx.onProposal(p, agent);
    return p;
  }
  function collect(agent, text, taskId) {
    const out = [];
    for (const raw of String(text || '').split('\n')) {
      const m = raw.replace(/^[\s>*\-•]+/, '').replace(/\*\*/g, '').match(/^【排程建議】\s*[:：]?\s*(.+)$/);
      if (!m) continue;
      const r = propose(agent, m[1].trim(), taskId);
      if (r && r.error) out.push({ error: r.error }); else if (r) out.push({ proposal: r });
    }
    return out;
  }
  // 核准摘要（網頁、LINE、Telegram 共用同一份）：有前置檢查就完整列出指令、在哪裡、用誰的身分執行
  function approvalText(p, max = 200) {
    const agent = ctx.agentById(p.agentId);
    const body = describe(p) + '｜' + (p.prompt.length > max ? p.prompt.slice(0, max) + '…' : p.prompt);
    if (!p.precheck) return body;
    return body + '\n⚠️ 附帶「先檢查」指令，核准後每次到點都會在 AI 沙箱外、以你的電腦帳號執行：\n' + p.precheck +
      (agent ? '\n（在 ' + agent.name + ' 的工作資料夾 ' + agent.cwd + ' 執行；指令用到的腳本會鎖定指紋，之後被改過就不執行）' : '');
  }
  function approvePrecheck(id) {
    const t = byId(id);
    if (!t) throw new Error('找不到這個排程');
    if (!t.precheck) throw new Error('這個排程沒有前置檢查');
    change(t, '前置檢查重新核准了', () => repin(t)); return t;
  }
  function acceptProposal(id, edits = {}) {
    const i = S.proposals.findIndex((p) => p.id === Number(id));
    if (i < 0) throw new Error('找不到這個排程建議');
    const p = S.proposals[i];
    const t = build({ ...p, ...edits, createdBy: p.agentId });
    const seq0 = S.seq, at = S.proposals.indexOf(p);
    S.seq = t.id; S.timers.push(t); S.proposals.splice(at, 1);
    commit(() => { S.timers.splice(S.timers.indexOf(t), 1); S.proposals.splice(at, 0, p); S.seq = seq0; });
    return t;
  }
  function dismissProposal(id) {
    const i = S.proposals.findIndex((p) => p.id === Number(id));
    if (i < 0) throw new Error('找不到這個排程建議');
    const p = S.proposals[i];
    S.proposals.splice(i, 1);
    commit(() => S.proposals.splice(i, 0, p));
  }

  const view = (t) => ({ ...t, desc: describe(t), agentName: (ctx.agentById(t.agentId) || {}).name || t.agentId });
  const snapshot = () => ({ timers: S.timers.map(view), proposals: S.proposals.map(view), runs: recent.slice(-80).reverse(), minEvery: MIN_EVERY });
  const promptHint = () => '【排程】需要定期或稍後再做的事（例如每小時檢查、每天早上整理），不要自己建立 Windows 排程或背景程式；在回覆中另起一行寫「【排程建議】每天 08:30｜要做的事」（也可以寫「每小時」「每 30 分鐘」「平日 08:30」），使用者核准後系統會準時叫你。' +
    '單次提醒也一樣寫：「【排程建議】明天 15:00｜要做的事」（可以寫 11/20 15:00、週五 10:00、30 分鐘後；時間要在未來）。' +
    '定期檢查最好附一個不花 AI 額度的檢查指令：「【排程建議】每小時｜要做的事｜先檢查：node 檢查腳本.mjs」，腳本在沒有待辦時不要輸出任何東西，系統就不會叫醒你。';

  let timer = null;
  const start = () => { if (!timer) { timer = setInterval(() => { try { tick(); } catch (e) { console.error('排程錯誤：' + e.message); } }, Number(process.env.AGENTCHAT_TIMER_TICK_MS) || 20000); timer.unref(); setTimeout(() => tick(), 3000).unref(); } };
  const stop = () => { clearInterval(timer); timer = null; };

  return { create, update, remove, setEnabled, runNow, tick, onDone, collect, propose, acceptProposal, approvePrecheck, approvalText, dismissProposal, resumePaused,
    snapshot, byId, list: () => S.timers, describe, promptHint, start, stop };
};
