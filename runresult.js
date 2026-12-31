'use strict';
// 📦 每一輪的執行結果（v3.60.0）：執行器（server.js startRun）產生一致的格式，任務、排程、維運都用它，
// 不再各自去翻 run.segments（以後輸出格式改了，只要改這裡）。
// Telegram／LINE 的「最終回覆」判定（回合檢查擋下後重寫的段落、工具前後的敘述）各管道保留自己的處理。
//
// of(run 或 done 事件) → { status: 'ok'|'error'|'stopped'|…, text, errors: [文字], tools: 次數, stopped, usage: { inTok, outTok, costUsd, steps }, subs?: { total, ok, bad, stopped } }

const { tally } = require('./subagents');

function textOf(segments, sep = '\n\n') {
  return (segments || []).filter((s) => s && s.type === 'text').map((s) => s.text).join(sep);
}

// 🤖 子代理：{ total, ok, bad, stopped }；沒開過就是 null
function subsOf(segs) { const t = tally(segs); return t.total ? { total: t.total, ok: t.ok, bad: t.bad, stopped: t.stopped } : null; }

function of(x) {
  const r = x || {}, segs = r.segments || [];
  const text = textOf(segs);
  const errors = segs.filter((s) => s && s.type === 'error').map((s) => String(s.text || ''));
  const stopped = !!r.stopped;
  const status = stopped ? 'stopped' : r.outcome || (errors.length && !text ? 'error' : 'ok');
  const subs = subsOf(segs);
  return { status, text, errors, tools: segs.filter((s) => s && s.type === 'tool').length, stopped, usage: { ...(r.stats || {}) }, ...(subs ? { subs } : {}) };
}

module.exports = { of, textOf };
