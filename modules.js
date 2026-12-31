'use strict';
// 🧩 成員模組：不是每位成員都用得到的能力，需要才加，設定頁只顯示加了的。
// 成員存成 agent.modules = ['brief', 'todo', …]（以前是各自的旗標 brief／todoKeeper／freshEachTurn／skillReviewer，啟動時自動轉換）。
// 新功能＝在 LIST 加一筆（必要時帶自己的設定欄位），不要再多一個所有成員都看得到的共通選項。
//   key   模組代號（存檔、範本 modules:、API 用）
//   md    成員 .md「模組:」那一行寫的名字；legacyMd／flag 是舊寫法（「待辦清單能力: 是」、todoKeeper: true），仍然認得
//   bot   某種 bot 專用：設定頁的「加入模組」選單不列出，只能由職務範本或成員 .md 開啟
//   flag／legacyMd 只有舊模組有（v3.54 以前的旗標），新模組不用寫
//   standalone  只限獨立成員；engines 只限這些引擎（沒寫＝都可以）

const LIST = [
  { key: 'brief', flag: 'brief', legacyMd: '現況摘要', md: '現況摘要', icon: '📋', name: '現況摘要',
    desc: '每輪附上現在時間、排程、進行中的任務、等你處理的事（系統產生的唯讀資料）。適合助理（個人秘書）；每輪多約 300～800 字。' },
  { key: 'fresh', flag: 'freshEachTurn', legacyMd: '每則開新對話', md: '每則開新對話', icon: '🧹', name: '每則訊息開新對話',
    desc: '省 AI 額度：每則都從頭開始，只附最近 3 則對話讓它接得上話。適合 LINE 群組、查表這種一問一答的成員；要長時間連續工作的成員不要加。' },
  { key: 'skillReview', flag: 'skillReviewer', legacyMd: 'Skill 審查員', md: 'Skill 審查員', icon: '🛡', name: 'Skill 審查員',
    desc: '含會自動執行指令的 Skill 下載後交給它審查。只有<b>唯讀</b>成員的判定才算數；通過了還是要你按「核准安裝」。' },
  { key: 'subagents', md: '子代理', icon: '🤖', name: '子代理', engines: ['claude', 'codex'],
    desc: '工作可以拆開時，讓這位成員自己開幾個子代理（臨時幫手）同時做，做完由它彙整。子代理只活在那一輪，不會出現在成員清單。<b>每個子代理都會多用額度。</b>' },
  { key: 'todo', flag: 'todoKeeper', legacyMd: '待辦清單能力', md: '待辦清單', icon: '📋', name: '待辦清單（Google Sheet）', bot: '部門助理專用',
    desc: '每次對話先附上最新的待辦清單，它只負責聽懂並寫出動作行，由 Agent Chat 檢查權限後寫進 Sheet。由「待辦管家」範本或成員 .md 的「模組: 待辦清單」開啟。' },
];
const BY_KEY = new Map(LIST.map((m) => [m.key, m]));

function byName(s) {
  const t = String(s || '').trim();
  return LIST.find((m) => m.key === t || m.md === t || m.legacyMd === t || m.name === t) || null;
}
function has(agent, key) { return !!agent && Array.isArray(agent.modules) && agent.modules.includes(key); }
const order = (keys) => LIST.map((m) => m.key).filter((k) => keys.has(k));

// 舊旗標 → modules（就地修改）；回傳有沒有改
function migrate(agent) {
  if (!agent) return false;
  const keys = new Set(Array.isArray(agent.modules) ? agent.modules.filter((k) => BY_KEY.has(k)) : []);
  let changed = !Array.isArray(agent.modules) ? false : keys.size !== agent.modules.length;
  for (const m of LIST) if (m.flag && m.flag in agent) { if (agent[m.flag] === true) keys.add(m.key); delete agent[m.flag]; changed = true; }
  if (keys.size) { const next = order(keys); if (JSON.stringify(next) !== JSON.stringify(agent.modules)) { agent.modules = next; changed = true; } }
  else if ('modules' in agent) { delete agent.modules; changed = true; }
  return changed;
}

// 網頁／API 送來的設定：modules 陣列（代號或名稱）為主，舊旗標 true＝加、false＝拿掉（相容舊的呼叫方式與範本）
function fromInput(input) {
  const keys = new Set();
  const raw = Array.isArray(input && input.modules) ? input.modules : String((input && input.modules) || '').split(/[,，、\s]+/);
  for (const x of raw) { const m = byName(x); if (m) keys.add(m.key); }
  for (const m of LIST) if (m.flag && input && typeof input[m.flag] === 'boolean') { if (input[m.flag]) keys.add(m.key); else keys.delete(m.key); }
  return order(keys);
}

// 成員 .md：「模組: 現況摘要, 待辦清單」；也認得舊的「待辦清單能力: 是」這種寫法
const mdLine = (agent) => '模組: ' + (agent.modules || []).map((k) => (BY_KEY.get(k) || {}).md).filter(Boolean).join(', ');
// lines：.md 開頭的 [鍵, 值]；回傳 modules 陣列，或 undefined（檔案沒寫任何模組相關的行＝不動）
function fromMd(lines, yes) {
  let keys = null;
  for (const [k, v] of lines) {
    if (k === '模組') { keys = keys || new Set(); for (const x of String(v).split(/[,，、]+/)) { const m = byName(x); if (m) keys.add(m.key); } }
  }
  for (const [k, v] of lines) {
    const m = LIST.find((x) => x.legacyMd === k); if (!m) continue;
    keys = keys || new Set(); if (yes(v)) keys.add(m.key); else keys.delete(m.key);
  }
  return keys ? order(keys) : undefined;
}
const isMdKey = (k) => k === '模組' || LIST.some((m) => m.legacyMd && m.legacyMd === k);

// 給網頁的清單（設定頁照這份長出模組卡片）
const catalog = () => LIST.map(({ key, icon, name, desc, bot, standalone, engines }) => ({ key, icon, name, desc, bot: bot || '', standalone: !!standalone, engines: engines || null }));

module.exports = { LIST, has, migrate, fromInput, mdLine, fromMd, isMdKey, catalog, byName };
