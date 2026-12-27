'use strict';
// Points beside the text and the card with an answer. Point at a paragraph or a term and the
// points show what can be asked about it: a filled one already has an answer, an empty one
// sends a request to the model. The answer opens in a card as wide as the whole text.
let art = null; // the open article. It is declared here because the pointer may move before read.js is ready
let at = null; // what the points are about: {block, quote, image, word, range, y, parent, menu}.
// image is the number of a picture, block is then the paragraph next to it; menu: the right-click menu is open
let kind = ''; // which point is open in the card
let held = false; // the card was opened or touched on purpose, so it does not follow the pointer
let trail = []; // where to go back from a term opened inside the card
const jobs = new Map(); // answers being written now: they are finished even if the card is closed
const drafts = new Map(); // questions typed but not sent

const dots = el('div', { id: 'dots', hidden: true, role: 'group' });
const card = el('section', { id: 'card', hidden: true, tabIndex: -1, role: 'dialog' });

const QUESTIONS = { explain: 'simple', example: 'example', code: 'code', codeRisks: 'codeRisks', picture: 'picture' };
const NAMES = { explain: 'card.explain', example: 'quick.example', code: 'quick.code', codeRisks: 'quick.codeRisks', picture: 'quick.picture', ask: 'card.ask', google: 'card.google', rule: 'card.rule', redo: 'read.again' };
const FROM_GOOGLE = 340; // the least height at which Google's page is readable
// A word and a paragraph can both have an explanation, so the point says which one it opens.
const nameOf = (p, k) => t(k !== 'explain' ? NAMES[k] : isTerm(p, k) ? 'card.explainWord' : p.quote ? 'card.explain' : 'card.explainParagraph');
const HINTS = { ask: 'card.askHint', google: 'card.googleHint', rule: 'rule.title', redo: 'card.costs' };
const isShort = (p) => !!p?.quote && p.quote.length <= 80 && art.blocks[p.block].kind !== 'code';
const isTerm = (p, k) => k === 'explain' && isShort(p); // goes to the dictionary, the rest are conversations
const questionOf = (k) => t(`quick.${QUESTIONS[k]}.q`);
const jobKey = (p, k) => [p.block, p.quote, p.image, k].join('|');
const isPicture = (p) => p.image !== undefined;
const isAbout = (n, p) => n.block === p.block && (n.quote || '') === p.quote && n.image === p.image;
const wholeOf = (p) => t(isPicture(p) ? 'card.picture' : art.blocks[p.block].kind === 'code' ? 'card.code' : 'card.whole');
const aboutOf = (p) => p.quote || t(isPicture(p) ? 'card.aboutPicture' : 'card.paragraph');

// Pictures of the article in the order of the text. Icons and spacers are not worth asking about.
const pictures = () => [...$('text').querySelectorAll('img')];
const isWorth = (x) => x.offsetWidth >= 90 && x.offsetHeight >= 60;
const placeOf = (p) => (isPicture(p) ? pictures()[p.image] : holder(p.block));
function pictureAt(img) {
  // The paragraph next to it gives the model the context: the caption, or the text before the picture.
  const own = img.closest('figure')?.querySelector('[data-b]');
  const before = [...$('text').querySelectorAll('[data-b]')].findLast((h) => h.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING);
  return { block: +((own || before)?.dataset.b ?? 0), quote: '', image: pictures().indexOf(img) };
}

function pointsOf(p) {
  if (isPicture(p)) return ['picture', 'ask'];
  if (art.blocks[p.block].kind === 'code') return ['code', 'codeRisks', 'ask'];
  return ['explain', 'example', 'ask', ...(isShort(p) ? ['google', 'rule'] : !p.quote && started() && !isBrief() ? ['redo'] : [])];
}

