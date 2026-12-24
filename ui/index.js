'use strict';
// The home page: articles, bookmarks, saved files, history and groups.
let lib = { articles: [], bookmarks: [], files: [], history: [], groups: [] };
let place = sessionStorage.getItem('place') || 'articles';
const SECTIONS = { articles: 'article', bookmarks: 'bookmark', files: 'file', history: 'history' };
const attempt = (fn) => async (...a) => { showError(''); try { await fn(...a); } catch (e) { showError(e.message); } };
const day = (iso) => new Date(iso).toLocaleDateString(LOCALE.lang, { day: 'numeric', month: 'long' });
const host = (url) => URL.parse(url)?.hostname || url;

// Brings different items to the one shape that the list shows.
const shape = {
  article(a) {
    return { kind: 'article', ref: 'article:' + a.id, title: a.title, more: a.url, find: a.langs.map((x) => x.title).join(' '), badge: a.langs.length ? '' : t('list.notStarted'),
      langs: a.langs.map((x) => ({ ...x, name: languageName(x.lang) })).sort((x, y) => x.name.localeCompare(y.name)),
      info: [host(a.url), a.notes && t('list.notes', { n: a.notes }), t('list.opened', { date: day(a.opened) })], drop: () => api('DELETE', '/api/articles/' + a.id), sure: t('list.confirmDelete', { title: a.title }) };
  },
  bookmark: (b) => ({ kind: 'bookmark', ref: 'bookmark:' + b.id, title: b.title, more: b.url, info: [host(b.url), day(b.added)], drop: () => api('DELETE', '/api/bookmarks/' + b.id) }),
  file: (f) => ({ kind: 'file', ref: 'file:' + f.id, title: f.title, more: f.path, badge: f.missing ? t('list.missing') : '', info: [f.path], drop: () => api('DELETE', '/api/files/' + f.id), dropName: t('list.forget') }),
  history: (h) => ({ kind: 'page', url: h.url, title: h.title, more: h.url, day: new Date(h.at).toDateString(), at: h.at, info: [new Date(h.at).toLocaleTimeString(LOCALE.lang, { hour: '2-digit', minute: '2-digit' }), host(h.url)], drop: () => api('POST', '/api/history/forget', { url: h.url }) }),
};

const group = () => lib.groups.find((g) => 'group:' + g.id === place);

function itemsOf(g) {
  return g.items.map((ref) => {
    const [kind, id] = ref.split(':');
    const x = lib[kind + 's']?.find((y) => y.id === id);
    return x && shape[kind](x);
  }).filter(Boolean);
}

function row(x) {
  const g = group();
  const open = (background, lang) => attempt(() => api('POST', '/api/tabs/open', { ref: x.ref, url: x.url, background, lang }));
  const link = el('a', { href: '#', textContent: x.title, title: x.more });
  link.onclick = (e) => { e.preventDefault(); open(e.ctrlKey || e.metaKey)(); };
  link.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); open(true)(); } };
  const act = el('span', { className: 'acts' });
  const pick = el('button', { className: 'quiet', textContent: t('list.toGroup') });
  pick.onclick = () => pickGroups({ item: { ref: x.ref, url: x.url, title: x.title }, groups: lib.groups, checked: x.ref ? lib.groups.filter((y) => y.items.includes(x.ref)).map((y) => y.id) : [] }, refresh);
  act.append(pick);
  if (g) {
    const out = el('button', { className: 'quiet', textContent: t('list.fromGroup') });
    out.onclick = attempt(async () => { await api('POST', '/api/groups/assign', { ref: x.ref, groups: lib.groups.filter((y) => y !== g && y.items.includes(x.ref)).map((y) => y.id) }); await refresh(); });
    act.append(out);
  } else {
    const del = el('button', { className: 'quiet', textContent: x.dropName || t('common.delete') });
    del.onclick = attempt(async () => { if (x.sure && !confirm(x.sure)) return; await x.drop(); await refresh(); });
    act.append(del);
  }
  const info = el('small', {}, x.badge ? el('span', { className: 'badge', textContent: x.badge }) : '', x.info.filter(Boolean).join(' · '));
  // Buttons of finished translations: each opens the article in its language.
  const langs = el('div', { className: 'langs' }, ...(x.langs || []).map((y) => {
    const b = el('button', { textContent: y.name + (y.n < 100 ? ` ${y.n}%` : ''), title: y.title });
    if (y.tokens) b.append(el('small', { textContent: compact(y.tokens), title: t('tokens.total', { n: y.tokens.toLocaleString(LOCALE.lang) }) }));
    b.classList.toggle('part', y.n < 100);
    b.onclick = (e) => open(e.ctrlKey || e.metaKey, y.lang)();
    return b;
  }));
  const li = el('li', { draggable: !!x.ref }, icon(ICONS[x.kind]), el('div', {}, link, x.langs?.length ? langs : '', info), act);
  li.ondragstart = (e) => e.dataTransfer.setData('text/x-ref', x.ref);
  return li;
}

