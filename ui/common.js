'use strict';
// LOCALE приходит из locale.js: строки интерфейса и список языков перевода.
const t = (key, params) => (LOCALE.messages[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => (params && k in params ? params[k] : m));

document.documentElement.lang = LOCALE.lang;
for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t);
for (const e of document.querySelectorAll('[data-t-placeholder]')) { e.placeholder = t(e.dataset.tPlaceholder); e.setAttribute('aria-label', e.placeholder); }
for (const e of document.querySelectorAll('[data-t-title]')) { e.title = t(e.dataset.tTitle); e.setAttribute('aria-label', e.title); }

const TOOL_NAMES = { claude: 'Claude Code', codex: 'Codex' };

// Значки 16×16, нарисованные одной линией.
const ICONS = {
  article: 'M4 2h6l3 3v9H4zM6.5 7h4M6.5 9.5h4M6.5 12h2.5',
  bookmark: 'm8 2 1.8 3.8 4.2.6-3 2.9.7 4.2L8 11.5l-3.7 2 .7-4.2-3-2.9 4.2-.6z',
  file: 'M2.5 2.5h9l2 2v9h-11zM5 2.5v3.5h5.5V2.5M5 13.5V9h6v4.5',
  page: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2M2 8h12M8 2c2.2 2 2.2 10 0 12M8 2c-2.2 2-2.2 10 0 12',
};
function icon(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('aria-hidden', 'true');
  s.classList.add('icon');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}

const languages = new Intl.DisplayNames([LOCALE.lang, 'en'], { type: 'language' });
const languageName = (code) => { const n = languages.of(code); return n[0].toLocaleUpperCase(LOCALE.lang) + n.slice(1); };

function fillTargets(box, value) {
  const all = LOCALE.targets.map((c) => [c, languageName(c)]).sort((a, b) => a[1].localeCompare(b[1], LOCALE.lang));
  box.replaceChildren(...all.map(([c, n]) => el('option', { value: c, textContent: n })));
  box.value = value;
}

async function api(method, path, body) {
  let r;
  try {
    r = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(t('error.app'));
  }
  const data = await r.json().catch(() => ({ error: String(r.status) }));
  if (!r.ok) throw new Error(data.error || String(r.status));
  return data;
}

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

const compact = (n) => new Intl.NumberFormat(LOCALE.lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

// yesNo спрашивает «Да» или «Нет». Случайный Enter ничего не запускает: выбрано «Нет».
function yesNo(text, more = '') {
  return new Promise((resolve) => {
    const yes = el('button', { type: 'button', textContent: t('common.yes') }), no = el('button', { type: 'button', textContent: t('common.no'), autofocus: true });
    const d = el('dialog', { className: 'small ask' }, el('p', {}, el('strong', { textContent: text })), more ? el('p', { className: 'hint', textContent: more }) : '', el('div', { className: 'row end' }, yes, no));
    let answer = false;
    yes.onclick = () => { answer = true; d.close(); };
    no.onclick = () => d.close();
    d.onclose = () => { d.remove(); resolve(answer); };
    document.body.append(d);
    d.showModal();
  });
}

function showError(text) {
  const box = $('error');
  box.textContent = text;
  box.hidden = !text;
}

const termKey = (s) => s.trim().split(/\s+/).join(' ').toLowerCase();

function select(options, value) {
  const s = el('select');
  for (const [v, label] of options) s.append(el('option', { value: v, textContent: label }));
  s.value = value;
  return s;
}

const field = (label, hint, input) => el('label', {}, label, hint ? el('small', { textContent: ' ' + hint }) : '', input);

