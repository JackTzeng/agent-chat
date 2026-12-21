'use strict';
// 🧭 HTTP 路由：⬆️ 更新與重新啟動（v3.59.0 從 server.js 搬出來，行為不變）
// 回傳 true＝這個請求已處理；false＝不是這裡的路徑，交給下一個
module.exports = function create(d) {
  const { send, updater, runs, agentById, tasks } = d;
  const done = (...a) => { send(...a); return true; };
  // 重新啟動只會中斷正在跑的任務；等回覆／等核准的任務重啟後原樣保留
  const taskCounts = () => { const a = tasks.actives(), tasksRunning = a.filter((t) => t.status === 'running').length; return { tasks: tasksRunning, tasksWaiting: a.length - tasksRunning }; };
  return async function route(req, res, p, url) {
    let m0;
    // ---- ⬆️ 更新與重新啟動 ----
    if (p === '/api/update' && req.method === 'GET') return done(res, 200, { ...updater.status(), busy: [...runs.keys()].map((id) => (agentById(id) || {}).name || id), ...taskCounts() });
    if (p === '/api/update/check' && req.method === 'POST') return done(res, 200, await updater.check());
    if (p === '/api/update/failed' && req.method === 'DELETE') { updater.clearFailed(); return done(res, 200, { ok: true }); }
    if (p === '/api/update' && req.method === 'POST') {
      try {
        const r = await updater.update('網頁');
        if (r.upToDate) return done(res, 200, r);
        try { updater.restart(); } catch (e) { return done(res, 200, { ...r, restarting: false, note: e.message }); }
        return done(res, 200, { ...r, restarting: true });
      } catch (e) { return done(res, 409, { error: e.message }); }
    }
    if (p === '/api/restart' && req.method === 'POST') {
      try { updater.restart(); } catch (e) { return done(res, 409, { error: e.message }); }
      return done(res, 200, { restarting: true });
    }
    return false;
  };
};