// Everything already said about a place, for one point.
const talk = (p) => art.notes.filter((n) => isAbout(n, p)).flatMap((n) => n.messages.map((m) => ({ ...m, note: n.id })));
function answersOf(p, k) {
  if (QUESTIONS[k]) { const m = !isTerm(p, k) && talk(p).findLast((x) => x.q === questionOf(k)); return m ? [m] : []; }
  if (k !== 'ask') return [];
  const quick = new Set(pointsOf(p).filter((x) => QUESTIONS[x] && !isTerm(p, x)).map(questionOf));
  return talk(p).filter((m) => !quick.has(m.q));
}
const isReady = (p, k) => (isTerm(p, k) ? !!explained(termKey(p.quote)) : answersOf(p, k).length > 0);

// ---- drawing
function drawDots() {
  const focused = [...dots.children].indexOf(document.activeElement);
  dots.setAttribute('aria-label', aboutOf(at));
  const name = el('strong', { className: at.quote ? 'word' : '', textContent: at.quote ? wordOf(at) : wholeOf(at) });
  dots.replaceChildren(name, ...pointsOf(at).map((k) => {
    const ready = isReady(at, k), busy = jobs.get(jobKey(at, k));
    const b = el('button', { type: 'button', className: [k, ready && 'ready', busy && !busy.error && 'busy'].filter(Boolean).join(' '), title: t(HINTS[k] || (ready ? 'card.ready' : 'card.costs')) }, el('i'), nameOf(at, k));
    b.setAttribute('aria-pressed', kind === k);
    b.disabled = k === 'redo' && art.running;
    b.onclick = () => pick(k);
    return b;
  }));
  dots.children[focused]?.focus();
}

function draw() {
  dots.hidden = !at || !!at.menu;
  card.hidden = !at || !kind;
  for (const x of $('text').querySelectorAll('[aria-expanded="true"]')) x.setAttribute('aria-expanded', 'false');
  marks();
  // The selected passage has just become a note: from now on it is a mark in the text.
  if (at?.quote && !at.word?.isConnected) { const word = noteWord(at); if (word) Object.assign(at, { word, range: null }); }
  showAim();
  if (kind !== 'google') closeGoogle();
  if (!at) { card.replaceChildren(); return; }
  drawDots();
  if (kind) {
    // Google's page is a separate view that cannot scroll with the text, so its card stays still.
    const home = kind === 'google' ? document.querySelector('.cols') : $('text');
    if (card.parentElement !== home) home.append(card);
    card.classList.toggle('google', kind === 'google');
    card.classList.toggle('whole', !at.quote);
    card.setAttribute('aria-label', aboutOf(at));
    card.replaceChildren(...cardParts());
    at.word?.setAttribute('aria-expanded', 'true');
    paintTerms();
  }
  arrange();
}

const quiet = (text, onclick) => el('button', { type: 'button', className: 'quiet', textContent: text, onclick });

