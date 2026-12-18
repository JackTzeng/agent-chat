'use strict';
// 🔌 引擎 Adapter：Google agy（參數細節、權限對應、stream-json 解析在 ../agy.js；這裡是統一的入口）。權限判斷不在這裡
const agy = require('../agy');
const short = (s, n = 120) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

function command(agent, sid, prompt, ctx) {
  const { getBin } = ctx;
  // 預設用 stdin 傳提示（一行 JSON 的 user 事件），避免 Windows 命令列的引號／換行問題；
  // AGY_PROMPT_MODE=arg 時改用 -p（直接執行 agy.exe 才安全）
  const argMode = process.env.AGY_PROMPT_MODE === 'arg';
  const args = argMode ? ['--output-format', 'stream-json'] : ['--input-format', 'stream-json', '--output-format', 'stream-json'];
  if (agent.model) args.push('--model', agent.model);
  if (agent.effort) args.push('--effort', agent.effort);
  // 唯讀（預設）：計畫模式＋終端機沙箱；可寫：agy 的預設模式（可以寫檔，也會真的執行指令；是否限制在工作資料夾內尚待實測）。永遠不使用 --dangerously-skip-permissions。
  args.push(...(agy.access(agent) === 'read' ? agy.readOnlyArgs() : agy.writeArgs()));
  for (const d of agent.extraDirs || []) args.push('--add-dir', d.path);
  if (sid) args.push('--conversation', sid);
  if (argMode) args.push('-p', prompt || '');
  return { cmd: getBin('agy'), args, stdinPrompt: !argMode };
}
const parser = () => agy.makeParser(short);

module.exports = { id: 'agy', label: 'Google agy', command, parser };
