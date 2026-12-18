'use strict';
// 🧭 HTTP 路由：⏰ 排程：清單、新增、修改、刪除、開關、建議（v3.59.0 從 server.js 搬出來，行為不變）
// 回傳 true＝這個請求已處理；false＝不是這裡的路徑，交給下一個
module.exports = function create(d) {
  const { send, timers, readBody } = d;
  const done = (...a) => { send(...a); return true; };
  return async function route(req, res, p, url) {
    let m0;
    // ---- ⏰ 排程 ----
    if (p === '/api/timers' && req.method === 'GET') return done(res, 200, timers.snapshot());
    if (p === '/api/timers' && req.method === 'POST') { try { return done(res, 200, timers.create(await readBody(req))); } catch (e) { return done(res, e.code === 'SAVE_FAILED' ? 500 : 400, { error: e.message }); } }
    if ((m0 = p.match(/^\/api\/timers\/proposals\/(\d+)(\/accept)?$/))) {
      try {
        if (req.method === 'POST' && m0[2]) return done(res, 200, timers.acceptProposal(m0[1], await readBody(req)));
        if (req.method === 'DELETE' && !m0[2]) { timers.dismissProposal(m0[1]); return done(res, 200, { ok: true }); }
      } catch (e) { return done(res, e.code === 'SAVE_FAILED' ? 500 : 400, { error: e.message }); }
    }
    if ((m0 = p.match(/^\/api\/timers\/(\d+)(\/run|\/enable|\/disable|\/repin)?$/))) {
      try {
        if (req.method === 'PUT' && !m0[2]) return done(res, 200, timers.update(m0[1], await readBody(req)));
        if (req.method === 'DELETE' && !m0[2]) { timers.remove(m0[1]); return done(res, 200, { ok: true }); }
        if (req.method === 'POST' && m0[2] === '/repin') return done(res, 200, timers.approvePrecheck(m0[1])); // 🔒 看過被改的腳本後重新核准
        if (req.method === 'POST' && m0[2] === '/run') return done(res, 200, { result: timers.runNow(m0[1]) });
        if (req.method === 'POST' && m0[2]) return done(res, 200, timers.setEnabled(m0[1], m0[2] === '/enable'));
      } catch (e) { return done(res, e.code === 'SAVE_FAILED' ? 500 : 400, { error: e.message }); }
    }
    return false;
  };
};
