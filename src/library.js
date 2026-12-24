'use strict';
// The home library: groups, bookmarks, saved files and browsing history.
// A group stores references such as "article:ID", "bookmark:ID" or "file:ID", so the same
// item can be in several groups.
const fs = require('node:fs');
const path = require('node:path');
const { newID, readJSON, writeAtomic } = require('./store');

const HISTORY = 2000;
const FILE_TYPES = ['html', 'htm', 'mhtml', 'pdf', 'txt', 'png', 'jpg', 'jpeg'];
const isWeb = (url) => /^https?:\/\//i.test(url || '');

class Library {
  constructor(dir) {
    this.file = path.join(dir, 'library.json');
    const d = readJSON(this.file) || {};
    for (const k of ['groups', 'bookmarks', 'files', 'history']) this[k] = Array.isArray(d[k]) ? d[k] : [];
  }

  save() {
    const { groups, bookmarks, files, history } = this;
    writeAtomic(this.file, JSON.stringify({ groups, bookmarks, files, history }));
  }

  view() {
    return { groups: this.groups, bookmarks: this.bookmarks, history: this.history, files: this.files.map((f) => ({ ...f, missing: !fs.existsSync(f.path) })) };
  }

  // ---- bookmarks and files
  bookmarkOf(url) { return this.bookmarks.find((b) => b.url === url); }

  addBookmark(url, title) {
    if (!isWeb(url)) return null;
    let b = this.bookmarkOf(url);
    if (!b) {
      b = { id: newID(), url, title: title || url, added: new Date().toISOString() };
      this.bookmarks.unshift(b);
      this.save();
    }
    return b;
  }

  addFile(file, title) {
    const old = this.files.find((f) => f.path === file);
    const f = { id: old?.id || newID(), path: file, title: title || path.basename(file), added: new Date().toISOString() };
    this.files = [f, ...this.files.filter((x) => x !== old)];
    this.save();
    return f;
  }

  // Removes the entry and its place in groups. The file on disk is not touched.
  remove(kind, id) {
    if (kind === 'bookmark') this.bookmarks = this.bookmarks.filter((b) => b.id !== id);
    if (kind === 'file') this.files = this.files.filter((f) => f.id !== id);
    for (const g of this.groups) g.items = g.items.filter((r) => r !== `${kind}:${id}`);
    this.save();
  }

  // ---- groups
  addGroup(name) {
    name = String(name || '').trim().slice(0, 80);
    if (!name) return null;
    const g = { id: newID(), name, items: [] };
    this.groups.push(g);
    this.save();
    return g;
  }

  renameGroup(id, name) {
    const g = this.groups.find((x) => x.id === id);
    if (g && String(name || '').trim()) { g.name = name.trim().slice(0, 80); this.save(); }
  }

  removeGroup(id) { this.groups = this.groups.filter((g) => g.id !== id); this.save(); }

  groupsOf(ref) { return this.groups.filter((g) => g.items.includes(ref)).map((g) => g.id); }

  // assign leaves the reference in exactly the given groups.
  assign(ref, ids) {
    for (const g of this.groups) {
      const has = g.items.includes(ref), want = ids.includes(g.id);
      if (want && !has) g.items.unshift(ref);
      if (!want && has) g.items = g.items.filter((r) => r !== ref);
    }
    this.save();
  }

  // ---- history
  visit(url, title) {
    if (!isWeb(url)) return;
    // Another visit on the same day moves the entry to the top instead of adding a new one.
    const day = new Date().toDateString();
    const i = this.history.findIndex((h) => h.url === url && new Date(h.at).toDateString() === day);
    const old = i >= 0 ? this.history.splice(i, 1)[0] : null;
    this.history.unshift({ url, title: title || old?.title || url, at: new Date().toISOString() });
    this.history.length = Math.min(this.history.length, HISTORY);
    this.saveSoon();
  }

  retitle(url, title) {
    const h = this.history.find((x) => x.url === url);
    if (h && title && h.title !== title) { h.title = title; this.saveSoon(); }
  }

  forget(url) { this.history = url ? this.history.filter((h) => h.url !== url) : []; this.save(); }

  saveSoon() { this.timer ||= setTimeout(() => this.flush(), 1500); }

  flush() { if (this.timer) { clearTimeout(this.timer); this.timer = null; this.save(); } }
}

module.exports = { Library, FILE_TYPES, isWeb };
