import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [css, html, controller] = await Promise.all([
  readFile(new URL('../public/controller.css', import.meta.url), 'utf8'),
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/controller.js', import.meta.url), 'utf8'),
]);

const rule = (selector, source = css) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] || '';
};
const lastRule = selector => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g'))].at(-1)?.[1] || '';
};
const media = query => {
  const start = css.indexOf(`@media ${query} {`);
  if (start < 0) return '';
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  return '';
};

test('Test mode banner preserves desktop layout and only pins the banner at narrow widths', () => {
  const app = rule('.app');
  assert.match(app, /height:\s*100vh/);
  assert.match(app, /grid-template-rows:\s*52px\s+auto\s+minmax\(0,\s*1fr\)/);

  const headerStart = html.indexOf('<header class="topbar">');
  const bannerStart = html.indexOf('<div class="test-banner"');
  const headerEnd = html.indexOf('</header>');
  const shellStart = html.indexOf('<main class="shell">');
  assert.ok(headerStart >= 0 && headerEnd < bannerStart && bannerStart < shellStart);

  const banner = rule('.test-banner');
  assert.match(banner, /grid-row:\s*2/);
  assert.match(banner, /grid-column:\s*1\s*\/\s*-1/);
  assert.match(rule('.shell'), /grid-row:\s*3/);
  assert.match(html.slice(bannerStart, html.indexOf('>', bannerStart)), /role="status"/);
  assert.match(html.slice(bannerStart, html.indexOf('</div>', bannerStart)), /TEST MODE/);
  assert.match(html.slice(bannerStart, html.indexOf('>', bannerStart)), /\shidden(?:\s|$)/);

  const topbar = rule('.topbar');
  assert.doesNotMatch(topbar, /flex-wrap/);
  const mobileLayout = media('(max-width: 1060px)');
  assert.match(rule('.app', mobileLayout), /grid-template-rows:\s*auto\s+auto\s+auto/);
  assert.match(mobileLayout, /\.test-banner\s*\{\s*position:\s*sticky;\s*top:\s*0;\s*z-index:\s*30;\s*\}/);
  assert.doesNotMatch(mobileLayout, /\.topbar\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
});

test('desktop header controls and sample connection label stay on one line', () => {
  const desktop = media('(min-width: 1061px)');
  assert.match(desktop, /\.topbar\s*\{\s*min-width:\s*0;\s*\}/);
  assert.match(desktop, /\.brand\s*\{\s*flex:\s*0\s+1\s+auto;\s*min-width:\s*0;\s*overflow:\s*hidden;\s*\}/);
  assert.match(desktop, /\.cmd-btn,\s*\.tab,\s*\.brand-name\s*\{\s*white-space:\s*nowrap;\s*\}/);
  assert.match(desktop, /\.top-right,\s*\.tabs\s*\{\s*flex-shrink:\s*0;\s*\}/);
  assert.match(desktop, /#quota-strip\s*\{\s*min-width:\s*0;\s*flex-shrink:\s*1;\s*overflow:\s*hidden;\s*text-overflow:\s*ellipsis;\s*white-space:\s*nowrap;\s*\}/);
  assert.match(desktop, /\.api-tag,\s*\.logo,\s*\.brand-name\s*\{\s*flex-shrink:\s*0;\s*\}/);
  assert.match(controller, /textContent\s*=\s*'Sample data'/);
  assert.doesNotMatch(controller, /textContent\s*=\s*'Sample data, nothing is sent'/);
});

test('Jay PA layout at 1280x680 keeps its header visible and composer controls reachable', () => {
  assert.match(controller, /if \(on\('#open-assistant'\)\) return assistant\.toggleJayAssistant\(\)/);
  assert.match(css, /\.shell\.has-assistant\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+490px/);
  assert.match(css, /\.assistant-panel\s*\{[^}]*min-height:\s*0[^}]*overflow:\s*hidden/);
  assert.match(css, /\.assistant-shell\.jay-pa-mode\s*\{[^}]*grid-template-rows:\s*auto minmax\(0,\s*1fr\)/);
  assert.match(css, /\.assistant-shell\.jay-pa-mode \.chat-pane\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column/);
  assert.match(css, /\.assistant-shell\.jay-pa-mode \.chat-transcript\s*\{[^}]*flex:\s*1 1 auto[^}]*min-height:\s*0/);
  assert.match(css, /\.assistant-shell\.jay-pa-mode \.chat-composer\s*\{[^}]*flex:\s*0 0 auto/);
  assert.match(css, /\.chat-transcript\s*\{[^}]*overflow-y:\s*auto/);
});

test('Assistant is the primary header action while New ticket remains keyboard-accessible', () => {
  assert.match(html, /<button[^>]*class="cmd-btn primary" id="open-assistant"[^>]*>Assistant/);
  assert.doesNotMatch(html, /id="new-ticket"/);
  assert.match(controller, /\{ label: 'New ticket', hint: 'T', run: newTicket \}/);
  assert.match(controller, /if \(k === 'T'\) return newTicket\(\)/);
});

