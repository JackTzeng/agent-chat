'use strict';
// 🧭 HTTP 路由：📋 任務＋插話（v3.59.0 從 server.js 搬出來，行為不變）
// 回傳 true＝這個請求已處理；false＝不是這裡的路徑，交給下一個
module.exports = function create(d) {
  const { send, agentById, readBody, interject, tasks } = d;
  const done = (...a) => { send(...a); return true; };
  return async function route(req, res, p, url) {
    let m0;
    // ---- 插話 ----
    if ((m0 = p.match(/^\/api\/interject\/([\w-]+)$/)) && req.method === 'POST') {
      const agent = agentById(m0[1]);
      if (!agent) return done(res, 404, { error: '找不到成員' });
      const { text } = await readBody(req);
      if (!String(text || '').trim()) return done(res, 400, { error: '訊息是空的' });
      return done(res, 200, { ok: true, result: interject(agent, String(text), 'web') });
    }
    // ---- 任務 ----
    if (p === '/api/tasks' && req.method === 'GET') return done(res, 200, { active: tasks.active() || null, actives: tasks.actives(), tasks: tasks.list() });
    if (p === '/api/tasks' && req.method === 'POST') {
      const { goal, teamId, criteria, memberId } = await readBody(req);
      try { const t = tasks.start(goal, 'web', teamId, { criteria, memberId }); return done(res, 200, { ok: true, id: t.id }); }
      catch (e) { return done(res, 400, { error: e.message }); }
    }
    if ((m0 = p.match(/^\/api\/tasks\/(\d+)$/)) && req.method === 'GET') {
      const d = tasks.detail(m0[1]); return d ? done(res, 200, d) : done(res, 404, { error: '找不到任務' });
    }
    if ((m0 = p.match(/^\/api\/tasks\/(\d+)\/(approve|reject|reply|stop|note)$/)) && req.method === 'POST') {
      const body = await readBody(req);
      try {
        if (m0[2] === 'approve') tasks.approve(m0[1], body.note);
        else if (m0[2] === 'reject') tasks.reject(m0[1], body.feedback);
        else if (m0[2] === 'reply') { if (!String(body.text || '').trim()) throw new Error('訊息是空的'); tasks.reply(m0[1], body.text, 'web'); }
        else if (m0[2] === 'note') { if (!String(body.text || '').trim()) throw new Error('訊息是空的'); tasks.addNote(m0[1], body.text, 'web'); }
        else tasks.stop(m0[1]);
        return done(res, 200, { ok: true });
      } catch (e) { return done(res, 400, { error: e.message }); }
    }
    return false;
  };
};
