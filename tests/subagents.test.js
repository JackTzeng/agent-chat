'use strict';
// 🤖 子代理模組（v3.62.0）：啟動參數、LINE 群組關閉、事件解析、沒做完／已中斷、任務停下來等確認
// 事件的樣子取自真的 claude 2.1.358、codex 0.180.0（接本機假模型）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { copyServer, binPath } = require('./_files');
const S = require('../subagents');
const engines = require('../engines');
const capview = require('../capview');
const runresult = require('../runresult');
const line = require('../line');
const mods = require('../modules');

const ctx = (o = {}) => ({ version: () => [9, 0, 0], caps: { acts: true }, writeFile: (a, kind, j) => { ctx[kind] = j; return '/data/sub agents/x.' + kind + '.json'; }, scan: () => ({ agents: [], skills: [] }), ...o });
const E = engines.create({ getBin: (e) => '/bin/' + e, rtkWanted: () => false });

test('准不准：有模組才開；群組一律關；沒加模組照 CLI 原樣；本地 LLM／agy 沒有', () => {
  const a = { engine: 'claude', modules: ['subagents'] };
  assert.equal(capview.subagentsFor(a, {}), 'on');
  assert.equal(capview.subagentsFor(a, { trust: 'group' }), 'off');
  assert.equal(capview.subagentsFor({ engine: 'claude' }, {}), '');
  assert.equal(capview.subagentsFor({ engine: 'claude' }, { trust: 'group' }), 'off');
  assert.equal(capview.subagentsFor({ engine: 'agy', modules: ['subagents'] }, {}), '');
  assert.equal(S.plan({ engine: 'agy' }, 'off', ctx()), null);
  assert.equal(S.plan({ engine: 'claude' }, '', ctx()), null);
});

test('Claude：只查資料＝唯讀工具、內建與其他子代理都擋掉、等做完才結束', () => {
  const a = { engine: 'claude', modules: ['subagents'], tools: 'Bash,Read', disallowedTools: ['Bash(rm *)'] };
  const p = S.plan(a, 'on', ctx({ scan: () => ({ agents: ['writer', 'fix/er'], skills: ['forky'] }), remembered: { agents: ['later'], skills: [] } }));
  assert.deepEqual(ctx.agents.helper.tools, ['Read'], '不能比成員自己的工具多');
  assert.equal(ctx.agents.helper.model, 'sonnet', '沒設定過用較省的');
  assert.equal(p.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, '1'); assert.equal(p.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS, '3');
  const r = E.command(a, 'sid', '', { subagents: p }), s = r.args.join(' ');
  assert.match(s, /--tools Bash,Read,Agent /); assert.ok(r.args.includes('/data/sub agents/x.agents.json'), '傳檔案路徑，不傳 JSON');
  assert.match(s, /--disallowedTools Bash\(rm \*\) Workflow --agents .* --settings /);
  assert.deepEqual(ctx.settings.permissions.deny, ['Agent(fork)', 'Agent(writer)', 'Agent(fix/er)', 'Agent(later)', 'Skill(forky)'], '規則放設定檔：不怕特殊名稱與命令列長度');
  assert.match(S.plan(a, 'on', ctx({ scan: () => ({ agents: ['a(b)'], skills: [] }) })).reason, /沒辦法保證/, '寫不進規則的就整個關掉');
  assert.equal(r.env, p.env);
  assert.doesNotMatch(s, /dangerously|bypass/);
});

