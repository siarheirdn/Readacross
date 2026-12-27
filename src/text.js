'use strict';
const { inEnglish } = require('./languages');
const { detectLang, rankLangs } = require('../ui/pairs');
// Pure functions: preparing prompts and parsing model answers.

const plainText = (s) => s.replace(/<[^>]*>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// Filters out fragments that hold only numbers, symbols or code.
const needsTranslation = (src) => /\p{L}/u.test(plainText(src.replace(/<code>[\s\S]*?<\/code>/g, '')));

const pending = (blocks) => blocks.flatMap((b, i) => (b.kind !== 'code' && !b.dst && !b.skip ? [i] : []));

// Fragments a condensed text is made of. Cells of a table are never dropped, or it would fall apart.
const shortable = (blocks) => blocks.flatMap((b, i) => (b.kind !== 'code' && !b.skip && needsTranslation(b.src) ? [i] : []));
const cellsOf = (skeleton) => new Set([...skeleton.matchAll(/<t[dh]\b[^>]* data-b="(\d+)"/g)].map((m) => +m[1]));

// Splits the article into parts that go to the model one by one.
function splitChunks(blocks, ids, limit = 10_000, most = Math.max(60, limit * 0.006)) {
  const out = [];
  let cur = [], size = 0;
  for (const id of ids) {
    const n = blocks[id].src.length;
    if (cur.length && (size + n > limit || cur.length >= most)) {
      out.push(cur);
      cur = []; size = 0;
    }
    cur.push(id);
    size += n;
  }
  // A short tail is not worth a request of its own.
  if (cur.length && out.length && size < limit / 5) out.at(-1).push(...cur);
  else if (cur.length) out.push(cur);
  return out;
}

// parseMarked parses an answer like "@@12@@ translation". Until the answer is complete,
// the last fragment counts as unfinished and is not returned.
function parseMarked(text, final) {
  const out = new Map();
  const marks = [...text.matchAll(/^[ \t]*@@(\d+)@@[ \t]*/gm)];
  marks.forEach((m, i) => {
    if (i + 1 === marks.length && !final) return;
    const body = text.slice(m.index + m[0].length, marks[i + 1]?.index).trim();
    if (body) out.set(+m[1], body);
  });
  return out;
}

// parseTerm extracts the general explanation, the meaning in this article and the links.
// Works on an unfinished answer too.
function parseTerm(s) {
  const i = s.lastIndexOf('@@text@@');
  if (i < 0) return { text: '', here: '', links: [] };
  s = s.slice(i);
  const part = (name) => (s.split(`@@${name}@@`)[1] || '').split('@@')[0].replace(/@$/, '').trim();
  const links = [];
  for (const l of (s.split('@@links@@')[1] || '').split('\n')) {
    const k = l.lastIndexOf('|');
    if (k < 0) continue;
    const title = l.slice(0, k).trim().replace(/^[-*•\s]+/, '');
    const url = URL.parse(l.slice(k + 1).trim());
    if (title && url && /^https?:$/.test(url.protocol)) links.push({ title, url: url.href });
  }
  return { text: part('text'), here: part('here'), links };
}

// takeSkip takes from the guide the numbers of fragments that are not the article.
// If the model rejected too much, do not trust it: extra translation is better than lost text.
function takeSkip(guide, blocks) {
  const ids = new Set();
  const line = /^[ \t*]*Skip[ \t*]*:(.*)$/im;
  for (const [, from, to] of (guide.match(line)?.[1] || '').matchAll(/(\d+)(?:\s*[-–—]\s*(\d+))?/g)) {
    for (let i = +from; i <= Math.min(+(to || from), blocks.length - 1); i++) if (i > 0 && blocks[i].kind !== 'code') ids.add(i);
  }
  const size = (list) => list.reduce((n, b) => n + (b.kind === 'code' ? 0 : b.src.length), 0);
  const trust = size([...ids].map((i) => blocks[i])) <= size(blocks) / 2;
  return { guide: guide.replace(line, '').trim(), skip: trust ? [...ids].filter((i) => !blocks[i].dst) : [] };
}

// sameTags checks that the editor has not lost links or code and has not cut the text.
const tagsOf = (s) => (s.match(/<a n="\d+">|<code>[\s\S]*?<\/code>/g) || []).sort().join();
const sameTags = (old, text) => tagsOf(old) === tagsOf(text) && Math.abs(Math.log(plainText(text).length / plainText(old).length)) < 0.6;

// wrongLang notices an answer in the wrong language. Doubtful cases pass.
const SCRIPTS = { ru: 'Cyrillic', uk: 'Cyrillic', bg: 'Cyrillic', sr: 'Cyrillic', kk: 'Cyrillic', el: 'Greek', ar: 'Arabic', fa: 'Arabic', he: 'Hebrew', hi: 'Devanagari', hy: 'Armenian', ka: 'Georgian', ko: 'Hangul', th: 'Thai', ja: 'Han', 'zh-Hans': 'Han', 'zh-Hant': 'Han' };
function wrongLang(text, lang) {
  const plain = plainText(text.replace(/<code>.*?<\/code>/gs, ' '));
  const letters = (plain.match(/\p{L}/gu) || []).length, share = (s) => (plain.match(new RegExp(`\\p{Script=${s}}`, 'gu')) || []).length / letters;
  if (letters < 4) return false;
  const own = SCRIPTS[lang] || 'Latin';
  // A foreign script is visible even in a heading. Latin may be a product name, so judge it by words.
  if (['Cyrillic', 'Greek', 'Arabic', 'Hebrew', 'Hangul', 'Han', 'Thai', 'Devanagari'].some((s) => s !== own && !(s === 'Han' && own === 'Hangul') && share(s) > 0.5)) return true;
  if (letters < 80) return false;
  if (own !== 'Latin') return share('Latin') > 0.6 && !!detectLang(plain);
  // Related languages look alike, so reject only on a large margin.
  const rank = rankLangs(plain), mine = rank.find((x) => x[1] === lang.split('-')[0]);
  return !!mine && rank[0][0] > 0.15 && mine[0] < rank[0][0] / 2.5;
}

const termKey = (s) => s.trim().split(/\s+/).join(' ').toLowerCase();

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A whole word or phrase, plural included: landing zones.
const termRe = (term) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term).replace(/\s+/g, '\\s+')}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu');

