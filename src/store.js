'use strict';
// Статьи лежат в памяти, каждая сохраняется в отдельный JSON.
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

// Модель и тщательность задаются для каждого шага. Пустая модель: программа выбирает сама.
const KINDS = ['translate', 'study', 'edit', 'explain'];
const tool = () => ({ path: '', translate: '', study: '', edit: '', explain: '', effort: { translate: 'medium', study: 'medium', edit: 'medium', explain: 'low' } });
const DEFAULTS = {
  provider: '', // пусто: взять ту программу, которая установлена
  claude: tool(), codex: tool(),
  target: '', ui: '', // язык перевода и язык интерфейса
  view: 'translation', explain: 'google', terms: 'usual', length: 'normal', links: true, edit: true, chunk: 10_000, theme: 'system', size: 18,
};
const OPTIONS = { provider: ['', 'claude', 'codex'], target: TARGETS, view: ['translation', 'original', 'both'], explain: ['google', 'model'], terms: ['keep', 'usual'], length: ['short', 'normal', 'long'], theme: ['system', 'light', 'dark'], size: [16, 18, 20, 22], chunk: [5000, 10_000, 20_000] };

// Настройки могли сохраниться прошлой версией, поэтому берём только понятные значения.
// first: что поставить, если языки ещё не выбраны.
function tidySettings(raw, first = { ui: 'en', target: 'en' }) {
  const s = structuredClone(DEFAULTS);
  for (const [k, allowed] of Object.entries(OPTIONS)) if (allowed.includes(raw?.[k])) s[k] = raw[k];
  for (const k of ['links', 'edit']) if (typeof raw?.[k] === 'boolean') s[k] = raw[k];
  s.ui = typeof raw?.ui === 'string' && raw.ui ? raw.ui : first.ui;
  s.target ||= first.target;
  for (const p of ['claude', 'codex']) {
    const from = raw?.[p];
    if (!from || typeof from !== 'object') continue;
    if (typeof from.path === 'string') s[p].path = from.path.trim().replace(/^"(.*)"$/, '$1');
    for (const k of KINDS) {
      if (from[k] === '' || /^\w[\w.[\]-]*$/.test(from[k] || '')) s[p][k] = from[k];
      if (['low', 'medium', 'high'].includes(from.effort?.[k])) s[p].effort[k] = from.effort[k];
    }
  }
  // До версии 3 по умолчанию стоял sonnet. Теперь по умолчанию самая дешёвая модель.
  if (raw && !raw.v) for (const k of ['translate', 'explain']) if (s.claude[k] === 'sonnet') s.claude[k] = '';
  // Свои правила перевода. Пустые не храним: тогда действуют исходные, в том числе новые.
  // В 4.4 они лежали отдельно для каждого языка: берём те, что были для выбранного.
  s.rules = {};
  const own = raw?.rules?.[raw.target] || raw?.rules;
  for (const k of ['terms', 'text', 'edit']) if (typeof own?.[k] === 'string' && own[k].trim()) s.rules[k] = own[k].replace(/\r\n/g, '\n').trim().slice(0, 8000);
  // До версии 4 по умолчанию не переводился ни один термин.
  if (raw && !(raw.v >= 4)) s.terms = DEFAULTS.terms;
  return { ...s, v: 4 };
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
        if (a.id + '.json' !== f || !Array.isArray(a.blocks)) throw new Error('неожиданное содержимое');
        // До 4.6 часть абзацев могла прийти не на том языке. Считаем их непереведёнными.
        for (const b of a.blocks) if (b.dst && b.dst !== b.src && wrongLang(b.dst, a.lang || 'ru')) delete b.dst;
        this.articles.set(a.id, { ...a, running: false, notes: a.notes || [], terms: a.terms || {}, lang: a.lang || 'ru' });
      } catch (e) { console.error(`пропускаю файл ${f}: ${e.message}`); }
    }
    const saved = readJSON(this.settingsFile);
    const terms = readJSON(this.termsFile);
    // Прошлые версии были только русскими: у тех, кто ими пользовался, так и остаётся.
    const old = (saved && !saved.v) || (terms && !terms.v) || (!saved && this.articles.size > 0) || fs.existsSync(path.join(dir, 'glossary.txt'));
    const ui = ['en', 'es', 'fr', 'ru'].includes(system) ? system : 'en';
    this.settings = tidySettings(saved, old ? { ui: 'ru', target: 'ru' } : { ui, target: TARGETS.includes(system) ? system : ui });
    // Словарь общий для всех статей, но свой для каждого языка перевода.
    // rule: человек сам решил, как писать термин.
    const langs = terms?.v ? terms.langs : old ? { ru: terms || this.oldGlossary(dir) } : {};
    this.dicts = new Map(Object.entries(langs).map(([lang, d]) => [lang, new Map(Object.entries(d))]));
  }

  // Переносит словарь прошлой версии: строки «термин = как писать».
  oldGlossary(dir) {
    let text = 'landing zone';
    try { text = fs.readFileSync(path.join(dir, 'glossary.txt'), 'utf8'); } catch { /* его могло и не быть */ }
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

  // setTerm дополняет запись словаря, не трогая остальные её поля.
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

  // Перевод на каждый язык хранится отдельно. На виду один, остальные ждут в a.other.
  switchLang(a, lang) {
    if (lang === a.lang) return;
    a.other ||= {};
    const parts = Object.fromEntries(a.blocks.flatMap((b, i) => (b.dst && b.dst !== b.src ? [[i, b.dst]] : [])));
    if (Object.keys(parts).length) a.other[a.lang] = { parts, guide: a.guide, terms: a.terms, tokens: a.tokens, skip: a.blocks.flatMap((b, i) => (b.skip ? [i] : [])) };
    const x = a.other[lang] || { parts: {}, guide: '', terms: {}, skip: [] };
    delete a.other[lang];
    Object.assign(a, { lang, guide: x.guide, terms: x.terms, tokens: x.tokens, error: '' });
    a.blocks.forEach((b, i) => {
      if (b.kind === 'code' || (b.dst && b.dst === b.src)) return;
      for (const k of ['dst', 'skip', 'error']) delete b[k];
      if (x.parts[i]) b.dst = x.parts[i];
      if (x.skip.includes(i)) b.skip = true;
    });
    this.save(a);
  }

  save(a) {
    // Статью могли удалить, пока переводился её последний кусок.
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
      // Все переводы статьи: открытый сейчас и отложенные.
      const spent = (x) => (x?.read ? x.read + x.wrote : 0);
      const langs = started ? [{ lang: a.lang, tokens: spent(a.tokens), n: percent(text.filter((b) => b.dst).length, text.length), running: a.running, title: head?.dst ? plainText(head.dst) : '' }] : [];
      for (const [lang, x] of Object.entries(a.other || {})) {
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

// Раньше программа называлась Conclusion AI и хранила всё в другой папке. Копируем один раз:
// статьи, настройки, закладки, словарь и входы на сайты. Старую папку не трогаем.
const CACHE = /^(.*Cache|Crashpad|blob_storage|DevToolsActivePort|Singleton.*|lockfile)$/;
function adoptOldData(from, to) {
  if (fs.existsSync(path.join(to, 'articles')) || !fs.existsSync(path.join(from, 'articles'))) return;
  const part = to + '.part';
  fs.rmSync(part, { recursive: true, force: true });
  const copy = (name) => fs.cpSync(path.join(from, name), path.join(part, name), { recursive: true, filter: (f) => !CACHE.test(path.basename(f)) });
  // Если прежняя программа открыта, файлы браузера заняты. Тогда входы на сайты не перенесутся, остальное важнее.
  for (const name of fs.readdirSync(from)) if (name !== 'browser') copy(name);
  try { if (fs.existsSync(path.join(from, 'browser'))) copy('browser'); } catch { fs.rmSync(path.join(part, 'browser'), { recursive: true, force: true }); }
  // Статьи переносим последними: по ним видно, что переезд закончен. Прервали раньше, начнётся заново.
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(part).sort((a, b) => (a === 'articles') - (b === 'articles'))) {
    fs.rmSync(path.join(to, name), { recursive: true, force: true });
    fs.renameSync(path.join(part, name), path.join(to, name));
  }
  fs.rmSync(part, { recursive: true, force: true });
}

module.exports = { readJSON, writeAtomic, adoptOldData, Store, newID, tidySettings };
