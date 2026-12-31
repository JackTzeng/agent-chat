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
const READ_TOOLS = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'];
const ENGINES = ['claude', 'codex'];
const MIN = { claude: [2, 1, 281], codex: [0, 180, 0] }; // claude：--agents 收檔案路徑；codex：會回報子代理完成（0.177.3 實測不會）
const CODEX_OFF_MIN = [0, 177, 3]; // 認得 agents.enabled=false 的版本（有測過的最舊版本；更舊的傳了可能啟動失敗）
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

// 只查資料時，其他地方定義的子代理（專案、使用者、外掛的 agents/*.md）可能帶改檔工具：找出名稱逐一禁止
function frontName(file) {
  try {
    const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(file, 'utf8'));
    const n = m && /^name:\s*["']?(.+?)["']?\s*$/m.exec(m[1]);
    return n ? n[1].trim() : path.basename(file, '.md');
  } catch { return null; }
}
function mdNames(dir, depth = 4) {
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of ents.slice(0, 500)) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) out.push(...mdNames(f, depth - 1)); } else if (/\.md$/i.test(e.name)) { const n = frontName(f); if (n) out.push(n); }
  }
  return out;
}
function pluginNames(dir, depth = 6) {
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  if (ents.some((e) => e.name === 'agents' && e.isDirectory())) {
    let name = path.basename(dir); try { name = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).name || name; } catch {}
    out.push(...mdNames(path.join(dir, 'agents')).map((n) => name + ':' + n));
  }
  if (depth > 0) for (const e of ents) if (e.isDirectory() && !['node_modules', '.git', 'agents'].includes(e.name)) out.push(...pluginNames(path.join(dir, e.name), depth - 1));
  return out;
}
function foreignAgents(agent, home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  const names = new Set([...mdNames(path.join(home, 'agents')), ...pluginNames(path.join(home, 'plugins'))]);
  for (const root of [agent.cwd, ...(agent.extraDirs || []).map((d) => d.path)].filter(Boolean)) {
    for (let d = path.resolve(root), i = 0; i < 30; i++) {
      for (const n of mdNames(path.join(d, '.claude', 'agents'))) names.add(n);
      const up = path.dirname(d); if (up === d) break; d = up;
    }
  }
  names.delete(HELPER);
  return [...names];
}
const denyable = (n) => /^[\p{L}\p{N}_:. -]{1,120}$/u.test(n); // 會進命令列，奇怪的名稱不放（啟動後的名單檢查會提醒）

// allowed：capview 判斷的 'on'｜'off'｜''（''＝沒加模組，照 CLI 原樣）
// ctx：{ version(engine) → [主,次,修] 或 null, writeFile(agent, json) → 路徑, caps, remembered: [名稱], foreign?(agent) }
function plan(agent, allowed, ctx) {
  if (!ENGINES.includes(agent.engine) || !allowed) return null;
  const v = ctx.version(agent.engine), min = MIN[agent.engine], cl = agent.engine === 'claude';
  const off = (reason) => ({ off: true, reason: reason || '', deny: cl ? ['Agent', 'Task'] : [], disable: !cl && !!v && !older(v, CODEX_OFF_MIN) });
  if (allowed === 'off') return off();
  if (v && older(v, min)) return off((cl ? 'Claude Code' : 'Codex') + ' 版本 ' + verText(v) + ' 太舊，子代理模組需要 ' + verText(min) + ' 以上，這一輪沒有開放子代理');
  const s = settings(agent);
  if (!cl) return { on: true, ...s, acts: null };
  if ((agent.disallowedTools || []).some((r) => /^(Agent|Task)$/.test(r))) return off('這位成員的「禁止的規則」擋掉了 Agent 工具，這一輪沒有開放子代理');
  const acts = s.acts && !!(ctx.caps && ctx.caps.acts);
  const own = agent.tools ? String(agent.tools).split(',').filter(Boolean) : null;
  const tools = READ_TOOLS.filter((t) => !own || own.includes(t)); // 不能比成員自己多
  if (!acts && !tools.length) return off('這位成員的「可用工具」沒有讀檔或搜尋的工具，子代理沒有事能做，這一輪沒有開放');
  const def = { description: acts ? '臨時幫手：處理一件可以獨立完成的子工作' : '臨時幫手：讀檔、搜尋、查網頁、審查（不能改檔、不能執行指令）',
    prompt: '你是臨時幫手，只做交給你的這一件事。用繁體中文回報結論與根據（檔案:行號）；沒做到、不確定的地方要明說。' + (acts ? '只改交給你的檔案。' : ''),
    ...(acts ? {} : { tools }), ...(s.model ? { model: s.model } : {}) };
  const foreign = acts ? [] : [...new Set([...(ctx.foreign || foreignAgents)(agent), ...(ctx.remembered || [])])].filter(denyable);
  return { on: true, max: s.max, model: s.model, acts, foreign, deny: foreign.map((n) => 'Agent(' + n + ')'), addTool: own && !own.includes('Agent') ? 'Agent' : '',
    agentsFile: ctx.writeFile(agent, { [HELPER]: def }),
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

module.exports = { codexReports, DEFAULTS, HELPER, READ_TOOLS, MIN, clean, settings, plan, promptHint, foreignAgents, tally, closeOpen, warning };