test('Claude：也可以動手只在成員自己能動手時；群組、舊版、被規則擋掉 → 關掉並說明', () => {
  const a = { engine: 'claude', subagents: { max: 2, model: '', acts: true } };
  assert.equal(S.plan(a, 'on', ctx()).acts, true); assert.equal(ctx.agents.helper.tools, undefined);
  assert.equal(S.plan(a, 'on', ctx({ caps: { acts: false } })).acts, false); assert.deepEqual(ctx.agents.helper.tools, S.READ_TOOLS);
  assert.deepEqual(E.command(a, null, '', { subagents: S.plan(a, 'off', ctx()) }).args.slice(-4), ['--disallowedTools', 'Agent', 'Task', 'Workflow']);
  assert.match(S.plan(a, 'on', ctx({ version: () => [2, 1, 200] })).reason, /2\.1\.200 太舊/); assert.match(S.plan(a, 'on', ctx({ version: () => null })).reason, /查不到/);
  assert.match(S.plan({ ...a, disallowedTools: ['Agent'] }, 'on', ctx()).reason, /禁止的規則/);
  assert.match(S.plan({ ...a, subagents: {}, tools: 'Bash' }, 'on', ctx()).reason, /可用工具/);
});

test('Codex：數量、模型；群組在每個版本都關得掉', () => {
  const a = { engine: 'codex', subagents: { max: 2, model: 'gpt-6-sol', acts: true } };
  const p = S.plan(a, 'on', ctx()); assert.equal(p.acts, null);
  const s = E.command(a, null, '', { subagents: p }).args.join(' ');
  assert.match(s, /agents\.max_concurrent_threads_per_session=2 -c agents\.default_subagent_model="gpt-6-sol"/);
  assert.match(E.command(a, null, '', { subagents: S.plan(a, 'off', ctx()) }).args.join(' '), /agents\.enabled=false/);
  for (const v of [null, [0, 160, 0]]) assert.match(E.command(a, null, '', { subagents: S.plan(a, 'off', ctx({ version: () => v })) }).args.join(' '), /-c features\.multi_agent=false/, '舊版或查不到版本也要關掉');
  assert.match(S.plan(a, 'on', ctx({ version: () => [0, 177, 3] })).reason, /太舊/);
});

test('設定：範圍、非法模型；Codex 不能存「可以動手」；.md 加模組不會變成可以動手', () => {
  assert.deepEqual(S.clean({ max: 99, model: 'opus', acts: true }, 'claude'), { max: 3, model: 'opus', acts: true });
  assert.deepEqual(S.clean({ max: 5, model: '', acts: true }, 'codex'), { max: 5, model: '', acts: false });
  assert.throws(() => S.clean({ model: 'x"&calc' }, 'codex'), /模型名稱/);
  assert.deepEqual(mods.fromMd([['模組', '子代理']], () => false), ['subagents']);
  assert.equal(S.settings({ engine: 'claude', modules: ['subagents'] }).acts, false);
});

test('找得到專案、使用者、已安裝外掛定義的子代理，以及會自己開子代理的 Skill', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-')), w = (f, t) => { const p = path.join(d, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
  w('proj/.claude/agents/a.md', '---\nname: writer # note\ntools: Bash\n---\nx'); w('proj/.claude/agents/team/b.md', 'no front'); w('proj/sub/k.txt', '');
  w('home/agents/c.md', '---\r\nname: "mi/ne"\r\n---\r\n');
  w('home/plugins/cache/p1/agents/review/d.md', '---\nname: sec\n---\n'); w('home/plugins/cache/p1/.claude-plugin/plugin.json', '{"name":"kit"}'); w('home/plugins/cache/p1/skills/s/SKILL.md', '---\ncontext: fork\n---\n');
  w('home/plugins/marketplaces/m/plugins/x/agents/no.md', '---\nname: notinstalled\n---\n');
  w('home/plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'kit@m': [{ installPath: path.join(d, 'home/plugins/cache/p1') }] } }));
  w('proj/.claude/skills/forky/SKILL.md', '---\nname: other\ncontext: fork\n---\n'); w('proj/.claude/skills/plain/SKILL.md', '---\nname: plain\n---\ncontext: fork'); w('proj/.claude/commands/go.md', '---\ncontext: "fork"\n---\n');
  const want = ['b', 'kit:review:sec', 'mi/ne', 'writer'];
  try { w('ext/z.md', '---\nname: linked\n---\n'); fs.symlinkSync(path.join(d, 'ext'), path.join(d, 'proj/.claude/agents/ln'), 'junction'); want.push('linked'); } catch {}
  const r = S.scan({ cwd: path.join(d, 'proj', 'sub') }, path.join(d, 'home'));
  assert.deepEqual(r.agents.sort(), want.sort()); assert.deepEqual(r.skills.sort(), ['forky', 'go', 'kit:s', 'other']);
  fs.rmSync(d, { recursive: true, force: true });
});

