'use strict';
// The settings dialog. Opens on top of the program from the gear button.
function limitRow(l) {
  const left = Math.max(0, Math.min(100, Math.round(100 - l.used)));
  const name = t(l.period === 'session' ? 'sub.session' : 'sub.week') + (l.name ? ` · ${l.name}` : '');
  const at = l.resets && new Date(l.resets);
  const when = at ? t('sub.resets', { time: at.toLocaleString(LOCALE.lang, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) }) : '';
  return el('div', { className: 'limit' }, el('span', { textContent: name }), el('meter', { min: 0, max: 100, low: 10, optimum: 100, value: left }), el('span', { textContent: t('sub.left', { n: left }) }), el('small', { textContent: when }));
}

const KINDS = ['translate', 'study', 'edit', 'explain'];
const USUAL = { translate: 'medium', study: 'medium', edit: 'medium' }; // what the Translation group recommends

// A list of models whose last item opens a field for an exact version.
function modelPicker(example) {
  const list = select([], ''), exact = el('input', { hidden: true, spellcheck: false, placeholder: example, ariaLabel: t('settings.exact') });
  list.onchange = () => { exact.hidden = list.value !== '?'; if (!exact.hidden) exact.focus(); };
  return {
    box: el('span', { className: 'picker' }, list, exact),
    get value() { return list.value === '?' ? exact.value.trim() : list.value; },
    reset() { list.value = ''; exact.hidden = true; },
    fill(options, value) {
      list.replaceChildren(...[...options, ['?', t('settings.exact') + '…']].map(([v, n]) => el('option', { value: v, textContent: n })));
      const own = value && !options.some((x) => x[0] === value);
      list.value = own ? '?' : value;
      if (own) exact.value = value;
      exact.hidden = !own;
    },
  };
}

