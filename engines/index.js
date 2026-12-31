'use strict';
// 🔌 引擎註冊與分派（v3.60.0）：每種引擎一個 Adapter（engines/<id>.js），提供
//   id、label、command(agent, sid, prompt, ctx) → { cmd, args, stdinPrompt? }、parser(ctx) → (ev, emit) => void、virtual（不是子程式）、oneShot(agent, ctx)（選填：唯讀、只回文字）
// 新增引擎：加一個 Adapter、在 ADAPTERS 登記。能不能動手、收哪些動作行仍只由 caps.js／capview.js 判斷，Adapter 不自帶核准規則。
const ADAPTERS = [require('./claude'), require('./codex'), require('./agy'), require('./openai')];
const byId = new Map(ADAPTERS.map((a) => [a.id, a]));

function get(engine) {
  const a = byId.get(engine);
  if (!a) throw new Error('未知的 engine：' + engine);
  return a;
}
// ctx：server.js 提供的 { getBin, rtkWanted, rtkBin, rtkSettingsFile, updateClaudeUsage }
function create(ctx = {}) {
  return {
    get,
    ids: () => [...byId.keys()],
    command: (agent, sid, prompt, extra) => get(agent.engine).command(agent, sid, prompt, ctx, extra), // extra：{ subagents }＝這一輪的子代理設定（subagents.js 的 plan）
    // 💬 一次性、唯讀、只回文字；沒有提供 oneShot 的引擎（agy 的唯讀還沒實測、本地 LLM）不能用
    canOneShot: (engine) => { const a = byId.get(engine); return !!(a && a.oneShot); },
    oneShot: (agent) => { const a = get(agent.engine); if (!a.oneShot) throw new Error(a.label + ' 不支援一次性執行'); return a.oneShot(agent, ctx); },
    parser: (agent) => get(agent.engine).parser(ctx),
  };
}

module.exports = { create, get, ADAPTERS };