// withRules adds the user's decisions on terms, but only those this text needs.
function withRules(system, terms, text) {
  const lines = [...terms.values()].filter((t) => t.rule && termRe(t.term).test(text))
    .map((t) => (t.as ? `${t.term} = ${t.as}` : `${t.term} = do not translate, keep as in the original`));
  if (!lines.length) return system;
  return `${system}\n\nThe user's dictionary. It outranks all other rules. Always mark these terms if you are asked to mark terms:\n${lines.join('\n')}`;
}

const articleText = (a) => a.blocks.map(visible).join('\n');

// Fragments where the original has the term but the translation does not write it as the user decided.
function wrongBlocks(blocks, { term, as }) {
  const src = termRe(term), want = as ? new RegExp(escapeRe(as.slice(0, Math.max(3, as.length - 2))), 'iu') : src;
  return blocks.flatMap((b, i) => (b.kind !== 'code' && b.dst && src.test(plainText(b.src)) && !want.test(plainText(b.dst)) ? [i] : []));
}

const visible = (b) => (b.kind === 'code' ? b.src : plainText(b.src));

// Collects the text of fragments until the limit is reached.
function wholeText(blocks, limit, each = visible) {
  let out = '';
  for (const [i, b] of blocks.entries()) {
    const t = each(b, i);
    if (out.length + t.length > limit) return out + '[the rest of the article is cut]\n';
    if (t) out += t + '\n';
  }
  return out;
}

const guidePrompt = (a) => `<article>\n${a.title}\n${a.url}\n\n${wholeText(a.blocks, 60_000, (b, i) => (b.kind === 'code' ? '' : `[${i}] ${plainText(b.src)}`))}</article>\n\nWrite the instructions, in ${inEnglish(a.lang)}, for the translators of this article into ${inEnglish(a.lang)}.`;

function chunkPrompt(a, ids) {
  // The end of the preceding text helps with pronouns, and its translation keeps the style.
  const tail = (side) => {
    let out = '';
    for (let i = ids[0] - 1; i >= 0 && out.length < 600; i--) if (a.blocks[i].kind !== 'code' && a.blocks[i][side]) out = plainText(a.blocks[i][side]) + '\n' + out;
    return out.slice(-600);
  };
  const before = tail('src'), done = tail('dst');
  return (before && `<context>\nThe original right before this part:\n${before}\n${done && `How it has been translated:\n${done}\n`}</context>\n\n`)
    + `<fragments>\n${ids.map((i) => `@@${i}@@ ${a.blocks[i].src}\n\n`).join('')}</fragments>\n\nTranslate the fragments into ${inEnglish(a.lang)}.`;
}