function cardParts() {
  const p = at, k = kind, job = jobs.get(jobKey(p, k));
  const head = el('div', { className: 'head' });
  if (trail.length) head.append(quiet('‹ ' + aboutOf(trail.at(-1).at), () => { ({ at, kind } = trail.pop()); draw(); }));
  head.append(el('strong', { className: 'clamp', textContent: titleOf(p) }), quiet(t('common.close'), () => { const { word } = at; release(); word?.focus(); }));
  if (k === 'google') return googleParts(head);
  if (k === 'rule') return [head, ruleForm(p.block, p.quote)];

  const body = el('div', { className: 'body' }), row = el('div', { className: 'row' });
  if (isTerm(p, k)) {
    const x = explained(termKey(p.quote));
    if (job) body.append(viewOf(job));
    else if (x) body.append(termView(x));
    if (!job || job.error) row.append(quiet(t(x?.shared ? 'term.forArticle' : 'term.again'), () => run(k)));
    return [head, body, row];
  }
  const said = answersOf(p, k);
  for (const m of said) body.append(...(k === 'ask' ? [question(m.q)] : []), el('div', { className: 'a' }, renderMarkdown(m.a)));
  if (job) body.append(...(k === 'ask' ? [question(job.q)] : []), viewOf(job));
  if (job?.error && k !== 'ask') row.append(quiet(t('term.again'), () => run(k)));
  if (said.length && !job) {
    row.append(quiet(t('common.delete'), async () => {
      if (!confirm(t('panel.confirmDelete'))) return;
      try { art.notes = await api('POST', path + '/forget', { block: p.block, quote: p.quote, image: p.image, questions: said.map((m) => m.q) }); if (k !== 'ask') kind = ''; draw(); } catch (e) { showError(e.message); }
    }));
  }
  if (k !== 'ask') return [head, body, row];
  const key = jobKey(p, k), writing = !!job && !job.error;
  const box = el('textarea', { rows: 1, placeholder: t('panel.question'), ariaLabel: t('panel.question'), value: drafts.get(key) || '' });
  const send = el('button', { type: 'button', className: 'primary', textContent: t('panel.ask'), disabled: writing });
  const go = () => { const q = box.value.trim(); if (q && !send.disabled) { drafts.delete(key); run('ask', q); } };
  box.oninput = () => drafts.set(key, box.value);
  box.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } };
  send.onclick = go;
  return [head, body, el('div', { className: 'send' }, box, send), row];
}

const question = (text) => el('p', { className: 'q', textContent: text });

function termView(x, searching = false) {
  const links = (x.links || []).filter((l) => webURL(l.url)).map((l) => el('li', {}, el('a', { href: l.url, target: '_blank', rel: 'noreferrer', textContent: l.title }), el('small', { textContent: ' ' + new URL(l.url).hostname })));
  if (searching && settings.links) links.push(el('li', { className: 'hint waiting', textContent: t('term.searching') }));
  const here = x.here ? el('p', { className: 'here' }, el('strong', { textContent: t('term.here') + ' ' }), ...renderMarkdown(x.here.replace(/\s*\n\s*/g, ' ')).firstChild.childNodes) : '';
  return el('div', { className: 'a' }, renderMarkdown(x.text), here, el('ul', { className: 'links' }, ...links));
}

// viewOf shows an answer that is still being written. It is updated in place.
function viewOf(job) {
  job.view ||= el('div');
  paintJob(job);
  return job.view;
}
function paintJob(job) {
  if (!job.view) return;
  const cut = (s) => s.replace(/<[^>]*$/, ''); // the last tag may be incomplete
  job.view.replaceChildren(job.error ? el('p', { className: 'error', textContent: job.error })
    : !job.text ? el('p', { className: 'waiting', textContent: t(job.term ? 'term.writing' : 'panel.thinking') })
      : job.term ? termView({ text: cut(job.text), here: cut(job.here) }, true) : el('div', { className: 'a' }, renderMarkdown(job.text)));
}

// ---- asking
async function run(k, asked) {
  const p = at, key = jobKey(p, k), term = isTerm(p, k);
  if (jobs.get(key) && !jobs.get(key).error) return;
  const job = { term, q: asked || (term ? '' : questionOf(k)), text: '', here: '', error: '' };
  jobs.set(key, job);
  const shown = () => at && kind && jobKey(at, kind) === key;
  draw();
  try {
    let done = null;
    const last = art.notes.findLast((n) => isAbout(n, p));
    const picture = isPicture(p) ? await pictureData(pictures()[p.image]) : undefined;
    await stream(path + (term ? '/term' : '/ask'), term ? { term: p.quote, block: p.block, parent: p.parent || '' } : { note: last?.id || '', block: p.block, quote: p.quote, image: p.image, picture, question: job.q }, (ev) => {
      if (ev.error) throw new Error(ev.error);
      if (ev.text) job.text += ev.text;
      if (ev.body) Object.assign(job, { text: ev.body, here: ev.here });
      done = ev.term || ev.note || done;
      if (shown() && !done) { paintJob(job); arrange(true); }
    });
    if (!done) throw new Error(t(term ? 'term.broken' : 'panel.broken'));
    if (term) {
      const id = termKey(p.quote);
      art.terms[id] = done;
      base[id] = { term: p.quote, as: '', ...base[id], text: done.text, links: done.links };
    } else {
      const i = art.notes.findIndex((n) => n.id === done.id);
      if (i >= 0) art.notes[i] = done; else art.notes.push(done);
    }
    jobs.delete(key);
  } catch (e) {
    job.error = e.message;
    if (k === 'ask' && !drafts.get(key)) drafts.set(key, job.q);
  }
  paintTerms();
  if (shown()) draw(); else { marks(); if (at) drawDots(); }
}

