// One dialog for every form and confirmation. Resolves to {action, values}, or null when closed.
import { h } from './controller-api.js';

function field(f) {
  const id = `f-${f.id}`, required = f.required ? 'required' : '';
  const help = f.help ? `<small id="${id}-help">${h(f.help)}</small>` : '', described = f.help ? `aria-describedby="${id}-help"` : '';
  const control = f.type === 'select'
    ? `<select id="${id}" name="${f.id}" ${required} ${described}>${f.options.map(o => `<option value="${h(o.value)}"${o.value === f.value ? ' selected' : ''}>${h(o.label)}</option>`).join('')}</select>`
    : f.type === 'file' ? `<input type="file" id="${id}" name="${f.id}" ${described}>`
    : f.type === 'list' ? `<input id="${id}" name="${f.id}" list="${id}-list" value="${h(f.value)}" autocomplete="off" spellcheck="false" ${required} ${described}><datalist id="${id}-list">${f.options.map(o => `<option value="${h(o)}"></option>`).join('')}</datalist>`
    : `<textarea id="${id}" name="${f.id}" rows="${f.rows || 4}" ${required} ${described}>${h(f.value)}</textarea>`;
  return `<label for="${id}">${h(f.label)}</label>${control}${help}`;
}

/** `actions`: [{id, label, tone?: go|stop, free?: true skips required fields}]. The first is the default. */
export function ask({ title, text = '', message = '', rows = null, items = null, fields = [], actions = [] }) {
  const d = document.createElement('dialog');
  d.className = 'form';
  d.setAttribute('aria-labelledby', 'ask-title');
  const whoLabel = w => (w === 'user' ? 'Sent to it' : w === 'error' ? 'Error' : 'Its reply');
  d.innerHTML = `<form method="dialog"><h2 id="ask-title">${h(title)}</h2>${text ? `<p>${h(text)}</p>` : ''}
    ${message ? `<div class="inbox-body" role="region" aria-label="Message" tabindex="0">${h(message)}</div>` : ''}
    ${rows ? `<div class="talk" tabindex="0">${rows.map(r => `<div data-who="${h(r.who)}"><b>${r.label ? h(r.label) : whoLabel(r.who)}</b><p>${h(r.text)}</p></div>`).join('') || '<p>Nothing here yet.</p>'}</div>` : ''}
    ${items ? `<div class="inbox-drawer" role="region" aria-label="Items">${items.map(it => `<button type="button" class="drawer-row" data-pick-need="${h(it.id)}"><span class="pill ${it.tone || 'warn'}">${h(it.who)}</span><span class="drawer-text">${h(it.reason)}</span><span class="drawer-age">${h(it.age || '')}</span></button>`).join('') || '<p>None.</p>'}</div>` : ''}
    ${fields.map(field).join('')}
    <div class="acts">${actions.map(a => `<button class="key ${a.tone || ''}" value="${a.id}" ${a.free ? 'formnovalidate' : ''}>${h(a.label)}</button>`).join('')}<button class="key" value="" formnovalidate>${actions.length ? 'Cancel' : 'Close'}</button></div></form>`;
  document.body.append(d);
  const backId = document.activeElement?.id, backFocus = document.activeElement?.dataset?.focus;
  d.showModal();
  const talk = d.querySelector('.talk');
  if (talk) talk.scrollTop = talk.scrollHeight;
  let picked = null;
  if (items) {
    d.addEventListener('click', e => {
      const btn = e.target.closest?.('[data-pick-need]');
      if (btn) { picked = btn.dataset.pickNeed; d.close('pick'); }
    });
  }
  return new Promise(resolve => d.addEventListener('close', () => {
    const form = d.querySelector('form'), values = Object.fromEntries(fields.map(f => [f.id, f.type === 'file' ? form.elements[f.id].files[0] || null : form.elements[f.id].value.trim()]));
    d.remove();
    const target = backId ? document.getElementById(backId) : (backFocus ? document.querySelector(`[data-focus="${CSS.escape(backFocus)}"]`) : null);
    target?.focus();
    if (d.returnValue === 'pick' && picked) return resolve({ action: 'pick', id: picked, values });
    resolve(d.returnValue ? { action: d.returnValue, values } : null);
  }, { once: true }));
}