// The translation is condensed if there is one: its terms are already settled.
function shortPrompt(a, ids, keep) {
  let before = '';
  for (let i = ids[0] - 1; i >= 0 && before.length < 600; i--) if (a.blocks[i].short) before = plainText(a.blocks[i].short) + '\n' + before;
  const kept = ids.filter((i) => keep.has(i));
  let out = '';
  for (let i = ids[0]; i <= ids.at(-1); i++) {
    if (ids.includes(i)) out += `@@${i}@@ ${a.blocks[i].kind === 'heading' ? '(heading) ' : ''}${a.blocks[i].dst || a.blocks[i].src}\n\n`;
    else if (a.blocks[i].kind === 'code') out += '(code sample, it stays as it is)\n\n';
  }
  return `Article: ${a.title}\n\n` + (before && `<context>\n${before.slice(-900)}\n</context>\n\n`) + (kept.length ? `<keep>${kept.join(', ')}</keep>\n\n` : '')
    + `<fragments>\n${out}</fragments>\n\nCondense the fragments in ${inEnglish(a.lang)}.`;
}

// An article without headings gets contents by meaning. Short ones do not need any.
const needsOutline = (a) => !a.outline && a.blocks.length >= 12 && a.blocks.filter((b, i) => i && b.kind === 'heading' && !b.skip).length < 2;
const outlinePrompt = (a) => `Article: ${a.title}\n\n<paragraphs>\n${a.blocks.map((b, i) => (b.kind === 'code' || b.skip ? '' : `@@${i}@@ ${visible(b).replace(/\s+/g, ' ').slice(0, 260)}\n`)).join('')}</paragraphs>\n\nName the parts in ${inEnglish(a.lang)}.`;

const summaryPrompt = (a) => `<article>\n${a.title}\n${a.url}\n\n${wholeText(a.blocks, 150_000, (b) => (b.skip ? '' : visible(b)))}</article>\n\nSay in ${inEnglish(a.lang)} what this article is about.`;

// The finished translation of a part, for the editor to check.
const editPrompt = (a, ids) => ['src', 'dst'].map((side, k) => `<${['original', 'translation'][k]}>\n${ids.map((i) => `@@${i}@@ ${a.blocks[i][side]}\n\n`).join('')}</${['original', 'translation'][k]}>\n\n`).join('')
  + `Edit the ${inEnglish(a.lang)} translation.`;

// The article guide goes with the rules, before everything else: all parts then share
// the same beginning, and the model can read it from the cache.
const withGuide = (system, a) => `${system}\n\n<guide>\nArticle: ${a.title}\n${a.url}\n\n${a.guide}\n</guide>`;

function askPrompt(a, note, question, alt = '') {
  const drawn = note.image !== undefined;
  const b = a.blocks[note.block];
  return `Article: ${a.title}\n${a.url}\n\nThe whole original:\n<<<\n`
    + wholeText(a.blocks, 150_000, (x, i) => (i !== note.block ? '' : drawn ? '[the picture is next to this fragment] ' : '[the question is about this fragment] ') + visible(x))
    + `>>>\n\n${drawn ? 'The picture is attached. The fragment next to it' : 'The fragment in question'}:\n${visible(b)}\n`
    + (alt ? `\nThe description of the picture on the site: ${alt.slice(0, 1000)}\n` : '')
    + (b.dst ? `\nIts translation:\n${plainText(b.dst)}\n` : '')
    + (note.quote ? `\nSelected in it:\n${note.quote}\n` : '')
    + (note.messages.length ? `\nThe conversation so far:\n${note.messages.map((m) => `\nQuestion: ${m.q}\nAnswer: ${m.a}\n`).join('')}` : '')
    + `\nThe question now: ${question}\n`;
}

function termPrompt(a, term, parent, block) {
  const near = a.blocks.slice(Math.max(0, block - 2), block + 2).map((b) => visible(b).slice(0, 3000)).join('\n');
  const outer = parent && a.terms[termKey(parent)];
  return `Term: ${term}\n\nArticle: ${a.title}\n${a.url}\n\nAbout this article:\n${a.guide || ''}\n\nThe place where the term occurs:\n<<<\n${near}\n>>>\n`
    + (outer ? `\nThe term occurs inside the explanation of "${parent}":\n<<<\n${plainText(outer.text)}\n>>>\n` : '');
}

const originalPrompt = (b, quote) => `Original:\n<<<\n${plainText(b.src)}\n>>>\n\nTranslation:\n<<<\n${plainText(b.dst || '')}\n>>>\n\nSelected in the translation: ${quote}\n`;

module.exports = { needsOutline, outlinePrompt, shortable, cellsOf, shortPrompt, summaryPrompt, withGuide, wrongLang, takeSkip, plainText, needsTranslation, pending, splitChunks, parseMarked, parseTerm, termKey, termRe, withRules, articleText, wrongBlocks, originalPrompt, guidePrompt, chunkPrompt, editPrompt, sameTags, askPrompt, termPrompt };