function pick(k) {
  if (k === 'redo') { translate([at.block]); return; }
  if (held && kind === k) { kind = ''; held = false; draw(); return; }
  if (kind !== k) card.side = '';
  if (isPicture(at)) { // a picture is often as tall as the window: leave room for the card below it
    const low = $('text').getBoundingClientRect().bottom - 300, end = placeOf(at).getBoundingClientRect().bottom;
    if (end > low) $('text').scrollTop += end - low;
  }
  kind = k;
  held = true;
  const job = jobs.get(jobKey(at, k));
  if (k === 'google') askGoogle(at.quote);
  if (QUESTIONS[k] && !isReady(at, k) && (!job || job.error)) run(k); else draw();
  if (k === 'ask') card.querySelector('textarea').focus({ preventScroll: true });
}

function aim(next, open = '') {
  at = next;
  trail = [];
  kind = open;
  held = false;
  card.side = '';
  draw();
}
function release() { clearTimeout(timer); aim(null); }

// openNote opens a saved conversation: the paragraph is marked on the left, and all of them are in the menu.
const kindOf = (p, n) => { const q = n.messages.at(-1)?.q; return pointsOf(p).find((k) => QUESTIONS[k] && !isTerm(p, k) && questionOf(k) === q) || 'ask'; };
// What to open at a word: its explanation, or the last talk about it.
function savedKind(p) {
  if (isReady(p, 'explain')) return 'explain';
  const n = art.notes.findLast((x) => isAbout(x, p));
  return n ? kindOf(p, n) : '';
}
function openNote(n) {
  if (n.image === undefined && isDropped(art.blocks[n.block])) setBrief(false); // the condensed text has no such paragraph
  const p = { block: n.block, quote: n.quote || '', image: n.image, word: noteWord({ ...n, quote: n.quote || '' }) };
  aim(p, kindOf(p, n));
  held = true;
}