test('topology SVG size comes from its attributes, not a CSS width or height rule', () => {
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  for (const [, selector, declarations] of rules) {
    if (!selector.includes('svg') || selector.includes('.radial-menu')) continue;
    assert.doesNotMatch(declarations, /(?:^|;)\s*(?:min-|max-)?(?:width|height)\s*:/, selector.trim());
  }
});

test('topology labels and agent typography are large enough for the enlarged circles', () => {
  assert.match(rule('.t-branch-title'), /font-size:\s*12px/);
  assert.match(rule('.t-branch-number'), /font-size:\s*12px/);
  assert.match(rule('.t-branch-meta, .t-group-title'), /font-size:\s*12px/);
  assert.match(rule('.t-circle-name'), /font-size:\s*clamp\(12px,/);
  assert.match(rule('.t-circle-status'), /font-size:\s*clamp\(12px,/);
  assert.match(rule('.t-circle .t-initials'), /clamp\(16px,/);
  assert.match(lastRule('.t-card-name'), /font-size:\s*13\.5px/);
  assert.match(lastRule('.t-card-sub, .t-micro, .t-ctx-pct'), /font-size:\s*12\.5px/);
  assert.match(lastRule('.pipe-request'), /font-size:\s*15px/);
  assert.match(lastRule('.pipe-step-name'), /font-size:\s*14\.5px/);
  assert.match(lastRule('.pipe-step-meta'), /font-size:\s*13px/);
});

test('topology lens switch is keyboard-operable, remembers only known views, and Fit preserves readable scale', () => {
  assert.match(html, /id="topo-lens"/);
  assert.match(controller, /const savedTopoLayout = localStorage\.getItem\('fleet-controller-topo-layout-v2'\)/);
  assert.match(controller, /savedTopoLayout === null \? 'circles'/);
  assert.match(controller, /localStorage\.setItem\('fleet-controller-topo-layout-v2', topoLayout\)/);
  assert.match(controller, /const circleClock = setInterval\([\s\S]*?circleClock\?\.unref\?\.\(\)/);
  assert.match(controller, /data-topo-lens="circles"/);
  assert.match(controller, /data-topo-lens="map"/);
  assert.match(controller, /data-topo-lens="pipelines"/);
  assert.match(controller, /data-topo-lens="constellation"/);
  assert.match(controller, /Math\.max\(0\.9, Math\.min\(1, availW \/ L\.width\)\)/);
  assert.match(controller, /data-topo-zoom/);
  assert.match(css, /\.pipe-view\s*\{[^}]*width:\s*100%[^}]*max-width:\s*1060px/);
  assert.match(css, /@media \(max-width: 560px\)[\s\S]*?\.pipe-msg-row\s*\{\s*grid-template-columns:\s*auto minmax\(0,\s*1fr\)/);
  assert.match(controller, /if \(controllerMeta\.readOnly && !SAMPLE\)[\s\S]*?Read-only mode/);
  assert.match(controller, /r = SAMPLE \? \{ ok: true, body: \{\}, sample: true \} : await A\.send\(q\)/);
  assert.match(controller, /A\.continueTicket\(id, \{ note, agent \}\)/);
});

test('topology reserves a stable scrollbar gutter', () => {
  assert.match(rule('.topo-canvas'), /scrollbar-gutter:\s*stable/);
});

test('every drawn topology-prefixed class has a CSS rule or an explicit no-style exemption', () => {
  const noStyle = new Set([
    't-clip-', 't-edge-hit', 't-focus', 't-handoff', 't-node', 't-pool-card',
    't-station', 't-stop-mark', 't-topology', 'topo-has-hover', 't-alert-group',
    't-col-group', 't-stage-bar', 'topo-constellation', 't-branch-handoff',
  ]);
  const classes = new Set();
  for (const [, attr] of controller.matchAll(/\bclass=["']([^"']*)["']/g)) {
    const literal = attr.replace(/\$\{[^}]*\}/g, ' ').replace(/\$.*$/g, ' ');
    for (const name of literal.split(/\s+/)) {
      if (/^(?:t-|tt-|thc-|pipe-|topo-)/.test(name)) classes.add(name);
    }
  }
  const missing = [...classes].filter(name => !noStyle.has(name)
    && !new RegExp(`\\.${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(css));
  assert.deepEqual(missing, [], `missing CSS rules for drawn classes: ${missing.join(', ')}`);
});

test('Constellation typography and ticket strip sizing stay scoped to that view', () => {
  assert.match(css, /#topoSvg\.topo-constellation \.t-col-head\s*\{[^}]*font-size:\s*14px/);
  assert.match(css, /#topoSvg\.topo-constellation \.t-col-band\s*\{[^}]*fill:\s*rgba\(255,255,255,\.018\)/);
  assert.match(css, /#topo-tickets\.topo-ticket-strip\s*\{[^}]*flex-wrap:\s*nowrap[^}]*overflow-x:\s*auto/);
  assert.match(css, /#topoSvg\.topo-constellation \.t-edge-badge/);
  assert.match(css, /#topoSvg\.topo-constellation \.t-pool-rule/);
  assert.match(css, /body:has\(#topoSvg\.topo-constellation\) \.topo-hovercard\s*\{[^}]*380px/);
  assert.match(css, /body:has\(#topoSvg\.topo-constellation\) \.thc-title\s*\{[^}]*16px/);
  assert.match(css, /body:has\(#topoSvg\.topo-constellation\) \.thc-alert,[\s\S]*?font-size:\s*14px/);
  assert.match(css, /\.topo-hovercard\s*\{[^}]*width:\s*min\(320px/);
  assert.match(css, /\.thc-title\s*\{[^}]*font-size:\s*13px/);
});

test('topology grid reserves the ticket-strip row and collapses it when hidden', () => {
  assert.match(css, /#view-topology \.topo-wrap\s*\{[^}]*grid-template-rows:\s*auto auto minmax\(0,\s*1fr\) auto/);
  assert.match(css, /#view-topology \.topo-wrap:has\(> #topo-tickets\[hidden\]\)\s*\{[^}]*grid-template-rows:\s*auto minmax\(0,\s*1fr\) auto/);
  assert.match(css, /#topo-tickets\.topo-ticket-strip\[hidden\]\s*\{\s*display:\s*none/);
});

test('Constellation microcopy uses the narrower normal font without changing Map typography', () => {
  assert.match(css, /#topoSvg\.topo-constellation \.t-micro\s*\{[^}]*font-family:\s*var\(--font\)[^}]*font-size:\s*12\.5px/);
  assert.match(css, /\.t-micro \{\s*font:\s*500 10\.5px var\(--mono\)/);
});

test('resize redraw waits for the next layout frame in every view', () => {
  assert.match(controller, /addEventListener\('resize',[\s\S]*?requestAnimationFrame\(\(\) => \{[\s\S]*?if \(view\) \{ draw\(\); assistant\.render\(\); \}/);
});

test('topology movement stops for reduced-motion preferences', () => {
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.t-edge\.dash\s*\{\s*animation:\s*none/);
});

test('Map keeps its original shared typography and key geometry when constellation styles are present', () => {
  assert.match(rule('.chip'), /font-size:\s*11\.5px/);
  assert.match(rule('.t-branch-meta, .t-group-title'), /font-size:\s*12px/);
  assert.match(css, /^\.t-comm-key\s*\{[^}]*font-size:\s*12px/m);
  assert.match(rule('.t-comm-item'), /gap:\s*7px/);
  assert.match(rule('.t-comm-item i'), /width:\s*24px/);
  assert.match(rule('.t-working-ring'), /stroke-width:\s*1\.5/);
  assert.match(rule('.t-selection-ring'), /stroke-width:\s*2/);
  assert.match(rule('.t-alert-text'), /font-size:\s*12px/);
});

test('ticket-seat actions and inspector grids shrink without repeating disabled reasons', () => {
  assert.match(rule('.inspector'), /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(rule('.action-grid'), /repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(rule('.act-btn'), /min-width:\s*0/);
  assert.match(rule('.act-btn'), /white-space:\s*normal/);
  assert.match(controller, /<p class="action-disabled-reason">Unavailable for ticket seats<\/p>/);
  assert.doesNotMatch(controller, /<span class="action-disabled-reason">Unavailable for ticket seats<\/span>/);
});

test('inspector feed is shrinkable and wraps long seat content and links', () => {
  assert.match(rule('.insp-feed'), /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(rule('.insp-feed'), /min-width:\s*0/);
  assert.match(css, /\.insp-feed a,\s*\.insp-feed p,\s*\.insp-feed \.mono,[\s\S]*?overflow-wrap:\s*anywhere/);
});

test('communication lines have keyboard targets, a 14px hit area, and line colors independent of stage colors', () => {
  assert.match(controller, /class="t-handoff" role="button" tabindex="0" data-handoff=/);
  assert.match(css, /\.t-edge-hit\s*\{[^}]*stroke-width:\s*14px/);
  assert.match(controller, /COMM_COLORS/);
  assert.match(controller, /t-comm-key/);
  assert.doesNotMatch(controller, /<path[^>]*title=/);
});

test('context rings rotate around their own SVG circle', () => {
  assert.match(rule('.t-context-ring'), /transform-box:\s*fill-box/);
  assert.match(rule('.t-context-ring'), /transform-origin:\s*center/);
});
