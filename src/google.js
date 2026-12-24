'use strict';
// Explanations by Google's AI search mode. The program only opens an ordinary search
// page with a ready question: the user reads the answer, the program does not collect it.
const { inEnglish } = require('./languages');
const { builtin, fill } = require('./i18n');

const CODES = { 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', he: 'iw', nb: 'no' };

function googleURL(term, about, lang) {
  about = about.slice(0, 150);
  // Ask in the target language if there is an interface in it, otherwise in English.
  const own = builtin(lang), q = fill((own || builtin('en'))['model.google'], { term, about }) + (own ? '' : ` Answer in ${inEnglish(lang)}.`);
  return 'https://www.google.com/search?' + new URLSearchParams({ udm: '50', hl: CODES[lang] || lang, q });
}

const isGoogle = (url) => { const u = URL.parse(url); return !!u && u.protocol === 'https:' && /(^|\.)google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(u.hostname); };

module.exports = { googleURL, isGoogle };
