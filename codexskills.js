'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// Codex 讀 Skill 的位置（https://learn.chatgpt.com/docs/build-skills）：使用者 ~/.agents/skills，
// 加上從工作資料夾往上到 git repo 根目錄每一層的 .agents/skills（不在 repo 裡就只有工作資料夾）。舊的 ~/.codex/skills 不再列出
const codexUserSkills = (home) => path.join(home || os.homedir(), '.agents', 'skills');
function codexSkillDirs(cwd, home) {
  const repo = [];
  if (cwd) {
    const chain = [];
    let top = null;
    for (let d = path.resolve(cwd); ; ) {
      chain.push(d);
      if (fs.existsSync(path.join(d, '.git'))) { top = d; break; }
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
    for (const d of top ? chain : chain.slice(0, 1)) repo.push(path.join(d, '.agents', 'skills'));
  }
  return [...new Set([...repo, codexUserSkills(home)])];
}

module.exports = { codexSkillDirs, codexUserSkills };
