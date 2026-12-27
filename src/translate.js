'use strict';
const T = require('./text');
const prompts = require('./prompts');
const { t } = require('./i18n');

class Translator {
  constructor(store, agent) {
    this.store = store;
    this.agent = agent;
    this.runs = new Map();
  }

  stop(id) { this.runs.get(id)?.abort(); }

  // start translates the given fragments in the background, or everything that is left.
  start(a, ids = []) {
    if (this.runs.has(a.id)) throw new Error(t('error.running'));
    for (const i of ids) delete a.blocks[i].skip; // asked for explicitly: translate
    const asked = ids.length > 0;
    if (asked) for (const i of ids) delete a.blocks[i].short; // it was made from the previous wording
    else { ids = T.pending(a.blocks); a.brief = false; }
    a.error = '';
    if (!ids.length) return;
    for (const i of ids) delete a.blocks[i].error;
    this.begin(a, (ctl) => this.translate(a, ids, ctl, asked));
  }

  // startShort condenses the article, or what is left of it.
  startShort(a) {
    if (this.runs.has(a.id)) throw new Error(t('error.running'));
    a.error = '';
    a.brief = true;
    const ids = T.shortable(a.blocks).filter((i) => a.blocks[i].short === undefined);
    if (!ids.length) { this.store.save(a); return; }
    a.job = 'short';
    this.begin(a, (ctl) => this.shorten(a, ids, ctl));
  }

  begin(a, work) {
    a.running = true;
    const ctl = new AbortController();
    this.runs.set(a.id, ctl);
    work(ctl)
      .catch((e) => { if (!ctl.signal.aborted) a.error = e.message; })
      .finally(() => {
        this.runs.delete(a.id);
        a.running = false;
        for (const k of ['job', 'stage', 'quiet', 'retry', 'why']) delete a[k];
        this.store.save(a);
      });
  }

  // counter adds what a request has used to the total of the article.
  counter(a) {
    const tokens = (a.tokens ||= { read: 0, cached: 0, wrote: 0 });
    return (u) => { for (const k of ['read', 'cached', 'wrote']) tokens[k] += u[k]; if (u.rough) tokens.rough = true; };
  }

  // watch lets the page tell a slow model from a server that makes us wait.
  watch(a, onText) {
    a.quiet = true;
    return { onText: (text) => { a.quiet = false; delete a.retry; onText(text); }, onRetry: this.onRetry(a) };
  }

  onRetry(a) {
    const tokens = (a.tokens ||= { read: 0, cached: 0, wrote: 0 });
    return (ms, why = '') => { a.retry = Date.now() + ms; a.why = why; tokens.retries = (tokens.retries || 0) + 1; tokens.waited = (tokens.waited || 0) + ms; };
  }

  // partSize: Claude Code sends text as it is written, so large parts mean fewer stops.
  // Codex gives a part only when it is complete, and with large ones nothing would appear for minutes.
  partSize() { return this.store.settings.chunk || (this.agent.current?.().provider === 'codex' ? 10_000 : 20_000); }

  async outline(a, signal) {
    const { lang } = a;
    const ans = await this.agent.run({ kind: 'explain', system: prompts.outline(lang), prompt: T.outlinePrompt(a), signal, onUsage: this.counter(a) });
    const names = Object.fromEntries([...T.parseMarked(ans.text, true)].filter(([i, name]) => a.blocks[i] && a.blocks[i].kind !== 'code' && name.length <= 120));
    if (Object.keys(names).length < 2) throw new Error(t('error.noExplanation'));
    if (a.lang !== lang) return null; // another language was opened meanwhile
    a.outline = names;
    this.store.save(a);
    return names;
  }

  async shorten(a, ids, { signal }) {
    const onUsage = this.counter(a), keep = T.cellsOf(a.skeleton).add(0); // the title stays too
    let system = T.withRules(prompts.short(a.lang, this.store.settings), this.store.dict(a.lang), T.articleText(a));
    if (a.guide) system = T.withGuide(system, a);
    // The answer is much shorter than the text, so the parts are larger than in a translation.
    for (const part of T.splitChunks(a.blocks, ids, 24_000, 120)) {
      const left = new Set(part);
      const take = (parts) => {
        let fresh = false;
        for (const [i, text] of parts) {
          const drop = /^[-\u2013\u2014]$/.test(text);
          if (!left.has(i) || (drop ? keep.has(i) : T.wrongLang(text, a.lang))) continue;
          left.delete(i);
          a.blocks[i].short = drop ? '' : text.replace(/^\(heading\)\s*/, '');
          fresh = true;
        }
        if (fresh) this.store.save(a);
      };
      for (let attempt = 0; attempt < 2 && left.size && !signal.aborted; attempt++) {
        let acc = '';
        const ans = await this.agent.run({
          kind: 'translate', system, signal, onUsage, prompt: T.shortPrompt(a, [...left], keep),
          ...this.watch(a, (t) => { acc += t; if (t.includes('@')) take(T.parseMarked(acc, false)); }),
        });
        take(T.parseMarked(ans.text, true));
      }
      if (signal.aborted) return;
      // What the model did not answer stays whole: extra text is better than lost text.
      for (const i of left) if (a.blocks[i].dst) a.blocks[i].short = a.blocks[i].dst;
    }
  }

