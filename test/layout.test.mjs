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

test('Test mode banner preserves the full-height desktop grid and stays pinned on narrow screens', () => {
  const app = rule('.app');
  assert.match(app, /height:\s*100vh/);
  assert.match(app, /grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)/);
  assert.doesNotMatch(app, /grid-template-rows:[^;]*auto[^;]*minmax[^;]*auto/);

  const headerStart = html.indexOf('<header class="topbar">');
  const bannerStart = html.indexOf('<div class="test-banner"');
  const headerEnd = html.indexOf('</header>');
  const shellStart = html.indexOf('<main class="shell">');
  assert.ok(headerStart >= 0 && bannerStart > headerStart && bannerStart < headerEnd);
  assert.ok(shellStart > headerEnd);

  const banner = rule('.test-banner');
  assert.match(banner, /flex:\s*0\s+0\s+100%/);
  assert.match(banner, /order:\s*1/);
  assert.match(html.slice(bannerStart, html.indexOf('>', bannerStart)), /role="status"/);
  assert.match(html.slice(bannerStart, html.indexOf('</div>', bannerStart)), /TEST MODE/);

  const mobileLayout = css.match(/@media \(max-width: 1060px\) \{[\s\S]*?\.topbar \{ position: sticky; top: 0; \}/)?.[0] || '';
  assert.match(mobileLayout, /position:\s*sticky;\s*top:\s*0/);
});
