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
document.addEventListener('side', load);
load();
