'use strict';
// 🧭 HTTP 路由：🐞 問題回報（v3.59.0 從 server.js 搬出來，行為不變）
// 回傳 true＝這個請求已處理；false＝不是這裡的路徑，交給下一個
const fs = require('fs');

module.exports = function create(d) {
  const { send, reporter, readBody } = d;
  const done = (...a) => { send(...a); return true; };
  return async function route(req, res, p, url) {
    let m0;
    // ---- 🐞 問題回報 ----
    if (p === '/api/diag/client-error' && req.method === 'POST') { reporter.clientError(await readBody(req), req.headers['user-agent']); return done(res, 200, { ok: true }); }
    if (p === '/api/diag/report' && req.method === 'POST') {
      const body = await readBody(req);
      const r = await reporter.makeReport({ description: String(body.description || '').slice(0, 4000), agentId: body.agentId || '', taskId: Number(body.taskId) || null,
        includeChat: body.includeChat === true, uiVersion: String(body.uiVersion || ''), userAgent: req.headers['user-agent'], via: '網頁' });
      return done(res, 200, { name: r.name, size: r.size, path: r.file });
    }
    if (p === '/api/diag/reports' && req.method === 'GET') return done(res, 200, { dir: reporter.REP_DIR, reports: reporter.listReports() });
    if ((m0 = p.match(/^\/api\/diag\/reports\/([\w.-]+)$/)) && req.method === 'GET') {
      const f = reporter.reportPath(m0[1]);
      if (!f) return done(res, 404, { error: '找不到這份回報' });
      res.setHeader('Content-Disposition', 'attachment; filename="' + m0[1] + '"');
      return done(res, 200, fs.readFileSync(f), 'text/markdown; charset=utf-8');
    }
    return false;
  };
};
