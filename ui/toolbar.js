'use strict';
const address = $('address');
const HOME_ICON = 'M2.5 7.5 8 2.5l5.5 5M4 6.5v7h8v-7M6.8 13.5v-4h2.4v4';
fillTargets($('lang'), LOCALE.target);
$('lang').onchange = () => readacross.send('target', $('lang').value);
let shown = null; // what is shown now: typed text is not overwritten
let drawn = '';

function drawTabs(s) {
  const key = JSON.stringify([s.tabs, s.active]);
  if (key === drawn) return;
  drawn = key;
  $('strip').replaceChildren(...s.tabs.map((x) => {
    const home = x.kind === 'home';
    const title = home ? t('tabs.home') : x.title;
    const open = el('button', { type: 'button', className: 'open', title, role: 'tab' });
    open.setAttribute('aria-selected', x.id === s.active);
    if (home) { open.append(icon(HOME_ICON)); open.setAttribute('aria-label', title); }
    else {
      const mark = x.icon ? el('img', { src: x.icon, alt: '' }) : icon(ICONS[x.kind === 'web' ? 'page' : x.kind]);
      if (x.icon) mark.onerror = () => mark.replaceWith(icon(ICONS.page));
      open.append(mark, el('span', { textContent: title }));
    }
    open.onclick = () => readacross.send('activate', x.id);
    const tab = el('div', { className: 'tab' + (home ? ' home' : '') + (x.id === s.active ? ' current' : '') + (x.loading ? ' busy' : '') }, open);
    if (!home) {
      const shut = el('button', { type: 'button', className: 'shut', title: t('tabs.close') }, icon('m5 5 6 6m0-6-6 6'));
      shut.setAttribute('aria-label', t('tabs.close') + ': ' + title);
      shut.onclick = () => readacross.send('close', x.id);
      tab.append(shut);
      tab.onauxclick = (e) => { if (e.button === 1) readacross.send('close', x.id); };
    }
    return tab;
  }));
  $('strip').querySelector('.current')?.scrollIntoView({ inline: 'nearest' });
}

readacross.onState((s) => {
  $('go').hidden = !s.offer;
  $('bar').hidden = s.compact;
  drawTabs(s);
  const at = s.active + ' ' + s.url;
  if (at !== shown) { shown = at; address.value = s.url; noteTyped(); }
  $('lang').value = s.target;
  $('back').disabled = !s.back;
  $('forward').disabled = !s.forward;
  $('reload').classList.toggle('stop', s.loading);
  $('reload').title = t(s.loading ? 'bar.stop' : 'menu.reload');
  $('reload').setAttribute('aria-label', $('reload').title);
  $('bookmark').disabled = !s.canBookmark;
  $('bookmark').classList.toggle('on', s.bookmarked);
  $('bookmark').setAttribute('aria-pressed', s.bookmarked);
  for (const k of ['groups', 'save', 'print']) $(k).disabled = !s.item;
  $('save').classList.toggle('stop', s.flash === 'saved');
  $('translate').disabled = s.busy;
  $('translate').textContent = t(s.busy ? 'bar.loading' : 'bar.prepare');
});
// A typed or pasted address can also go straight to translation without opening the page.
let typed = false;
function noteTyped() {
  const now = /^(https?:\/\/)?[^\s/]+\.[^\s/.]{2,}(\/\S*)?$/i.test(address.value.trim());
  if (now !== typed) { typed = now; readacross.send('typed', now); }
}
address.oninput = noteTyped;
readacross.onFocus(() => { address.focus(); address.select(); });

$('bar').onsubmit = (e) => { e.preventDefault(); readacross.send('open', address.value); };
$('translate').onclick = () => { if (address.value.trim()) readacross.send('prepare', address.value); else address.focus(); };
for (const a of ['back', 'forward', 'reload', 'newTab', 'bookmark', 'groups', 'save', 'print', 'menu']) $(a).onclick = () => readacross.send(a);
address.addEventListener('focus', () => setTimeout(() => address.select()));
address.focus();
