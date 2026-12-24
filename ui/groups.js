'use strict';
// The "add to groups" dialog. Shared by the toolbar and the home page.
function pickGroups({ item, groups, checked }, done) {
  const list = el('div', { className: 'picks' });
  const row = (g, on) => el('label', { className: 'check' }, el('input', { type: 'checkbox', value: g.id, checked: on }), g.name);
  list.append(...groups.map((g) => row(g, checked.includes(g.id))));
  const none = el('p', { className: 'hint', textContent: t('groups.none'), hidden: groups.length > 0 });
  const name = el('input', { placeholder: t('groups.newName'), maxLength: 80, ariaLabel: t('groups.newName') });
  const err = el('p', { className: 'error', hidden: true });
  const fail = (e) => { err.textContent = e.message; err.hidden = false; };
  const add = async () => {
    if (!name.value.trim()) return;
    const g = await api('POST', '/api/groups', { name: name.value });
    list.append(row(g, true));
    none.hidden = true;
    name.value = '';
  };
  const plus = el('button', { type: 'button', textContent: t('groups.create') });
  plus.onclick = () => add().catch(fail);
  const cancel = el('button', { type: 'button', textContent: t('common.cancel') });
  const form = el('form', {}, el('h2', { textContent: t('groups.pick') }), el('p', { className: 'hint', textContent: item.title }), none, list,
    el('div', { className: 'row' }, name, plus), err, el('div', { className: 'row end' }, el('button', { className: 'primary', textContent: t('common.save') }), cancel));
  const d = el('dialog', { className: 'small' }, form);
  name.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add().catch(fail); } };
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await add(); // a typed name counts even without pressing "Create"
      await api('POST', '/api/groups/assign', { ...item, groups: [...list.querySelectorAll(':checked')].map((x) => x.value) });
      d.close();
    } catch (x) { fail(x); }
  };
  cancel.onclick = () => d.close();
  d.onclose = () => { d.remove(); done(); };
  document.body.append(d);
  d.showModal();
  if (!groups.length) name.focus();
}
