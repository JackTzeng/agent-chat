'use strict';
// 🔌 引擎 Adapter：Claude Code（v3.60.0 從 server.js 搬出來，行為不變）
//  - command(agent, sid, prompt, ctx)：CLI 指令與參數
//  - parser(ctx)：stream-json 事件 → 統一事件 { kind: 'text'|'tool'|'toolres'|'error'|'session'|'ctx'|'done', … }
// 🔐 能不能動手（權限、唯讀、群組）不在這裡判斷：一律由 security.js／caps.js／capview.js 決定，這裡只照設定組參數
const short = (s, n = 120) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

function command(agent, sid, prompt, ctx) {
  const { getBin, rtkWanted, rtkBin, rtkSettingsFile } = ctx;
  const args = ['-p', '--output-format', 'stream-json', '--verbose'];
  if (agent.permissionMode) args.push('--permission-mode', agent.permissionMode);
  if (agent.model) args.push('--model', agent.model);
  if (agent.effort) args.push('--effort', agent.effort);
  for (const d of agent.extraDirs || []) if (d.mode !== 'ro') args.push('--add-dir', d.path);
  // 工具限制（獨立成員的最小權限）：--tools 只留這些內建工具；allowed/disallowed 是 Claude Code 的權限規則
  if (agent.tools) args.push('--tools', agent.tools);
  if ((agent.allowedTools || []).length) args.push('--allowedTools', ...agent.allowedTools);
  if ((agent.disallowedTools || []).length) args.push('--disallowedTools', ...agent.disallowedTools);
  if (rtkWanted(agent)) { const rb = rtkBin(); if (rb) args.push('--settings', rtkSettingsFile(rb)); }
  if (sid) args.push('--resume', sid);
  return { cmd: getBin('claude'), args };
}

// 💬 一次性、只回文字（排工作流程用）：不沿用成員的權限、工具與資料夾設定。--tools "" ＝沒有任何內建工具；--strict-mcp-config ＝不載入 MCP
// --tools 的空字串後面一定要接別的選項：萬一空字串在 Windows 被吃掉，CLI 會報「缺少參數」而不是放行工具
function oneShot(agent, ctx) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'default', '--tools', '', '--strict-mcp-config', '--no-session-persistence'];
  if (agent.model) args.push('--model', agent.model);
  if (agent.effort) args.push('--effort', 'medium');
  return { cmd: ctx.getBin('claude'), args };
}

// Claude Code 工具呼叫 → 一行人看得懂的描述
function describeClaudeTool(b) {
  const i = b.input || {};
  switch (b.name) {
    case 'Bash': return '⚙️ 執行：' + short(i.command);
    case 'Read': return '📖 讀取：' + short(i.file_path);
    case 'Write': return '📝 建立：' + short(i.file_path);
    case 'Edit': case 'MultiEdit': return '📝 修改：' + short(i.file_path);
    case 'Glob': case 'Grep': return '🔎 搜尋：' + short(i.pattern);
    case 'WebSearch': return '🌐 搜尋網路：' + short(i.query);
    case 'WebFetch': return '🌐 讀取網頁：' + short(i.url);
    case 'TodoWrite': return '🗒️ 更新待辦清單';
    case 'Task': case 'Agent': return '🤖 派出子代理：' + short(i.description);
    default: return '🔧 ' + b.name;
  }
}

// Claude result 事件沒正常結束時的說明：subtype／terminal_reason／errors。
// ev.result 通常就是最後一段回覆（前面已經以 text 送過）→ 和最後一段文字一樣就不再附；不一樣（例如登入、API 錯誤）才附
function claudeErrorText(ev, lastText) {
  const why = [ev.subtype && ev.subtype !== 'success' ? ev.subtype : '', ev.terminal_reason || '']
    .filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join('／');
  const errs = (Array.isArray(ev.errors) ? ev.errors : []).map((e) => short(typeof e === 'string' ? e : JSON.stringify(e), 200)).filter(Boolean);
  const res = String(ev.result || '').trim();
  if (res && res !== String(lastText || '').trim()) errs.push(short(res, 300));
  return '這一輪沒有正常結束' + (why ? '（' + why + '）' : '') + (errs.length ? '：' + errs.join('；') : '');
}

// 把各家 CLI 的 JSON 事件轉成統一格式：{kind:'text'|'tool'|'error'|'session'|'done', ...}
function parseClaude(ev, emit, seen = {}, ctx = {}) {
  if (ev.type === 'rate_limit_event' && ev.rate_limit_info) { if (ctx.updateClaudeUsage) ctx.updateClaudeUsage(ev.rate_limit_info); return; }
  if (ev.type === 'system' && ev.subtype === 'init' && ev.session_id) emit({ kind: 'session', id: ev.session_id });
  else if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
    const u = ev.message.usage;
    if (u && u.input_tokens != null) emit({ kind: 'ctx', tokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0) });
    for (const b of ev.message.content) {
      if (b.type === 'text' && b.text.trim()) { seen.lastText = b.text; emit({ kind: 'text', text: b.text }); }
      else if (b.type === 'tool_use') emit({ kind: 'tool', text: describeClaudeTool(b), call: { id: b.id, name: b.name, input: b.input } });
    }
  } else if (ev.type === 'user' && ev.message && Array.isArray(ev.message.content)) {
    for (const b of ev.message.content) {
      // 專案的 Stop hook 擋下這一輪 → Claude 會接著重寫；之前的文字是草稿（網頁照樣顯示，Telegram 只推之後的段落）
      if (b.type === 'text' && /^Stop hook feedback/.test(b.text || '')) { emit({ kind: 'tool', text: '↩️ 回合檢查擋下，重寫：' + short(String(b.text).replace(/^Stop hook feedback:?\s*/, ''), 160), redo: true }); continue; }
      if (b.type !== 'tool_result') continue;
      const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x) => x.text || '').join('\n') : '';
      emit({ kind: 'toolres', id: b.tool_use_id, isError: !!b.is_error, text });
    }
  } else if (ev.type === 'result') {
    if (ev.session_id) emit({ kind: 'session', id: ev.session_id });
    // 沒正常結束：報原因；ev.result 和最後一段回覆一樣就不再附（否則 Telegram 會變成「⚠️＋整段重複」）
    if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) emit({ kind: 'error', text: claudeErrorText(ev, seen.lastText) });
    // total_cost_usd 是「換算成 API 價格」的估計值；用訂閱帳號登入時不會真的收費
    const cost = typeof ev.total_cost_usd === 'number' ? '≈API價 US$' + ev.total_cost_usd.toFixed(2) : '';
    const u = ev.usage || {};
    const mu = ev.modelUsage && Object.values(ev.modelUsage).find((x) => x && x.contextWindow);
    if (mu) emit({ kind: 'ctx', window: mu.contextWindow });
    emit({ kind: 'done', meta: [cost, ev.duration_ms ? (ev.duration_ms / 1000).toFixed(1) + 's' : ''].filter(Boolean).join(' · '),
      stats: { costUsd: typeof ev.total_cost_usd === 'number' ? ev.total_cost_usd : 0, inTok: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), outTok: u.output_tokens || 0, steps: ev.num_turns || 0 } });
  }
}


const parser = (ctx = {}) => { const seen = {}; return (ev, emit) => parseClaude(ev, emit, seen, ctx); };

module.exports = { id: 'claude', label: 'Claude Code', command, oneShot, parser, parseClaude, describeClaudeTool, claudeErrorText };