// ---- the place of the points and the card. They lie inside the text and scroll with it.
function arrange(growing = false) {
  const h = at && placeOf(at);
  if (!h) return;
  const text = $('text'), box = text.getBoundingClientRect(), css = getComputedStyle(text);
  const pad = [parseFloat(css.paddingLeft), parseFloat(css.paddingRight)], view = [text.scrollTop, text.scrollTop + text.clientHeight];
  const X = (v) => v - box.left, Y = (v) => v - box.top + text.scrollTop;
  const r = h.getBoundingClientRect(), top = Y(r.top), bottom = Y(r.bottom);
  const spot = at.word?.isConnected && !card.contains(at.word) ? [...at.word.getClientRects()].at(-1) : at.range && !at.range.collapsed ? [...at.range.getClientRects()].at(-1) : null;
  const line = spot ? [Y(spot.top), Y(spot.bottom)] : [at.y ?? top, Math.min((at.y ?? top) + 24, bottom)];
  const two = columns(h);
  if (!growing) {
    dots.classList.toggle('flat', !two && pad[1] < SIDE);
    const tall = dots.offsetHeight; // measured after the class
    if (two || pad[1] >= SIDE) {
      const y = Math.max(top, Math.min(line[0] - 6, Math.max(top, bottom - tall)));
      dots.style.top = Math.max(view[0] + 4, Math.min(y, view[1] - tall - 8)) + 'px';
      dots.style.left = (two ? X(two[0]) + 14 : text.clientWidth - pad[1] + 14) + 'px';
    } else {
      dots.style.top = Math.min(spot ? line[1] + 3 : bottom + 3, view[1] - tall - 8) + 'px'; // a table cell or code: right under it
      dots.style.left = Math.max(pad[0], Math.min(spot ? X(spot.left) : pad[0], text.clientWidth - pad[1] - dots.offsetWidth)) + 'px';
    }
  }
  if (card.hidden) { place(); return; }
  const under = two || dots.classList.contains('flat') ? dots.offsetTop + dots.offsetHeight : 0; // the card must not cover the points
  if (kind === 'google') { arrangeGoogle({ top: top - view[0], bottom: Math.max(bottom, under) - view[0], line: line.map((v) => v - view[0]), under: under - view[0], pad }); return; }
  const below = Math.max(bottom, under) + 6, rooms = { below: view[1] - below - 10, above: top - view[0] - 10, line: view[1] - Math.max(line[1], under) - 16 };
  if (!card.side) {
    card.side = rooms.below >= 180 ? 'below' : rooms.above >= 240 ? 'above' : 'line';
    card.style.maxHeight = Math.max(180, Math.min(560, rooms[card.side])) + 'px'; // a longer answer scrolls inside
  }
  card.style.height = '';
  Object.assign(card.style, { left: pad[0] + 'px', width: text.clientWidth - pad[0] - pad[1] + 'px' });
  card.style.top = card.side === 'above' ? 'auto' : (card.side === 'below' ? below : Math.max(line[1], under) + 6) + 'px';
  card.style.bottom = card.side === 'above' ? text.clientHeight - top + 6 + 'px' : 'auto';
}
const SIDE = 150; // room for the points at the right edge of the text
// The empty space between the original and the translation when they stand side by side.
function columns(h) {
  if (!document.body.classList.contains('both')) return null;
  const [a, b] = ['src', 'dst'].map((c) => h.querySelector(':scope > .' + c)?.getBoundingClientRect()).sort((x, y) => (x?.left ?? 0) - (y?.left ?? 0));
  return a?.width && b?.width && b.left - a.right >= SIDE ? [a.right, b.left] : null;
}
const hasRoom = (h) => !!columns(h) || parseFloat(getComputedStyle($('text')).paddingRight) >= SIDE;
// The card with Google's page: under the paragraph, above it, or beside the line if the paragraph is long.
function arrangeGoogle({ top, bottom, line, under, pad }) {
  const all = $('text').clientHeight;
  if (!card.side) {
    const room = { below: [bottom + 6, all - 10], above: [10, top - 6], line: [Math.max(line[1], under) + 6, all - 10], over: [10, line[0] - 6] };
    const size = (k) => room[k][1] - room[k][0];
    card.side = ['below', 'above', 'line', 'over'].find((k) => size(k) >= FROM_GOOGLE) || (size('line') > size('over') ? 'line' : 'over');
    const [from, to] = room[card.side], height = Math.min(Math.max(to - from, 200), 620);
    Object.assign(card.style, { maxHeight: 'none', bottom: 'auto', height: height + 'px', top: (card.side === 'above' || card.side === 'over' ? Math.max(10, to - height) : Math.min(from, all - height - 10)) + 'px' });
  }
  Object.assign(card.style, { left: $('text').offsetLeft + pad[0] + 'px', width: $('text').clientWidth - pad[0] - pad[1] + 'px' });
  place();
}
addEventListener('resize', () => { card.side = ''; arrange(); });