function drawNav() {
  const entry = (key, label, count) => {
    const b = el('button', { className: 'place' + (key === place ? ' current' : '') }, el('span', { textContent: label }), el('small', { textContent: count || '' }));
    if (key === place) b.setAttribute('aria-current', 'page');
    b.onclick = () => { place = key; sessionStorage.setItem('place', key); $('find').value = ''; draw(); };
    return el('li', {}, b);
  };
  $('sections').replaceChildren(...Object.keys(SECTIONS).map((k) => entry(k, t('home.' + k), k === 'history' ? 0 : lib[k].length)));
  $('groupList').replaceChildren(...lib.groups.map((g) => {
    const li = entry('group:' + g.id, g.name, itemsOf(g).length);
    // An item can be dragged from the list onto a group.
    li.ondragover = (e) => { if (e.dataTransfer.types.includes('text/x-ref')) { e.preventDefault(); li.classList.add('over'); } };
    li.ondragleave = () => li.classList.remove('over');
    li.ondrop = attempt(async (e) => {
      e.preventDefault();
      const ref = e.dataTransfer.getData('text/x-ref');
      await api('POST', '/api/groups/assign', { ref, groups: [...lib.groups.filter((y) => y.items.includes(ref)).map((y) => y.id), g.id] });
      await refresh();
    });
    return li;
  }));
}

function drawTools(g, items) {
  const tool = (key, fn, off) => { const b = el('button', { textContent: t(key), disabled: !!off }); b.onclick = attempt(fn); return b; };
  if (g) {
    return [
      tool('groups.openAll', async () => { for (const x of items.slice(0, 20)) await api('POST', '/api/tabs/open', { ref: x.ref, background: true }).catch((e) => showError(e.message)); }, !items.length),
      tool('groups.rename', async () => rename(g)),
      tool('groups.delete', async () => { if (!confirm(t('groups.confirmDelete', { name: g.name }))) return; await api('DELETE', '/api/groups/' + g.id); place = 'articles'; await refresh(); }),
    ];
  }
  if (place === 'files') return [tool('home.addFile', async () => { await api('POST', '/api/files/add'); await refresh(); })];
  if (place === 'history') return [tool('home.clearHistory', async () => { if (confirm(t('home.confirmClear'))) { await api('POST', '/api/history/forget', {}); await refresh(); } }, !lib.history.length)];
  return [];
}

