'use strict';
// 🧭 HTTP 路由：📏 Harness：守則、守則建議、專案記憶（v3.59.0 從 server.js 搬出來，行為不變）
// 回傳 true＝這個請求已處理；false＝不是這裡的路徑，交給下一個
module.exports = function create(d) {
  const { send, harness, contextLoad, headerRefresh, AGENTS, rtkStatus, readBody } = d;
  const done = (...a) => { send(...a); return true; };
  return async function route(req, res, p, url) {
    let m0;
    // ---- Harness：守則、守則建議、專案記憶、觀測紀錄 ----
    if (p === '/api/harness' && req.method === 'GET') return done(res, 200, { ...harness.snapshot(), stats: harness.stats(url.searchParams.get('days') || 7), contextLoad: contextLoad(), headerRefresh: headerRefresh(), rtk: AGENTS.some((a) => a.rtk) ? rtkStatus(false) : null });
    if (p.startsWith('/api/harness/') && req.method !== 'GET') {
      const body = req.method === 'DELETE' ? {} : await readBody(req);
      try {
        if (p === '/api/harness/guides' && req.method === 'POST') return done(res, 200, harness.addGuide(body.text, body.scope, 'user'));
        if ((m0 = p.match(/^\/api\/harness\/guides\/(\d+)$/))) {
          if (req.method === 'PUT') return done(res, 200, harness.updateGuide(m0[1], { text: body.text, scope: body.scope, pinned: body.pinned, off: body.off }));
          if (req.method === 'DELETE') { harness.deleteGuide(m0[1]); return done(res, 200, { ok: true }); }
        }
        if ((m0 = p.match(/^\/api\/harness\/proposals\/(\d+)\/accept$/)) && req.method === 'POST') return done(res, 200, harness.acceptProposal(m0[1], body.text, body.scope));
        if ((m0 = p.match(/^\/api\/harness\/proposals\/(\d+)$/)) && req.method === 'DELETE') { harness.dismissProposal(m0[1]); return done(res, 200, { ok: true }); }
        if (p === '/api/harness/memory' && req.method === 'POST') return done(res, 200, harness.addMemory('note', body.text, null, null, body.team || ''));
        if ((m0 = p.match(/^\/api\/harness\/memory\/(\d+)$/)) && req.method === 'DELETE') { harness.deleteMemory(m0[1]); return done(res, 200, { ok: true }); }
      } catch (e) { return done(res, 400, { error: e.message }); }
      return done(res, 404, { error: '找不到' });
    }
    return false;
  };
};