async function openSettings() {
  const now = await api('GET', '/api/settings');
  const parts = {};
  const cards = el('div', { className: 'cards' });

  for (const p of Object.keys(TOOL_NAMES)) {
    const base = now[p];
    const radio = el('input', { type: 'radio', name: 'provider', value: p, checked: now.provider === p });
    radio.onchange = () => showProvider(p);
    const state = el('div', { className: 'state', role: 'status' });
    const models = KINDS.map(() => modelPicker(p === 'claude' ? 'claude-sonnet-5-6' : 'gpt-6.2-sol'));
    const efforts = KINDS.map((k) => { const s = select(['low', 'medium', 'high'].map((v) => [v, t('effort.' + v)]), base.effort[k]); s.ariaLabel = t('settings.effort'); return s; });
    const file = el('input', { value: base.path, placeholder: now.found[p] || t('settings.pathMissing'), spellcheck: false });
    const billing = select([['subscription', t('pay.subscription')], ['key', t('pay.key')]], base.billing);
    const keyHint = el('p', { className: 'hint', textContent: t('pay.hint', { name: p === 'claude' ? 'ANTHROPIC_API_KEY' : 'CODEX_API_KEY' }) });
    const again = el('button', { textContent: t('sub.check') });
    const trial = el('button', { textContent: t('sub.test') });
    const answer = el('p', { className: 'answer', role: 'status' });

    // The program chooses the first item itself, so it is always up to date. The last one is an exact version.
    const fillModels = (m) => models.forEach((x, i) => {
      const value = x.value || base[KINDS[i]], seen = m?.seen || {}, auto = m && (KINDS[i] !== 'explain' ? m.middle : m.cheapest);
      const label = (id) => (seen[id] ? `${id} · ${seen[id]}` : id);
      const list = m?.models || [];
      x.fill([['', t(KINDS[i] !== 'explain' ? 'settings.middle' : 'settings.cheapest', { model: auto ? label(auto) : '…' })], ...list.map((id) => [id, label(id)])], value);
    });
    fillModels(null);

    const check = async () => {
      again.disabled = true;
      state.replaceChildren(el('p', { className: 'waiting', textContent: t('sub.checking') }));
      try {
        const s = await api('POST', '/api/subscription', { provider: p, path: file.value, billing: billing.value });
        api('GET', '/api/models/' + p).then(fillModels).catch(() => {});
        if (!s.loggedIn) state.replaceChildren(el('p', { className: 'error', textContent: t('sub.noLogin') }), el('code', { textContent: s.login }));
        else {
          const plan = s.plan ? t('sub.plan', { plan: s.plan[0].toUpperCase() + s.plan.slice(1) }) : t('sub.noPlan');
          state.replaceChildren(el('p', { className: 'good', textContent: plan }), el('small', { textContent: [s.account, s.version && t('sub.version', { v: s.version })].filter(Boolean).join(' · ') }));
          if (s.paid) state.replaceChildren(el('p', { className: billing.value === 'key' ? 'good' : 'error', textContent: t('sub.paid') }), el('small', { textContent: s.version && t('sub.version', { v: s.version }) }));
          if (s.noKey) state.append(el('p', { className: 'error', textContent: t('pay.noKey', { name: s.noKey }) }));
          state.append(...s.limits.map(limitRow));
          if (s.asOf) state.append(el('p', {}, el('small', { textContent: t('sub.asOf', { time: new Date(s.asOf).toLocaleString(LOCALE.lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) })));
          if (!s.limits.length && !s.paid) state.append(el('p', {}, el('small', { textContent: t('sub.noLimits') + (s.why ? ' ' + t('sub.why', { why: s.why }) : '') })));
        }
      } catch (e) { state.replaceChildren(el('p', { className: 'error', textContent: e.message })); }
      again.disabled = false;
    };
    again.onclick = check;
    billing.onchange = () => { keyHint.hidden = billing.value !== 'key'; check(); };
    keyHint.hidden = billing.value !== 'key';
    trial.onclick = async () => {
      trial.disabled = true;
      answer.className = 'answer waiting';
      answer.textContent = t('sub.testing');
      try {
        const r = await api('POST', '/api/test', { provider: p, path: file.value, model: models[0].value, billing: billing.value });
        answer.className = 'answer good';
        answer.textContent = t('sub.testOk', { model: r.model || TOOL_NAMES[p], s: r.seconds });
        check(); // the model version is known now, and the limit may have changed
      } catch (e) { answer.className = 'answer error'; answer.textContent = e.message; }
      trial.disabled = false;
    };
    cards.append(el('section', { className: 'card' }, el('label', {}, radio, el('strong', { textContent: TOOL_NAMES[p] })), state, el('div', { className: 'row' }, again, trial), answer));
    const step = (i, name, hint) => field(t(name), hint ? t(hint) : '', el('span', { className: 'step' }, models[i].box, efforts[i]));
    const editor = step(2, 'settings.modelEdit');
    parts[p] = {
      models, efforts, file, billing, check, editor,
      boxes: [
        el('div', {}, field(t('settings.path', { tool: TOOL_NAMES[p] }), t('settings.pathHint'), file), field(t('pay.title'), '', billing), keyHint),
        el('div', {}, step(0, 'settings.modelTranslate'), step(1, 'settings.modelStudy', 'settings.modelStudyHint'), editor),
        el('div', {}, step(3, 'settings.modelExplain')),
      ],
    };
  }

  const ui = select([], '');
  const fillUI = (list, value) => { ui.replaceChildren(...list.map((l) => el('option', { value: l.id, textContent: l.own ? `${l.name} (${t('settings.ownLanguage')})` : l.name }))); ui.value = value; ui.onchange(); };
  const note = el('p', { className: 'answer', role: 'status' });
  const addLang = el('button', { textContent: t('settings.addLanguage') });
  const template = el('button', { textContent: t('settings.languageTemplate') });
  const dropLang = el('button', { className: 'quiet', textContent: t('settings.removeLanguage') });
  ui.onchange = () => { dropLang.hidden = !ui.value.startsWith('file:'); };
  const attempt = (fn) => async () => {
    note.className = 'answer';
    note.textContent = '';
    try { await fn(); } catch (e) { note.className = 'answer error'; note.textContent = e.message; }
  };
  addLang.onclick = attempt(async () => {
    const r = await api('POST', '/api/locales/add');
    if (!r) return;
    fillUI(r.list, r.id);
    note.textContent = t('settings.languageAdded', { name: r.name }) + (r.missing ? ' ' + t('settings.languageMissing', { n: r.missing }) : '');
  });
  template.onclick = attempt(async () => { if (await api('POST', '/api/locales/template')) note.textContent = t('settings.templateSaved'); });
  dropLang.onclick = attempt(async () => { fillUI(await api('POST', '/api/locales/remove', { id: ui.value }), 'en'); });
  fillUI(now.locales, now.ui);

  const terms = select([['usual', t('settings.termsUsual')], ['keep', t('settings.termsKeep')]], now.terms);
  // Translation rules. Only changed text is stored, not the defaults.
  const base = now.defaults, mine = now.rules;
  const termRules = el('textarea', { rows: 12, value: mine.terms || base[now.terms], maxLength: 8000 });
  const textRules = el('textarea', { rows: 9, value: mine.text || base.text, maxLength: 8000 });
  const editRules = el('textarea', { rows: 7, value: mine.edit || base.edit, maxLength: 8000 });
  let preset = now.terms;
  terms.onchange = () => {
    const touched = termRules.value.trim() !== base[preset];
    if (touched && !confirm(t('rules.replace'))) { terms.value = preset; return; }
    preset = terms.value;
    termRules.value = base[preset];
  };
  const reset = el('button', { textContent: t('rules.reset') });
  reset.onclick = () => { termRules.value = base[preset]; textRules.value = base.text; editRules.value = base.edit; };
  const changed = (value, was) => (value.trim() === was ? '' : value);
  const rules = el('div', {}, el('p', { className: 'hint', textContent: t('rules.hint') }),
    field(t('rules.terms'), t('rules.termsHint'), termRules), field(t('rules.text'), t('rules.textHint'), textRules), field(t('rules.editor'), t('rules.editorHint'), editRules), el('div', { className: 'row' }, reset));
  const who = select([['google', t('settings.byGoogle')], ['model', t('settings.byModel')]], now.explain);
  const length = select([['short', t('length.short')], ['normal', t('length.normal')], ['long', t('length.long')]], now.length);
  const edit = el('input', { type: 'checkbox', checked: now.edit });
  edit.onchange = () => { for (const p of Object.values(parts)) p.editor.hidden = !edit.checked; };
  edit.onchange();
  const chunk = select([['5000', t('chunk.small')], ['10000', t('chunk.normal')], ['20000', t('chunk.large')]], String(now.chunk));
  const usual = el('button', { textContent: t('settings.usual') });
  usual.onclick = () => {
    for (const p of Object.values(parts)) Object.values(USUAL).forEach((v, i) => { p.models[i].reset(); p.efforts[i].value = v; });
    chunk.value = '10000';
    edit.checked = true;
    edit.onchange();
  };
  const beside = el('input', { type: 'checkbox', checked: now.beside });
  const links = el('input', { type: 'checkbox', checked: now.links });
  const size = select([['16', t('size.small')], ['18', t('size.normal')], ['20', t('size.large')], ['22', t('size.huge')]], String(now.size));
  const theme = select([['system', t('theme.system')], ['light', t('theme.light')], ['dark', t('theme.dark')]], now.theme);
  const err = el('p', { className: 'error', hidden: true });
  const save = el('button', { className: 'primary', textContent: t('common.save') });
  const close = el('button', { textContent: t('common.close') });

  // Length and links matter only when the model explains.
  const own = el('div', {}, field(t('settings.length'), t('settings.lengthHint'), length), el('label', { className: 'check' }, links, t('settings.links'), el('small', { textContent: ' ' + t('settings.linksHint') })));
  who.onchange = () => { own.hidden = who.value !== 'model'; };
  who.onchange();

  function showProvider(p) { for (const [k, v] of Object.entries(parts)) for (const b of v.boxes) b.hidden = k !== p; }

  const column = (i) => Object.values(parts).map((p) => p.boxes[i]);
  const hint = (key) => el('p', { className: 'hint', textContent: t(key) });
  // Groups: the list on the left, the chosen group on the right.
  const groups = [
    [t('settings.subscriptions'), cards, ...column(0)],
    [t('rules.title'), el('label', { className: 'check' }, edit, t('settings.edit'), el('small', { textContent: ' ' + t('settings.editHint') })),
      ...column(1), field(t('settings.chunk'), t('settings.chunkHint'), chunk), hint('settings.effortHint'), hint('settings.versions'), el('div', { className: 'row' }, usual)],
    [t('rules.edit'), field(t('settings.terms'), t('settings.termsHint'), terms), rules],
    [t('settings.explanations'), field(t('settings.explain'), t('settings.explainHint'), who), own, ...column(2)],
    [t('settings.interface'), field(t('settings.uiLanguage'), '', ui), el('div', { className: 'row' }, addLang, template, dropLang), note,
      el('label', { className: 'check' }, beside, t('settings.beside'), el('small', { textContent: ' ' + t('settings.besideHint') })), field(t('settings.size'), '', size), field(t('settings.theme'), '', theme)],
  ].map(([name, ...body]) => ({ tab: el('button', { type: 'button', textContent: name }), pane: el('section', { className: 'pane', ariaLabel: name }, ...body) }));
  const showGroup = (g) => { for (const x of groups) { x.pane.hidden = x !== g; x.tab.ariaCurrent = String(x === g); } };
  for (const g of groups) g.tab.onclick = () => showGroup(g);
  showGroup(groups[0]);

  const d = el('dialog', { id: 'settings-dialog' },
    el('h2', { textContent: t('nav.settings') }),
    el('div', { className: 'groups' }, el('nav', {}, ...groups.map((g) => g.tab)), el('div', { className: 'panes' }, ...groups.map((g) => g.pane))),
    err, el('div', { className: 'row end' }, save, close));
  showProvider(now.provider);
  save.onclick = async () => {
    const pick = (p) => ({ path: parts[p].file.value, billing: parts[p].billing.value, ...Object.fromEntries(KINDS.map((k, i) => [k, parts[p].models[i].value])), effort: Object.fromEntries(KINDS.map((k, i) => [k, parts[p].efforts[i].value])) });
    try {
      await api('PUT', '/api/settings', {
        provider: cards.querySelector(':checked').value, claude: pick('claude'), codex: pick('codex'), ui: ui.value,
        terms: terms.value, rules: { terms: changed(termRules.value, base[preset]), text: changed(textRules.value, base.text), edit: changed(editRules.value, base.edit) }, explain: who.value, length: length.value, links: links.checked, beside: beside.checked, edit: edit.checked, chunk: +chunk.value, size: +size.value, theme: theme.value,
      });
      d.close();
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  };
  close.onclick = () => d.close();
  d.onclose = leave;
  document.body.append(d);
  d.showModal();
  for (const p of Object.values(parts)) p.check(); // the plan and the limit are visible at once
}

const leave = () => api('POST', '/api/overlay/close').catch(() => {});
openSettings().catch(leave);
