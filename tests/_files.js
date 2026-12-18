'use strict';
// 測試共用：把伺服器需要的原始碼複製到暫存資料夾。
// 自動列出 repo 根目錄所有 .js，新增模組時不必再改每個測試檔的清單。
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = path.resolve(__dirname, '..');
const SERVER_FILES = fs.readdirSync(SOURCE).filter((f) => f.endsWith('.js')).sort()
  .concat(...['routes', 'engines'].map((d) => (fs.existsSync(path.join(SOURCE, d)) ? fs.readdirSync(path.join(SOURCE, d)).filter((f) => f.endsWith('.js')).sort().map((f) => d + '/' + f) : []))); // 🧭 v3.59.0 路由、🔌 v3.60.0 引擎 Adapter

// extra：其他要一起複製的檔案（例如 agents.example.json），路徑相對於 repo 根目錄
function copyServer(dir, extra = []) {
  for (const f of [...SERVER_FILES, ...extra]) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(SOURCE, f), path.join(dir, f));
  }
}

module.exports = { SOURCE, SERVER_FILES, copyServer };

// 假 CLI 的路徑：Windows 不認 shebang，自動在旁邊產生 .cmd 包裝（@node "%~dp0名稱" %*）並回傳它；其他系統直接回傳原檔
// 用在環境變數：CLAUDE_BIN: binPath(bin, 'claude')。原檔可以之後才寫
function binPath(bin, name) {
  const file = path.join(bin, name);
  if (process.platform !== 'win32') return file;
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(file + '.cmd', '@node "%~dp0' + name + '" %*\r\n');
  return file + '.cmd';
}
module.exports.binPath = binPath;
