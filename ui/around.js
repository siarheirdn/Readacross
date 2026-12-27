'use strict';
// What surrounds the text: marks of saved notes in it, the contents on the left and the map on the right.

// ---- notes in the text. The words that a question was about are underlined and get a small sign.
// A piece of text may lie in several nodes (bold, a link), so it is wrapped node by node.
const wordAt = (x) => x.closest?.('.asked, .term');
const quoteOf = (word) => word.dataset.quote ?? word.dataset.term;

function markNotes() {
  const quotes = new Map();
  for (const n of art.notes) if (n.quote && n.image === undefined) quotes.set(n.block, (quotes.get(n.block) || new Set()).add(n.quote));
  for (const h of $('text').querySelectorAll('[data-b]')) {
    const list = [...(quotes.get(+h.dataset.b) || [])], now = JSON.stringify(list);
    if ((h.dataset.asked || '[]') === now) continue;
    unmarkNotes(h);
    if (list.length) h.dataset.asked = now; else delete h.dataset.asked;
    // Longer ones first: a shorter one may lie inside.
    for (const q of list.sort((a, b) => b.length - a.length)) for (const half of halvesOf(h)) markQuote(half, q);
  }
}
const halvesOf = (h) => { const x = h.querySelectorAll(':scope > .src, :scope > .dst'); return x.length ? [...x] : [h]; };

function unmarkNotes(root) {
  for (const x of root.querySelectorAll('.memo')) x.remove();
  for (const x of root.querySelectorAll('.asked')) {
    if (x.matches('.term')) { x.classList.remove('asked'); delete x.dataset.quote; } else x.replaceWith(...x.childNodes);
  }
  root.normalize();
}

function markQuote(half, quote) {
  const sign = () => el('i', { className: 'memo', title: t('notes.sign') });
  const term = [...half.querySelectorAll('.term')].find((x) => termKey(x.dataset.term) === termKey(quote));
  if (term) { term.classList.add('asked'); term.dataset.quote = quote; term.append(sign()); return; }
  // The browser gives a selection with its own spaces and line breaks.
  const found = half.textContent.match(new RegExp(quote.trim().split(/\s+/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')));
  if (!found) return;
  const from = found.index, to = from + found[0].length;
  let pos = 0, end = null;
  for (let n of textNodes(half)) {
    const a = Math.max(from - pos, 0), b = Math.min(to - pos, n.length);
    pos += n.length;
    if (a >= b) continue;
    if (b < n.length) n.splitText(b);
    if (a > 0) n = n.splitText(a);
    end = el('span', { className: 'asked', role: 'button', tabIndex: 0 });
    end.dataset.quote = quote;
    n.replaceWith(end);
    end.append(n);
  }
  end?.append(sign());
}

const hasMark = (n) => !!n.quote && [...(holder(n.block)?.querySelectorAll('.asked') || [])].some((x) => x.dataset.quote === n.quote);

// The visible mark of a note in the text, the translation first.
function noteWord(p) {
  if (!p.quote || p.image !== undefined) return null;
  const all = [...(holder(p.block)?.querySelectorAll('.asked') || [])].filter((x) => x.dataset.quote === p.quote && x.offsetParent);
  return all.findLast((x) => x.closest('.dst')) || all.at(-1) || null;
}
const spotOf = (n) => noteWord({ ...n, quote: n.quote || '' }) || placeOf(n);

function goToNote(n) {
  release();
  spotOf(n)?.scrollIntoView({ block: 'center' });
  openNote(n);
}

// ---- the contents. Headings of the article, or parts named by the model if there are none.
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not remembered, no harm done */ } } };
const isWide = () => innerWidth >= 1000; // in a narrow window the contents lie over the text
let listed = '', outlining = false;

const nameOfPart = (b) => plain((document.body.classList.contains('orig-only') ? b.src : textOf(b)) || b.src).trim();
function parts() {
  const heads = art.blocks.flatMap((b, i) => {
    const tag = b.kind === 'heading' && !b.skip && !isDropped(b) && i > 0 && holder(i)?.closest('h1, h2, h3, h4, h5, h6');
    return tag ? [{ i, level: +tag.tagName[1], name: nameOfPart(b) }] : [];
  });
  if (heads.length >= 2) return heads;
  return Object.entries(art.outline || {}).filter(([i]) => holder(i) && !isDropped(art.blocks[i])).map(([i, name]) => ({ i: +i, level: 2, name }));
}

// Every side panel has a button on its edge. It stays at the edge of the window when the panel is folded.
function fold(button, on, title) {
  button.setAttribute('aria-expanded', on);
  button.title = title;
}

