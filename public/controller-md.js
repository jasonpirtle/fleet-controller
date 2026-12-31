// Safe markdown renderer lifted from Helm (8284ac6:public/js/md.js).
// Everything is HTML-escaped with h() first; only fixed structural tags and http(s)/mailto links are emitted.
import { h } from './controller-api.js';

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

function inline(s) {
  // s is already escaped; code spans are lifted out first so their contents stay literal.
  const spans = [];
  s = s.replace(/`([^`\n]+)`/g, (_, c) => { spans.push(`<code>${c}</code>`); return `\u0000${spans.length - 1}\u0000`; });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, text, href) => {
    const url = href.replace(/&amp;|&#38;/g, '&');
    return SAFE_LINK.test(url) ? `<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : m;
  });
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => spans[+i]);
}

/** Render markdown text to safe HTML. An unclosed ``` fence (a reply still streaming) renders as code. */
export function md(src) {
  const blocks = [];
  let text = String(src ?? '').replace(/\r\n?/g, '\n').replace(/```([\w+-]*)[^\S\n]*\n([\s\S]*?)(?:```|$)/g, (_, lang, code) => {
    blocks.push(
      `<pre class="chat-code"><div class="chat-code-head"><span>${h(lang || 'text')}</span><button type="button" class="chat-copy-btn" data-copy-code>Copy</button></div><code>${h(code.replace(/\n$/, ''))}</code></pre>`,
    );
    return `\n\u0001${blocks.length - 1}\u0001\n`;
  });
  text = h(text);

  const out = [];
  let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  let para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join('<br>'))}</p>`); para = []; } };

  const isRow = l => /^\s*\|.*\|\s*$/.test(l);
  const isDivider = l => /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(l);
  const cells = l => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));

  const source = text.split('\n');
  for (let i = 0; i < source.length; i++) {
    const line = source[i];
    let m;
    if (!line.trim()) { flush(); closeList(); continue; }
    if ((m = line.match(/^\u0001(\d+)\u0001$/))) { flush(); closeList(); out.push(blocks[+m[1]]); continue; }
    if ((m = line.match(/^(#{1,4})\s+(.+)$/))) { flush(); closeList(); out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`); continue; }
    if ((m = line.match(/^\s*[-*]\s+(.+)$/))) { flush(); if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.+)$/))) { flush(); if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = line.match(/^(&gt;|&#62;)\s?(.*)$/))) { flush(); closeList(); out.push(`<blockquote>${inline(m[2])}</blockquote>`); continue; }
    if (isRow(line) && isDivider(source[i + 1] || '')) {
      flush(); closeList();
      const head = cells(line);
      const rows = [];
      let j = i + 2;
      while (j < source.length && isRow(source[j])) { rows.push(cells(source[j])); j++; }
      out.push(`<table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead>`
        + `<tbody>${rows.map(r => `<tr>${head.map((_, k) => `<td>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      i = j - 1;
      continue;
    }
    closeList();
    para.push(line);
  }
  flush(); closeList();
  return out.join('');
}