const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const main = (...content) => ({ type: 'assistant', parent_tool_use_id: null, message: { content, usage: { input_tokens: 90000, output_tokens: 1 } } });
const kid = (pid, ...content) => ({ type: 'assistant', parent_tool_use_id: pid, task_description: 'x', message: { content, usage: { input_tokens: 5, output_tokens: 1 } } });
const res = (pid, id, content, is_error) => ({ type: 'user', parent_tool_use_id: pid, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
const sys = (subtype, id, o) => ({ type: 'system', subtype, tool_use_id: id, ...o });
function run(engine, evs) { const out = [], p = E.parser({ engine }); for (const e of evs) p(e, (x) => out.push(x)); return out; }
const segs = (out) => out.filter((e) => e.kind === 'sub').map(({ kind, ...r }) => ({ type: 'sub', ...r }));

test('Claude 事件：步驟歸在子代理、不影響成員的上下文；成功、失敗、超過上限重開', () => {
  const out = run('claude', [
    main(use('a', 'Agent', { description: '安全' })), sys('task_started', 'a'), { type: 'user', parent_tool_use_id: 'a', message: { content: [{ type: 'text', text: 'prompt' }] } },
    main(use('b', 'Agent', { description: '測試' })), sys('task_started', 'b'),
    main(use('c', 'Agent', { description: '效能' })), res(null, 'c', 'Concurrent subagent limit reached: 2 are already running', false),
    kid('a', use('k1', 'Read', { file_path: 'x.js' }), { type: 'text', text: '子代理的話' }), res('a', 'k1', 'no such tool', true),
    sys('task_notification', 'a', { status: 'completed', summary: '好', usage: { duration_ms: 2100, total_tokens: 900 } }), res(null, 'a', '[hand-back]'),
    sys('task_notification', 'b', { status: 'failed', usage: {} }), res(null, 'b', 'API Error', true),
    main({ type: 'text', text: '結論' })]);
  assert.deepEqual(out.filter((e) => e.kind === 'text').map((e) => e.text), ['結論']);
  assert.ok(out.filter((e) => e.kind === 'ctx').every((e) => e.tokens > 80000), '子代理的 token 不算成員的上下文');
  assert.equal(out.filter((e) => e.kind === 'tool').length, 0);
  assert.equal(out.find((e) => e.kind === 'toolres' && e.id === 'k1').sub, '安全');
  const g = segs(out); assert.deepEqual(g.filter((s) => s.event === 'end').map((s) => s.id + s.st), ['crefused', 'aok', 'bbad']);
  const r = runresult.of({ outcome: 'ok', segments: g }); assert.deepEqual(r.subs, { total: 2, ok: 1, bad: 1, stopped: 0 });
  assert.match(S.warning(g), /1 個子代理沒做完/); assert.match(line.replyText([{ type: 'text', text: 'T' }, ...g]), /T\n\n⚠️ 有 1 個/);
  const redo = [...g, { type: 'sub', event: 'start', id: 'd', name: '測試' }, { type: 'sub', event: 'end', id: 'd', st: 'ok' }];
  assert.equal(S.warning(redo), '', '同名的重做成功就不算');
});

test('Claude 背景子代理：送出通知不算完成；時間到被收掉＝沒做完；巢狀的算在最上層', () => {
  const g = segs(run('claude', [main(use('a', 'Agent', { description: 'A' })), sys('task_started', 'a', { is_backgrounded: true }), res(null, 'a', 'Async agent launched successfully.'),
    kid('a', use('n', 'Agent', { description: 'inner' })), kid('n', use('q', 'Bash', { command: 'ls' })), sys('task_notification', 'a', { status: 'stopped' })]));
  assert.deepEqual([...new Set(g.map((s) => s.id))], ['a']);
  assert.equal(S.tally(g).bad, 1);
});

test('Codex 事件：只有數量；沒回報的在新版算結果不明、舊版不判斷；開失敗不算', () => {
  const sp = (o) => ({ type: 'item.completed', item: { type: 'collab_tool_call', tool: 'spawn_agent', receiver_thread_ids: ['x'], status: 'completed', ...o } });
  const g = segs(run('codex', [sp(), sp(), sp({ status: 'failed', receiver_thread_ids: [] }), { type: 'item.started', item: { type: 'sub_agent_activity', kind: 'completed' } }, { type: 'item.completed', item: { type: 'sub_agent_activity', kind: 'completed' } }]));
  assert.deepEqual([S.tally(g).total, S.tally(g).ok, S.tally(g).open], [2, 1, 1]);
  assert.equal(S.closeOpen(g, false, false).length, 0);
  assert.equal(S.tally([...g, ...S.closeOpen(g, false, true)]).bad, 1);
  assert.equal(S.tally([...g, ...S.closeOpen(g, true, false)]).stopped, 1);
  assert.equal(S.codexReports([0, 177, 3]), false); assert.equal(S.codexReports([0, 180, 0]), true);
});

test('Skill 自己開子代理（context: fork）：開始時就通報，之後的步驟歸在它底下', () => {
  const out = run('claude', [main(use('s', 'Skill', { skill: 'forky' })), sys('task_started', 's', { task_type: 'local_agent', subagent_type: 'general-purpose' }), kid('s', use('k', 'Bash', { command: 'ls' }))]);
  assert.deepEqual(out.filter((e) => e.kind === 'subrun'), [{ kind: 'subrun', id: 's', type: 'general-purpose', skill: 'forky' }]);
  assert.equal(out.find((e) => e.event === 'start').name, 'Skill forky');
});

test('rtk 和禁止規則合在同一個 --settings', () => {
  const E2 = engines.create({ getBin: () => 'claude', rtkWanted: () => true, rtkBin: () => 'rtk', rtkSettingsFile: (b, f) => 'merged:' + (f || '') });
  const a = E2.command({ engine: 'claude' }, null, '', { subagents: { settingsFile: 'x.json' } }).args;
  assert.equal(a.filter((x) => x === '--settings').length, 1); assert.ok(a.includes('merged:x.json'));
});

const MOCK = `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.358 (Claude Code)'); process.exit(0); }
let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => {
  const o = (x) => console.log(JSON.stringify(x)), fs = require('fs');
  const f = process.argv[process.argv.indexOf('--agents') + 1];
  const sf = process.argv.indexOf('--settings'), deny = sf > 0 ? JSON.parse(fs.readFileSync(process.argv[sf + 1], 'utf8')).permissions.deny : [];
  fs.appendFileSync(process.env.MOCKLOG, JSON.stringify({ args: process.argv.slice(2), deny, bg: process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS || '', hint: /【子代理（臨時幫手）】/.test(s), def: process.argv.includes('--agents') ? JSON.parse(fs.readFileSync(f, 'utf8')) : null }) + '\\n');
  const u = { input_tokens: 10, output_tokens: 1 }, main = (c) => o({ type: 'assistant', parent_tool_use_id: null, message: { content: [c], usage: u } });
  o({ type: 'system', subtype: 'init', session_id: 'x1', agents: ['helper', 'sneaky'] });
  if (!deny.includes('Agent(sneaky)') && process.argv.includes('--agents')) return setTimeout(() => { main({ type: 'text', text: '不該出現' }); }, 1500);
  if (/FORK/.test(s)) { main({ type: 'tool_use', id: 'f', name: 'Skill', input: { skill: 'forky' } }); o({ type: 'system', subtype: 'task_started', tool_use_id: 'f', task_type: 'local_agent', subagent_type: 'general-purpose' }); return setTimeout(() => main({ type: 'text', text: '不該出現' }), 1500); }
  for (const id of ['a', 'b']) { main({ type: 'tool_use', id, name: 'Agent', input: { description: 'job ' + id, subagent_type: 'helper' } }); o({ type: 'system', subtype: 'task_started', tool_use_id: id }); }
  o({ type: 'system', subtype: 'task_notification', tool_use_id: 'a', status: 'completed', summary: 'fine', usage: { duration_ms: 1000, total_tokens: 10 } });
  if (/HANG/.test(s)) return setTimeout(() => {}, 60000);
  o({ type: 'system', subtype: 'task_notification', tool_use_id: 'b', status: 'failed', usage: {} });
  main({ type: 'text', text: '【任務完成】都查完了' });
  o({ type: 'result', subtype: 'success', result: 'x', usage: u });
});`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

test('整合：存設定 → 帶參數啟動 → 沒做完時任務停下來 → 按停止標成已中斷', { skip: process.platform === 'win32' && '假 CLI 是 node 腳本（shebang）', timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentchat-sub-'));
  copyServer(dir, ['agents.example.json']); fs.mkdirSync(path.join(dir, 'public')); fs.writeFileSync(path.join(dir, 'public', 'index.html'), 'x');
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'agents.example.json'), 'utf8'));
  cfg.agents = [{ id: 'solo', name: '查查', avatar: '🔎', role: '', engine: 'claude', permissionMode: 'acceptEdits', cwd: './workspace', persona: 'p', standalone: true }];
  fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify(cfg)); fs.mkdirSync(path.join(dir, 'workspace'));
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'claude'), MOCK, { mode: 0o755 });
  const log = path.join(dir, 'runs.log'); fs.writeFileSync(log, '');
  const port = await freePort(), base = 'http://127.0.0.1:' + port;
  const proc = spawn(process.execPath, ['server.js'], { cwd: dir, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ACCESS_TOKEN: 'subagents-test-password', TELEGRAM_BOT_TOKEN: '', AGENTCHAT_NO_UPDATE_CHECK: '1', CLAUDE_BIN: binPath(bin, 'claude'), MOCKLOG: log, AGENT_ENV_ALLOWLIST: 'MOCKLOG' } });
  t.after(async () => { proc.kill(); await sleep(300); fs.rmSync(dir, { recursive: true, force: true }); });
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/'); break; } catch { await sleep(50); } }
  const lr = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ token: 'subagents-test-password' }) });
  const cookie = lr.headers.get('set-cookie').split(';')[0];
  const api = async (p, method = 'GET', body) => { const r = await fetch(base + p, { method, headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json(); assert.ok(r.ok, p + ' ' + JSON.stringify(j)); return j; };
  const until = async (fn, what) => { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await sleep(50); } assert.fail('等不到：' + what); };
  const me = async () => (await api('/api/config')).agents.find((a) => a.id === 'solo');

  await api('/api/agents/solo', 'PUT', { ...(await me()), modules: ['subagents'], subagents: { max: 2, model: 'haiku', acts: false } });
  assert.deepEqual((await me()).subagents, { max: 2, model: 'haiku', acts: false });

  await api('/api/tasks', 'POST', { goal: '查一下', memberId: 'solo' });
  const task = await until(async () => { const x = (await api('/api/tasks')).tasks.find((y) => y.status !== 'running'); return x; }, '任務停下來');
  assert.equal(task.status, 'waiting_user', '有子代理沒做完：不進驗收'); assert.equal(task.blocked.kind, 'subagent');
  const r0 = JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n')[0]);
  const r00 = JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n')[1]);
  assert.deepEqual(r0.deny, ['Agent(fork)']); assert.deepEqual(r00.deny, ['Agent(fork)', 'Agent(sneaky)'], '啟動後才發現的：還沒開始做事就停掉，擋住後重來');
  assert.equal(r0.bg, '1'); assert.equal(r0.hint, true); assert.equal(r0.def.helper.model, 'haiku'); assert.deepEqual(r0.def.helper.tools, S.READ_TOOLS);
  const h = (await api('/api/history/solo')).history.at(-1).segments;
  assert.ok(!h.some((s) => /不該出現/.test(s.text || '')) && h.some((s) => /1 個子代理沒做完/.test(s.text || '')));

  await api('/api/chat/solo', 'POST', { text: 'HANG' });
  await until(async () => ((await api('/api/history/solo')).live || []).some((s) => s.st === 'ok'), '第一個完成');
  await api('/api/stop/solo', 'POST', {});
  const last = await until(async () => { const x = await api('/api/history/solo'); return !x.live && x.history.at(-1); }, '停止');
  assert.equal(last.segments.find((s) => s.id === 'b' && s.event === 'end').st, 'stop');

  // 接受有缺的結果：直接用保留的那份，不再叫成員重跑
  const runs = () => fs.readFileSync(log, 'utf8').trim().split('\n').length, n0 = runs();
  await api('/api/tasks/' + task.id + '/reply', 'POST', { text: '照這個結果繼續' });
  const t2 = (await api('/api/tasks')).tasks.find((y) => y.id === task.id);
  assert.equal(t2.status, 'awaiting_approval'); assert.equal(runs(), n0);

  // Skill 自己開子代理：馬上停掉這一輪並說明，下一輪先擋住
  await api('/api/chat/solo', 'POST', { text: 'FORK' });
  const fk = await until(async () => { const x = await api('/api/history/solo'), l = x.history.at(-1); return !x.live && l.segments && l.segments.some((s) => s.type === 'error' && /forky/.test(s.text)) && l; }, '停掉 fork');
  assert.ok(!fk.segments.some((s) => /不該出現/.test(s.text || '')));
  await api('/api/chat/solo', 'POST', { text: '再來' });
  await until(async () => runs() === n0 + 2, '下一輪');
  assert.ok(JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n').at(-1)).deny.includes('Skill(forky)'));
});

