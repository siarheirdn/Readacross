'use strict';
// Answers requests from the program's own pages. No network is involved: app:// addresses
// are served by this same process and are not reachable from web sites.
const fs = require('node:fs/promises');
const path = require('node:path');
const T = require('./text');
const prompts = require('./prompts');
const { cleanURL, TOOLS } = require('./agent');
const i18n = require('./i18n');
const { TARGETS } = require('./languages');

const { t } = i18n;
const { newID } = require('./store');

const UI = path.join(__dirname, '..', 'ui');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src http: https: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

class Fail extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' } });

// events streams the answer line by line as it is produced. If the page drops the request, the work stops.
function events(work) {
  const ctl = new AbortController();
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    async start(out) {
      const send = (ev) => { if (!ctl.signal.aborted) out.enqueue(enc.encode(JSON.stringify(ev) + '\n')); };
      try { await work(send, ctl.signal); } catch (e) { send({ error: e.message }); }
      if (!ctl.signal.aborted) out.close();
    },
    cancel() { ctl.abort(); },
  }), { headers: { ...HEADERS, 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
}

function createAPI({ store, library, agent, translator, reachable, onSettings, browser }) {
  const inbox = new Map();
  const article = (id) => store.get(id) || (() => { throw new Fail(404, t('error.noArticle')); })();
  const checkBlock = (a, i, text = false) => {
    if (!Number.isInteger(i) || !a.blocks[i] || (text && a.blocks[i].kind === 'code')) throw new Fail(400, t('error.badRequest'));
  };

  const checkLang = (lang) => { if (!TARGETS.includes(lang)) throw new Fail(400, t('error.badRequest')); return lang; };

  const routes = {
    'GET settings': () => json({
      ...store.settings,
      defaults: prompts.defaults(),
      provider: store.settings.provider || (!TOOLS.claude.locate() && TOOLS.codex.locate() ? 'codex' : 'claude'),
      found: { claude: TOOLS.claude.locate(), codex: TOOLS.codex.locate() },
      locales: i18n.list(),
    }),
    'PUT settings': (_, body) => {
      const was = store.settings.ui;
      store.saveSettings(body);
      onSettings(store.settings, store.settings.ui !== was);
      return json(true);
    },
    'POST locales/add': async () => {
      const file = await browser.openLocale();
      return json(file ? { ...i18n.add(file), list: i18n.list() } : null);
    },
    'POST locales/template': async () => json(await browser.saveLocale(i18n.template())),
    'POST locales/remove': (_, { id }) => {
      i18n.remove(id);
      if (store.settings.ui === id) { store.saveSettings({ ui: 'en' }); onSettings(store.settings, true); }
      return json(i18n.list());
    },
    'GET setup': async () => json({ windows: process.platform === 'win32', tools: await agent.setup() }),
    'POST subscription': async (_, { provider, path: given, billing }) => json(await agent.subscription(provider, given.trim(), billing)),
    'POST test': async (_, { provider, path: given, model, billing }) => json(await agent.test(provider, given.trim(), model, billing)),
    'GET models': async (provider) => json(await agent.models(provider)),
    'GET terms': (lang) => json(Object.fromEntries(store.dict(checkLang(lang)))),
    'POST terms/remove': (lang, { term }) => { store.removeTerm(checkLang(lang), term); return json(true); },
    // The user has decided how to write a term. If an article is given, fix it there too.
    'PUT terms': (lang, { term, as = '', rule = true, article: id }) => {
      if (!T.termKey(term) || term.length > 200) throw new Fail(400, t('error.termEmpty'));
      const saved = store.setTerm(checkLang(lang), term, { as: as.trim(), rule });
      const a = id && article(id);
      const wrong = a && rule ? T.wrongBlocks(a.blocks, saved) : [];
      if (wrong.length && a.running) throw new Fail(409, t('error.termLater'));
      if (wrong.length) translator.start(a, wrong);
      return json({ saved, fixing: wrong.length });
    },
    // Finds in the original what the user selected in the translation.
    'POST articles/original': async (id, { block, quote }) => {
      const a = article(id);
      checkBlock(a, block, true);
      const ans = await agent.run({ kind: 'explain', system: prompts.original, prompt: T.originalPrompt(a.blocks[block], quote) });
      const term = ans.text.trim().replace(/^["«“]|["»”.]$/g, '');
      // An answer that is not in the original is worse than an empty field.
      return json({ term: T.termRe(term || '-').test(T.plainText(a.blocks[block].src)) ? term : '' });
    },
    'GET inbox': (id) => {
      const page = inbox.get(id);
      if (!page) throw new Fail(404, t('error.pageUsed'));
      inbox.delete(id);
      return json(page);
    },
    'GET articles': (id) => json(id ? article(id) : store.list()),
    'POST articles': (_, { url, title, skeleton, blocks }) => {
      if (!blocks.length) throw new Fail(400, t('error.noText'));
      for (const b of blocks) if (b.kind !== 'code' && !T.needsTranslation(b.src)) b.dst = b.src;
      const a = store.add({ url, title, skeleton, blocks }); // translation starts only by a button
      browser.tell(browser.home, 'library'); // the home page may have been opened before the article was saved
      return json({ id: a.id });
    },
    'DELETE articles': (id) => { translator.stop(id); store.remove(id); library.remove('article', id); browser.articleGone(id); return json(true); },
    'GET library': () => json({ ...library.view(), articles: store.list(), usage: agent.usage() }),
    // Opens a library item or an address in a tab.
    'POST tabs/open': (_, { ref, url, background, lang }) => {
      if (ref && lang) { // the article is wanted in this language
        const a = article(ref.split(':')[1]);
        if (a.lang !== lang) {
          if (a.running) throw new Fail(409, t('error.running'));
          if (!a.other?.[lang]) throw new Fail(400, t('error.badRequest'));
          store.switchLang(a, lang);
          browser.tellAll('lang', a.id);
        }
      }
      if (ref) browser.openRef(ref, { background }); else browser.openURL(url, { background });
      return json(true);
    },
    'POST groups': (_, { name }) => {
      const g = library.addGroup(name);
      if (!g) throw new Fail(400, t('groups.noName'));
      return json(g);
    },
    'PUT groups': (id, { name }) => { library.renameGroup(id, name); return json(true); },
    'DELETE groups': (id) => { library.removeGroup(id); return json(true); },
    'POST groups/assign': (_, { ref, url, title, groups }) => {
      if (!ref && groups.length) { const b = library.addBookmark(url, title); ref = b && 'bookmark:' + b.id; } // a page goes into a group as a bookmark
      if (ref) library.assign(ref, groups);
      browser.state();
      return json(library.groups);
    },
    'DELETE bookmarks': (id) => { library.remove('bookmark', id); browser.state(); return json(true); },
    'DELETE files': (id) => { library.remove('file', id); return json(true); },
    'POST files/add': async () => json(await browser.addFiles()),
    'POST history/forget': (_, { url }) => { library.forget(url); return json(true); },
    'GET pick': () => { const item = browser.itemOf(); return json({ item, groups: library.groups, checked: item?.ref ? library.groupsOf(item.ref) : [] }); },
    'POST side': (_, { term }) => { browser.explain(String(term)); return json(true); },
    'POST side/left': (_, { article: id }) => { if (browser.side?.tab.article === id) browser.closeSide(true); return json(true); },
    'POST side/keep': async () => { await browser.keepSelection(); return json(true); },
    'POST side/tab': () => { const url = browser.side.view.webContents.getURL(); browser.closeSide(); browser.openURL(url); return json(true); },
    'POST side/close': () => { browser.closeSide(true); return json(true); },
    'PUT side/place': (_, { article: id, rect }) => { browser.placeSide(id, rect); return json(true); },
    'GET bar': () => json(browser.barOf()),
    'POST bar': (_, { action, value }) => {
      if (!['home', 'open', 'bookmark', 'groups', 'save', 'print', 'menu'].includes(action)) throw new Fail(400, t('error.badRequest'));
      browser.actions[action](value);
      return json(true);
    },
    'POST overlay/close': () => { browser.closeOverlay(); return json(true); },
    'POST articles/opened': (id) => { const a = article(id); a.opened = new Date().toISOString(); store.save(a); return json(true); },
    'POST articles/stop': (id) => { translator.stop(id); return json(true); },
    // Shows a finished translation into another language, no model needed.
    'POST articles/lang': (id, { lang }) => {
      const a = article(id);
      if (a.running) throw new Fail(409, t('error.running'));
      if (!a.other?.[lang]) throw new Fail(400, t('error.badRequest'));
      store.switchLang(a, lang);
      return json(true);
    },
    'POST articles/translate': (id, { blocks = [], all, lang }) => {
      const a = article(id);
      if (a.running) throw new Fail(409, t('error.running'));
      for (const i of blocks) checkBlock(a, i, true);
      if (lang && !TARGETS.includes(lang)) throw new Fail(400, t('error.badRequest'));
      if (all) {
        if (lang) store.switchLang(a, lang); // the previous translation stays
        a.guide = '';
        a.tokens = undefined; // count a new translation from zero
        for (const b of a.blocks) if (b.kind !== 'code' && T.needsTranslation(b.src)) { delete b.dst; delete b.skip; delete b.short; }
        a.brief = false; // it was made from the previous translation
      }
      translator.start(a, blocks);
      return json(true);
    },
    // A condensed text and a summary do not need a translation. The language is given if there is none yet.
    'POST articles/short': (id, { lang, again }) => {
      const a = article(id);
      if (a.running) throw new Fail(409, t('error.running'));
      if (lang) store.switchLang(a, checkLang(lang));
      if (again) for (const b of a.blocks) delete b.short;
      translator.startShort(a);
      return json(true);
    },
    'POST articles/brief': (id, { on }) => { const a = article(id); a.brief = !!on; store.save(a); return json(true); },
    'POST articles/outline': async (id, { lang }) => {
      const a = article(id);
      if (lang && lang !== a.lang && !a.running) store.switchLang(a, checkLang(lang));
      return json(await translator.outline(a));
    },
    'POST articles/summary': (id, { lang, remove }) => {
      const a = article(id);
      if (remove) { a.summary = ''; store.save(a); return json(true); }
      if (lang && lang !== a.lang) {
        if (a.running) throw new Fail(409, t('error.running'));
        store.switchLang(a, checkLang(lang));
      }
      return events(async (send, signal) => {
        const to = a.lang;
        const ans = await agent.run({
          kind: 'translate', signal, onUsage: translator.counter(a),
          system: T.withRules(prompts.summary(to), store.dict(to), T.articleText(a)), prompt: T.summaryPrompt(a),
          onText: (text) => send({ text }),
        });
        if (!ans.text.trim()) throw new Error(t('error.noExplanation'));
        if (a.lang === to) a.summary = ans.text.trim(); else if (a.other?.[to]) a.other[to].summary = ans.text.trim();
        store.save(a);
        send({ summary: ans.text.trim() });
      });
    },
    // The bytes of a picture from this article: the page itself may not read those of another site.
    'POST articles/picture': async (id, { src }) => {
      if (!article(id).skeleton.includes(`src="${String(src).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`)) throw new Fail(400, t('error.badRequest'));
      return json((await browser.picture(src)).url);
    },
    'POST articles/ask': (id, { note: noteID, block, quote = '', image, picture, question }) => {
      const a = article(id);
      checkBlock(a, block);
      const [, type, data] = String(picture?.data || '').match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/) || [];
      if (image !== undefined && (!Number.isInteger(image) || !data)) throw new Fail(400, t('error.badRequest'));
      const old = a.notes.find((n) => n.id === noteID);
      const note = old || { id: newID(), block, quote, image, messages: [] };
      return events(async (send, signal) => {
        const ans = await agent.run({
          kind: data ? 'translate' : 'explain', signal, image: data && { type, data }, // the cheap model reads diagrams poorly
          system: T.withRules(prompts.ask(a.lang, data && 'picture'), store.dict(a.lang), T.articleText(a)), prompt: T.askPrompt(a, note, question, picture?.alt),
          onText: (text) => send({ text }),
        });
        note.messages.push({ q: question, a: ans.text });
        if (!a.notes.includes(note)) a.notes.push(note);
        store.save(a);
        send({ note });
      });
    },
    // Removes some questions about one place in the text and returns the conversations that are left.
    'POST articles/forget': (id, { block, quote = '', image, questions }) => {
      const a = article(id);
      for (const n of a.notes) if (n.block === block && (n.quote || '') === quote && n.image === image) n.messages = n.messages.filter((m) => !questions.includes(m.q));
      a.notes = a.notes.filter((n) => n.messages.length);
      store.save(a);
      return json(a.notes);
    },
    'POST articles/term': (id, { term, parent, block }) => {
      const a = article(id);
      checkBlock(a, block);
      const key = T.termKey(term);
      if (!key || key.length > 200) throw new Fail(400, t('error.badRequest'));
      return events(async (send, signal) => {
        let acc = '', last = '';
        const ans = await agent.run({
          kind: 'explain', search: store.settings.links, signal,
          system: T.withRules(prompts.term(a.lang, store.settings), store.dict(a.lang), T.articleText(a)), prompt: T.termPrompt(a, term, parent, block),
          onText: (t) => {
            acc += t;
            const { text, here } = T.parseTerm(acc);
            if (text + here !== last) { last = text + here; send({ body: text, here }); }
          },
        });
        const { text, here, links } = T.parseTerm(ans.all.includes('@@text@@') ? ans.all : ans.text);
        if (!text) throw new Error(t('error.noExplanation'));
        // The model can make up an address. Claude reports what the search found, so we check
        // against that. Codex does not, so we check that the page opens.
        const good = await Promise.all(links.slice(0, 6).map((l) => (ans.urls ? ans.urls.has(cleanURL(l.url)) : store.settings.links && reachable(l.url))));
        a.terms[key] = { text, here, links: links.filter((_, i) => good[i]).slice(0, 4) };
        store.save(a);
        store.setTerm(a.lang, term, { text, links: a.terms[key].links });
        send({ term: a.terms[key] });
      });
    },
  };

  async function handle(request) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    try {
      if (parts[0] === 'api') {
        const [, group, id, action] = parts;
        const route = routes[`${request.method} ${group}/${id}`] || routes[`${request.method} ${group}${action ? '/' + action : ''}`];
        if (!route) throw new Fail(404, t('error.badRequest'));
        const sent = request.method === 'POST' || request.method === 'PUT' ? await request.text() : '';
        const body = sent ? JSON.parse(sent) : {};
        return await route(id, body);
      }
      if (url.pathname === '/locale.js') {
        // Pages need the interface strings at once, before their own scripts.
        const { lang, messages } = i18n.now();
        return new Response(`const LOCALE = ${JSON.stringify({ lang, messages, targets: TARGETS, target: store.settings.target })};`, { headers: { ...HEADERS, 'Content-Type': 'text/javascript; charset=utf-8' } });
      }
      const name = path.basename(url.pathname) || 'index.html';
      const data = await fs.readFile(path.join(UI, name)).catch(() => { throw new Fail(404, t('error.badRequest')); });
      return new Response(data, { headers: { ...HEADERS, 'Content-Type': (TYPES[path.extname(name)] || 'application/octet-stream') + '; charset=utf-8' } });
    } catch (e) {
      return json({ error: e.message }, e.status || 500);
    }
  }

  // addPage takes a page snapshot and returns its id for import.html.
  const addPage = (page) => {
    inbox.clear(); // an unclaimed earlier snapshot is no longer needed
    const id = newID();
    inbox.set(id, page);
    return id;
  };
  return { handle, addPage };
}

module.exports = { createAPI };