function showMap(on, remember = false) {
  if (remember) store.set('map', on ? 'on' : 'off');
  fold($('mapButton'), on, on ? t('map.hide') : t('map.show'));
  steady(() => { document.body.classList.toggle('no-map', !on); });
  card.side = '';
  arrange();
  drawMap();
}

function showContents(on, remember = false) {
  if (remember) store.set('contents', on ? 'on' : 'off');
  fold($('contentsButton'), on, on ? t('contents.hide') : t('contents.show'));
  if ($('contents').hidden !== on) return;
  steady(() => { $('contents').hidden = $('grip').hidden = !on; });
  card.side = '';
  arrange();
  drawMap();
}

function drawContents() {
  const all = parts(), now = JSON.stringify([all, art.running, outlining, art.notes.map((n) => n.block)]);
  if (now === listed) return;
  listed = now;
  const top = Math.min(...all.map((x) => x.level));
  const list = all.map((x, k) => {
    const next = all[k + 1]?.i ?? Infinity, notes = art.notes.filter((n) => n.block >= x.i && n.block < next).length;
    const b = el('button', { type: 'button', title: x.name }, el('span', { textContent: x.name }), notes ? el('small', { textContent: notes, title: t('panel.title') + ': ' + notes }) : '');
    b.style.paddingInlineStart = 12 + 14 * Math.min(x.level - top, 3) + 'px';
    b.dataset.to = x.i;
    b.onclick = () => {
      release();
      holder(x.i).scrollIntoView({ block: 'start' });
      if (!isWide()) showContents(false);
    };
    return b;
  });
  const make = !all.length && art.blocks.length >= 8;
  const empty = all.length ? [] : [el('p', { className: 'hint', textContent: t(outlining ? 'contents.making' : 'contents.none') }),
    ...(make && !outlining ? [el('button', { type: 'button', textContent: t('contents.make'), title: t('card.costs'), onclick: outline })] : [])];
  $('contents').replaceChildren(el('strong', { textContent: t('contents.title') }), ...list, ...empty);
  current();
}

async function outline() {
  outlining = true;
  drawContents();
  try { art.outline = await api('POST', path + '/outline', { lang: started() ? undefined : $('target').value }); } catch (e) { showError(e.message); }
  outlining = false;
  drawContents();
}

// The part being read now.
function current() {
  if ($('contents').hidden) return;
  const edge = $('text').getBoundingClientRect().top + 60;
  const all = [...$('contents').querySelectorAll('[data-to]')], now = all.findLast((b) => holder(b.dataset.to)?.getBoundingClientRect().top <= edge);
  for (const b of all) b.toggleAttribute('aria-current', b === now);
  now?.scrollIntoView({ block: 'nearest' });
}
$('contentsButton').onclick = () => showContents($('contents').hidden, true);
$('mapButton').onclick = () => showMap(document.body.classList.contains('no-map'), true);

// The width of the contents: drag the edge, press the arrows on it, double-click for the usual width.
const USUAL = 236, NARROWEST = 150;
const grip = $('grip'), widest = () => Math.max(NARROWEST, Math.min(600, innerWidth / 2));
function setWidth(w, remember = true) {
  w = Math.round(Math.min(Math.max(w, NARROWEST), widest()));
  steady(() => { document.querySelector('.cols').style.setProperty('--contents', w + 'px'); });
  grip.setAttribute('aria-valuenow', w);
  if (remember) store.set('contentsWidth', w);
  arrange();
}
const ownWidth = () => +store.get('contentsWidth') || USUAL;
grip.onpointerdown = (e) => { if (e.button === 0) { e.preventDefault(); grip.focus({ preventScroll: true }); grip.setPointerCapture(e.pointerId); } };
grip.onpointermove = (e) => {
  if (!grip.hasPointerCapture(e.pointerId)) return;
  const x = e.clientX - $('contents').getBoundingClientRect().left;
  if (x > NARROWEST / 2) { setWidth(x, false); return; }
  grip.releasePointerCapture(e.pointerId); // pushed to the edge: fold it
  showContents(false, true);
  setWidth(ownWidth(), false);
};
grip.onpointerup = () => { if ($('contents').offsetWidth !== ownWidth()) setWidth($('contents').offsetWidth); };
grip.ondblclick = () => setWidth(USUAL);
grip.onkeydown = (e) => {
  const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
  if (step) { e.preventDefault(); setWidth($('contents').offsetWidth + step); }
};
addEventListener('resize', () => { if ($('contents').offsetWidth > widest()) setWidth(ownWidth(), false); });
document.addEventListener('mousedown', (e) => { if (!isWide() && !$('contents').hidden && !e.target.closest('#contents, #contentsButton, #grip')) showContents(false); });

