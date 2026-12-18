'use strict';
// 💾 JSON 資料檔的共用讀寫（v3.57.1）
//
// 讀檔分清楚三種情況，**絕不拿空白資料蓋掉讀不懂的檔案**：
//  - 檔案不存在：第一次使用 → 建新資料（只有第一次存檔換名前就當機時，才用留下的 .tmp）
//  - 內容壞掉（JSON 不完整、結構不對）：壞檔改名成 .corrupt-時間 保留，改用 .bak（上次能讀的版本）還原；
//    沒有可用的 .bak 才用空白資料（序號由呼叫端從其他紀錄補回）
//  - 讀不到（權限、磁碟錯誤）：用空白資料跑，但**唯讀**——save() 一律拒絕，避免蓋掉其實還好好的原檔
// 每次正常讀到就複製一份 .bak。寫檔＝先寫 .tmp 再換名（Windows 防毒鎖檔時退回直接寫），失敗會丟出錯誤。
// 還原過、空白重來、唯讀的檔案都記在 issues()，server.js 據此整個專案先暫停並提示。

const fs = require('fs');
const path = require('path');

const issues = [];

function writeFileAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  try { fs.renameSync(tmp, file); }
  catch (e) {
    if (e.code !== 'EPERM' && e.code !== 'EACCES' && e.code !== 'EBUSY') throw e;
    fs.writeFileSync(file, text); try { fs.unlinkSync(tmp); } catch {} // Windows：防毒軟體鎖住檔案時退回直接寫
  }
}

const clone = (v) => JSON.parse(JSON.stringify(v));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

// validate(data) 回傳整理好的資料；結構不對就丟錯（算壞檔）
function parseWith(text, validate) {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('不是 JSON 物件');
  return validate ? validate(data) : data;
}

// 回傳 { data, status: 'new'|'tmp'|'ok'|'restored'|'empty'|'unreadable', corruptFile, error, save(obj) }
function open(file, { defaults, validate, label } = {}) {
  const name = label || path.basename(file);
  const fresh = () => (validate ? validate(clone(defaults || {})) : clone(defaults || {}));
  let raw = null, readErr = null;
  // Windows：防毒、OneDrive、備份軟體短暫鎖住檔案很常見 → 等一下再讀，不要一次失敗就整段唯讀
  for (let i = 0; i < 4; i++) {
    try { raw = fs.readFileSync(file, 'utf8'); readErr = null; break; }
    catch (e) { readErr = e; if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code) || i === 3) break; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); }
  }
  let data, status, corruptFile = null, error = '';
  if (readErr && readErr.code === 'ENOENT') {
    status = 'new'; data = fresh();
    try { data = parseWith(fs.readFileSync(file + '.tmp', 'utf8'), validate); status = 'tmp'; } catch {}
  } else if (readErr) {
    status = 'unreadable'; data = fresh(); error = readErr.message;
  } else {
    try { data = parseWith(raw, validate); status = 'ok'; try { fs.copyFileSync(file, file + '.bak'); } catch {} }
    catch (e) {
      error = e.message;
      corruptFile = file + '.corrupt-' + stamp();
      try { fs.renameSync(file, corruptFile); }
      catch { try { fs.copyFileSync(file, corruptFile); } catch { corruptFile = null; } }
      try { data = parseWith(fs.readFileSync(file + '.bak', 'utf8'), validate); status = 'restored'; }
      catch { data = fresh(); status = 'empty'; }
    }
  }
  // 壞檔已經改名移走：馬上把還原的內容寫回主檔。不然還沒變動就重新啟動時，會被當成「第一次使用」而用空白資料，
  // 下一次正常啟動再把空白的複製成 .bak，好的備份也沒了
  let writeBackFailed = false;
  if ((status === 'restored' || status === 'empty') && corruptFile && !fs.existsSync(file)) {
    try { writeFileAtomic(file, JSON.stringify(data, null, 2)); } catch (e) { writeBackFailed = true; error += '；寫回失敗：' + e.message; }
  }
  const box = { data, status, corruptFile, error, label: name, file };
  if (status === 'restored' || status === 'empty' || status === 'unreadable') {
    issues.push({ file, label: name, status, corruptFile, error });
    const why = status === 'unreadable' ? '讀不到（' + error + '），先唯讀，不會寫回'
      : status === 'restored' ? '內容損毀，已用上次啟動時的備份還原（之後的變動可能遺失）'
      : '內容損毀，而且沒有可用的備份，先用空白資料';
    console.error('⚠️ ' + name + why + (corruptFile ? '；壞掉的檔案保留在 ' + corruptFile : ''));
  }
  box.readOnly = status === 'unreadable' || writeBackFailed || ((status === 'restored' || status === 'empty') && !corruptFile); // 壞檔沒辦法保留下來：也不寫，免得蓋掉
  box.save = (obj) => {
    if (box.readOnly) throw new Error(name + '目前唯讀（啟動時讀不到原檔，避免蓋掉它）');
    writeFileAtomic(file, JSON.stringify(obj === undefined ? box.data : obj, null, 2));
  };
  return box;
}

// 給 server.js：哪些檔案出過狀況（一句話）
function issueText() {
  if (!issues.length) return '';
  return issues.map((i) => i.label + (i.status === 'unreadable' ? '讀不到（唯讀中）' : i.status === 'restored' ? '損毀，已用備份還原' : '損毀且沒有備份，資料可能遺失')).join('；');
}

module.exports = { open, writeFileAtomic, issues: () => issues.slice(), issueText, _reset: () => { issues.length = 0; } };
