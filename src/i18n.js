'use strict';
// Interface languages. Built-in ones are in locales/, users put their own into the data
// folder. A file is JSON "key: text", missing strings are taken from English.
const fs = require('node:fs');
const path = require('node:path');

const BUILTIN = path.join(__dirname, '..', 'locales');
const BUILTIN_IDS = ['en', 'es', 'fr', 'ru'];
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const EN = read(path.join(BUILTIN, 'en.json'));

let userDir = '';
let current = { id: 'en', lang: 'en', messages: EN };

const fill = (s, params) => s.replace(/\{(\w+)\}/g, (m, k) => (params && k in params ? String(params[k]) : m));
const t = (key, params) => fill(current.messages[key] ?? key, params);

const validLang = (code) => { try { return Intl.getCanonicalLocales(code)[0]; } catch { return ''; } };

// parse checks a foreign file and takes only known strings from it.
function parse(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('locale.badFile'));
  const lang = typeof raw._code === 'string' && validLang(raw._code);
  const name = typeof raw._name === 'string' && raw._name.trim().slice(0, 60);
  if (!lang || !name) throw new Error(t('locale.noHeader'));
  const own = {};
  for (const [k, v] of Object.entries(raw)) if (k in EN && !k.startsWith('_') && typeof v === 'string' && v.trim()) own[k] = v;
  if (!Object.keys(own).length) throw new Error(t('locale.badFile'));
  const total = Object.keys(EN).filter((k) => !k.startsWith('_')).length;
  return { lang, name, messages: { ...EN, ...own }, missing: total - Object.keys(own).length };
}

function list() {
  const out = BUILTIN_IDS.map((id) => ({ id, name: read(path.join(BUILTIN, id + '.json'))._name, own: false }));
  let files = [];
  try { files = fs.readdirSync(userDir).filter((f) => f.endsWith('.json')); } catch { /* no user files yet */ }
  for (const f of files) {
    try { out.push({ id: 'file:' + f, name: parse(read(path.join(userDir, f))).name, own: true }); } catch (e) { console.error(`skipping language ${f}: ${e.message}`); }
  }
  return out;
}

function use(id) {
  try {
    const file = id.startsWith('file:') ? path.join(userDir, path.basename(id.slice(5))) : BUILTIN_IDS.includes(id) && path.join(BUILTIN, id + '.json');
    current = { id, ...parse(read(file)) };
  } catch { current = { id: 'en', lang: 'en', messages: EN }; }
  return current;
}

// add copies the user's file to the other languages and returns the result.
function add(file) {
  if (fs.statSync(file).size > 1 << 20) throw new Error(t('locale.badFile'));
  let raw;
  try { raw = read(file); } catch { throw new Error(t('locale.badFile')); }
  const { name, missing } = parse(raw);
  const base = path.basename(file, path.extname(file)).replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60) || 'language';
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(path.join(userDir, base + '.json'), JSON.stringify(raw, null, 2));
  return { id: `file:${base}.json`, name, missing };
}

function remove(id) {
  if (id.startsWith('file:')) fs.rmSync(path.join(userDir, path.basename(id.slice(5))), { force: true });
}

const template = () => JSON.stringify({ ...EN, _name: 'My language', _code: 'xx', _help: 'Translate the values, keep the keys. Keep {placeholders} as they are. _code is a language code such as de or pt-BR. Missing lines fall back to English.' }, null, 2);

// One of the built-in languages whatever the interface uses now, or null.
const builtin = (id) => (BUILTIN_IDS.includes(id) ? read(path.join(BUILTIN, id + '.json')) : null);

module.exports = { t, fill, builtin, use, list, add, remove, template, parse, BUILTIN_IDS, setUserDir: (d) => { userDir = d; }, now: () => current };