  async translate(a, ids, ctl, asked) {
    const { signal } = ctl;
    const text = T.articleText(a);
    ctl.onUsage = this.counter(a);
    const { tokens } = a;
    const rules = (system) => T.withRules(system, this.store.dict(a.lang), text);
    if (!a.guide) {
      // Parts are translated by separate requests, so agree on the terms in advance.
      const answer = (await this.agent.run({ kind: 'study', system: rules(prompts.guide(a.lang, this.store.settings)), prompt: T.guidePrompt(a), signal, onRetry: this.onRetry(a), onUsage: (u) => { ctl.onUsage(u); tokens.study = (tokens.study || 0) + u.read + u.wrote; } })).text.trim();
      const { guide, skip } = T.takeSkip(answer, a.blocks);
      a.guide = guide;
      for (const i of skip) if (!asked || !ids.includes(i)) a.blocks[i].skip = true;
      ids = ids.filter((i) => !a.blocks[i].skip);
      this.store.save(a);
    }
    // Contents are useful but not worth stopping a translation for.
    if (T.needsOutline(a)) this.outline(a, signal).catch(() => {});
    const chunks = T.splitChunks(a.blocks, ids, this.partSize());
    // One by one: the next part sees the end of the finished translation, and the shared beginning is cached.
    const system = T.withGuide(rules(prompts.translate(a.lang, this.store.settings)), a);
    // The editor works on a finished part while the next one is being translated. Otherwise nothing
    // would appear for as long as the editor reads.
    const editor = this.store.settings.edit && T.withGuide(rules(prompts.edit(a.lang, this.store.settings)), a);
    let edits = Promise.resolve(), failed = null;
    try {
      for (const part of chunks) {
        if (signal.aborted || failed) break;
        await this.chunk(a, part, system, ctl);
        if (editor) edits = edits.then(() => (signal.aborted || failed ? null : this.edit(a, part, editor, ctl))).catch((e) => { failed = e; });
      }
    } finally {
      a.stage = 'edit';
      a.quiet = false;
      await edits;
    }
    if (failed) throw failed;
  }

  async chunk(a, ids, system, { signal, onUsage }) {
    let left = new Set(ids);
    // The second attempt is for skipped fragments and answers in the wrong language.
    for (let attempt = 0; attempt < 2 && left.size; attempt++) {
      const take = (parts) => {
        let fresh = false;
        for (const [i, text] of parts) if (left.has(i) && !T.wrongLang(text, a.lang) && left.delete(i)) { a.blocks[i].dst = text; fresh = true; }
        if (fresh) this.store.save(a);
      };
      let acc = '';
      const ans = await this.agent.run({
        kind: 'translate', system, signal, onUsage, prompt: T.chunkPrompt(a, [...left]),
        ...this.watch(a, (t) => { acc += t; if (t.includes('@')) take(T.parseMarked(acc, false)); }),
      });
      take(T.parseMarked(ans.text, true));
    }
    for (const i of left) a.blocks[i].error = 'skipped';
  }

  // The editor rereads a finished part and returns only the corrected fragments.
  async edit(a, ids, system, { signal, onUsage }) {
    ids = ids.filter((i) => a.blocks[i].dst);
    if (!ids.length) return;
    const ans = await this.agent.run({ kind: 'edit', system, signal, onUsage, onRetry: this.onRetry(a), prompt: T.editPrompt(a, ids) });
    for (const [i, text] of T.parseMarked(ans.text, true)) {
      if (ids.includes(i) && !T.wrongLang(text, a.lang) && T.sameTags(a.blocks[i].dst, text)) a.blocks[i].dst = text;
    }
    this.store.save(a);
  }
}

module.exports = { Translator };
