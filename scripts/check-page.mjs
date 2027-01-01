import { spawn } from 'node:child_process';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createController } from '../server.mjs';

const candidates = [
  process.env.CHROME_PATH,
  process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];
let chromePath;
for (const candidate of candidates.filter(Boolean)) {
  try { await access(candidate); chromePath = candidate; break; } catch {}
}
if (!chromePath) {
  console.error('Chrome not found (set CHROME_PATH to a Chrome or Edge executable).');
  process.exitCode = 1;
} else {
  const freePort = () => new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
  const port = await freePort(), debugPort = await freePort();
  const server = createController({ fleetUrl: 'http://127.0.0.1:1', readOnly: true, notifyIntervalMs: 0 });
  const profile = await mkdtemp(path.join(tmpdir(), 'fleet-controller-page-'));
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    browser = spawn(chromePath, [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu',
      `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
      'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    let endpoint;
    for (let i = 0; i < 100 && !endpoint; i++) {
      if (browser.exitCode !== null) throw new Error(`Chrome exited with code ${browser.exitCode}`);
      try { endpoint = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(); }
      catch { await delay(100); }
    }
    if (!endpoint?.webSocketDebuggerUrl) throw new Error('Chrome DevTools endpoint did not start');
    const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pageErrors = [];
    const pending = new Map();
    ws.onmessage = event => {
      const message = JSON.parse(event.data), item = pending.get(message.id);
      if (message.method === 'Runtime.exceptionThrown') pageErrors.push(message.params.exceptionDetails.text || 'uncaught page exception');
      if (item) { pending.delete(message.id); message.error ? item.reject(new Error(message.error.message)) : item.resolve(message.result); }
    };
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const current = ++id;
      pending.set(current, { resolve, reject });
      ws.send(JSON.stringify({ id: current, method, params }));
    });
    await command('Page.enable');
    await command('Runtime.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: "window.__pageErrors=[];addEventListener('error',e=>window.__pageErrors.push(e.message));addEventListener('unhandledrejection',e=>window.__pageErrors.push(String(e.reason)));" });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 680, deviceScaleFactor: 1, mobile: false });
    await command('Page.navigate', { url: `http://127.0.0.1:${port}/?sample` });
    await delay(900);
    let bad = false;
    const views = ['circles', 'map', 'pipelines', 'constellation'];
    for (const width of [1280, 390]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height: 680, deviceScaleFactor: 1, mobile: width < 500 });
      for (const view of views) {
        const selector = `[data-view="topology"]`;
        const js = `(() => {
          document.querySelector(${JSON.stringify(selector)})?.click();
          document.querySelector('[data-topo-lens="${view}"]')?.click();
          const nodes = [...document.querySelectorAll('#topo .circle-row .circle-ticket > *, #topo .circle-step > *, #topo .circle-details')];
          const clipped = nodes.filter(e => {
            const s=getComputedStyle(e), clippedWithEllipsis=s.textOverflow==='ellipsis'||Number(s.webkitLineClamp)>0||(s.display==='-webkit-box'&&s.overflow==='hidden');
            const overflowX=e.scrollWidth>e.clientWidth+1 && !clippedWithEllipsis;
            return overflowX || (!clippedWithEllipsis && e.scrollHeight>e.clientHeight+1);
          }).map(e => e.className?.baseVal || e.className || e.tagName);
          const overlaps=[];
          for(const row of document.querySelectorAll('#topo .circle-row')){
            const items=[...row.querySelectorAll(':scope > .circle-ticket, :scope > .circle-steps > .circle-step, :scope > .circle-details')];
            for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){
              const a=items[i].getBoundingClientRect(),b=items[j].getBoundingClientRect();
              if(a.width&&b.width&&a.right>b.left+1&&b.right>a.left+1&&a.bottom>b.top+1&&b.bottom>a.top+1)overlaps.push(row.dataset.circleRow);
            }
          }
          const report = { view: document.querySelector('[data-topo-lens="${view}"]')?.textContent || 'missing', sideways: document.documentElement.scrollWidth > innerWidth, clipped, overlaps, errors: window.__pageErrors||[] };
          if (${JSON.stringify(view)} === 'circles') {
            const rows=[...document.querySelectorAll('#topo .circle-row')];
            report.circleRows=rows.map(row=>{
              const steps=[...row.querySelectorAll('.circle-step')], centers=steps.map(step=>{const r=step.querySelector('i').getBoundingClientRect();return r.top+r.height/2;});
              const lines=steps.slice(1).map((step,i)=>{const r=step.getBoundingClientRect(), icon=step.querySelector('i').getBoundingClientRect(), style=getComputedStyle(step,'::before');return Math.abs((r.top+parseFloat(style.top)+1)-(icon.top+icon.height/2));});
              return {id:row.dataset.circleRow,centerOffsets:centers.map(y=>Math.round(Math.abs(y-centers[0])*10)/10),lineOffsets:lines.map(y=>Math.round(y*10)/10),hasRetry:!!row.querySelector('.circle-problem')};
            });
            const retry=report.circleRows.find(row=>row.id==='tkt_sample_problems');
            report.retryRow=retry;
            if(!retry?.hasRetry||report.circleRows.some(row=>row.centerOffsets.length!==5||row.centerOffsets.some(n=>n>2)||row.lineOffsets.some(n=>n>2))) report.circleFailure=true;
            if (${width} === 1280) {
              const heads=[...document.querySelectorAll('#topo .circle-head > span')], steps=[...rows[0]?.querySelectorAll('.circle-step') || []].slice(0,5);
              report.headingOffsets=heads.slice(1,6).map((head,i)=>Math.round(Math.abs(head.getBoundingClientRect().left+head.getBoundingClientRect().width/2-steps[i].getBoundingClientRect().left-steps[i].getBoundingClientRect().width/2)));
              report.mergedRows=document.querySelectorAll('#topo .circle-section + .circle-row').length;
              if(report.headingOffsets.length!==5||report.headingOffsets.some(n=>n>4)||report.mergedRows<1) report.circleFailure=true;
            }
          }
          return report;
        })()`;
        const result = await command('Runtime.evaluate', { expression: js, returnByValue: true });
        const report = result.result.value;
        report.errors.push(...pageErrors.splice(0));
        console.log(`${width}px ${view}: ${JSON.stringify(report)}`);
        if (report.sideways || report.clipped.length || report.overlaps.length || report.errors.length || report.view === 'missing') bad = true;
        if (report.circleFailure) bad = true;
      }
    }
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 680, deviceScaleFactor: 1, mobile: false });
    const opened = (await command('Runtime.evaluate', { expression: `(() => { document.querySelector('[data-view="topology"]')?.click(); document.querySelector('[data-topo-lens="circles"]')?.click(); const b=document.querySelector('#topo .circle-details'); b?.click(); const d=document.querySelector('#topo .circle-detail'); if(d){d.scrollTop=37; window.__circleScroll=d.scrollTop;} return {buttons:document.querySelectorAll('#topo .circle-details').length,open:!!d}; })()`, returnByValue: true })).result.value;
    await command('Runtime.evaluate', { expression: `window.dispatchEvent(new Event('resize'))` });
    await delay(150);
    await command('Runtime.evaluate', { expression: `window.dispatchEvent(new Event('resize'))` });
    await delay(2300);
    const detailsReport = (await command('Runtime.evaluate', { expression: `(() => { const d=document.querySelector('#topo .circle-detail'); const open=!!d; const kept=open&&d.scrollTop===window.__circleScroll; document.querySelector('#topo')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); return {open,kept,closed:!document.querySelector('#topo .circle-detail')}; })()`, returnByValue: true })).result.value;
    console.log(`1280px circles details redraw: ${JSON.stringify(detailsReport)}`);
    if (!detailsReport.open || !detailsReport.kept || !detailsReport.closed) bad = true;
    const outsideReport = (await command('Runtime.evaluate', { expression: `(() => { document.querySelector('[data-topo-lens="circles"]')?.click(); document.querySelector('#topo .circle-details')?.click(); const opened=!!document.querySelector('#topo .circle-detail'); document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); return {opened,closed:!document.querySelector('#topo .circle-detail')}; })()`, returnByValue: true })).result.value;
    console.log(`1280px circles outside close: ${JSON.stringify(outsideReport)}`);
    if (!outsideReport.opened || !outsideReport.closed) bad = true;
    const buttonClose = (await command('Runtime.evaluate', { expression: `(() => { document.querySelector('#topo .circle-details')?.click(); const opened=!!document.querySelector('#topo .circle-detail'); document.querySelector('#topo .circle-close')?.click(); return {opened,closed:!document.querySelector('#topo .circle-detail')}; })()`, returnByValue: true })).result.value;
    console.log(`1280px circles button close: ${JSON.stringify(buttonClose)}`);
    if (!buttonClose.opened || !buttonClose.closed) bad = true;
    ws.close();
    if (bad) process.exitCode = 1;
  } catch (error) {
    console.error(`check:page failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (browser && browser.exitCode === null) {
      browser.kill();
      await new Promise(resolve => browser.once('exit', resolve));
    }
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(profile, { recursive: true, force: true });
  }
}
