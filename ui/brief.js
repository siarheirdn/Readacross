'use strict';
// Two ways to read less: a summary above the article, and a condensed text instead of the full one.
const isBrief = () => !!art.brief;
const shortable = (b) => b.kind !== 'code' && !b.skip && /\p{L}/u.test(plain(b.src.replace(/<code>[\s\S]*?<\/code>/g, '')));
const hasShort = () => art.blocks.some((b) => b.short !== undefined);
const shortLeft = () => art.blocks.filter((b) => shortable(b) && b.short === undefined).length;
// What stands in the reader's language now: the condensed text or the translation.
const textOf = (b) => (isBrief() && b.short !== undefined ? b.short : b.dst);
const isDropped = (b) => isBrief() && (b.short === '' || (!!b.skip && !(art.running && !art.job)));

const wordsIn = (html) => plain(html).match(/[\p{L}\p{N}]+/gu)?.length || 0;
function savedWords() {
  let from = 0, to = 0;
  for (const b of art.blocks) if (shortable(b) && b.short !== undefined) { from += wordsIn(b.dst || b.src); to += wordsIn(b.short); }
  return { from: number(from), to: number(to) };
}

function briefButtons(fresh) {
  const only = document.body.classList.contains('orig-only');
  $('shorter').hidden = fresh;
  $('shorter').disabled = art.running;
  $('brief').hidden = fresh || only || !hasShort();
  $('brief').setAttribute('aria-pressed', isBrief());
  if (!$('brief').hidden) $('brief').title = t('brief.onHint') + '. ' + t('status.short', savedWords());
  $('instead').hidden = !fresh;
  document.body.classList.toggle('brief', isBrief());
}

async function setBrief(on) {
  art.brief = on;
  release();
  steady(() => { fill(); status(); marks(); paintTerms(); });
  await api('POST', path + '/brief', { on }).catch((e) => showError(e.message));
}
$('brief').onclick = () => setBrief(!isBrief());

async function shorten(again = false) {
  showError('');
  const lang = started() ? undefined : $('target').value;
  try {
    if (lang) await api('PUT', '/api/settings', { target: lang });
    await api('POST', path + '/short', { lang, again });
    if (settings.view === 'original') setView('translation');
    await redraw();
  } catch (e) { showError(e.message); }
}

// ---- the summary
const about = el('section', { id: 'summary', hidden: true });
let telling = null; // the summary being written: {text}
function drawSummary() {
  const text = telling ? telling.text : art.summary;
  about.hidden = !telling && !art.summary;
  if (about.hidden) return;
  const body = text ? el('div', { className: 'a' }, renderMarkdown(text)) : el('p', { className: 'waiting', textContent: t('brief.reading') });
  const row = telling ? '' : el('div', { className: 'row' }, quiet(t('brief.aboutAgain'), tellAbout), quiet(t('brief.remove'), async () => {
    try { await api('POST', path + '/summary', { remove: true }); art.summary = ''; drawSummary(); } catch (e) { showError(e.message); }
  }));
  about.replaceChildren(el('strong', { textContent: t('brief.about') }), body, row);
}

async function tellAbout() {
  if (telling) return;
  showError('');
  const lang = started() ? undefined : $('target').value;
  telling = { text: '' };
  drawSummary();
  $('text').scrollTop = 0;
  try {
    if (lang) await api('PUT', '/api/settings', { target: lang });
    let done = '';
    await stream(path + '/summary', { lang }, (ev) => {
      if (ev.error) throw new Error(ev.error);
      if (ev.text) { telling.text += ev.text; drawSummary(); }
      if (ev.summary) done = ev.summary;
    });
    if (!done) throw new Error(t('panel.broken'));
    art.summary = done;
    if (lang) art.lang = lang;
  } catch (e) { showError(e.message); }
  telling = null;
  drawSummary();
}
const showAbout = () => { if (art.summary) $('text').scrollTop = 0; else tellAbout(); };
$('askSummary').onclick = tellAbout;
$('askShort').onclick = () => shorten();
