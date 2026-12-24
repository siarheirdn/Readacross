'use strict';
let terms = {};
fillTargets($('lang'), new URLSearchParams(location.search).get('lang') || LOCALE.target);
const dict = () => '/api/terms/' + $('lang').value;

function draw() {
  const q = $('find').value.trim().toLowerCase();
  const rows = Object.entries(terms).filter(([k, x]) => (k + ' ' + (x.as || '')).toLowerCase().includes(q)).sort(([a], [b]) => a.localeCompare(b));
  $('terms').replaceChildren(...rows.map(([key, x]) => {
    const del = el('button', { className: 'quiet', textContent: t('common.delete') });
    del.onclick = async () => {
      if (!confirm(t('terms.confirmDelete', { term: x.term }))) return;
      try { await api('POST', dict() + '/remove', { term: key }); delete terms[key]; draw(); } catch (e) { showError(e.message); }
    };
    const rule = t(x.rule ? (x.as ? 'terms.write' : 'terms.keep') : 'terms.onlyNote', { as: x.as });
    const body = el('div', {}, el('strong', { textContent: x.term }), el('small', { textContent: rule }));
    if (x.text) {
      const links = el('ul', { className: 'links' }, ...(x.links || []).filter((l) => webURL(l.url)).map((l) => el('li', {}, el('a', { href: l.url, target: '_blank', rel: 'noreferrer', textContent: l.title }))));
      const text = renderMarkdown(x.text);
      for (const m of text.querySelectorAll('.term')) m.replaceWith(...m.childNodes); // there is nowhere to open them here
      body.append(el('details', {}, el('summary', { textContent: t('terms.explanation') }), el('div', { className: 'a' }, text), links));
    }
    return el('li', {}, body, del);
  }));
  if (!rows.length) $('terms').append(el('li', { className: 'hint', textContent: t(q ? 'terms.nothing' : 'terms.empty') }));
}

$('add').onsubmit = async (e) => {
  e.preventDefault();
  showError('');
  try {
    const { saved } = await api('PUT', dict(), { term: $('term').value, as: $('as').value });
    terms[termKey(saved.term)] = saved;
    $('add').reset();
    draw();
    $('term').focus();
  } catch (err) { showError(err.message); }
};
$('find').oninput = draw;
const load = () => api('GET', dict()).then((x) => { terms = x; draw(); }).catch((e) => showError(e.message));
$('lang').onchange = load;
load();
