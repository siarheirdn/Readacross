'use strict';
// Which sentence of the translation matches which sentence of the original. Compares length
// and shared words: terms, names and numbers stay the same in a translation.

function sentences(text, lang) {
  let seg;
  try { seg = new Intl.Segmenter(lang || 'en', { granularity: 'sentence' }); } catch { seg = new Intl.Segmenter('en', { granularity: 'sentence' }); }
  return [...seg.segment(text.replace(/\s/g, ' '))].filter((s) => s.segment.trim())
    .map((s) => [s.index + s.segment.search(/\S/), s.index + s.segment.trimEnd().length]);
}

// Returns pairs [from, to, from, to]: sentences a[from..to) match b[from..to).
function pairUp(aText, a, bText, b) {
  const words = (text, [from, to]) => new Set(text.slice(from, to).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.-]*[\p{L}\p{N}]|\p{N}/gu) || []);
  const aw = a.map((s) => words(aText, s)), bw = b.map((s) => words(bText, s));
  const len = (list, i, j) => list.slice(i, j).reduce((n, [from, to]) => n + to - from, 0);
  const ratio = len(b, 0, b.length) / Math.max(1, len(a, 0, a.length));
  const cost = (i, i2, j, j2) => {
    const la = len(a, i, i2) * ratio, lb = len(b, j, j2);
    const x = new Set(aw.slice(i, i2).flatMap((s) => [...s])), y = new Set(bw.slice(j, j2).flatMap((s) => [...s]));
    let same = 0;
    for (const w of x) if (y.has(w)) same++;
    return Math.abs(la - lb) / Math.sqrt(la + lb + 1) - 1.5 * same / Math.sqrt(Math.min(x.size, y.size) || 1) + (i2 - i + j2 - j - 2) * 1.2;
  };
  const best = [[{ c: 0 }]];
  for (let i = 0; i <= a.length; i++) {
    best[i] ||= [];
    for (let j = 0; j <= b.length; j++) {
      for (const [di, dj] of [[1, 1], [1, 2], [2, 1], [2, 2], [1, 3], [3, 1]]) {
        const p = best[i - di]?.[j - dj];
        if (!p) continue;
        const c = p.c + cost(i - di, i, j - dj, j);
        if (!best[i][j] || c < best[i][j].c) best[i][j] = { c, di, dj };
      }
    }
  }
  if (!a.length || !b.length || !best[a.length][b.length]) return [[0, a.length, 0, b.length]]; // no match: link the whole paragraphs
  const out = [];
  for (let i = a.length, j = b.length; i || j;) { const { di, dj } = best[i][j]; out.unshift([i - di, i, j - dj, j]); i -= di; j -= dj; }
  return out;
}

// detectLang recognises the language by script and the most frequent words. Unsure: an empty string.
const COMMON = {
  en: 'the and of to in is that for with are this it on as you', de: 'der die und das ist nicht mit den von ein eine zu auf für sich',
  fr: 'le la les de des et est une dans pour que qui pas sur avec du', es: 'el la los las de a o que en y es una para con por del como se',
  it: 'il di e a che la per una sono con del non della le si nel gli', pt: 'o que de não uma para com os do da em por mais as é',
  pl: 'i w na z się nie jest do to że od przez dla jak są', nl: 'de het een van en is dat op te voor met niet zijn die aan',
  cs: 'a se v na je že s z do pro jsou jako to ale by', sv: 'och att det som en på är av för med den till inte om ett',
};
// The share of each language's frequent words in the text, from largest to smallest.
function rankLangs(text) {
  const words = text.toLowerCase().match(/\p{L}+/gu) || [];
  return Object.entries(COMMON).map(([lang, list]) => { const set = new Set(list.split(' ')); return [words.filter((w) => set.has(w)).length / (words.length || 1), lang]; }).sort((a, b) => b[0] - a[0]);
}
function detectLang(text) {
  const n = (re) => (text.match(re) || []).length, letters = n(/\p{L}/gu);
  if (letters < 40) return '';
  const most = (re) => n(re) > letters / 2;
  if (n(/[\u3040-\u30ff]/g) > letters / 20) return 'ja';
  for (const [lang, re] of [['zh', /\p{Script=Han}/gu], ['ko', /\p{Script=Hangul}/gu], ['ar', /\p{Script=Arabic}/gu], ['he', /\p{Script=Hebrew}/gu], ['el', /\p{Script=Greek}/gu]]) if (most(re)) return lang;
  // Letters found only in Russian against those found only in Ukrainian and Belarusian.
  if (most(/\p{Script=Cyrillic}/gu)) return n(/[\u044b\u044d\u044a]/gi) > n(/[\u0456\u0457\u0454\u045e]/gi) ? 'ru' : n(/[\u0457\u0454]/gi) ? 'uk' : '';
  const rank = rankLangs(text);
  return rank[0][0] > 0.08 && rank[0][0] > rank[1][0] * 1.2 ? rank[0][1] : '';
}

if (typeof module !== 'undefined') module.exports = { sentences, pairUp, detectLang, rankLangs };
