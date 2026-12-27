'use strict';
// Articles are kept in memory, each one is saved to its own JSON file.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { plainText, termKey, wrongLang } = require('./text');
const { TARGETS } = require('./languages');

const newID = () => crypto.randomBytes(8).toString('hex');

function writeAtomic(file, text) {
  fs.writeFileSync(file + '.tmp', text, { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

// Model and thoroughness are set for each step. An empty model means the program chooses.
const KINDS = ['translate', 'study', 'edit', 'explain'];
const tool = () => ({ path: '', billing: 'subscription', translate: '', study: '', edit: '', explain: '', effort: { translate: 'medium', study: 'medium', edit: 'medium', explain: 'low' } });
const DEFAULTS = {
  provider: '', // empty: take the program that is installed
  claude: tool(), codex: tool(),
  target: '', ui: '', // target language and interface language
  view: 'translation', explain: 'google', terms: 'usual', length: 'normal', links: true, edit: true, beside: true, chunk: 0, theme: 'system', size: 18,
};
const OPTIONS = { provider: ['', 'claude', 'codex'], target: TARGETS, view: ['translation', 'original', 'both'], explain: ['google', 'model'], terms: ['keep', 'usual'], length: ['short', 'normal', 'long'], theme: ['system', 'light', 'dark'], size: [14, 16, 18, 20, 22, 24, 28, 32], chunk: [0, 5000, 10_000, 20_000, 40_000] };

// Settings may come from an earlier version, so take only values that make sense.
// first: what to use if the languages have not been chosen yet.
function tidySettings(raw, first = { ui: 'en', target: 'en' }) {
  const s = structuredClone(DEFAULTS);
  for (const [k, allowed] of Object.entries(OPTIONS)) if (allowed.includes(raw?.[k])) s[k] = raw[k];
  for (const k of ['links', 'edit', 'beside']) if (typeof raw?.[k] === 'boolean') s[k] = raw[k];
  s.ui = typeof raw?.ui === 'string' && raw.ui ? raw.ui : first.ui;
  s.target ||= first.target;
  for (const p of ['claude', 'codex']) {
    const from = raw?.[p];
    if (!from || typeof from !== 'object') continue;
    if (typeof from.path === 'string') s[p].path = from.path.trim().replace(/^"(.*)"$/, '$1');
    if (from.billing === 'key') s[p].billing = 'key';
    for (const k of KINDS) {
      if (from[k] === '' || /^\w[\w.[\]-]*$/.test(from[k] || '')) s[p][k] = from[k];
      if (['low', 'medium', 'high'].includes(from.effort?.[k])) s[p].effort[k] = from.effort[k];
    }
  }
  // Before version 3 sonnet was stored as the default. An empty value means the program chooses.
  if (raw && !raw.v) for (const k of ['translate', 'explain']) if (s.claude[k] === 'sonnet') s.claude[k] = '';
  // The user's translation rules. Empty ones are not stored: the defaults apply, including newer ones.
  // Version 4.4 kept them per language: take those of the chosen language.
  s.rules = {};
  const own = raw?.rules?.[raw.target] || raw?.rules;
  for (const k of ['terms', 'text', 'edit', 'short']) if (typeof own?.[k] === 'string' && own[k].trim()) s.rules[k] = own[k].replace(/\r\n/g, '\n').trim().slice(0, 8000);
  // Before version 4 no term was translated by default.
  if (raw && !(raw.v >= 4)) s.terms = DEFAULTS.terms;
  // Before version 5 parts of 10 000 were the default. 0 means that the program chooses.
  if (raw && !(raw.v >= 5) && s.chunk === 10_000) s.chunk = 0;
  return { ...s, v: 5 };
}

const readJSON = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

class Store {
  constructor(dir, system = 'en') {
    this.dir = path.join(dir, 'articles');
    this.settingsFile = path.join(dir, 'settings.json');
    this.termsFile = path.join(dir, 'terms.json');
    this.articles = new Map();
    fs.mkdirSync(this.dir, { recursive: true });
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const a = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
        if (a.id + '.json' !== f || !Array.isArray(a.blocks)) throw new Error('unexpected content');
        // Before 4.6 some paragraphs could arrive in the wrong language. Treat them as untranslated.
        for (const b of a.blocks) if (b.dst && b.dst !== b.src && wrongLang(b.dst, a.lang || 'ru')) delete b.dst;
        this.articles.set(a.id, { ...a, running: false, job: undefined, stage: undefined, quiet: undefined, retry: undefined, notes: a.notes || [], terms: a.terms || {}, lang: a.lang || 'ru' });
      } catch (e) { console.error(`skipping file ${f}: ${e.message}`); }
    }
    const saved = readJSON(this.settingsFile);
    const terms = readJSON(this.termsFile);
    // The interface starts in English, and articles are translated into the system language.
    // The first versions translated into Russian only: their users keep that.
    const old = (saved && !saved.v) || (terms && !terms.v) || fs.existsSync(path.join(dir, 'glossary.txt'));
    this.settings = tidySettings(saved, { ui: 'en', target: old ? 'ru' : TARGETS.includes(system) ? system : 'en' });
    // The dictionary is shared by all articles but separate for each target language.
    // rule: the user has decided how to write the term.
    const langs = terms?.v ? terms.langs : old ? { ru: terms || this.oldGlossary(dir) } : {};
    this.dicts = new Map(Object.entries(langs).map(([lang, d]) => [lang, new Map(Object.entries(d))]));
  }

  // Imports the dictionary of an old version: lines "term = how to write it".
  oldGlossary(dir) {
    let text = 'landing zone';
    try { text = fs.readFileSync(path.join(dir, 'glossary.txt'), 'utf8'); } catch { /* it may not exist */ }
    const out = {};
    for (const l of text.split('\n')) {
      const [term, as = ''] = l.split('=').map((x) => x.trim());
      if (term && !term.startsWith('#')) out[termKey(term)] = { term, as, rule: true };
    }
    return out;
  }

  saveSettings(raw) {
    this.settings = tidySettings({ ...this.settings, ...raw }, this.settings);
    writeAtomic(this.settingsFile, JSON.stringify(this.settings, null, 2));
  }

  // setTerm updates a dictionary entry without touching its other fields.
  setTerm(lang, term, fields) {
    const key = termKey(term), dict = this.dict(lang);
    dict.set(key, { term: term.trim(), as: '', ...dict.get(key), ...fields });
    this.saveTerms();
    return dict.get(key);
  }

  removeTerm(lang, term) { if (this.dict(lang).delete(termKey(term))) this.saveTerms(); }

  dict(lang) {
    if (!this.dicts.has(lang)) this.dicts.set(lang, new Map());
    return this.dicts.get(lang);
  }

  saveTerms() {
    const langs = Object.fromEntries([...this.dicts].map(([lang, d]) => [lang, Object.fromEntries(d)]));
    writeAtomic(this.termsFile, JSON.stringify({ v: 2, langs }, null, 1));
  }

  get(id) { return this.articles.get(id); }

  add({ url, title, skeleton, blocks }) {
    const a = { id: newID(), url, title, lang: this.settings.target, created: new Date().toISOString(), skeleton, blocks, notes: [], guide: '', terms: {}, running: false };
    this.articles.set(a.id, a);
    this.save(a);
    return a;
  }

  // Each language has its own translation. One is on view, the others wait in a.other.
  switchLang(a, lang) {
    if (lang === a.lang) return;
    a.other ||= {};
    const parts = Object.fromEntries(a.blocks.flatMap((b, i) => (b.dst && b.dst !== b.src ? [[i, b.dst]] : [])));
    const shorts = Object.fromEntries(a.blocks.flatMap((b, i) => (b.short !== undefined ? [[i, b.short]] : [])));
    if (Object.keys(parts).length || Object.keys(shorts).length || a.summary) a.other[a.lang] = { parts, shorts, summary: a.summary, outline: a.outline, brief: a.brief, guide: a.guide, terms: a.terms, tokens: a.tokens, skip: a.blocks.flatMap((b, i) => (b.skip ? [i] : [])) };
    const x = a.other[lang] || { parts: {}, guide: '', terms: {}, skip: [] };
    delete a.other[lang];
    Object.assign(a, { lang, guide: x.guide, terms: x.terms, tokens: x.tokens, summary: x.summary, outline: x.outline, brief: x.brief, error: '' });
    a.blocks.forEach((b, i) => {
      if (b.kind === 'code' || (b.dst && b.dst === b.src)) return;
      for (const k of ['dst', 'skip', 'error', 'short']) delete b[k];
      if (x.parts[i]) b.dst = x.parts[i];
      if (x.shorts?.[i] !== undefined) b.short = x.shorts[i];
      if (x.skip.includes(i)) b.skip = true;
    });
    this.save(a);
  }

  save(a) {
    // The article may have been deleted while its last part was being translated.
    if (this.articles.get(a.id) === a) writeAtomic(path.join(this.dir, a.id + '.json'), JSON.stringify(a));
  }

  remove(id) {
    if (this.articles.delete(id)) fs.rmSync(path.join(this.dir, id + '.json'), { force: true });
  }

  list() {
    return [...this.articles.values()].sort((a, b) => ((a.opened || a.created) < (b.opened || b.created) ? 1 : -1)).map((a) => {
      const text = a.blocks.filter((b) => b.kind !== 'code' && !b.skip);
      const head = a.blocks[0]?.kind === 'heading' ? a.blocks[0] : null;
      const started = !!a.guide || a.running || text.some((b) => b.dst && b.dst !== b.src);
      const percent = (n, all) => (all ? Math.floor((100 * n) / all) : 100);
      // All translations of the article: the one on view and the ones set aside.
      const spent = (x) => (x?.read ? x.read + x.wrote : 0);
      const langs = started ? [{ lang: a.lang, tokens: spent(a.tokens), n: percent(text.filter((b) => b.dst).length, text.length), running: a.running, title: head?.dst ? plainText(head.dst) : '' }] : [];
      for (const [lang, x] of Object.entries(a.other || {})) {
        if (!Object.keys(x.parts).length) continue; // only a summary or a condensed text
        const all = a.blocks.flatMap((b, i) => (b.kind !== 'code' && b.dst !== b.src && !x.skip.includes(i) ? [i] : []));
        langs.push({ lang, tokens: spent(x.tokens), n: percent(all.filter((i) => x.parts[i]).length, all.length), running: false, title: head && x.parts[0] ? plainText(x.parts[0]) : '' });
      }
      return {
        id: a.id, url: a.url, title: head ? plainText(head.src) : a.title, opened: a.opened || a.created, langs,
        notes: a.notes.length + Object.keys(a.terms).length,
      };
    });
  }
}

// The program used to be called Conclusion AI and kept everything in another folder. Copy once:
// articles, settings, bookmarks, dictionary and site sign-ins. The old folder is left alone.
const CACHE = /^(.*Cache|Crashpad|blob_storage|DevToolsActivePort|Singleton.*|lockfile)$/;
function adoptOldData(from, to) {
  if (fs.existsSync(path.join(to, 'articles')) || !fs.existsSync(path.join(from, 'articles'))) return;
  const part = to + '.part';
  fs.rmSync(part, { recursive: true, force: true });
  const copy = (name) => fs.cpSync(path.join(from, name), path.join(part, name), { recursive: true, filter: (f) => !CACHE.test(path.basename(f)) });
  // If the old program is running, the browser files are locked. Then site sign-ins are not copied, the rest matters more.
  for (const name of fs.readdirSync(from)) if (name !== 'browser') copy(name);
  try { if (fs.existsSync(path.join(from, 'browser'))) copy('browser'); } catch { fs.rmSync(path.join(part, 'browser'), { recursive: true, force: true }); }
  // Articles are moved last: they mark the move as finished. If interrupted earlier, it starts again.
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(part).sort((a, b) => (a === 'articles') - (b === 'articles'))) {
    fs.rmSync(path.join(to, name), { recursive: true, force: true });
    fs.renameSync(path.join(part, name), path.join(to, name));
  }
  fs.rmSync(part, { recursive: true, force: true });
}

module.exports = { readJSON, writeAtomic, adoptOldData, Store, newID, tidySettings };
