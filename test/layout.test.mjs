import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [css, html] = await Promise.all([
  readFile(new URL('../public/controller.css', import.meta.url), 'utf8'),
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
]);

const rule = (selector, source = css) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] || '';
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
