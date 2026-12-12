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

// text 裡是否真的 @ 了這個名字（任一個 key：名稱或 id）
function addresses(text, keys) {
  const body = stripCode(text);
  const alts = keys.filter(Boolean).map(escRe);
  if (!alts.length) return false;
  const re = new RegExp('@\\s?(?:' + alts.join('|') + ')', 'gi');
  let m;
  while ((m = re.exec(body))) {
    const before = body.slice(Math.max(0, m.index - 12), m.index);
    if (/[A-Za-z0-9._%+\-]$/.test(before)) continue; // email／網址
    if (NEGATION.test(before)) continue;
    return true;
  }
  return false;
}

// 從 agents 裡挑出 text 真的 @ 到的
function addressed(text, agents) {
  return (agents || []).filter((a) => a && addresses(text, [a.name, a.id]));
}

// 網頁送出前確認用：訊息裡只要出現「@名字」就列出來（不管是不是叫他），
// suggested＝系統判斷是在叫他（確認視窗預設勾選），最後以使用者勾選為準
function found(text, agents) {
  const raw = String(text || '');
  const seen = (a) => {
    const alts = [a.name, a.id].filter(Boolean).map(escRe);
    if (!alts.length) return false;
    const re = new RegExp('@\\s?(?:' + alts.join('|') + ')', 'gi');
    let m;
    while ((m = re.exec(raw))) if (!/[A-Za-z0-9._%+\-]$/.test(raw.slice(Math.max(0, m.index - 1), m.index))) return true; // email 不列
    return false;
  };
  return (agents || []).filter((a) => a && seen(a))
    .map((a) => ({ agent: a, suggested: addresses(raw, [a.name, a.id]) }));
}

module.exports = { addressed, addresses, found, stripCode, NEGATION };
