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

  // start переводит в фоне указанные фрагменты, а без списка всё, что осталось.
  start(a, ids = []) {
    if (this.runs.has(a.id)) throw new Error(t('error.running'));
    for (const i of ids) delete a.blocks[i].skip; // попросили сами: переводим
    const asked = ids.length > 0;
    if (!asked) ids = T.pending(a.blocks);
    a.error = '';
    if (!ids.length) return;
    for (const i of ids) delete a.blocks[i].error;
    a.running = true;
    const ctl = new AbortController();
    this.runs.set(a.id, ctl);
    this.translate(a, ids, ctl, asked)
      .catch((e) => { if (!ctl.signal.aborted) a.error = e.message; })
      .finally(() => {
        this.runs.delete(a.id);
        a.running = false;
        this.store.save(a);
      });
  }

  async translate(a, ids, ctl, asked) {
    const { signal } = ctl;
    const text = T.articleText(a);
    a.tokens ||= { read: 0, cached: 0, wrote: 0 };
    const { tokens } = a;
    ctl.onUsage = (u) => { for (const k of ['read', 'cached', 'wrote']) tokens[k] += u[k]; if (u.rough) tokens.rough = true; };
    const rules = (system) => T.withRules(system, this.store.dict(a.lang), text);
    if (!a.guide) {
      // Куски переводятся отдельными запросами, поэтому о терминах договариваемся заранее.
      const answer = (await this.agent.run({ kind: 'study', system: rules(prompts.guide(a.lang, this.store.settings)), prompt: T.guidePrompt(a), signal, onUsage: (u) => { ctl.onUsage(u); tokens.study = (tokens.study || 0) + u.read + u.wrote; } })).text.trim();
      const { guide, skip } = T.takeSkip(answer, a.blocks);
      a.guide = guide;
      for (const i of skip) if (!asked || !ids.includes(i)) a.blocks[i].skip = true;
      ids = ids.filter((i) => !a.blocks[i].skip);
      this.store.save(a);
    }
    const chunks = T.splitChunks(a.blocks, ids, this.store.settings.chunk);
    // По очереди: следующий кусок видит конец готового перевода, а одинаковое начало берётся из кэша.
    const system = T.withGuide(rules(prompts.translate(a.lang, this.store.settings)), a);
    for (const part of chunks) {
      if (signal.aborted) return;
      await this.chunk(a, part, system, ctl);
      if (this.store.settings.edit && !signal.aborted) await this.edit(a, part, T.withGuide(rules(prompts.edit(a.lang, this.store.settings)), a), ctl);
    }
  }

  async chunk(a, ids, system, { signal, onUsage }) {
    let left = new Set(ids);
    // Вторая попытка нужна, если модель пропустила какой-то фрагмент или ответила не на том языке.
    for (let attempt = 0; attempt < 2 && left.size; attempt++) {
      const take = (parts) => {
        let fresh = false;
        for (const [i, text] of parts) if (left.has(i) && !T.wrongLang(text, a.lang) && left.delete(i)) { a.blocks[i].dst = text; fresh = true; }
        if (fresh) this.store.save(a);
      };
      let acc = '';
      const ans = await this.agent.run({
        kind: 'translate', system, signal, onUsage, prompt: T.chunkPrompt(a, [...left]),
        onText: (t) => { acc += t; if (t.includes('@')) take(T.parseMarked(acc, false)); },
      });
      take(T.parseMarked(ans.text, true));
    }
    for (const i of left) a.blocks[i].error = 'skipped';
  }

  // Редактор перечитывает готовый кусок и присылает только исправленные фрагменты.
  async edit(a, ids, system, { signal, onUsage }) {
    ids = ids.filter((i) => a.blocks[i].dst);
    if (!ids.length) return;
    const ans = await this.agent.run({ kind: 'edit', system, signal, onUsage, prompt: T.editPrompt(a, ids) });
    for (const [i, text] of T.parseMarked(ans.text, true)) {
      if (ids.includes(i) && !T.wrongLang(text, a.lang) && T.sameTags(a.blocks[i].dst, text)) a.blocks[i].dst = text;
    }
    this.store.save(a);
  }
}

module.exports = { Translator };
