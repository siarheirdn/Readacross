'use strict';
// The mini-browser window: tabs, toolbar and overlays. Web sites live in a separate
// session with no access to the program, our own pages open over app://.
const { BaseWindow, WebContentsView, Menu, app, clipboard, dialog, nativeTheme } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { toURL } = require('./address');
const { isWeb, FILE_TYPES } = require('./library');
const { googleURL, isGoogle } = require('./google');
const { readJSON, writeAtomic } = require('./store');
const { plainText, termKey } = require('./text');
const { t } = require('./i18n');

const APP = 'app://readacross/';
const TABS = 38; // the row of tabs
const BAR = 88; // tabs and address
const GO = 44; // the translation strip below them

// Runs inside the web page, in a world isolated from its scripts.
// If something is selected, takes only the selection.
function snapshot() {
  const s = getSelection();
  if (s.toString().trim().length > 200) {
    const box = document.createElement('div');
    for (let i = 0; i < s.rangeCount; i++) box.append(s.getRangeAt(i).cloneContents());
    return { url: location.href, title: document.title, html: box.innerHTML, raw: true };
  }
  return { url: location.href, title: document.title, html: document.documentElement.outerHTML, raw: false };
}

class Browser {
  constructor({ store, library, web, dir }) {
    Object.assign(this, { store, library, web, tabs: [], closed: [], nextID: 1, overlay: null, side: null, flash: '' });
    this.sessionFile = path.join(dir, 'tabs.json');
    this.win = new BaseWindow({ width: 1360, height: 900, minWidth: 720, minHeight: 420, title: `Readacross ${app.getVersion()}`, backgroundColor: nativeTheme.shouldUseDarkColors ? '#14191c' : '#fbfcfc' });
    this.bar = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'toolbar-preload.js') } });
    this.win.contentView.addChildView(this.bar);
    this.win.on('resize', () => this.layout());
    this.win.on('closed', () => { for (const v of [this.bar, this.overlay, this.side?.view, ...this.tabs.map((x) => x.view)]) v?.webContents.close(); });
    this.contextMenu(this.bar.webContents);
    this.bar.webContents.on('did-finish-load', () => this.state());
  }

  // open restores the tabs of the last session. Pages load only when switched to.
  open(api) {
    this.api = api;
    this.bar.webContents.loadURL(APP + 'toolbar.html');
    const saved = readJSON(this.sessionFile);
    this.add({ kind: 'home' }, { activate: false });
    for (const s of saved?.tabs || []) {
      if (s.kind === 'web' && isWeb(s.url)) this.add({ kind: 'web', url: s.url, title: s.title }, { activate: false });
      if (s.kind === 'article' && this.store.get(s.article)) this.add({ kind: 'article', article: s.article, title: s.title }, { activate: false });
      if (s.kind === 'file' && this.library.files.some((f) => f.id === s.file)) this.add({ kind: 'file', file: s.file, title: s.title }, { activate: false });
    }
    this.activate((this.tabs[saved?.active] || this.tabs[0]).id);
    this.ready = true;
  }

  get active() { return this.tabs.find((x) => x.id === this.activeID); }

  get home() { return this.tabs[0]; }

  get wc() { return this.active?.view?.webContents; }

  // ---- tabs
  add(tab, { activate = true, after } = {}) {
    tab = { title: '', icon: '', ...tab, id: this.nextID++, view: null };
    const i = after ? this.tabs.indexOf(after) + 1 : this.tabs.length;
    this.tabs.splice(i || this.tabs.length, 0, tab);
    if (activate) this.activate(tab.id); else this.state();
    return tab;
  }

  activate(id) {
    const tab = this.tabs.find((x) => x.id === id);
    if (!tab) return;
    this.activeID = id;
    this.load(tab);
    this.layout();
    if (tab.view) tab.view.webContents.focus();
    if (tab.kind === 'home') this.tell(tab, 'library');
    this.state();
  }

  close(id) {
    const i = this.tabs.findIndex((x) => x.id === id);
    if (i < 1) return; // the home tab cannot be closed
    const [tab] = this.tabs.splice(i, 1);
    if (tab.url || tab.article || tab.file) this.closed.push({ kind: tab.kind, url: tab.url, article: tab.article, file: tab.file, title: tab.title });
    this.drop(tab);
    if (this.activeID === id) this.activate((this.tabs[i] || this.tabs[i - 1]).id); else this.state();
  }

  reopen() {
    const tab = this.closed.pop();
    if (tab && (tab.kind !== 'article' || this.store.get(tab.article))) this.add(tab);
  }

  step(d) { this.activate(this.tabs[(this.tabs.indexOf(this.active) + d + this.tabs.length) % this.tabs.length].id); }

  drop(tab) {
    if (this.side?.tab === tab) this.closeSide();
    if (!tab.view) return;
    this.win.contentView.removeChildView(tab.view);
    tab.view.webContents.close();
    tab.view = null;
  }

  // load creates the page of a tab if it does not exist yet.
  load(tab) {
    if (tab.view) return;
    const web = tab.kind === 'web' || tab.kind === 'file';
    let url = tab.url;
    if (tab.kind === 'home') url = APP + 'index.html';
    if (tab.kind === 'article') url = tab.inbox ? `${APP}import.html?inbox=${tab.inbox}` : `${APP}read.html?id=${tab.article}`;
    if (tab.kind === 'file') url = pathToFileURL(this.library.files.find((f) => f.id === tab.file)?.path || '').href;
    if (!url) return; // a new empty tab is waiting for an address
    tab.view = new WebContentsView(web ? { webPreferences: { session: this.web } } : {});
    this.win.contentView.addChildView(tab.view, 0);
    if (web) this.watchWeb(tab); else this.watchApp(tab);
    this.contextMenu(tab.view.webContents, tab);
    tab.view.webContents.loadURL(url).catch(() => {}); // did-fail-load reports the error
  }

  // Offer translation only when there is something to translate: a page is open or its address is typed.
  // For an article the language is chosen in the article itself.
  canOffer(url) { return !!this.active && this.active.kind !== 'article' && (this.typed || (this.active.kind === 'web' && isWeb(url))); }

  // An open article has its own top row with everything needed, so above it there are only tabs, and
  // only when there is more than one page to choose from.
  get compact() { return this.active?.kind === 'article' && !!this.active.article; }

  barHeight() { return this.compact ? (this.tabs.length > 2 ? TABS : 0) : BAR + (this.offer ? GO : 0); }

  layout() {
    const { width, height } = this.win.getContentBounds();
    // Our own pages share one zoom level, so the toolbar grows together with an article.
    this.above = this.barHeight();
    const top = Math.round(this.above * (this.bar.webContents.getZoomFactor() || 1));
    const h = Math.max(0, height - top);
    this.bar.setBounds({ x: 0, y: 0, width, height: top });
    this.bar.setVisible(top > 0);
    for (const x of this.tabs) {
      x.view?.setBounds({ x: 0, y: top, width, height: h });
      x.view?.setVisible(x === this.active);
    }
    if (this.side) {
      const { tab, rect, view } = this.side, zoom = tab.view?.webContents.getZoomFactor() || 1;
      view.setVisible(tab === this.active && !!rect);
      if (rect) {
        const x = Math.round(rect.x * zoom), y = Math.round(rect.y * zoom);
        view.setBounds({ x, y: top + y, width: Math.max(0, Math.min(Math.round(rect.width * zoom), width - x)), height: Math.max(0, Math.min(Math.round(rect.height * zoom), h - y)) });
      }
    }
    this.overlay?.setBounds({ x: 0, y: 0, width, height });
  }

  // ---- what to open
  openURL(url, { background = false, after = this.active, title = url } = {}) {
    if (!isWeb(url)) return null;
    return this.add({ kind: 'web', url, title }, { activate: !background, after: after === this.home ? undefined : after });
  }

  openRef(ref, { background = false } = {}) {
    const [kind, id] = ref.split(':');
    if (kind === 'bookmark') { const b = this.library.bookmarks.find((x) => x.id === id); if (b) this.openURL(b.url, { background, title: b.title }); return; }
    const key = kind === 'article' ? 'article' : 'file';
    const old = this.tabs.find((x) => x[key] === id);
    if (old) { if (!background) this.activate(old.id); return; }
    const item = kind === 'article' ? this.store.get(id) : this.library.files.find((f) => f.id === id);
    if (!item) return;
    if (kind === 'file' && !require('node:fs').existsSync(item.path)) throw new Error(t('error.noFile', { file: item.path }));
    this.add({ kind, [key]: id, title: item.blocks?.[0]?.dst ? plainText(item.blocks[0].dst) : item.title }, { activate: !background });
  }

  showHome(page = '') {
    this.activate(this.home.id);
    if (page) this.home.view.webContents.loadURL(APP + page).catch(() => {});
  }

  // A typed address opens in the same tab if it is a web site, otherwise in a new one.
  go(text) {
    const url = toURL(text), tab = this.active;
    if (!url) return null;
    if (tab.kind !== 'web') return this.openURL(url);
    tab.prepare = false;
    tab.url = url;
    if (tab.view) tab.view.webContents.loadURL(url).catch(() => {}); else this.activate(tab.id);
    return tab;
  }

  // ---- preparing for translation
  prepare(text) {
    const url = toURL(text), tab = this.active;
    if (!url || this.busy) return;
    if (tab.kind === 'article' && url === this.store.get(tab.article)?.url) { this.tell(tab, 'choose'); return; }
    if (tab.kind === 'web' && tab.view && url === tab.view.webContents.getURL()) {
      if (tab.view.webContents.isLoadingMainFrame()) { tab.prepare = true; this.state(); } else this.grab(tab);
      return;
    }
    // The page is needed only for the article, so the article will take over its tab.
    const next = this.go(url);
    next.prepare = 'replace';
    this.state();
  }

  async grab(tab, replace = false) {
    this.busy = true;
    this.state();
    try {
      const shot = await tab.view.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: `(${snapshot})()` }]);
      const inbox = this.api.addPage(shot);
      if (replace && this.tabs.includes(tab)) {
        this.drop(tab);
        Object.assign(tab, { kind: 'article', inbox, url: '', icon: '', title: shot.title });
        if (tab === this.active) this.activate(tab.id); else this.load(tab);
        this.layout();
      } else this.add({ kind: 'article', inbox, title: shot.title }, { after: tab });
    } catch (e) { this.warn(t('dialog.cantRead'), e.message); }
    this.busy = false;
    this.state();
  }

  // ---- bookmarks, groups, saving, printing
  // itemOf describes a tab the way the library understands it.
  itemOf(tab = this.active) {
    if (tab.kind === 'article' && tab.article) return { ref: 'article:' + tab.article, title: tab.title };
    if (tab.kind === 'file') return { ref: 'file:' + tab.file, title: tab.title };
    const url = tab.kind === 'web' && tab.view?.webContents.getURL();
    if (!isWeb(url)) return null;
    const b = this.library.bookmarkOf(url);
    return { ref: b && 'bookmark:' + b.id, url, title: tab.title || url };
  }

  toggleBookmark() {
    const tab = this.active;
    const item = tab.kind === 'article' ? { url: this.store.get(tab.article)?.url, title: tab.title } : this.itemOf();
    if (!item?.url) return;
    const b = this.library.bookmarkOf(item.url);
    if (b) this.library.remove('bookmark', b.id); else this.library.addBookmark(item.url, item.title);
    this.state();
  }

  pickGroups() { if (this.itemOf()) this.openOverlay('pick.html'); }

  // openOverlay shows our own dialog on top of the whole window.
  openOverlay(page) {
    if (this.overlay) return;
    this.overlay = new WebContentsView();
    this.overlay.setBackgroundColor('#00000000');
    this.win.contentView.addChildView(this.overlay);
    this.layout();
    this.overlay.webContents.loadURL(APP + page);
    this.overlay.webContents.focus();
  }

  closeOverlay() {
    const v = this.overlay;
    if (!v) return;
    this.overlay = null;
    this.win.contentView.removeChildView(v);
    v.webContents.close();
    this.state();
  }

  // ---- explanations by Google. The page is shown over an empty place in a card of the article,
  // the article says where that place is.
  explain(term) {
    const tab = this.active, a = this.store.get(tab.article);
    if (!a || !term.trim()) return;
    if (!this.side) {
      const view = new WebContentsView({ webPreferences: { session: this.web } });
      this.side = { view };
      view.setVisible(false);
      this.win.contentView.addChildView(view);
      const p = view.webContents;
      // Sources from the answer open in a normal tab, the card itself stays on Google.
      p.on('will-navigate', (e) => { if (!isGoogle(e.url)) { e.preventDefault(); this.openURL(e.url); } });
      p.setWindowOpenHandler(({ url, disposition }) => { this.openURL(url, { background: disposition === 'background-tab' }); return { action: 'deny' }; });
      p.on('did-fail-load', (_, code, text, url, main) => { if (main && code !== -3) this.warn(t('dialog.cantOpen'), `${url}\n${text}`); });
      p.on('before-input-event', (_, e) => { if (e.type === 'keyDown' && e.key === 'Escape') this.closeSide(); });
      this.contextMenu(p, null, true);
    }
    if (this.side.tab && this.side.tab !== tab) { this.tell(this.side.tab, 'side'); this.side.rect = null; }
    Object.assign(this.side, { tab, term: term.trim(), lang: a.lang });
    this.side.view.webContents.loadURL(googleURL(term.trim(), a.title, a.lang)).catch(() => {});
  }

  placeSide(article, rect) {
    if (this.side?.tab.article !== article) return;
    this.side.rect = rect && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(rect[k])) ? rect : null;
    this.layout();
  }

  // quiet: the article asked for it itself and does not need to be told.
  closeSide(quiet = false) {
    const s = this.side;
    if (!s) return;
    this.side = null;
    this.win.contentView.removeChildView(s.view);
    s.view.webContents.close();
    if (!quiet) this.tell(s.tab, 'side');
  }

  // keepSelection puts into the dictionary what the user selected in the answer.
  async keepSelection() {
    const s = this.side;
    const text = String(await s.view.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: 'getSelection().toString()' }]) || '').trim().slice(0, 6000);
    if (!text) throw new Error(t('side.nothing'));
    const links = [{ title: 'Google', url: s.view.webContents.getURL() }];
    this.store.setTerm(s.lang, s.term, { text, links });
    const a = this.store.get(s.tab.article);
    if (a) { a.terms[termKey(s.term)] = { text, here: '', links }; this.store.save(a); }
    this.tellAll('terms');
  }

  async save() {
    const tab = this.active, wc = this.wc;
    if (!wc || !this.itemOf()) return;
    const article = tab.kind === 'article';
    const name = (tab.title || 'page').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 100) || 'page';
    const page = article ? { name: t('save.article'), extensions: ['html'] } : { name: t('save.page'), extensions: ['mhtml'] };
    const { filePath } = await dialog.showSaveDialog(this.win, { title: t('menu.save'), defaultPath: `${name}.${page.extensions[0]}`, filters: [page, { name: 'PDF', extensions: ['pdf'] }] });
    if (!filePath) return;
    try {
      const ext = path.extname(filePath).toLowerCase();
      if (ext === '.pdf') await fs.writeFile(filePath, await wc.printToPDF({ printBackground: true, generateDocumentOutline: true, generateTaggedPDF: true }));
      else if (article) await fs.writeFile(filePath, await this.withImages(await wc.executeJavaScript('exportArticle()')));
      else await wc.savePage(filePath, 'MHTML');
      this.library.addFile(filePath, tab.title);
      this.flash = 'saved';
      this.state();
      setTimeout(() => { this.flash = ''; this.state(); }, 2500);
    } catch (e) { this.warn(t('dialog.cantSave'), e.message); }
  }

  // withImages embeds images into the file so that it opens offline.
  async withImages(html) {
    const found = [...new Set([...html.matchAll(/<img src="(https?:[^"]+)"/g)].map((m) => m[1]))].slice(0, 80);
    const got = new Map(await Promise.all(found.map(async (src) => {
      try {
        const r = await this.web.fetch(src.replace(/&amp;/g, '&'), { signal: AbortSignal.timeout(15_000) });
        const type = r.headers.get('content-type') || '';
        if (!r.ok || !type.startsWith('image/')) return [src, src];
        const data = Buffer.from(await r.arrayBuffer());
        return [src, data.length > 10 << 20 ? src : `data:${type.split(';')[0]};base64,${data.toString('base64')}`];
      } catch { return [src, src]; } // a link to the site remains
    })));
    return html.replace(/<img src="(https?:[^"]+)"/g, (m, src) => `<img src="${got.get(src) || src}"`);
  }

  print() {
    if (!this.itemOf()) return;
    this.wc.print({ printBackground: true }, (ok, why) => { if (!ok && !/cancel/i.test(why)) this.warn(t('dialog.cantPrint'), why); });
  }

  // ---- talking to the toolbar and our own pages
  state() {
    if (!this.bar || this.bar.webContents.isDestroyed()) return;
    const tab = this.active, wc = this.wc, h = wc?.navigationHistory;
    const url = !tab ? '' : tab.kind === 'web' ? wc?.getURL() || tab.url || '' : tab.kind === 'article' ? this.store.get(tab.article)?.url || '' : tab.kind === 'file' ? this.library.files.find((f) => f.id === tab.file)?.path || '' : '';
    const offer = this.canOffer(url);
    this.offer = offer;
    if (this.barHeight() !== this.above) this.layout();
    if (this.compact) {
      const mine = this.barOf(), key = tab.id + JSON.stringify(mine);
      if (key !== this.told) { this.told = key; this.tell(tab, 'bar', mine); }
    }
    this.bar.webContents.send('state', {
      offer, compact: this.compact,
      tabs: this.tabs.map((x) => ({ id: x.id, kind: x.kind, title: x.title || (x.kind === 'web' && !x.url ? t('tabs.new') : x.url || ''), icon: x.icon, loading: !!x.view?.webContents.isLoadingMainFrame() })),
      active: this.activeID, kind: tab?.kind, url, target: this.store.settings.target,
      loading: !!wc?.isLoadingMainFrame(), busy: !!(this.busy || tab?.prepare),
      back: !!h?.canGoBack() && tab.kind !== 'article', forward: !!h?.canGoForward() && tab.kind !== 'article',
      item: !!(tab && this.itemOf()), bookmarked: !!this.library.bookmarkOf(url), canBookmark: isWeb(url), flash: this.flash,
    });
    this.saveSession();
  }

  // What the top row of an article shows about it.
  barOf() {
    const url = this.store.get(this.active?.article)?.url || '';
    return { bookmarked: !!this.library.bookmarkOf(url), canBookmark: isWeb(url), flash: this.flash, tabs: this.barHeight() > 0 };
  }

  saveSession() {
    if (this.ready) writeAtomic(this.sessionFile, JSON.stringify({ active: this.tabs.indexOf(this.active), tabs: this.tabs.map(({ kind, url: u, article, file, title }) => ({ kind, url: u, article, file, title })) }));
  }

  // tell notifies our own page of an event: the data in it is only ours.
  tell(tab, name, detail = null) {
    if (tab.kind === 'web' || tab.kind === 'file') return;
    tab.view?.webContents.executeJavaScript(`document.dispatchEvent(new CustomEvent(${JSON.stringify(name)}, { detail: ${JSON.stringify(detail)} }))`).catch(() => {});
  }

  tellAll(name, detail) { for (const x of this.tabs) this.tell(x, name, detail); }

  reloadOwn() { for (const v of [this.bar, ...this.tabs.filter((x) => x.kind === 'home' || x.kind === 'article').map((x) => x.view)]) v?.webContents.reload(); }

  articleGone(id) { for (const x of this.tabs.filter((y) => y.article === id)) { this.close(x.id); this.closed.pop(); } }

  warn(message, detail) { dialog.showMessageBox(this.win, { type: 'warning', message, detail, title: 'Readacross' }); }

  watchWeb(tab) {
    const p = tab.view.webContents;
    const state = () => this.state();
    for (const ev of ['did-start-loading', 'did-stop-loading']) p.on(ev, state);
    const moved = () => {
      if (tab.kind === 'web') { tab.url = p.getURL(); this.library.visit(tab.url, tab.title = p.getTitle() || tab.url); }
      state();
    };
    p.on('did-navigate', () => { tab.icon = ''; moved(); });
    p.on('did-navigate-in-page', (_, url, main) => { if (main) moved(); });
    p.on('page-title-updated', (_, title) => { if (tab.kind === 'web') { tab.title = title; this.library.retitle(p.getURL(), title); } state(); });
    p.on('page-favicon-updated', (_, icons) => { tab.icon = icons.find(isWeb) || ''; state(); });
    p.on('did-finish-load', () => {
      if (!tab.prepare) return;
      // Many sites draw the text with scripts after loading.
      setTimeout(() => {
        if (!tab.prepare || !tab.view || p.isDestroyed() || p.isLoadingMainFrame()) return;
        const replace = tab.prepare === 'replace';
        tab.prepare = false;
        this.grab(tab, replace);
      }, 1200);
    });
    p.on('did-fail-load', (_, code, text, url, main) => {
      if (!main || code === -3) return; // -3: loading was interrupted by the user or by navigation
      tab.prepare = false;
      this.state();
      this.warn(t('dialog.cantOpen'), `${url}\n${text}`);
    });
    p.on('will-navigate', (e) => { if (!isWeb(e.url)) e.preventDefault(); });
    p.setWindowOpenHandler(({ url, disposition }) => {
      this.openURL(url, { background: disposition === 'background-tab', after: tab });
      return { action: 'deny' };
    });
  }

  watchApp(tab) {
    const r = tab.view.webContents;
    const seen = () => {
      const u = new URL(r.getURL() || APP);
      if (tab.kind === 'article' && u.pathname === '/read.html') Object.assign(tab, { article: u.searchParams.get('id'), inbox: '' });
      this.state();
    };
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'did-stop-loading']) r.on(ev, seen);
    r.on('page-title-updated', (_, title) => { if (tab.kind === 'article' && title !== 'Readacross') tab.title = title; this.state(); });
    r.on('will-navigate', (e) => {
      if (!e.url.startsWith(APP)) { e.preventDefault(); return; }
      // The home tab leads from an article to the home page and the dictionary.
      const page = e.url.slice(APP.length);
      if (tab.kind === 'article' && /^(index|terms)\.html/.test(page)) { e.preventDefault(); this.showHome(page); }
    });
    r.setWindowOpenHandler(({ url, disposition }) => {
      this.openURL(url, { background: disposition === 'background-tab', after: tab });
      return { action: 'deny' };
    });
  }

  // The menu speaks only about what is under the pointer: a word, a selection, a paragraph, a picture
  // or a link. Actions with the whole page appear only where there is nothing else.
  contextMenu(wc, tab, side) {
    wc.on('context-menu', async (_, p) => {
      const own = tab?.kind === 'article' ? await wc.executeJavaScript('typeof pageMenu === "function" ? pageMenu() : null').catch(() => null) : null;
      if (wc.isDestroyed()) return;
      const groups = this.menuGroups(wc, tab, side, p, own).filter((g) => g.length);
      if (!groups.length) return;
      Menu.buildFromTemplate(groups.flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g))).popup({
        window: this.win, callback: () => { if (own && !wc.isDestroyed()) wc.executeJavaScript('menuClosed()').catch(() => {}); },
      });
    });
  }

  menuGroups(wc, tab, side, p, own) {
    const say = (key, click) => ({ label: t(key), click });
    const title = (text) => [{ label: text.length > 60 ? text.slice(0, 57).trim() + '\u2026' : text, enabled: false }];
    const chosen = p.selectionText.trim(), src = own?.picture || (p.mediaType === 'image' && /^(https?|data:image)/.test(p.srcURL) ? p.srcURL : '');
    const link = !isWeb(p.linkURL) ? [] : [
      say('menu.openLink', () => this.openURL(p.linkURL, { background: true })),
      say('menu.translateLink', () => { const x = this.openURL(p.linkURL); if (x) { x.prepare = 'replace'; this.state(); } }),
      say('menu.bookmarkLink', () => { this.library.addBookmark(p.linkURL, p.linkText); this.state(); }),
      say('menu.copyLink', () => clipboard.writeText(p.linkURL)),
    ];
    if (p.isEditable) return [['cut', 'copy', 'paste', 'selectAll'].map((role) => ({ role, label: t('menu.' + role) }))];
    if (own || src) {
      const pick = (k) => { wc.focus(); wc.executeJavaScript(`pickFromMenu(${JSON.stringify(k)})`).catch(() => {}); };
      return [
        title(own?.title || t('card.picture')),
        (own?.items || []).map(([k, label]) => ({ label, click: () => pick(k) })),
        src ? [say('menu.savePicture', () => this.savePicture(src)), say('menu.copyPicture', () => wc.copyImageAt(p.x, p.y))]
          : [own.copy ? say('menu.copy', () => clipboard.writeText(own.copy)) : { role: 'copy', label: t('menu.copy') }],
        link,
      ];
    }
    const copy = chosen ? [{ role: 'copy', label: t('menu.copy') }] : [];
    if (side && chosen) copy.push(say('side.keep', () => this.keepSelection().catch((e) => this.warn(e.message))));
    if (tab?.kind === 'web' && chosen.length > 200) copy.push(say('menu.translateSelection', () => this.grab(tab)));
    if (link.length || chosen) return [link, copy];
    if (!tab || !this.itemOf(tab)) return [];
    return [
      title(t(tab.kind === 'article' ? 'menu.wholeArticle' : 'menu.wholePage')),
      tab.kind === 'web' ? [say('menu.translatePage', () => this.grab(tab))] : [],
      [say('menu.groups', () => this.pickGroups()), say('menu.save', () => this.save()), say('menu.print', () => this.print()), { role: 'selectAll', label: t('menu.selectAll') }],
    ];
  }

  // picture downloads an image. A site may answer with a page instead, so the type is checked.
  async picture(src) {
    if (!/^(https?:|data:image\/)/.test(src)) throw new Error(t('error.picture'));
    const r = await this.web.fetch(src, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const type = (r?.headers.get('content-type') || '').split(';')[0].trim();
    if (!r?.ok || !type.startsWith('image/')) throw new Error(t('error.picture'));
    const data = Buffer.from(await r.arrayBuffer());
    if (data.length > 25 << 20) throw new Error(t('error.picture'));
    return { type, data, url: `data:${type};base64,${data.toString('base64')}` };
  }

  async savePicture(src) {
    try {
      const { type, data } = await this.picture(src);
      const ext = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/x-icon': 'ico' }[type] || type.slice(6).replace(/\W.*/, '');
      let name = '';
      try { if (isWeb(src)) name = decodeURIComponent(path.posix.basename(new URL(src).pathname)); } catch { /* a broken address, use the common name */ }
      name = name.replace(/\.\w{2,5}$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || 'picture';
      const { filePath } = await dialog.showSaveDialog(this.win, { title: t('menu.savePicture'), defaultPath: `${name}.${ext}`, filters: [{ name: t('card.picture'), extensions: [ext] }] });
      if (filePath) await fs.writeFile(filePath, data);
    } catch (e) { this.warn(t('dialog.cantSave'), e.message); }
  }

  zoom(d) { const w = this.wc; w?.setZoomLevel(d ? Math.max(-3, Math.min(5, w.getZoomLevel() + d)) : 0); this.layout(); }

  focusAddress() {
    if (this.compact) { this.wc?.focus(); this.tell(this.active, 'address'); return; }
    this.bar.webContents.focus(); this.bar.webContents.send('focus-address');
  }

  newTab() { this.add({ kind: 'web', url: '' }); this.focusAddress(); }

  menu() {
    const mac = process.platform === 'darwin';
    const item = (key, accelerator, click, more) => ({ label: t(key), accelerator, click, ...more });
    return Menu.buildFromTemplate([
      ...(mac ? [{ role: 'appMenu' }] : []),
      { label: t('menu.file'), submenu: [
        item('tabs.new', 'CmdOrCtrl+T', () => this.newTab()), item('tabs.close', 'CmdOrCtrl+W', () => this.close(this.activeID)), item('tabs.reopen', 'CmdOrCtrl+Shift+T', () => this.reopen()),
        { type: 'separator' }, item('menu.save', 'CmdOrCtrl+S', () => this.save()), item('menu.print', 'CmdOrCtrl+P', () => this.print()),
      ] },
      { label: t('menu.edit'), submenu: ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].map((r) => ({ role: r, label: t('menu.' + r) })) },
      { label: t('menu.page'), submenu: [
        item('menu.address', 'CmdOrCtrl+L', () => this.focusAddress()), item('nav.settings', 'CmdOrCtrl+,', () => this.openOverlay('settings.html')), item('menu.bookmark', 'CmdOrCtrl+D', () => this.toggleBookmark()), item('menu.groups', 'CmdOrCtrl+G', () => this.pickGroups()),
        { type: 'separator' },
        item('menu.reload', 'CmdOrCtrl+R', () => this.wc?.reload()),
        item('menu.back', mac ? 'Cmd+[' : 'Alt+Left', () => this.actions.back()), item('menu.forward', mac ? 'Cmd+]' : 'Alt+Right', () => this.actions.forward()),
        item('tabs.next', 'Ctrl+Tab', () => this.step(1)), item('tabs.previous', 'Ctrl+Shift+Tab', () => this.step(-1)),
        ...Array.from({ length: 9 }, (_, i) => ({ label: String(i + 1), visible: false, accelerator: `CmdOrCtrl+${i + 1}`, click: () => { const x = i === 8 ? this.tabs.at(-1) : this.tabs[i]; if (x) this.activate(x.id); } })),
        { type: 'separator' },
        item('menu.zoomIn', 'CmdOrCtrl+Plus', () => this.zoom(0.5)), item('menu.zoomIn', 'CmdOrCtrl+=', () => this.zoom(0.5), { visible: false }),
        item('menu.zoomOut', 'CmdOrCtrl+-', () => this.zoom(-0.5)), item('menu.zoomReset', 'CmdOrCtrl+0', () => this.zoom(0)),
        { type: 'separator' }, item('menu.devtools', 'F12', () => this.wc?.openDevTools({ mode: 'detach' })),
      ] },
    ]);
  }

  // Commands of the toolbar and of the top row of an article. This list is everything they can ask for.
  actions = {
    open: (text) => this.go(String(text)),
    home: () => this.showHome(),
    prepare: (text) => this.prepare(text),
    typed: (on) => { this.typed = on === true; this.state(); },
    target: (lang) => { this.store.saveSettings({ target: lang }); this.state(); this.tellAll('target', this.store.settings.target); },
    back: () => { if (this.active.kind !== 'article') this.wc?.navigationHistory.goBack(); },
    forward: () => { if (this.active.kind !== 'article') this.wc?.navigationHistory.goForward(); },
    reload: () => {
      if (this.wc?.isLoadingMainFrame()) { this.active.prepare = false; this.wc.stop(); this.state(); } else this.wc?.reload();
    },
    activate: (id) => this.activate(id),
    close: (id) => this.close(id),
    newTab: () => this.newTab(),
    bookmark: () => this.toggleBookmark(),
    groups: () => this.pickGroups(),
    save: () => this.save(),
    print: () => this.print(),
    menu: () => this.openOverlay('settings.html'),
  };

  async addFiles() {
    const { filePaths } = await dialog.showOpenDialog(this.win, { title: t('home.addFile'), properties: ['openFile', 'multiSelections'], filters: [{ name: t('home.files'), extensions: FILE_TYPES }] });
    const ok = filePaths.filter((f) => FILE_TYPES.includes(path.extname(f).slice(1).toLowerCase()));
    return ok.map((f) => this.library.addFile(f));
  }

  async openLocale() {
    const { filePaths } = await dialog.showOpenDialog(this.win, { title: t('settings.addLanguage'), properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    return filePaths[0];
  }

  async saveLocale(text) {
    const { filePath } = await dialog.showSaveDialog(this.win, { title: t('settings.languageTemplate'), defaultPath: 'my-language.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (filePath) await fs.writeFile(filePath, text);
    return !!filePath;
  }
}

module.exports = { Browser };