// What the points are about is seen in the text: a filled word (and the same word in the other language),
// a selected passage, or the whole paragraph.
const titleOf = (p) => { const w = wordOf(p); return !p.quote ? aboutOf(p) : termKey(w) === termKey(p.quote) ? w : `${w} (${p.quote})`; };
const wordOf = (p) => (p.word?.isConnected && p.word.matches('.term') ? p.word.textContent.trim() : p.quote);
function showAim() {
  for (const x of $('text').querySelectorAll('.aimed')) x.classList.remove('aimed');
  CSS.highlights.delete('aim');
  if (!at) return;
  if (at.quote || kind) unlink(); // the pair of the sentence would only confuse here
  if (!at.quote) { placeOf(at)?.classList.add('aimed'); return; }
  for (const x of holder(at.block)?.querySelectorAll('.asked') || []) if (x.dataset.quote === at.quote) x.classList.add('aimed');
  if (at.word?.matches('.term') && !card.contains(at.word)) {
    // The same term in the other language is marked too.
    const half = at.word.closest('.src, .dst'), key = termKey(at.quote);
    for (const x of holder(at.block)?.querySelectorAll('.term') || []) if (half !== x.closest('.src, .dst') && termKey(x.dataset.term) === key) x.classList.add('aimed');
    at.word.classList.add('aimed');
  }
  if (!at.range) return;
  const mark = new Highlight(at.range);
  mark.priority = 1;
  CSS.highlights.set('aim', mark);
}

// ---- the pointer. A short pause before anything changes, so that a passing pointer opens nothing.
let timer = 0, last = null, under = null;
const yIn = (e) => e.clientY - $('text').getBoundingClientRect().top + $('text').scrollTop - 10;
$('text').addEventListener('mousemove', (e) => {
  under = e.target;
  if (e.buttons || held || !art) return;
  const pic = pictureOf(e.target), h = pic || e.target.closest('[data-b]'), word = !pic && h && wordAt(e.target), over = word || h;
  if (over === last) { if (at && h && !pic && !at.quote && !kind && +h.dataset.b === at.block) follow(e); return; }
  last = over;
  clearTimeout(timer);
  const same = !!at && !!h && (pic ? placeOf(at) === pic : !isPicture(at) && +h.dataset.b === at.block);
  if (!h || !getSelection().isCollapsed || (same && (word ? at.word === word : !at.quote))) return;
  const y = yIn(e);
  // From a word back to its paragraph: only after a stop on the text, because the way to the points lies over it too.
  timer = setTimeout(() => {
    if (held || !h.isConnected || (same && !word && !under?.closest('.src, .dst'))) return;
    if (word) { const p = { block: +h.dataset.b, quote: quoteOf(word), word }; aim(p, savedKind(p)); }
    else if (pic) aim(hasRoom(h) ? pictureAt(pic) : null);
    else aim(hasRoom(h) ? { block: +h.dataset.b, quote: '', y } : null);
  }, word ? 320 : same ? 600 : 180);
});
// In a long paragraph the points come down to the line being read.
function follow(e) {
  const y = yIn(e);
  if (y > dots.offsetTop - 60 && y < dots.offsetTop + dots.offsetHeight + 40) return;
  clearTimeout(timer);
  timer = setTimeout(() => { if (at && !at.quote && !kind) { at.y = y; arrange(); } }, 180);
}
$('text').addEventListener('mouseleave', () => {
  last = null;
  clearTimeout(timer);
  if (!held && at && getSelection().isCollapsed) timer = setTimeout(() => { if (!held) release(); }, 400);
});