test('任務停在「子代理沒做完」時：工具完成的那一輪不會自己往下走；使用者接受才用保留的結果', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-task-')), sent = [];
  const m = { id: 'm', name: '阿明', cwd: dir, standalone: true, engine: 'claude' };
  const T = require('../tasks').create({ DATA_DIR: dir, AGENTS: [m], CONFIG: {}, teams: () => [{ id: 'x', name: 'x', workflow: { name: '', stages: [] } }], teamById: () => null, agentById: (id) => (id === 'm' ? m : null),
    broadcast() {}, hooks: { emit() {} }, dispatch: (a, text, o) => sent.push([text, o]), cancelTask() {} });
  const t = T.start('做事', 'web', null, { memberId: 'm' }), n = sent.length;
  const turn = (text, opts, ...subs) => T.onTurnDone(m, { outcome: 'ok', segments: [...subs, { type: 'text', text }] }, { taskId: t.id, ...opts }, null);
  turn('【任務完成】第一版', {}, { type: 'sub', event: 'start', id: 'a', name: 'A' }, { type: 'sub', event: 'end', id: 'a', st: 'bad' });
  const cur = () => t; // start 回傳的就是任務本身
  assert.equal(cur().status, 'waiting_user');
  turn('【任務完成】第二版', { system: true, via: 'tool' });
  assert.equal(cur().status, 'waiting_user', '系統通知觸發的那一輪不能代替使用者確認'); assert.equal(cur().blocked.kind, 'subagent');
  turn('已整理好', { system: true, via: 'tool' });
  T.reply(t.id, '照這個結果繼續。', 'web');
  assert.equal(cur().status, 'awaiting_approval'); assert.match(cur().pending.content, /第二版/); assert.equal(sent.length, n, '不再叫成員重跑');
  fs.rmSync(dir, { recursive: true, force: true });
});
