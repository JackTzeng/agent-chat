// Codex 成員的 Skill 位置：~/.agents/skills＋工作資料夾到 git repo 根目錄每一層的 .agents/skills
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const skills = require('../skills');
const { codexSkillDirs } = require('../codexskills');

const mkSkill = (root, name) => { fs.mkdirSync(path.join(root, name), { recursive: true }); fs.writeFileSync(path.join(root, name, 'SKILL.md'), '---\nname: ' + name + '\ndescription: d\n---\n'); };

test('codexSkillDirs：在 repo 裡往上到根目錄，不在 repo 裡只看工作資料夾，最後是使用者的', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cxsk-'));
  try {
    const home = path.join(dir, 'home'), repo = path.join(dir, 'repo'), cwd = path.join(repo, 'a', 'b');
    fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(path.join(repo, '.git'));
    assert.deepEqual(codexSkillDirs(cwd, home), [
      path.join(cwd, '.agents', 'skills'), path.join(repo, 'a', '.agents', 'skills'), path.join(repo, '.agents', 'skills'), path.join(home, '.agents', 'skills')]);
    const plain = path.join(dir, 'plain', 'x'); fs.mkdirSync(plain, { recursive: true });
    assert.deepEqual(codexSkillDirs(plain, home), [path.join(plain, '.agents', 'skills'), path.join(home, '.agents', 'skills')]);
    assert.deepEqual(codexSkillDirs('', home), [path.join(home, '.agents', 'skills')]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('snapshot：Codex 成員列出 .agents/skills 裡的 Skill，不再寫死「—」', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cxsk-'));
  const oldHome = process.env.HOME, oldProfile = process.env.USERPROFILE;
  try {
    const home = path.join(dir, 'home'), ws = path.join(dir, 'ws'), ws2 = path.join(dir, 'ws2');
    fs.mkdirSync(ws, { recursive: true }); fs.mkdirSync(ws2, { recursive: true });
    process.env.HOME = home; process.env.USERPROFILE = home;
    mkSkill(path.join(home, '.agents', 'skills'), 'test-driven-development');
    mkSkill(path.join(ws, '.agents', 'skills'), 'local-only');
    const agents = [
      { id: 'cx', name: '許代書', engine: 'codex', cwd: ws, team: 't' },
      { id: 'cx2', name: '空的', engine: 'codex', cwd: ws2, team: 't' },
      { id: 'ag', name: 'agy', engine: 'agy', cwd: ws, team: 't' },
    ];
    const S = skills.create({ DATA_DIR: path.join(dir, 'data'), state: {}, saveState() {}, broadcast() {}, hooks: {}, agents: () => agents, agentById: (id) => agents.find((a) => a.id === id), teams: () => [], teamById: () => null, findAgentByName: () => null });
    const snap = S.snapshot(), m = Object.fromEntries(snap.members.map((x) => [x.id, x]));
    assert.deepEqual(m.cx.skills, ['local-only', 'test-driven-development']);
    assert.match(m.cx.note, /讀自/);
    assert.deepEqual(m.cx2.skills, ['test-driven-development'], '使用者層的每位 Codex 成員都看得到');
    assert.deepEqual(m.ag.skills, []); assert.match(m.ag.note, /agy/);
    const cx = snap.extra.find((x) => x.cli === 'Codex');
    assert.equal(cx.root, path.join(home, '.agents', 'skills')); assert.equal(cx.found, true); assert.equal(cx.unconfirmed, false);
    assert.equal(snap.extra.find((x) => x.cli === 'agy').unconfirmed, true);
  } finally {
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    if (oldProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = oldProfile;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