// ---- the map: the whole article in miniature. It replaces the scroll bar and shows where the notes are.
const canvas = el('canvas'), frame = el('div', { className: 'frame' }), tip2 = el('div', { id: 'mapTip', hidden: true });
$('map').append(canvas, frame);
document.body.append(tip2);
let scale = 1, spots = [], drawing = 0;

function drawMap() {
  clearTimeout(drawing);
  drawing = setTimeout(paintMap, 60);
}
function paintMap() {
  const map = $('map'), text = $('text');
  if (!art || !map.offsetWidth) return;
  const w = map.clientWidth, h = map.clientHeight, ratio = devicePixelRatio;
  scale = Math.min(h / text.scrollHeight, .13); // a short article is not stretched
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const g = canvas.getContext('2d'), box = text.getBoundingClientRect(), css = getComputedStyle(text);
  const left = box.left + parseFloat(css.paddingLeft), wide = text.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const colour = (name) => { map.style.color = `var(--${name})`; return getComputedStyle(map).color; };
  const ink = colour('dim'), strong = colour('ink'), noted = colour('accent');
  g.scale(ratio, ratio);
  const X = (v) => 5 + (v - left) / wide * (w - 10), Y = (v) => (v - box.top + text.scrollTop) * scale;
  for (const x of text.querySelectorAll('[data-b] > .src, [data-b] > .dst, pre[data-b], img')) {
    const r = x.getBoundingClientRect();
    if (!r.width || !r.height || card.contains(x)) continue;
    const head = x.closest('h1, h2, h3, h4, h5, h6'), from = Y(r.top), to = Math.max(Y(r.bottom), from + 1), a = X(r.left), b = X(r.right);
    g.fillStyle = head ? strong : ink;
    if (x.tagName === 'IMG') { g.globalAlpha = .3; g.fillRect(a, from, b - a, to - from); continue; }
    g.globalAlpha = head ? .9 : .4;
    const step = head ? 3 : 2.5, lines = Math.max(1, Math.round((to - from) / step));
    for (let k = 0; k < lines; k++) g.fillRect(a, from + k * step, (b - a) * (k === lines - 1 && lines > 1 ? .6 : 1), head ? 2 : 1);
  }
  g.globalAlpha = 1;
  g.fillStyle = noted;
  spots = art.notes.flatMap((n) => {
    const r = spotOf(n)?.getBoundingClientRect();
    if (!r?.height) return [];
    const y = Math.min(Y(r.top), h - 5);
    g.beginPath();
    g.roundRect(2, y - 1, w - 4, 5, 2);
    g.fill();
    return [{ n, y: y + 1.5 }];
  });
  frameMap();
}
function frameMap() { Object.assign(frame.style, { top: $('text').scrollTop * scale + 'px', height: Math.max(14, $('text').clientHeight * scale) + 'px' }); }

let ticking = false;
$('text').addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { ticking = false; frameMap(); current(); });
});
$('text').addEventListener('load', drawMap, true); // pictures
new ResizeObserver(drawMap).observe($('text'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawMap);

const nearNote = (e) => { const y = e.clientY - $('map').getBoundingClientRect().top; return spots.filter((s) => Math.abs(s.y - y) < 6).sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0]?.n; };
const scrollMap = (e) => { $('text').scrollTop = (e.clientY - $('map').getBoundingClientRect().top) / scale - $('text').clientHeight / 2; };
$('map').onpointerdown = (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  tip2.hidden = true;
  const n = nearNote(e);
  if (n) { goToNote(n); return; }
  $('map').setPointerCapture(e.pointerId);
  scrollMap(e);
};
$('map').onpointermove = (e) => {
  if ($('map').hasPointerCapture(e.pointerId)) { scrollMap(e); return; }
  const n = nearNote(e);
  $('map').classList.toggle('over', !!n);
  tip2.hidden = !n;
  if (!n) return;
  tip2.replaceChildren(el('strong', { textContent: n.image !== undefined ? t('card.aboutPicture') : n.quote || wording(n.block) }), ...n.messages.slice(-3).map((m) => el('div', { textContent: m.q })));
  const r = $('map').getBoundingClientRect();
  Object.assign(tip2.style, { right: innerWidth - r.left + 8 + 'px', top: Math.min(e.clientY - 14, innerHeight - tip2.offsetHeight - 8) + 'px' });
};
$('map').onpointerleave = () => { tip2.hidden = true; };
$('map').addEventListener('wheel', (e) => { $('text').scrollTop += e.deltaY; }, { passive: true });

const usual = () => showContents((store.get('contents') || (innerWidth >= 1250 ? 'on' : 'off')) === 'on' && isWide());
matchMedia('(max-width: 999px)').addEventListener('change', usual); // it would cover the text of a narrowed window
setWidth(ownWidth(), false);
usual();
showMap(store.get('map') !== 'off');
load().catch((e) => showError(e.message));
