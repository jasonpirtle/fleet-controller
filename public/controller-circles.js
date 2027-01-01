import { STAGES } from './circles-data.js';
const h = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const duration = ms => { const n = Math.max(0, Math.floor(ms / 1000)); return n < 3600 ? `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, '0')}s` : `${Math.floor(n / 3600)}h ${String(Math.floor(n / 60) % 60).padStart(2, '0')}m`; };
const wiredCanvases = new WeakSet();
const countWords = (kind, n) => kind === 'sent back' ? `sent back ${n} ${n === 1 ? 'time' : 'times'}` : kind === 'blocked' ? `blocked ${n === 1 ? 'once' : `${n} times`}` : `stopped ${n} ${n === 1 ? 'time' : 'times'}`;
const labels = { plan: 'Plan', build: 'Build', test: 'Test', accept: 'Accept', merged: 'Merged' };
function stepHtml(flow, name, now) {
  const step = flow.steps[name], trouble = Object.values(flow.trouble[name] || {}).reduce((n, x) => n + x, 0);
  if (!step) return `<span class="circle-step waiting"><i aria-hidden="true"></i><b>${labels[name]}</b></span>`;
  const active = step.state === 'live' || step.state === 'blocked' || step.state === 'wait';
  const size = active ? ' current' : '';
  const value = step.state === 'live' ? duration(now - step.from + (step.ms || 0)) : step.state === 'blocked' ? '!' : step.state === 'wait' ? '…' : step.state === 'bad' ? '×' : '✓';
  const retries = step.rounds > 1 ? `${step.rounds}${step.rounds === 2 ? 'nd' : step.rounds === 3 ? 'rd' : 'th'} try` : '';
  const summary = Object.entries(flow.trouble[name] || {}).map(([kind, n]) => countWords(kind, n)).join(' · ');
  return `<span class="circle-step ${h(name)} ${h(step.state)}${size}${step.state === 'blocked' || trouble ? ' problem' : ''}"><i aria-hidden="true"${step.state === 'live' ? ` data-circle-clock="${step.from}" data-clock-base="${step.ms || 0}"` : ''}>${h(value)}</i><b>${labels[name]}</b>${step.who ? `<span class="circle-agent" title="${h(step.who)}">${h(step.who)}</span><small${step.state === 'live' ? ` data-circle-agent-clock="${step.from}" data-clock-base="${step.ms || 0}"` : ''}>${duration(step.state === 'live' ? now - step.from + (step.ms || 0) : step.ms || 0)}</small>` : ''}${retries ? `<small class="circle-problem">${retries}</small>` : ''}${summary ? `<small class="circle-problem">${h(summary)}</small>` : ''}</span>`;
}
function details(flow) {
  const desc = flow.text.split('\n').slice(1).join('\n').trim() || flow.text;
  return `<section class="circle-detail" role="dialog" aria-modal="true" aria-label="Ticket details"><button type="button" class="circle-close" aria-label="Close details">✕</button><h2>${h(flow.title)}</h2><p class="mono">${h(flow.id)} · ${h(flow.project)}</p><p class="circle-description">${h(desc)}</p>${flow.why ? `<p class="circle-blocked-reason">${h(flow.why)}</p>` : ''}<div class="circle-tries"><table><thead><tr><th>Step</th><th>Agent</th><th>Model</th><th>Time</th><th>Result</th></tr></thead><tbody>${flow.tries.map(t => `<tr><td>${h(t.stage)}</td><td>${h(t.who)}</td><td>${h(t.model || 'not recorded')}</td><td>${t.ms == null ? 'running' : duration(t.ms)}</td><td>${h(t.result)}</td></tr>`).join('')}</tbody></table></div></section>`;
}
export function renderCircles(canvas, flows, now, unreadable = false) {
  const done = flows.filter(f => f.state === 'done'), running = flows.filter(f => f.state !== 'done');
  const flowHtml = f => {
    const issueCounts = Object.values(f.trouble).flatMap(Object.entries).reduce((sum, [, n]) => sum + n, 0);
    const issueText = issueCounts ? `${issueCounts} problem${issueCounts === 1 ? '' : 's'}` : 'clean run';
    return `<article class="circle-row" tabindex="0" data-circle-row="${h(f.id)}" aria-label="${h(`${f.title}, ${f.id}, ${f.project}`)}"><div class="circle-ticket"><strong title="${h(f.title)}">${h(f.title)}</strong><span class="mono">${h(f.id)}</span><span title="${h(f.project)}">${h(f.project)}</span><small>${f.why ? `<span class="circle-blocked-reason">${h(f.why)}</span> · ` : ''}Total <span data-circle-total="${f.from}">${duration(now - f.from)}</span>${f.state === 'done' ? ` · ${issueText}` : ''}</small></div><div class="circle-steps">${STAGES.map(s => stepHtml(f, s, now)).join('')}</div><button type="button" class="circle-details" data-circle-details="${h(f.id)}">Details</button></article>`;
  };
  canvas.innerHTML = `<div class="circles-view">${unreadable ? '<p class="circle-blocked-reason" role="status">Cannot read tickets from fleet-api. Showing the last rows.</p>' : ''}<div class="circle-head">${STAGES.map(s => `<span>${labels[s]}</span>`).join('')}</div>${running.map(flowHtml).join('')}${done.length ? `<h2 class="circle-section">Merged · last 6 hours</h2>${done.map(flowHtml).join('')}` : ''}${flows.length ? '' : '<p class="circle-empty">Nothing is being built</p>'}<p class="circle-hint" id="circle-hint" aria-live="polite">Point to a ticket to see its full name.</p><div class="circle-dialog-host"></div></div>`;
  const hint = canvas.querySelector('#circle-hint');
  for (const row of canvas.querySelectorAll('[data-circle-row]')) {
    const f = flows.find(item => item.id === row.dataset.circleRow);
    row.addEventListener('pointerenter', () => { hint.textContent = f.title; });
    row.addEventListener('focus', () => { hint.textContent = f.title; });
  }
  const host = canvas.querySelector('.circle-dialog-host');
  if (!host) return;
  canvas.querySelectorAll('[data-circle-row]').forEach(row => row.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.target.closest('button')) open(row.dataset.circleRow);
  }));
  const close = () => { host.innerHTML = ''; };
  const open = id => { const f = flows.find(item => item.id === id); if (!f) return; host.innerHTML = details(f); host.querySelector('.circle-close').focus(); };
  canvas.querySelectorAll('[data-circle-details]').forEach(button => button.addEventListener('click', () => open(button.dataset.circleDetails)));
  canvas.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  host.addEventListener('click', event => { if (event.target.closest('.circle-close')) close(); });
  canvas.addEventListener('click', event => { if (host.firstElementChild && !event.target.closest('.circle-detail') && !event.target.closest('[data-circle-details]')) close(); });
  if (!wiredCanvases.has(canvas)) {
    wiredCanvases.add(canvas);
    canvas.ownerDocument?.addEventListener('pointerdown', event => {
      if (host.firstElementChild && !event.target.closest?.('.circle-detail') && !event.target.closest?.('[data-circle-details]')) close();
    });
  }
}
export function updateCircleClocks(canvas, now = Date.now()) {
  for (const element of canvas.querySelectorAll('[data-circle-clock], [data-circle-agent-clock], [data-circle-total]')) {
    const started = Number(element.dataset.circleClock || element.dataset.circleAgentClock || element.dataset.circleTotal);
    element.textContent = duration(now - started + Number(element.dataset.clockBase || 0));
  }
}
