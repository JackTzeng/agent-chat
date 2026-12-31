'use strict';
// 🤖 子代理模組（v3.62.0）：讓 Claude／Codex 成員用 CLI 內建的子代理（臨時幫手，只活在那一輪）。
//  - clean(input)：成員設定 agent.subagents = { max, model, acts }（acts＝也可以動手，只有 Claude 有，只能在網頁改）
//  - plan(agent, allowed, ctx)：這一輪怎麼啟動 → null（照 CLI 原樣）／{ off }（關掉）／{ on, … }（開）；「准不准」由 capview 的 actionPolicy.subagents 決定，這裡只照做
//  - tally／warning／closeOpen：從 segments（type 'sub'）算出幾個完成、幾個沒做完；Telegram、LINE、任務都用同一份
// 實測：claude 2.1.358、codex 0.177.3／0.180.0。Codex 的子代理權限一定和成員一樣，也只回報開了幾個、完成幾個。
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULTS = { max: 3, model: '', acts: false };
const HELPER = 'helper'; // 傳給 Claude 的子代理名稱
const HIDDEN = ['fork']; // CLI 內建、關掉內建子代理也還在、又不列在名單裡的（實測 2.1.358）
const READ_TOOLS = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'];
const ENGINES = ['claude', 'codex'];
const MIN = { claude: [2, 1, 281], codex: [0, 180, 0] }; // claude：--agents 收檔案路徑；codex：會回報子代理完成（0.177.3 實測不會）
const CODEX_ENABLED_MIN = [0, 177, 3]; // 這版以上用 agents.enabled=false 關掉；更舊或查不到版本用 features.multi_agent=false（0.140～0.180 都實測有效）
const verText = (v) => v.join('.');
const older = (v, min) => { for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] < min[i]; return false; };

function clean(input, engine) {
  const s = input && typeof input === 'object' ? input : {};
  const n = Math.round(Number(s.max));
  const model = String(s.model === undefined && engine === 'claude' ? 'sonnet' : s.model || '').trim().slice(0, 80); // 沒設定過：Claude 用較省的 Sonnet；空白＝和成員一樣
  if (/[\s"'`$&|;<>%^!()]/.test(model)) throw new Error('子代理的模型名稱不能有空白或特殊符號');
  return { max: n >= 1 && n <= 8 ? n : DEFAULTS.max, model, acts: engine === 'claude' && s.acts === true };
}
const settings = (agent) => clean(agent.subagents, agent.engine);

// 只查資料（或整個關掉）時，要另外擋住的東西：
//  - 專案、使用者、外掛定義的子代理（agents/*.md）：可能帶改檔工具 → Agent(名稱)
//  - 開頭寫 context: fork 的 Skill／指令：不經過 Agent 工具就會開子代理 → Skill(名稱)
// 規則寫進 --settings 檔（不佔命令列長度、名稱有特殊符號也可以）。漏掉的在啟動後由名單／實際開始事件補抓（server.js：停掉重來）
const real = (f) => { try { return fs.statSync(f); } catch { return null; } }; // 跟著連結走（CLI 也會）
const list = (dir) => { try { return fs.readdirSync(dir).slice(0, 500); } catch { return []; } };
function front(file) {
  let raw = ''; try { raw = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(raw), t = m ? m[1] : '';
  const get = (k) => { const x = new RegExp('^' + k + '[ \\t]*:[ \\t]*(?:"([^"]*)"|\'([^\']*)\'|(.*?))(?:[ \\t]+#.*)?[ \\t]*$', 'mi').exec(t); return x ? String(x[1] || x[2] || x[3] || '').trim() : ''; };
  return { name: get('name'), fork: /^fork$/i.test(get('context')) };
}
// 資料夾裡的 .md：{ rel: [子資料夾…], base, file }
function mdFiles(dir, depth = 4, rel = []) {
  const out = [];
  for (const n of list(dir)) {
    const f = path.join(dir, n), st = real(f); if (!st) continue;
    if (st.isDirectory()) { if (depth > 0) out.push(...mdFiles(f, depth - 1, [...rel, n])); } else if (/\.md$/i.test(n)) out.push({ rel, base: n.replace(/\.md$/i, ''), file: f });
  }
  return out;
}
// 安裝好的外掛（只看 installed_plugins.json；市集裡沒安裝的不算）
function pluginDirs(home) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(home, 'plugins', 'installed_plugins.json'), 'utf8'));
    return [...new Set(Object.values(j.plugins || {}).flat().map((x) => x && x.installPath).filter((x) => typeof x === 'string'))];
  } catch { return []; }
}
function scan(agent, home = (agent.env || {}).CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  const agents = new Set(), skills = new Set();
  const look = (root, pre) => {
    for (const x of mdFiles(path.join(root, 'agents'))) { const f = front(x.file) || {}, n = f.name || x.base; agents.add(pre ? [pre, ...x.rel, n].join(':') : n); }
    const add = (n) => { if (n) skills.add(pre ? pre + ':' + n : n); };
    for (const n of list(path.join(root, 'skills'))) { const f = front(path.join(root, 'skills', n, 'SKILL.md')); if (f && f.fork) { add(n); add(f.name); } }
    for (const x of mdFiles(path.join(root, 'commands'))) { const f = front(x.file); if (f && f.fork) { add([...x.rel, x.base].join(':')); add(x.base); add(f.name); } }
  };
  look(home, '');
  for (const d of pluginDirs(home)) {
    let name = path.basename(d); try { name = JSON.parse(fs.readFileSync(path.join(d, '.claude-plugin', 'plugin.json'), 'utf8')).name || name; } catch {}
    look(d, name);
  }
  for (const root of [agent.cwd, ...(agent.extraDirs || []).map((d) => d.path)].filter(Boolean)) {
    for (let d = path.resolve(root), i = 0; i < 30; i++) { look(path.join(d, '.claude'), ''); const up = path.dirname(d); if (up === d) break; d = up; }
  }
  agents.delete(HELPER);
  return { agents: [...agents], skills: [...skills] };
}
const ruleable = (n) => !!n && n.length <= 200 && !/[()\r\n]/.test(n); // 寫得進權限規則 Agent(名稱)；寫不進的就整個關掉

