'use strict';
// The strip above the Google page: what is explained, remember the selection, close.
const load = () => api('GET', '/api/side').then((s) => { $('term').textContent = s.term; $('note').textContent = '';
  document.body.classList.toggle('folded', s.folded); $('fold').title = $('fold').ariaLabel = t(s.folded ? 'common.unfold' : 'common.fold'); });
$('keep').onclick = async () => {
  $('note').className = '';
  try { await api('POST', '/api/side/keep'); $('note').textContent = t('side.kept'); }
  catch (e) { $('note').className = 'error'; $('note').textContent = e.message; }
};
$('tab').onclick = () => api('POST', '/api/side/tab').catch(() => {});
$('fold').onclick = () => api('POST', '/api/side/fold').catch(() => {});
$('shut').onclick = () => api('POST', '/api/side/close').catch(() => {});
// The left edge changes the width. The page moves together with the edge, so count from the screen.
let next = null;
const send = async () => { while (next !== null) { const width = next; next = -1; await api('PUT', '/api/side/width', { width }).catch(() => {}); if (next === -1) next = null; } };
$('grip').onpointerdown = (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  $('grip').setPointerCapture(e.pointerId);
  const size = innerWidth, from = e.screenX;
  $('grip').onpointermove = (m) => { const idle = next === null; next = Math.max(0, size + from - m.screenX); if (idle) send(); };
};
$('grip').onlostpointercapture = () => { $('grip').onpointermove = null; };
$('grip').ondblclick = () => api('PUT', '/api/side/width', { width: null }).catch(() => {});
document.addEventListener('side', load);
load();
