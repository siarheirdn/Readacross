'use strict';
const id = new URLSearchParams(location.search).get('id');
const path = '/api/articles/' + encodeURIComponent(id);
let art = null;
let base = {}; // the shared dictionary
let settings = null;
let choosing = false; // the language menu for a new translation is open
let sel = null; // the selected fragment: {block, quote}
let asking = false;
const shown = []; // what is already drawn, so that the text is not redrawn without need

const holder = (i) => $('text').querySelector(`[data-b="${i}"]`);

function fill() {
  art.blocks.forEach((b, i) => {
    const key = (b.dst || '') + '|' + (b.error || '') + '|' + (b.skip || '') + '|' + art.running;
    if (shown[i] === key) return;
    shown[i] = key;
    const h = holder(i);
    if (!h) return;
    if (b.kind === 'code') { h.textContent = b.src; return; }
    h.classList.toggle('waiting', !b.dst && !b.skip && art.running);
    const kids = [];
    // The original comes first: side by side it is on the left.
    if (!b.dst || b.dst !== b.src) kids.push(el('span', { className: b.dst ? 'src' : 'src only' }, renderInline(b.src, b.links)));
    if (b.dst) kids.push(el('span', { className: 'dst' }, markRules(renderInline(b.dst, b.links))));
    if (b.error) kids.push(el('small', { className: 'error', textContent: t('read.skipped') }));
    h.replaceChildren(...kids);
  });
  skipNotes();
}

// Menus, comments and other parts outside the article stay in the original. A button translates them.
function skipNotes() {
  for (const x of $('text').querySelectorAll('.skipnote')) x.remove();
  let run = [];
  art.blocks.forEach((b, i) => {
    if (b.skip) run.push(i);
    if (!run.length || (art.blocks[i + 1]?.skip && b.skip)) return;
    const ids = run, h = holder(ids[0]);
    run = [];
    if (!h) return;
    const go = el('button', { className: 'link', textContent: t('read.skipDo'), disabled: art.running });
    go.onclick = () => translate(ids);
    let at = h;
    while (at.parentElement !== $('text')) at = at.parentElement;
    at.before(el('p', { className: 'skipnote hint' }, t('read.skipNote') + ' ', go));
  });
}

