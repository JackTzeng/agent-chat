'use strict';
// 🔌 引擎 Adapter：Codex（v3.60.0 從 server.js 搬出來，行為不變）。權限判斷不在這裡（security／caps／capview）
const short = (s, n = 120) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

function command(agent, sid, prompt, ctx, extra = {}) {
  const { getBin } = ctx;
  const opts = ['--json', '--skip-git-repo-check', '-c', 'sandbox_mode="' + (agent.sandbox || 'workspace-write') + '"'];
  if (agent.model) opts.push('-m', agent.model);
  if (agent.effort) opts.push('-c', 'model_reasoning_effort="' + agent.effort + '"');
  // 可讀寫的額外資料夾加進沙箱的可寫入清單（唯讀的不加：沙箱本來就允許讀取）
  const rw = (agent.extraDirs || []).filter((d) => d.mode !== 'ro').map((d) => "'" + d.path + "'");
  if (rw.length) opts.push('-c', 'sandbox_workspace_write.writable_roots=[' + rw.join(',') + ']');
  // 🤖 子代理：這一輪開或關（subagents.js 決定）。Codex 的子代理權限一定和成員一樣，沒有另外的唯讀設定
  const sub = extra.subagents || {};
  if (sub.on) { opts.push('-c', 'agents.max_concurrent_threads_per_session=' + sub.max); if (sub.model) opts.push('-c', 'agents.default_subagent_model="' + sub.model + '"'); }
  else if (sub.disable) opts.push('-c', sub.disable);
  // 提示詞一律用 stdin 傳（"-"），避免 Windows 命令列的引號/換行問題
  const args = sid ? ['exec', 'resume', ...opts, sid, '-'] : ['exec', ...opts, '-'];
  return { cmd: getBin('codex'), args };
}

// 💬 一次性（排工作流程用）：唯讀沙箱（不能改檔；Codex 沒有「完全不給工具」的選項），不載入使用者設定裡的 MCP，不留對話檔
function oneShot(agent, ctx) {
  const args = ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '-c', 'sandbox_mode="read-only"'];
  if (agent.model) args.push('-m', agent.model);
  if (agent.effort) args.push('-c', 'model_reasoning_effort="medium"');
  return { cmd: ctx.getBin('codex'), args: [...args, '-'] };
}

function parseCodex(ev, emit) {
  const it = ev.item || {};
  if (ev.type === 'thread.started' && ev.thread_id) emit({ kind: 'session', id: ev.thread_id });
  else if (ev.type === 'item.started' && it.type === 'command_execution') emit({ kind: 'tool', text: '⚙️ 執行：' + short(it.command) });
  else if (ev.type === 'item.completed') {
    if (it.type === 'agent_message' && it.text) emit({ kind: 'text', text: it.text });
    else if (it.type === 'file_change') emit({ kind: 'tool', text: '📝 修改：' + short((it.changes || []).map((c) => c.path).join(', ')) });
    else if (it.type === 'mcp_tool_call') emit({ kind: 'tool', text: '🔌 ' + it.server + '.' + it.tool });
    else if (it.type === 'collab_tool_call' && it.tool === 'spawn_agent') emit(it.status === 'failed' || !(it.receiver_thread_ids || []).length ? { kind: 'sub', event: 'end', bare: true, st: 'refused' } : { kind: 'sub', event: 'start', bare: true });
    else if (it.type === 'sub_agent_activity' && it.kind === 'completed') emit({ kind: 'sub', event: 'end', bare: true, st: 'ok' }); // 沒有編號，只知道多一個完成
    else if (it.type === 'web_search') emit({ kind: 'tool', text: '🌐 搜尋網路：' + short(it.query) });
    else if (it.type === 'command_execution') {
      emit({ kind: 'toolres', call: { name: 'command', input: { command: it.command } }, exitCode: it.exit_code, isError: !!it.exit_code, text: it.aggregated_output || '' });
      if (it.exit_code) emit({ kind: 'tool', text: '⚠️ 指令結束碼 ' + it.exit_code });
    }
    else if (it.type === 'error') emit({ kind: 'error', text: it.message });
  } else if (ev.type === 'turn.completed') {
    const u = ev.usage || {};
    emit({ kind: 'done', meta: u.input_tokens != null ? '輸入 ' + u.input_tokens + ' / 輸出 ' + u.output_tokens + ' tokens' : '',
      stats: { inTok: u.input_tokens || 0, outTok: u.output_tokens || 0 } });
  } else if (ev.type === 'turn.failed') emit({ kind: 'error', text: (ev.error && ev.error.message) || '執行失敗' });
  else if (ev.type === 'error') {
    const msg = ev.message || '錯誤';
    emit({ kind: /^Reconnecting/i.test(msg) ? 'tool' : 'error', text: /^Reconnecting/i.test(msg) ? '🔄 ' + short(msg) : msg });
  }
}


const parser = () => parseCodex;

module.exports = { id: 'codex', label: 'Codex', command, oneShot, parser, parseCodex };
