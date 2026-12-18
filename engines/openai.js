'use strict';
// 🔌 引擎 Adapter：本地 LLM（OpenAI 相容，../localllm.js）。不是子程式：server.js startRun 的本地分支用 localllm.start() 送 HTTP 請求，
// 所以沒有 command；輸出一樣轉成統一事件。本地成員一律唯讀、不收任何動作行（caps.js／capview.js 決定，不在這裡）
const localllm = require('../localllm');

function command() { throw new Error('本地 LLM 不是用指令啟動的（由 localllm.start 送請求）'); }
const parser = () => localllm.makeParser();

module.exports = { id: localllm.ENGINE, label: '本地 LLM', command, parser, virtual: true };