const inCard = (x) => card.contains(x) || dots.contains(x);
const pictureOf = (x) => { const i = x.closest?.('#text img'); return i && !inCard(i) && isWorth(i) ? i : null; };
let pressedInText = false; // a selection may end outside the text but has to start in it
document.addEventListener('mousedown', (e) => {
  pressedInText = $('text').contains(e.target) && !inCard(e.target);
  if (dots.contains(e.target)) e.preventDefault(); // the selection stays
  if (card.contains(e.target)) held = true;
  if (pressedInText && held && wordAt(e.target) !== at?.word) release();
});
document.addEventListener('mouseup', (e) => {
  if (e.button !== 0 || !pressedInText || !art) return;
  // The browser clears the old selection after mouseup, so wait.
  setTimeout(() => {
    const s = getSelection(), quote = s.toString().trim();
    if (!quote && e.target.closest?.('a, .term, .asked')) return;
    const pic = !quote && pictureOf(e.target);
    if (pic) { clearTimeout(timer); aim(pictureAt(pic)); return; }
    const from = quote ? s.getRangeAt(0).startContainer : e.target;
    const h = (from.nodeType === Node.TEXT_NODE ? from.parentElement : from).closest?.('[data-b]');
    if (!h) { if (at) release(); return; }
    clearTimeout(timer);
    const block = +h.dataset.b, note = art.notes.findLast((n) => n.block === block && n.image === undefined && !noteWord(n)); // those with a mark open at it
    if (quote) aim({ block, quote: quote.slice(0, 4000), range: s.getRangeAt(0).cloneRange() });
    else if (note) openNote(note);
    else aim({ block, quote: '', y: yIn(e) });
  });
});

// ---- the right-click menu. The program draws it, and the page says what is under the pointer:
// a word, a selected passage, a paragraph or a picture. That place is highlighted while the menu is open.
let menuFor = null;
$('text').addEventListener('contextmenu', (e) => {
  menuFor = null;
  if (!art) return;
  const box = e.target.closest('#card .body, #summary');
  if (box) menuFor = { box };
  if (box || inCard(e.target)) return;
  clearTimeout(timer);
  const s = getSelection(), quote = s.toString().trim(), pic = pictureOf(e.target), word = wordAt(e.target), h = e.target.closest('[data-b]');
  const start = quote && s.getRangeAt(0).startContainer, from = start && (start.nodeType === Node.TEXT_NODE ? start.parentElement : start).closest?.('[data-b]');
  if (pic) menuFor = pictureAt(pic);
  else if (from) menuFor = { block: +from.dataset.b, quote: quote.slice(0, 4000), range: s.getRangeAt(0).cloneRange() };
  else if (word && h) menuFor = { block: +h.dataset.b, quote: quoteOf(word), word };
  else if (h && !e.target.closest('a')) menuFor = { block: +h.dataset.b, quote: '', y: yIn(e) };
  if (menuFor) aim({ ...menuFor, menu: true }); else if (!held) release();
});
// These three are called by the program.
function pageMenu() {
  const p = menuFor;
  if (!p) return null;
  // An answer: its text can only be copied.
  if (p.box) return { title: p.box.id ? t('brief.about') : aboutOf(at), items: [], copy: getSelection().toString().trim() || [...p.box.querySelectorAll('.a')].map((x) => x.innerText).join('\n\n') };
  const whole = !p.quote && !isPicture(p), half = whole && holder(p.block), seen = half && [...half.querySelectorAll('.src, .dst')].filter((x) => x.offsetParent);
  return {
    title: p.quote ? titleOf(p) : wholeOf(p), picture: isPicture(p) ? pictures()[p.image].src : '',
    copy: whole ? (seen.length ? seen.map((x) => x.textContent).join('\n\n') : half.textContent).trim() : p.word ? wordOf(p) : '',
    items: pointsOf(p).filter((k) => k !== 'redo' || !art.running).map((k) => [k, nameOf(p, k)]),
  };
}
function pickFromMenu(k) { if (menuFor) { aim(menuFor); pick(k); } }
function menuClosed() { if (at?.menu) release(); }