// markRules marks dictionary terms that the model missed.
function markRules(root) {
  const have = new Set([...root.querySelectorAll('.term')].map((x) => termKey(x.dataset.term)));
  for (const [key, x] of Object.entries(base)) {
    if (!x.rule || have.has(key)) continue;
    const word = (x.as || x.term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const find = new RegExp(`(?<![\\p{L}\\p{N}])${word}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu'); // plural included
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      const found = n.data.match(find);
      if (!found || n.parentElement?.closest('a, .term')) continue;
      const hit = n.splitText(found.index);
      hit.splitText(found[0].length);
      const m = markTerm(x.term);
      hit.replaceWith(m);
      m.append(hit);
      break;
    }
  }
  return root;
}

function marks() {
  const counts = new Set(art.notes.map((n) => n.block));
  for (const h of $('text').querySelectorAll('[data-b]')) {
    h.classList.toggle('noted', counts.has(+h.dataset.b));
    h.classList.toggle('active', !!sel && +h.dataset.b === sel.block);
  }
}

// Detect the original language from the text itself: the one declared on the page is often wrong.
let from = null;
const source = () => (from ??= detectLang(art.blocks.filter((b) => b.kind !== 'code').map((b) => plain(b.src)).join(' ').slice(0, 6000)));

const started = () => !!art.guide || art.running || art.blocks.some((b) => b.dst && b.dst !== b.src);

const countWords = () => art.blocks.filter((b) => b.kind !== 'code').reduce((n, b) => n + (plain(b.src).match(/[\p{L}\p{N}]+/gu)?.length || 0), 0);

// showInfo tells what will translate and how much, before the button is pressed.
async function showInfo() {
  const words = countWords();
  const p = settings.provider;
  const say = (model) => { $('info').textContent = t('start.info', { words: words.toLocaleString(LOCALE.lang), tool: TOOL_NAMES[p], model }); };
  say(settings[p].translate || '…');
  if (!settings[p].translate) api('GET', '/api/models/' + p).then((m) => say(m.middle || TOOL_NAMES[p])).catch((e) => showError(e.message));
}

// The main button translates only what is missing. Starting over has a separate button.
const untranslated = () => art.blocks.filter((b) => b.kind !== 'code' && !b.skip && !b.dst).length;
const canContinue = () => started() && !art.running && $('target').value === art.lang && untranslated() > 0;
function startLabel(fresh = !started()) {
  const rest = canContinue();
  $('start').querySelector('.primary').textContent = rest ? t('start.rest', { n: untranslated() }) : t(!fresh && translated($('target').value) ? 'read.again' : 'start.button');
  $('again').hidden = !rest;
}

const translated = (lang) => (lang === art.lang ? started() : !!art.other?.[lang]);
const spentOn = (x) => (x?.read ? x.read + x.wrote : 0);
const number = (n) => Math.round(n).toLocaleString(LOCALE.lang);

// All finished translations and the tokens spent on each. They open at once, without the model.
function showReady() {
  const all = [...(started() ? [art.lang] : []), ...Object.keys(art.other || {})];
  $('ready').hidden = !all.length || art.running;
  $('ready').replaceChildren(el('span', { className: 'hint', textContent: t('read.ready') }), ...all.map((lang) => {
    const here = lang === art.lang, n = spentOn(here ? art.tokens : art.other[lang].tokens);
    const b = el('button', { type: 'button', textContent: languageName(lang) }, el('small', { textContent: n ? t('tokens.total', { n: number(n) }) : t('tokens.unknown') }));
    if (here) { b.setAttribute('aria-current', 'true'); b.onclick = closeMenu; return b; }
    b.onclick = async () => {
      try {
        await api('POST', path + '/lang', { lang });
        choosing = false;
        await redraw();
        $('target').value = art.lang;
        startLabel();
      } catch (e) { showError(e.message); }
    };
    return b;
  }));
}

async function redraw() {
  shown.length = 0;
  for (const b of $('text').querySelectorAll('.termbox')) closeTerm(b);
  await load();
}

// The bar at the bottom: how much is translated and how many tokens it took.
let ran = false; // the bar stays after a translation so that the total can be read
function progress(done, all, fresh) {
  ran ||= art.running;
  $('progress').hidden = fresh || (!art.running && done === all && !ran);
  const bar = $('done');
  if (art.running && !art.guide) bar.removeAttribute('value'); else { bar.max = all; bar.value = done; }
  const x = art.tokens, n = (v) => Math.round(v).toLocaleString(LOCALE.lang);
  $('tokens').textContent = x?.read ? t(x.rough ? 'tokens.atLeast' : 'tokens.total', { n: n(x.read + x.wrote) }) : '';
  $('tokens').title = x?.read ? [t('tokens.read', { n: n(x.read), cached: n(x.cached) }), t('tokens.wrote', { n: n(x.wrote) }), x.study && t('tokens.study', { n: n(x.study) })].filter(Boolean).join('\n') : '';
  $('spent').textContent = $('tokens').textContent && $('tokens').textContent + '. ' + $('tokens').title.replaceAll('\n', '. ');
}

function status() {
  const text = art.blocks.filter((b) => b.kind !== 'code' && !b.skip);
  const done = text.filter((b) => b.dst).length;
  const p = { done, all: text.length };
  const fresh = !art.running && !started(); // the article is open but translation has not been started
  $('status').textContent = art.running && !art.guide ? t('status.reading') : art.running ? t(done < text.length ? 'status.translating' : 'status.fixing', p) : !fresh && done < text.length ? t('status.partial', p) : fresh ? '' : t('status.complete', p);
  progress(done, text.length, fresh);
  document.body.classList.toggle('fresh', fresh);
  $('views').hidden = fresh;
  besideButton();
  document.querySelector('.bar').hidden = fresh;
  $('start').hidden = art.running || !(fresh || choosing);
  $('start').classList.toggle('drop', !fresh); // for a translated article this is a menu under the button
  startLabel(fresh);
  showReady();
  const from = source();
  $('way').textContent = (from ? languageName(from) + ' ' : '') + '→ ' + languageName(art.lang);
  $('way').disabled = art.running;
  $('way').setAttribute('aria-expanded', !$('start').hidden);
  $('run').hidden = !art.running && (fresh || done === text.length);
  $('run').textContent = art.running ? t('status.stop') : t('start.rest', { n: text.length - done });
  $('run').classList.toggle('primary', !art.running);
  if (art.error) showError(art.error);
}

async function load() {
  const first = !art;
  const fresh = await api('GET', path);
  const other = first || fresh.lang !== art.lang; // the target language may have changed
  const [terms, look] = await Promise.all([other ? api('GET', '/api/terms/' + fresh.lang) : base, first ? api('GET', '/api/settings') : null]);
  if (look) { settings = look; setView(look.view); }
  base = terms;
  if (look) showSize(look.size);
  art = fresh;
  if (first) {
    $('site').hidden = !/^https?:/.test(art.url);
    $('text').innerHTML = art.skeleton; // built in extract.js from allowed tags
  }
  $('text').lang = started() ? art.lang : '';
  $('text').dir = started() && /^(ar|fa|he)$/.test(art.lang) ? 'rtl' : 'auto';
  if (first) fillTargets($('target'), started() ? art.lang : settings.target);
  if (first) { showInfo(); api('POST', path + '/opened').catch(() => {}); }
  fill();
  status();
  marks();
  paintTerms();
  document.title = $('text').querySelector('h1')?.querySelector('.dst')?.textContent || art.title;
  if (first) {
    const side = await api('GET', '/api/side'); // after a reload Google's answer is still there
    if (side.article === id) { google = { term: side.term, quote: side.term }; tab = 'google'; }
    panel(); showPanel((art.notes.length > 0 || !!google) && !narrow.matches && !wasFolded());
    startAtOnce();
  }
  if (art.running) setTimeout(() => load().catch((e) => showError(e.message)), 1000);
}

const explained = (key) => art.terms[key] || (base[key]?.text ? { ...base[key], shared: true } : null);

// Terms already explained are underlined with a solid line.
function paintTerms() {
  const seen = new Set();
  const letters = (s) => termKey(s).replace(/[^\p{L}\p{N}]/gu, ''); // "multitenant" is the same as "multi-tenant"
  besideButton();
  for (const x of $('text').querySelectorAll('.dst .term')) {
    const orig = x.dataset.term.replace(/\s*\([^()]*\)\s*$/, '') || x.dataset.term; // without its own abbreviation in brackets
    const key = termKey(orig), same = letters(x.textContent).includes(letters(orig).replace(/s$/, ''));
    x.classList.toggle('foreign', !same); // translated: show the original on hover
    x.classList.toggle('first', !same && !seen.has(key));
    if (!same) { seen.add(key); x.dataset.orig = orig; }
    // The translation may already have the original in brackets after the term.
    const next = x.nextSibling?.nodeType === Node.TEXT_NODE ? x.nextSibling.data.match(/^\s*\(([^()]*)\)/) : null;
    x.classList.toggle('told', !!next && letters(next[1]).includes(letters(orig).replace(/s$/, '')));
  }
  for (const t of document.querySelectorAll('.term')) t.classList.toggle('known', !!explained(termKey(t.dataset.term)));
  linkTerms();
}

// openTerm opens an explanation below the paragraph with the term. An explanation can
// have its own terms, they open below it.
function openTerm(term, from) {
  const outer = from.closest('.termbox');
  const h = from.closest('[data-b]');
  const block = +(outer ? outer.dataset.block : h.dataset.b);
  const anchor = outer || h.closest('table') || h;
  const key = termKey(term);
  const id = block + ':' + (outer ? outer.dataset.id + '>' : '') + key;
  const old = [...$('text').querySelectorAll('.termbox')].find((b) => b.dataset.id === id);
  if (old) { closeTerm(old); return; }

  const ready = explained(key);
  const byGoogle = settings.explain === 'google';
  const search = () => askGoogle(term, block, from.classList.contains('term') ? from.textContent.trim() : term);
  if (byGoogle && !ready) { search(); return; } // the answer opens in the side panel

  const body = el('div', { className: 'a' });
  const here = el('p', { className: 'here' });
  const links = el('ul', { className: 'links' });
  const close = el('button', { className: 'quiet', textContent: t('term.close') });
  const more = el('button', { className: 'quiet', textContent: t('term.ask') });
  const redo = el('button', { className: 'quiet', textContent: t('term.again') });
  const box = el('section', { className: 'termbox' }, el('strong', { className: 'name', textContent: term }), body, here, links, el('div', { className: 'row' }, more, redo, close));
  box.dataset.id = id;
  box.dataset.block = block;
  box.setAttribute('aria-label', t('terms.explanation') + ': ' + term);
  box.stop = new AbortController();
  box.trigger = from.classList.contains('term') ? from : null;
  close.onclick = () => { closeTerm(box); box.trigger?.focus(); };
  more.onclick = () => choose(block, term);
  redo.onclick = () => (byGoogle ? search() : fetchTerm());
  if (outer) outer.append(box); else anchor.after(box);
  box.trigger?.setAttribute('aria-expanded', 'true');

  const putHere = (text) => here.replaceChildren(...(text ? [el('strong', { textContent: t('term.here') + ' ' }), ...renderMarkdown(text.replace(/\s*\n\s*/g, ' ')).firstChild.childNodes] : []));
  const show = (x) => {
    body.className = 'a';
    body.replaceChildren(renderMarkdown(x.text));
    putHere(x.here);
    redo.textContent = t(byGoogle ? 'term.google' : x.shared ? 'term.forArticle' : 'term.again');
    links.replaceChildren(...(x.links || []).filter((l) => webURL(l.url)).map((l) => el('li', {}, el('a', { href: l.url, target: '_blank', rel: 'noreferrer', textContent: l.title }), el('small', { textContent: ' ' + new URL(l.url).hostname }))));
    paintTerms();
  };
  const fetchTerm = async () => {
    redo.disabled = true;
    for (const b of box.querySelectorAll('.termbox')) closeTerm(b);
    body.className = 'a waiting';
    body.textContent = t('term.writing');
    links.replaceChildren();
    putHere('');
    try {
      let done = null;
      await stream(path + '/term', { term, block, parent: outer ? outer.querySelector('.name').textContent : '' }, (ev) => {
        if (ev.body) {
          body.className = 'a';
          body.replaceChildren(renderMarkdown(ev.body.replace(/<[^>]*$/, ''))); // the last tag may be incomplete
          putHere(ev.here.replace(/<[^>]*$/, ''));
          links.replaceChildren(el('li', { className: 'hint waiting', textContent: t('term.searching') }));
        }
        if (ev.error) throw new Error(ev.error);
        if (ev.term) done = ev.term;
      }, box.stop.signal);
      if (!done) throw new Error(t('term.broken'));
      art.terms[key] = done;
      base[key] = { term, as: '', ...base[key], text: done.text, links: done.links };
      show(done);
    } catch (e) {
      if (e.name === 'AbortError') return;
      body.className = 'a error';
      body.textContent = e.message;
      links.replaceChildren();
    } finally { redo.disabled = false; }
  };
  if (ready) show(ready); else fetchTerm();
}

function closeTerm(box) {
  for (const b of [box, ...box.querySelectorAll('.termbox')]) {
    b.stop.abort(); // do not spend the limit on what is already closed
    b.trigger?.setAttribute('aria-expanded', 'false');
  }
  box.remove();
}

// stream reads the server's answer line by line, every line is a separate event.
async function stream(url, body, onEvent, signal) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!r.ok) throw new Error((await r.json()).error);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const l of lines.filter(Boolean)) onEvent(JSON.parse(l));
  }
}

async function translate(blocks) {
  showError('');
  try { await api('POST', path + '/translate', { blocks }); await load(); } catch (e) { showError(e.message); }
}

const question = (text) => el('p', { className: 'q', textContent: text });

// thread shows one conversation: questions stand out, answers are plain text.
function thread(n) {
  const del = el('button', { className: 'quiet', textContent: t('common.delete') });
  del.onclick = async () => {
    if (!confirm(t('panel.confirmDelete'))) return;
    try {
      await api('DELETE', `${path}/notes/${n.id}`);
      art.notes = art.notes.filter((x) => x.id !== n.id);
      marks(); panel();
    } catch (e) { showError(e.message); }
  };
  return [...n.messages.flatMap((m) => [question(m.q), el('div', { className: 'a' }, renderMarkdown(m.a))]), del];
}

const wording = (block) => { const h = holder(block); return ((h?.querySelector('.dst') || h)?.textContent || '').trim(); };

// noteItem is a line in a list of conversations, it opens the conversation.
function noteItem(n) {
  const go = el('button', { className: 'link clamp', textContent: n.quote || wording(n.block) || t('panel.fragment') });
  go.onclick = () => { choose(n.block, n.quote || ''); holder(n.block)?.scrollIntoView({ block: 'center' }); };
  return el('div', { className: 'item' }, go, el('small', { textContent: n.messages.map((m) => m.q).join(' · ') }));
}

// One panel on the right with two tabs: Google's answer about a term, and questions to the model.
// Both are about the same place in the text. The panel stays closed for other articles too, until
// the user asks for an explanation. In a narrow window it lies over the text.
const narrow = matchMedia('(max-width: 900px)');
let open = false;
let tab = 'model';
let google = null; // what Google is explaining: {term, quote}, quote is how it is written in the text
const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* not remembered, no harm done */ } };
const recall = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const remember = (folded) => keep('panel', folded ? 'folded' : '');
const wasFolded = () => recall('panel') === 'folded';

function showPanel(on) {
  if (on !== open) steady(() => { open = on; document.querySelector('.cols').classList.toggle('with-panel', on); $('panel').hidden = !on; });
  $('notes').textContent = t('panel.title') + (art.notes.length ? ' · ' + art.notes.length : '');
  $('notes').setAttribute('aria-expanded', open);
  $('notes').hidden = !art.notes.length && !google && !open; // nothing has been asked yet, so there is nothing to open
  place();
}

function closePanel() {
  remember(true);
  if (!asking) { sel = null; marks(); }
  showPanel(false);
}

$('panel').hidden = true;
$('notes').onclick = () => { if (open) { closePanel(); return; } remember(false); panel(); showPanel(true); };
narrow.onchange = () => { if (art && narrow.matches) showPanel(false); };

// Google's page is a separate view that the program puts over the empty place in the panel,
// so it has to know where that place is. Only the latest position matters.
let placed = '', placing = false;
async function place() {
  const slot = $('slot');
  const r = open && slot && !document.querySelector('dialog[open]') ? slot.getBoundingClientRect() : null;
  const now = JSON.stringify({ article: id, rect: r && { x: r.x, y: r.y, width: r.width, height: r.height }, scale: devicePixelRatio });
  if (now === placed) return;
  placed = now;
  if (placing) return;
  placing = true;
  for (let sent = ''; sent !== placed;) { sent = placed; await api('PUT', '/api/side/place', JSON.parse(sent)).catch(() => {}); }
  placing = false;
}
const watch = new ResizeObserver(place);
addEventListener('resize', place);
document.addEventListener('toggle', place, true); // our dialogs must not be under Google's page

async function askGoogle(term, block, quote) {
  try { await api('POST', '/api/side', { term }); } catch (e) { showError(e.message); return; }
  google = { term, quote };
  if (!asking) { sel = { block, quote }; marks(); }
  tab = 'google';
  remember(false);
  panel();
  showPanel(true);
}
// Google's page was closed or taken by another article.
document.addEventListener('side', () => { google = null; if (tab === 'google') { tab = 'model'; if (art) { panel(); showPanel(false); } } });

const isShort = (at) => !!at?.quote && at.quote.length <= 80 && art.blocks[at.block].kind !== 'code';

function switchTo(name) {
  if (name === 'google' && isShort(sel) && google?.quote !== sel.quote) { askGoogle(sel.quote, sel.block, sel.quote); return; }
  tab = name;
  panel();
}

function panelHead() {
  const one = (name, text) => {
    const b = el('button', { type: 'button', role: 'tab', textContent: text });
    b.setAttribute('aria-selected', tab === name);
    b.onclick = () => switchTo(name);
    return b;
  };
  const close = el('button', { className: 'quiet', title: t('common.close'), ariaLabel: t('common.close') }, icon('m4 4 8 8m0-8-8 8'));
  close.onclick = () => { closePanel(); $('notes').focus(); };
  const tabs = el('div', { className: 'tabs', role: 'tablist' }, one('google', 'Google'), one('model', t('panel.model') + (art.notes.length ? ' · ' + art.notes.length : '')));
  return el('div', { className: 'head' }, tabs, close);
}

function googlePanel() {
  if (!google) return [el('div', { className: 'body' }, el('p', { className: 'hint', textContent: t('panel.hintGoogle') }))];
  const note = el('small', { role: 'status' });
  const save = el('button', { textContent: t('side.keep'), title: t('side.keepHint') });
  save.onclick = async () => {
    note.className = '';
    try { await api('POST', '/api/side/keep'); note.textContent = t('side.kept'); } catch (e) { note.className = 'error'; note.textContent = e.message; }
  };
  const out = el('button', { textContent: t('side.tab') });
  out.onclick = () => api('POST', '/api/side/tab').catch((e) => showError(e.message));
  return [el('div', { className: 'about' }, el('strong', { textContent: google.term, title: google.term }), save, out, note), el('div', { id: 'slot' })];
}

function panel() {
  const parts = tab === 'google' ? googlePanel() : modelPanel();
  $('panel').replaceChildren(grip, panelHead(), ...parts);
  watch.disconnect();
  if ($('slot')) watch.observe($('slot'));
  showPanel(open);
}

// Questions to the model: the place in the text with one conversation about it, and a question
// box that is always at the bottom. Without a chosen place it is a list of conversations.
let live = null; // the question being answered now
function modelPanel() {
  const body = el('div', { className: 'body' });
  if (!sel) {
    body.append(...(art.notes.length ? art.notes.map(noteItem) : [el('p', { className: 'hint', textContent: t('panel.hintModel') })]));
    return [body];
  }
  const { block, quote } = sel, b = art.blocks[block], code = b.kind === 'code', short = isShort(sel);
  if (art.notes.length) {
    const back = el('button', { className: 'quiet back', textContent: '‹ ' + t('panel.all'), disabled: asking });
    back.onclick = () => { sel = null; marks(); panel(); };
    body.append(back);
  }

  // The place in the text: a few lines, the rest on a click. The original is folded.
  const place = el('blockquote', { className: 'clamp', textContent: quote || wording(block) });
  place.onclick = () => { if (getSelection().isCollapsed) place.classList.toggle('clamp'); };
  body.append(place);
  if (!code) {
    const again = el('button', { className: 'quiet', textContent: t('panel.retranslate'), disabled: art.running });
    again.onclick = () => translate([block]);
    const orig = el('details', { className: 'orig', open: recall('original') === 'open' }, el('summary', { textContent: t('panel.original') }), el('div', {}, renderInline(b.src, b.links)), again);
    orig.ontoggle = () => keep('original', orig.open ? 'open' : '');
    body.append(orig);
  }
  if (short) body.append(ruleForm(block, quote));
  const here = art.notes.filter((n) => n.block === block);
  for (const n of here) if ((n.quote || '') === quote) body.append(...thread(n));
  if (live) body.append(live);
  if (!quote) body.append(...here.filter((n) => n.quote).map(noteItem));

  const quick = el('div', { className: 'row' });
  if (short && settings.explain !== 'google') {
    const inside = el('button', { textContent: t('panel.inText') });
    inside.onclick = () => openTerm(quote, holder(block));
    quick.append(inside);
  }
  for (const v of code ? ['code', 'codeRisks'] : ['simple', 'why', 'example']) {
    const btn = el('button', { textContent: t(`quick.${v}`), disabled: asking });
    btn.onclick = () => ask(t(`quick.${v}.q`));
    quick.append(btn);
  }
  const box = el('textarea', { rows: 2, placeholder: t('panel.question'), ariaLabel: t('panel.question') });
  const send = el('button', { className: 'primary', textContent: t('panel.ask'), disabled: asking });
  send.onclick = () => ask(box.value);
  box.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(box.value); } };
  return [body, el('div', { className: 'foot' }, quick, el('div', { className: 'send' }, box, send))];
}

// The edge of the panel can be dragged. A double click restores the usual width.
const grip = el('div', { className: 'grip', tabIndex: 0, role: 'separator', title: t('panel.resize'), ariaLabel: t('panel.resize') });
const setWidth = (px) => { if (px) document.documentElement.style.setProperty('--panel', px + 'px'); else document.documentElement.style.removeProperty('--panel'); };
function resize(px) {
  const v = px && Math.round(Math.max(Math.min(px, innerWidth - (narrow.matches ? 48 : 320)), 300));
  setWidth(v);
  keep('panelWidth', v || '');
  place();
}
setWidth(+recall('panelWidth'));
const panelSize = () => $('panel').getBoundingClientRect().width;
grip.onpointerdown = (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  const size = panelSize(), from = e.clientX;
  grip.onpointermove = (m) => steady(() => resize(size + from - m.clientX));
};
grip.onlostpointercapture = () => { grip.onpointermove = null; };
grip.ondblclick = () => steady(() => resize(null));
grip.onkeydown = (e) => {
  const by = { ArrowLeft: 20, ArrowRight: -20 }[e.key];
  if (by) { e.preventDefault(); steady(() => resize(panelSize() + by)); }
};

// ruleForm remembers how to write the selected term and fixes it in the article.
function ruleForm(block, quote) {
  const start = el('button', { textContent: t('rule.button') });
  const box = el('section', { className: 'note' }, start);
  start.onclick = async () => {
    const term = el('input', { spellcheck: false });
    const as = el('input', { spellcheck: false, placeholder: t('rule.asEmpty') });
    const note = el('small', { role: 'status' });
    const save = el('button', { className: 'primary', textContent: t('rule.save') });
    box.replaceChildren(el('strong', { textContent: t('rule.title') }), field(t('rule.original'), '', term), field(t('rule.as'), '', as), el('div', { className: 'row' }, save, note));
    save.onclick = async () => {
      save.disabled = true;
      note.className = '';
      try {
        const { saved, fixing } = await api('PUT', '/api/terms/' + art.lang, { term: term.value, as: as.value, article: art.id });
        base[termKey(saved.term)] = saved;
        shown.length = 0; // redraw the paragraphs with the new rule
        await load();
        box.replaceChildren(el('p', { textContent: t('rule.saved', { term: saved.term }) + (fixing ? ' ' + t('rule.fixing', { n: fixing }) : '') }));
      } catch (e) { note.className = 'error'; note.textContent = e.message; save.disabled = false; }
    };
    const words = plain(art.blocks[block].src).toLowerCase();
    if (words.includes(quote.toLowerCase())) { term.value = quote; term.focus(); return; }
    // The selected word is already translated, but the original one has to be remembered.
    note.textContent = t('rule.searching');
    try {
      const found = (await api('POST', path + '/original', { block, quote })).term;
      if (!term.value) term.value = found;
      note.textContent = found ? '' : t('rule.notFound');
    } catch (e) { note.className = 'error'; note.textContent = e.message; }
  };
  return box;
}

const plain = (html) => new DOMParser().parseFromString(html, 'text/html').body.textContent;

function choose(block, quote) {
  if (asking) return; // an answer is still being written, do not lose it
  // A click on a paragraph with a single conversation opens that conversation.
  const here = art.notes.filter((n) => n.block === block);
  if (!quote && here.length === 1) quote = here[0].quote || '';
  sel = { block, quote };
  tab = 'model';
  remember(false);
  marks();
  panel();
  showPanel(true);
}

async function ask(text) {
  const asked = text.trim();
  if (!asked || asking) return;
  asking = true;
  showError('');
  const at = sel;
  // Continue the last conversation about the same place.
  const same = art.notes.filter((n) => n.block === at.block && (n.quote || '') === at.quote).pop();
  live = el('section', { id: 'live' });
  const answer = el('div', { className: 'a waiting', textContent: t('panel.thinking') });
  live.replaceChildren(question(asked), answer);
  panel();
  live.style.minHeight = $('panel').querySelector('.body').clientHeight - 40 + 'px'; // room for the answer below the question
  live.scrollIntoView({ block: 'start' });
  let got = '', note = null, error = '';
  try {
    await stream(path + '/ask', { note: same?.id || '', block: at.block, quote: at.quote, question: asked }, (ev) => {
      if (ev.text) got += ev.text;
      if (ev.error) error = ev.error;
      if (ev.note) note = ev.note;
      if (got) { answer.classList.remove('waiting'); answer.replaceChildren(renderMarkdown(got)); }
    });
    if (!note && !error) error = t('panel.broken');
  } catch (e) { error = e.message; }
  asking = false;
  live = null;
  const top = $('panel').querySelector('.body')?.scrollTop || 0;
  if (note) {
    const i = art.notes.findIndex((n) => n.id === note.id);
    if (i >= 0) art.notes[i] = note; else art.notes.push(note);
    marks();
    panel();
    if (tab === 'model') $('panel').querySelector('.body').scrollTop = top;
  } else {
    panel();
    const box = $('panel').querySelector('textarea');
    if (box) box.value = asked;
    showError(error);
  }
}

// A selection may end outside the text but has to start in it. Otherwise pressing a button
// on the right would count as a new selection and wipe what it has shown.
let pressedInText = false;
document.addEventListener('mousedown', (e) => { pressedInText = $('text').contains(e.target); });
document.addEventListener('mouseup', (e) => {
  if (e.button !== 0 || !pressedInText) return;
  // The browser clears the old selection after mouseup, so wait.
  setTimeout(() => {
    const s = getSelection();
    const quote = s.toString().trim();
    if (!quote && e.target.closest?.('a, .term')) return;
    const from = quote ? s.getRangeAt(0).startContainer : e.target;
    const h = (from.nodeType === Node.TEXT_NODE ? from.parentElement : from).closest?.('[data-b]');
    // A plain click does not open the panel if nothing has been asked about this paragraph.
    // Over the text the panel closes on a click beside it.
    if (!quote && open && narrow.matches) { closePanel(); return; }
    if (h && (quote || open || h.classList.contains('noted'))) choose(+h.dataset.b, quote.slice(0, 4000));
  });
});
$('text').addEventListener('click', (e) => {
  const t = e.target.closest('.term');
  if (t && getSelection().isCollapsed) openTerm(t.dataset.term, t);
});
$('text').addEventListener('keydown', (e) => {
  if (!e.target.classList.contains('term') || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  openTerm(e.target.dataset.term, e.target);
});
function closeMenu() { if (!choosing) return; choosing = false; $('target').value = art.lang; status(); }
$('way').onclick = () => { if (choosing) closeMenu(); else document.dispatchEvent(new CustomEvent('choose')); };
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#start, #way')) closeMenu(); });
addEventListener('blur', closeMenu);
$('start').onkeydown = (e) => { if (e.key === 'Escape') { closeMenu(); $('way').focus(); } };
$('start').onsubmit = (e) => {
  e.preventDefault();
  if (canContinue()) { choosing = false; translate([]); } else translateAll();
};
$('again').onclick = () => translateAll();

// "Translate" was pressed on a page, so the translation starts right after the article opens.
// It waits for a second press if the text is very long or already in this language.
const TOO_LONG = 12_000; // words
function startAtOnce() {
  const asked = new URLSearchParams(location.search).has('start');
  if (!asked) return;
  history.replaceState(null, '', 'read.html?id=' + encodeURIComponent(id)); // a reload must not start it again
  if (!started() && countWords() <= TOO_LONG && source() !== $('target').value) translateAll();
}
async function translateAll(lang = $('target').value) {
  showError('');
  if (translated(lang)) {
    const last = spentOn(lang === art.lang ? art.tokens : art.other[lang].tokens);
    if (!await yesNo(t('read.confirmAgain', { lang: languageName(lang) }), t('read.confirmWhy') + (last ? ' ' + t('read.lastTime', { n: number(last) }) : ''))) return;
  }
  const button = $('start').querySelector('.primary');
  button.disabled = true;
  try {
    await api('PUT', '/api/settings', { target: lang });
    await api('POST', path + '/translate', { all: true, lang });
    choosing = false;
    await redraw();
  } catch (err) { showError(err.message); }
  button.disabled = false;
}
document.addEventListener('target', (e) => { if (!$('start').hidden) $('target').value = e.detail; });
$('target').onchange = () => { startLabel(); api('PUT', '/api/settings', { target: $('target').value }).catch((e) => showError(e.message)); };
// The toolbar button, pressed on an open article, offers a choice of language.
document.addEventListener('lang', (e) => { if (e.detail === art?.id) redraw().then(() => { choosing = false; $('target').value = art.lang; status(); }).catch((x) => showError(x.message)); });
document.addEventListener('choose', () => { if (!art.running && started()) choosing = true; status(); $('target').focus(); });

// exportArticle puts the article into one file: translation, explanations and answers.
function exportArticle() {
  const box = $('text').cloneNode(true);
  const both = document.body.classList.contains('both');
  for (const x of box.querySelectorAll('.termbox, .error, .skipnote')) x.remove();
  if (document.body.classList.contains('orig-only')) for (const x of box.querySelectorAll('.src:not(.only)')) { x.nextElementSibling?.remove(); x.className = 'src only'; }
  if (!both) for (const x of box.querySelectorAll('.src:not(.only)')) x.remove();
  for (const x of box.querySelectorAll('.src:not(.only)')) x.className = 'orig';
  for (const x of box.querySelectorAll('.term')) { const e = document.createElement('i'); e.append(...x.childNodes); if (x.matches('.first:not(.told)')) x.after(` (${x.dataset.orig})`); x.replaceWith(e); }
  for (const x of box.querySelectorAll('[data-b]')) { x.removeAttribute('data-b'); x.removeAttribute('class'); }
  const flat = (md) => { const d = el('div'); d.append(renderMarkdown(md)); for (const x of d.querySelectorAll('.term')) x.replaceWith(...x.childNodes); return d.innerHTML; };
  const terms = Object.entries(art.terms).map(([key, x]) => `<h3>${esc(base[key]?.term || key)}</h3>${flat(x.text)}${x.here ? flat(x.here) : ''}${(x.links || []).filter((l) => webURL(l.url)).map((l) => `<p><a href="${esc(webURL(l.url))}">${esc(l.title)}</a></p>`).join('')}`);
  const notes = art.notes.map((n) => `${n.quote ? `<blockquote>${esc(n.quote)}</blockquote>` : ''}${n.messages.map((m) => `<h3>${esc(m.q)}</h3>${flat(m.a)}`).join('')}`);
  const extra = terms.length || notes.length ? `<hr><h2>${esc(t('panel.title'))}</h2>${terms.join('')}${notes.join('')}` : '';
  const url = webURL(art.url);
  return `<!DOCTYPE html>
<html lang="${esc(started() ? art.lang : '')}" dir="${$('text').dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(document.title)}</title>
<style>:root{color-scheme:light dark}body{max-width:760px;margin:40px auto;padding:0 20px;font:18px/1.6 Cambria,Charter,Georgia,serif}img{max-width:100%;height:auto}pre{overflow-x:auto;padding:12px;background:#8882;border-radius:6px}code{font:.88em Consolas,monospace}table{border-collapse:collapse}td,th{border:1px solid #8886;padding:6px 10px;text-align:left}i{font-style:normal;border-bottom:2px dotted}.orig{display:block;opacity:.7;font-size:.85em}blockquote{margin:1em 0;padding-left:16px;border-left:3px solid #8886}</style></head>
<body>${url ? `<p><a href="${esc(url)}">${esc(url)}</a></p>` : ''}${box.innerHTML}${extra}</body></html>`;
}
document.addEventListener('settings-saved', async () => { try { const now = await api('GET', '/api/settings'); if (sizing) now.size = settings.size; settings = now; steady(() => showSize(settings.size)); setView(settings.view); showInfo(); steady(paintTerms); } catch { /* the old label stays */ } });
// What to show: translation, original or both. The paragraph being read stays in place.
// The size of the text in the article. It is saved a moment after the last press.
const SIZES = [14, 16, 18, 20, 22, 24, 28, 32];
let sizing = 0;
function showSize(size) {
  document.documentElement.style.setProperty('--size', size + 'px');
  $('smaller').disabled = size <= SIZES[0];
  $('larger').disabled = size >= SIZES.at(-1);
}
function resizeText(step) {
  const size = SIZES[SIZES.indexOf(settings.size) + step];
  if (!size) return;
  settings.size = size;
  unlink();
  steady(() => showSize(size));
  clearTimeout(sizing);
  sizing = setTimeout(() => { sizing = 0; api('PUT', '/api/settings', { size }).catch((e) => showError(e.message)); }, 400);
}
$('smaller').onclick = () => resizeText(-1);
$('larger').onclick = () => resizeText(1);

function setView(view) {
  steady(() => {
    document.body.classList.toggle('both', view === 'both');
    document.body.classList.toggle('orig-only', view === 'original');
  });
  for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.view === view);
  besideButton();
  unlink();
  linkTerms();
}

// The originals of terms in brackets make sense only in the translation: side by side they are in view.
function besideButton() {
  const { classList } = document.body;
  $('beside').hidden = $('views').hidden || classList.contains('both') || classList.contains('orig-only');
  $('beside').setAttribute('aria-pressed', settings.beside);
  classList.toggle('beside', settings.beside);
}
$('beside').onclick = () => {
  settings.beside = !settings.beside;
  steady(besideButton);
  api('PUT', '/api/settings', { beside: settings.beside }).catch((e) => showError(e.message));
};

function steady(change) {
  const box = $('text'), edge = box.getBoundingClientRect().top;
  const at = [...box.querySelectorAll('[data-b]')].find((h) => h.getBoundingClientRect().bottom > edge + 4);
  const before = at?.getBoundingClientRect().top;
  change();
  if (at) box.scrollTop += at.getBoundingClientRect().top - before;
}

// ---- links in the side-by-side view: point at a sentence and its pair lights up.
// Highlighting uses CSS.highlights, the text itself does not change.
const pairs = new WeakMap(); // translation span → its pairs
const textNodes = (root) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), out = []; while (w.nextNode()) out.push(w.currentNode); return out; };

function rangeOf(root, from, to) {
  const r = new Range();
  let at = 0, begun = false;
  for (const n of textNodes(root)) {
    if (!begun && from < at + n.length) { r.setStart(n, from - at); begun = true; }
    if (begun && to <= at + n.length) { r.setEnd(n, to - at); break; }
    at += n.length;
  }
  return r;
}

function pairsOf(dst, src) {
  if (!pairs.has(dst)) {
    const d = dst.textContent, s = src.textContent, ds = sentences(d, art.lang), ss = sentences(s, source());
    pairs.set(dst, pairUp(d, ds, s, ss).filter(([i, i2, j, j2]) => i2 > i && j2 > j).map(([i, i2, j, j2]) => ({ dst: [ds[i][0], ds[i2 - 1][1]], src: [ss[j][0], ss[j2 - 1][1]] })));
  }
  return pairs.get(dst);
}

const ribbon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
ribbon.id = 'ribbon';
ribbon.append(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
document.body.append(ribbon);

let linked = null;
function unlink() { linked = null; CSS.highlights.delete('pair'); ribbon.style.display = 'none'; }

function link(e) {
  const side = document.body.classList.contains('both') && !e.buttons && e.target.closest?.('.dst, .src:not(.only)');
  const h = side && side.closest('[data-b]'), dst = h && h.querySelector(':scope > .dst'), src = h && h.querySelector(':scope > .src');
  const caret = dst && src && document.caretPositionFromPoint(e.clientX, e.clientY);
  if (!caret || !side.contains(caret.offsetNode)) return unlink();
  let at = caret.offset;
  for (const n of textNodes(side)) { if (n === caret.offsetNode) break; at += n.length; }
  const list = pairsOf(dst, src), key = side === dst ? 'dst' : 'src';
  const p = list.find((x) => at <= x[key][1]) || list.at(-1);
  if (!p) return unlink();
  if (p === linked) return;
  linked = p;
  const a = rangeOf(dst, ...p.dst), b = rangeOf(src, ...p.src);
  CSS.highlights.set('pair', new Highlight(a, b));
  drawRibbon(dst, a, src, b);
}

// The ribbon between the columns, from a sentence to its pair.
function drawRibbon(dst, a, src, b) {
  let l = [dst.getBoundingClientRect(), a.getBoundingClientRect()], r = [src.getBoundingClientRect(), b.getBoundingClientRect()];
  if (l[0].left > r[0].left) [l, r] = [r, l];
  const gap = r[0].left - l[0].right;
  ribbon.style.display = gap > 8 ? 'block' : 'none'; // in a single column there is nothing to connect
  if (gap <= 8) return;
  const box = $('text').getBoundingClientRect(), y = (v) => v - box.top, m = gap / 2;
  Object.assign(ribbon.style, { left: l[0].right + 'px', top: box.top + 'px', width: gap + 'px', height: box.height + 'px' });
  ribbon.firstChild.setAttribute('d', `M0 ${y(l[1].top)}C${m} ${y(l[1].top)} ${m} ${y(r[1].top)} ${gap} ${y(r[1].top)}V${y(r[1].bottom)}C${m} ${y(r[1].bottom)} ${m} ${y(l[1].bottom)} 0 ${y(l[1].bottom)}Z`);
}

$('text').addEventListener('mousemove', link);
$('text').addEventListener('mouseleave', unlink);
$('text').addEventListener('scroll', unlink);
addEventListener('resize', unlink);

// The original of a translated term above the word, on hover or keyboard focus.
const tip = el('div', { id: 'tip', hidden: true, role: 'tooltip' });
document.body.append(tip);
function showTip(e) {
  const x = e.target.closest?.('.term.foreign');
  tip.hidden = !x || getComputedStyle(x, '::after').content.includes('(');
  if (tip.hidden) return;
  tip.textContent = x.dataset.orig;
  tip.lang = 'en';
  const r = x.getClientRects()[0], w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  tip.style.top = (r.top > h + 50 ? r.top - h - 6 : r.bottom + 6) + 'px';
}
for (const name of ['mouseover', 'focusin']) $('text').addEventListener(name, showTip);
for (const name of ['mouseleave', 'focusout', 'scroll']) $('text').addEventListener(name, () => { tip.hidden = true; });

// linkTerms colours in the original the same terms that are marked in the translation.
function linkTerms() {
  CSS.highlights.delete('word');
  if (!document.body.classList.contains('both')) return;
  const all = new Highlight();
  for (const src of $('text').querySelectorAll('.src:not(.only)')) {
    const text = src.textContent;
    for (const term of new Set([...src.nextElementSibling.querySelectorAll('.term')].map((x) => x.dataset.term))) {
      const word = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${word}(?:s|es)?(?![\\p{L}\\p{N}])`, 'giu'))) all.add(rangeOf(src, m.index, m.index + m[0].length));
    }
  }
  CSS.highlights.set('word', all);
}
for (const b of $('views').children) b.onclick = () => { setView(b.dataset.view); api('PUT', '/api/settings', { view: b.dataset.view }).catch((e) => showError(e.message)); };
// An explanation was added to the dictionary: update it and the underlining in the text.
document.addEventListener('terms', async () => {
  try { [art, base] = await Promise.all([api('GET', path), api('GET', '/api/terms/' + art.lang)]); paintTerms(); } catch (e) { showError(e.message); }
});
$('site').onclick = (e) => api('POST', '/api/tabs/open', { url: art.url, background: e.ctrlKey || e.metaKey }).catch((x) => showError(x.message));
$('run').onclick = async () => {
  if (!art.running) return translate([]);
  try { await api('POST', path + '/stop'); } catch (e) { showError(e.message); }
};
load().catch((e) => showError(e.message));