function rename(g) {
  const input = el('input', { value: g.name, maxLength: 80, ariaLabel: t('groups.newName') });
  let over = false;
  const finish = attempt(async (keep) => { if (over) return; over = true; if (keep) await api('PUT', '/api/groups/' + g.id, { name: input.value }); await refresh(); });
  input.onkeydown = (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  input.onblur = () => finish(true);
  $('title').replaceChildren(input);
  input.select();
}

function draw() {
  if (!group() && !(place in SECTIONS)) place = 'articles';
  drawNav();
  const g = group();
  $('title').textContent = g ? g.name : t('home.' + place);
  const all = g ? itemsOf(g) : lib[place].map(shape[SECTIONS[place]]);
  $('tools').replaceChildren(...drawTools(g, all));
  const u = lib.usage;
  $('usage').textContent = u.total ? t('usage.line', { today: compact(u.today), week: compact(u.week), total: compact(u.total), since: new Date(u.since + 'T12:00').toLocaleDateString(LOCALE.lang, { day: 'numeric', month: 'long' }) }) : t('usage.none');
  $('usage').title = t('usage.hint');
  const q = $('find').value.trim().toLowerCase();
  const rows = all.filter((x) => (x.title + ' ' + x.more + ' ' + (x.find || '')).toLowerCase().includes(q)).slice(0, 500);
  let last = '';
  $('list').replaceChildren(...rows.flatMap((x) => {
    if (!x.day || x.day === last) return [row(x)];
    last = x.day;
    return [el('li', { className: 'day', textContent: day(x.at) }), row(x)];
  }));
  if (!rows.length) $('list').append(el('li', { className: 'hint', textContent: t(q ? 'terms.nothing' : 'empty.' + (g ? 'group' : place)) }));
}

let timer = 0;
async function refresh() {
  clearTimeout(timer);
  lib = await api('GET', '/api/library');
  if (!$('title').querySelector('input:focus')) draw();
  if (lib.articles.some((a) => a.langs.some((x) => x.running))) timer = setTimeout(() => refresh().catch(() => {}), 2000);
}
$('find').oninput = draw;
$('addGroup').onsubmit = (e) => {
  e.preventDefault();
  attempt(async () => {
    if (!$('groupName').value.trim()) { $('groupName').focus(); return; }
    const g = await api('POST', '/api/groups', { name: $('groupName').value });
    $('groupName').value = '';
    place = 'group:' + g.id;
    await refresh();
  })();
};
document.addEventListener('library', () => refresh().catch(() => {}));
refresh().catch((e) => showError(e.message));

// Until Claude Code or Codex is ready, the home page shows how to connect one of them.
function command(text) {
  const copy = el('button', { textContent: t('setup.copy') });
  copy.onclick = attempt(async () => { await navigator.clipboard.writeText(text); copy.textContent = t('setup.copied'); setTimeout(() => { copy.textContent = t('setup.copy'); }, 1500); });
  return el('div', { className: 'command' }, el('code', { textContent: text }), copy);
}

async function setup() {
  const box = $('setup'), { windows, tools } = await api('GET', '/api/setup');
  box.hidden = tools.some((x) => x.ready);
  if (!box.hidden) {
    const again = el('button', { className: 'primary', textContent: t('sub.check') });
    again.onclick = attempt(async () => { again.disabled = true; again.textContent = t('sub.checking'); try { await setup(); } finally { again.disabled = false; again.textContent = t('sub.check'); } });
    const card = (x) => el('section', { className: 'card' }, el('strong', { textContent: TOOL_NAMES[x.id] }), el('small', { textContent: t(x.id === 'claude' ? 'setup.planClaude' : 'setup.planCodex') }),
      ...(x.installed ? [el('p', { className: 'good', textContent: t('setup.installed') })] : [el('p', { textContent: '1. ' + t('setup.install') }), command(x.install)]),
      el('p', { textContent: (x.installed ? '' : '2. ') + t('setup.login') }), command(x.login),
      el('p', {}, el('a', { href: x.guide, target: '_blank', rel: 'noreferrer', textContent: t('setup.guide') })));
    box.replaceChildren(el('h2', { textContent: t('setup.title') }), el('p', { textContent: t('setup.text') }), el('p', { className: 'hint', textContent: t(windows ? 'setup.windows' : 'setup.terminal') }),
      el('div', { className: 'cards' }, ...tools.map(card)), el('div', { className: 'row' }, again));
  }
}
setup().catch((e) => showError(e.message));
addEventListener('focus', () => { if (!$('setup').hidden) setup().catch(() => {}); }); // back from the terminal
document.addEventListener('settings-saved', () => setup().catch(() => {}));