// The model takes only common formats, so draw any picture on a canvas, on white: diagrams are
// often transparent. A very large one is reduced, which saves the limit.
async function pictureData(img) {
  const x = new Image();
  x.src = await api('POST', path + '/picture', { src: img.getAttribute('src') });
  await x.decode();
  const size = [img.naturalWidth || x.naturalWidth || img.offsetWidth, img.naturalHeight || x.naturalHeight || img.offsetHeight];
  const vector = x.src.startsWith('data:image/svg'), scale = Math.min(vector ? 4 : 1, 2000 / Math.max(...size));
  const c = el('canvas', { width: Math.max(1, Math.round(size[0] * scale)), height: Math.max(1, Math.round(size[1] * scale)) });
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(x, 0, 0, c.width, c.height);
  const png = c.toDataURL('image/png');
  return { alt: img.alt, data: png.length < 4e6 ? png : c.toDataURL('image/jpeg', .88) };
}

function openTerm(word, byKey) {
  clearTimeout(timer);
  const term = quoteOf(word), ready = explained(termKey(term)), inside = card.contains(word);
  if (!inside && held && at?.word === word) { release(); return; }
  const next = inside ? { block: at.block, quote: term, parent: at.quote } : { block: +word.closest('[data-b]').dataset.b, quote: term, word };
  // The settings say who explains terms. A ready explanation opens in any case.
  const saved = !inside && !ready && savedKind(next);
  const byGoogle = !ready && !saved && settings.explain === 'google';
  if (inside) { trail.push({ at, kind }); at = next; kind = ''; held = false; } else aim(next);
  pick(saved || (byGoogle ? 'google' : 'explain'));
  if (byKey) card.focus({ preventScroll: true });
}
$('text').addEventListener('click', (e) => {
  const word = wordAt(e.target);
  if (word && getSelection().isCollapsed) openTerm(word, false);
});
$('text').addEventListener('keydown', (e) => {
  if (!e.target.matches('.term, .asked') || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  openTerm(e.target, true);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !at || document.querySelector('dialog[open], :popover-open')) return;
  const { word } = at;
  release();
  word?.focus({ preventScroll: true });
});

// ruleForm remembers how to write the selected term and fixes it in the article.
function ruleForm(block, quote) {
  const term = el('input', { spellcheck: false });
  const as = el('input', { spellcheck: false, placeholder: t('rule.asEmpty'), value: base[termKey(quote)]?.as || '' });
  const note = el('small', { role: 'status' });
  const save = el('button', { type: 'button', className: 'primary', textContent: t('rule.save') });
  const box = el('div', { className: 'rule' }, field(t('rule.original'), '', term), field(t('rule.as'), '', as), save, note);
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
  (async () => {
    if (plain(art.blocks[block].src).toLowerCase().includes(quote.toLowerCase()) || base[termKey(quote)]) { term.value = quote; return; }
    // The selected word is already translated, but the original one has to be remembered.
    note.textContent = t('rule.searching');
    try {
      const found = (await api('POST', path + '/original', { block, quote })).term;
      if (!term.value) term.value = found;
      note.textContent = found ? '' : t('rule.notFound');
    } catch (e) { note.className = 'error'; note.textContent = e.message; }
  })();
  return box;
}

// All conversations about the article. A press leads to the place in the text.
const wording = (block) => { const h = holder(block); return ((h?.querySelector('.dst') || h)?.textContent || '').trim(); };
function listNotes() {
  const d = el('dialog', {});
  const items = [...art.notes].sort((a, b) => a.block - b.block).map((n) => {
    const go = el('button', { type: 'button', className: 'link clamp', textContent: n.image !== undefined ? t('card.aboutPicture') : n.quote || wording(n.block) || t('panel.fragment') });
    go.onclick = () => { d.close(); goToNote(n); };
    return el('div', { className: 'item' }, go, el('small', { textContent: n.messages.map((m) => m.q).join(' · ') }));
  });
  d.append(el('h2', { textContent: t('panel.title') }), el('div', { className: 'items' }, ...items), el('div', { className: 'row end' }, el('button', { type: 'button', textContent: t('common.close'), onclick: () => d.close() })));
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
}
