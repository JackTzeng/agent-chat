'use strict';
// 📢 訊息裡的「@名字」哪些算是「叫他／交給他」。
// 只是提到他的不算：
//   - 前面是否定詞：「不要 @Emily」「別@Emily」「don't @Emily」
//   - 在程式碼裡：```區塊``` 或 `行內`
//   - email 或網址的一部分：a@Emily.com、x.y@Emily
// 使用者訊息（server.js userMentions）和成員回覆的轉交（findMentions）共用。

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// @ 前面緊接著（中間只能有空白）這些字＝叫他「不要」做，不是叫他
// 「別」排除「分別、個別、特別…」這類詞（「分別 @A 和 @B」是要交給兩位）；英文要整個字
const NEGATION = /(不要|不用|不必|不需要?|不須|無須|毋須|不准|不能|不可以?|禁止|避免|勿|(?<![分個特區告識類差級性辨鑑判離派])別|\b(?:don['’]?t|do\s+not|never|no))\s*$/i;

function stripCode(text) {
  return String(text || '')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
}

// 找出 text 裡每一個「@名字」，對到哪位成員。名稱或 id 結尾是英數字時，後面不能緊接英數字
//（@Em 不會對到「@Emily」）；同一個 @ 對到好幾位時取最長的（@編劇助理 不算 @編劇）。
function scan(text, agents) {
  const hits = [];
  for (const a of agents || []) {
    if (!a) continue;
    for (const k of [a.name, a.id]) {
      if (!k) continue;
      const tail = /[A-Za-z0-9_]$/.test(k) ? '(?![A-Za-z0-9_])' : '';
      const re = new RegExp('@\\s?' + escRe(k) + tail, 'gi');
      let m;
      while ((m = re.exec(text))) hits.push({ agent: a, at: m.index, len: m[0].length });
    }
  }
  const best = new Map(); // @ 的位置 → 最長的長度
  for (const h of hits) best.set(h.at, Math.max(best.get(h.at) || 0, h.len));
  return hits.filter((h) => h.len === best.get(h.at)
    && !/[A-Za-z0-9._%+\-]$/.test(text.slice(Math.max(0, h.at - 1), h.at))); // email／網址
}

// 從 agents 裡挑出 text 真的 @ 到的（是在叫他，不是「不要 @他」或程式碼裡的）
function addressed(text, agents) {
  const body = stripCode(text);
  const ok = new Set();
  for (const h of scan(body, agents)) {
    if (!NEGATION.test(body.slice(Math.max(0, h.at - 12), h.at))) ok.add(h.agent);
  }
  return (agents || []).filter((a) => ok.has(a));
}

// 網頁送出前確認用：訊息裡只要出現「@名字」就列出來（不管是不是叫他，email 除外），
// suggested＝系統判斷是在叫他（確認視窗預設勾選），最後以使用者勾選為準
function found(text, agents) {
  const raw = String(text || '');
  const seen = new Set(scan(raw, agents).map((h) => h.agent));
  const yes = new Set(addressed(raw, agents));
  return (agents || []).filter((a) => seen.has(a)).map((a) => ({ agent: a, suggested: yes.has(a) }));
}

module.exports = { addressed, found, stripCode, NEGATION };
