'use strict';
// 🧭 HTTP 路由：💬 工作流程草稿（flowdraft.js）與上一版流程。只產生草稿；存檔走 PUT /api/team
module.exports = function create(d) {
  const { send, readBody, flowDraft, tasks, teamById, teamMembers } = d;
  const done = (...a) => { send(...a); return true; };
  return async function route(req, res, p, url) {
    const m = p.match(/^\/api\/flow\/([\w-]+)\/(draft|cancel|previous)$/);
    if (!m) return false;
    const team = teamById(m[1]);
    if (!team) return done(res, 404, { error: '找不到這個小組' });
    try {
      if (m[2] === 'draft' && req.method === 'GET') return done(res, 200, flowDraft.status(team.id));
      if (m[2] === 'draft' && req.method === 'POST') {
        const b = await readBody(req);
        return done(res, 200, flowDraft.start({ team, members: teamMembers(team.id), agentId: b.agentId, text: b.text, said: b.said, base: b.workflow }));
      }
      if (m[2] === 'cancel' && req.method === 'POST') return done(res, 200, { ok: flowDraft.cancel(team.id) });
      if (m[2] === 'previous' && req.method === 'GET') return done(res, 200, { previous: tasks.previousWorkflow(team.id) });
    } catch (e) { return done(res, e.status || 500, { error: e.status ? e.message : '內部錯誤，請查看伺服器日誌' }); }
    return false;
  };
};