// allowed：capview 判斷的 'on'｜'off'｜''（''＝沒加模組，照 CLI 原樣）
// ctx：{ version(engine) → [主,次,修] 或 null, writeFile(agent, 種類, json) → 路徑, caps, remembered: { agents, skills }, scan?(agent), giveUp }
// 回傳的 guard＝這一輪只允許 helper（on）或完全不允許（off）；server.js 看到別的子代理開始就停掉
function plan(agent, allowed, ctx) {
  if (!ENGINES.includes(agent.engine) || !allowed) return null;
  const v = ctx.version(agent.engine), min = MIN[agent.engine], cl = agent.engine === 'claude';
  const seen = ctx.remembered || {};
  const found = () => { const s = (ctx.scan || scan)(agent); return { agents: [...new Set([...s.agents, ...(seen.agents || [])])], skills: [...new Set([...s.skills, ...(seen.skills || [])])] }; };
  const rules = (json) => (json.length ? ctx.writeFile(agent, 'settings', { permissions: { deny: json } }) : '');
  const skillRules = (l) => l.filter(ruleable).map((n) => 'Skill(' + n + ')');
  const off = (reason) => (cl ? { off: true, guard: 'none', reason: reason || '', deny: ['Agent', 'Task', 'Workflow', ...(ctx.giveUp ? ['Skill'] : [])], settingsFile: rules(skillRules(found().skills)) }
    : { off: true, reason: reason || '', deny: [], disable: v && !older(v, CODEX_ENABLED_MIN) ? 'agents.enabled=false' : 'features.multi_agent=false' });
  if (allowed === 'off') return off();
  if (!v) return off('查不到 ' + (cl ? 'Claude Code' : 'Codex') + ' 的版本，這一輪沒有開放子代理（可以到「🧰 CLI 狀態」確認）');
  if (older(v, min)) return off((cl ? 'Claude Code' : 'Codex') + ' 版本 ' + verText(v) + ' 太舊，子代理模組需要 ' + verText(min) + ' 以上，這一輪沒有開放子代理');
  const s = settings(agent);
  if (!cl) return { on: true, ...s, acts: null };
  if ((agent.disallowedTools || []).some((r) => /^(Agent|Task)$/.test(r))) return off('這位成員的「禁止的規則」擋掉了 Agent 工具，這一輪沒有開放子代理');
  if (ctx.giveUp) return off('這個環境有擋不住的其他子代理或 Skill，這一輪沒有開放子代理');
  const acts = s.acts && !!(ctx.caps && ctx.caps.acts);
  const own = agent.tools ? String(agent.tools).split(',').filter(Boolean) : null;
  const tools = READ_TOOLS.filter((t) => !own || own.includes(t)); // 不能比成員自己多
  if (!acts && !tools.length) return off('這位成員的「可用工具」沒有讀檔或搜尋的工具，子代理沒有事能做，這一輪沒有開放');
  const other = acts ? { agents: [], skills: [] } : found();
  const odd = other.agents.filter((n) => !ruleable(n));
  if (odd.length) return off('有名稱特殊、擋不住的子代理（' + odd[0].slice(0, 40) + '），「只查資料」沒辦法保證，這一輪沒有開放子代理');
  const def = { description: acts ? '臨時幫手：處理一件可以獨立完成的子工作' : '臨時幫手：讀檔、搜尋、查網頁、審查（不能改檔、不能執行指令）',
    prompt: '你是臨時幫手，只做交給你的這一件事。用繁體中文回報結論與根據（檔案:行號）；沒做到、不確定的地方要明說。' + (acts ? '只改交給你的檔案。' : ''),
    ...(acts ? {} : { tools }), ...(s.model ? { model: s.model } : {}) };
  return { on: true, max: s.max, model: s.model, acts, guard: acts ? '' : HELPER, foreign: other.agents, deny: ['Workflow'], addTool: own && !own.includes('Agent') ? 'Agent' : '',
    settingsFile: rules([...[...(acts ? [] : HIDDEN), ...other.agents].map((n) => 'Agent(' + n + ')'), ...skillRules(other.skills)]),
    agentsFile: ctx.writeFile(agent, 'agents', { [HELPER]: def }),
    env: { CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', // 等子代理做完再結束（背景的最多只等 10 分鐘就丟掉）
      CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: String(s.max), CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1' } };
}

// 開頭說明：告訴成員可以用、怎麼用（Codex 沒有被明確允許就不會開）
function promptHint(agent, acts) {
  const s = settings(agent), cl = agent.engine === 'claude';
  return ['【子代理（臨時幫手）】', '使用者允許你使用子代理。工作能拆成幾塊互不影響的部分（例如分頭查資料、從不同角度審查）時，可以同時開，最多 ' + s.max + ' 個；小事自己做，不要開（每個都會多用額度）。',
    cl ? '- 用 Agent 工具，subagent_type 填「' + HELPER + '」；它看不到這段對話，要把背景、檔案、要回報什麼寫清楚。' : '- 交代時把背景、檔案、要回報什麼寫清楚，並等全部完成。',
    acts ? '- 可以請它改檔案，但不要讓兩個子代理改同一個檔案。' : '- 只請它查資料與審查，不要請它改檔案或執行會改變東西的指令；要改的由你自己改。',
    '- 全部回來後由你彙整。有子代理沒做完的，要在回覆裡明說哪一部分沒有查到。'].join('\n');
}

// ---------- 從 segments 算結果 ----------
// segment：{ type:'sub', event:'start'|'step'|'end', id, name, bare, text, st:'ok'|'bad'|'refused'|'stop'|'unknown', secs, tokens }；bare＝Codex（只有數量，完成事件沒有編號）
function tally(segments) {
  const by = new Map(); let ends = 0; const bare = { start: 0, refused: 0, stop: 0, unknown: 0 };
  for (const s of segments || []) {
    if (!s || s.type !== 'sub') continue;
    if (s.bare) { if (s.event === 'start') bare.start++; else if (s.st === 'ok') ends++; else if (s.st in bare) bare[s.st] += s.n || 1; else if (s.st === 'bad') bare.unknown++; continue; }
    const c = by.get(s.id) || { id: s.id, name: '', st: 'run' };
    if (s.name) c.name = s.name;
    if (s.event === 'end') c.st = s.st;
    by.set(s.id, c);
  }
  const list = [...by.values()], n = (k) => list.filter((c) => c.st === k).length;
  // 沒做完、但後來同名的重做成功了：不算
  const bad = list.filter((c, i) => (c.st === 'bad' || c.st === 'unknown') && !list.slice(i + 1).some((d) => d.name && d.name === c.name && d.st === 'ok')).length;
  const okBare = Math.min(ends, bare.start), openBare = Math.max(0, bare.start - okBare - bare.stop - bare.unknown);
  return { total: list.length - n('refused') + bare.start, ok: n('ok') + okBare, bad: bad + bare.unknown, stopped: n('stop') + bare.stop, open: n('run') + openBare,
    openIds: list.filter((c) => c.st === 'run').map((c) => c.id), openBare };
}
// 一輪結束時，把沒收到結束事件的補上：被停止／插話／暫停＝已中斷；正常結束卻沒回報＝結果不明
// codexReports＝這個版本的 Codex 會不會回報完成；不會的話沒收到不代表沒做完，不標
function closeOpen(segments, interrupted, codexReports = true) {
  const t = tally(segments), st = interrupted ? 'stop' : 'unknown';
  const out = t.openIds.map((id) => ({ type: 'sub', event: 'end', id, st }));
  if (t.openBare && (interrupted || codexReports)) out.push({ type: 'sub', event: 'end', bare: true, st, n: t.openBare });
  return out;
}
function warning(segments) {
  const t = tally(segments);
  return t.bad ? '⚠️ 有 ' + t.bad + ' 個子代理沒做完或沒有回報結果，這份結論可能不完整' : '';
}

const codexReports = (v) => !!v && !older(v, MIN.codex);

module.exports = { codexReports, DEFAULTS, HELPER, READ_TOOLS, MIN, clean, settings, plan, promptHint, scan, tally, closeOpen, warning };
