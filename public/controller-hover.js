import { h } from './controller-api.js';

export const currentTickets = (tickets, agent) => (tickets || []).filter(t =>
  !['done', 'cancelled'].includes(String(t.state || '').toLowerCase()) &&
  (t.builder === agent || t.reviewer === agent));

export function inboxState(session, result) {
  if (!session) return { state: 'no-session', message: 'No session is available for this agent.', messages: [] };
  if (result === undefined) return { state: 'loading', message: 'Loading latest messages…', messages: [] };
  if (!result?.ok) return { state: 'error', message: 'Could not read messages.', messages: [] };
  const messages = (result.data || []).map(m => ({
    who: m.role || m.type || 'message',
    text: String(m.text || (Array.isArray(m.content) ? m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') : '') || '').trim(),
  })).filter(m => m.text).slice(0, 3);
  return { state: 'ready', messages };
}

const PR_PATH = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/(\d+)(?:[/?#][^\s]*)?$/i;
export function activityHtml(value, repo) {
  const text = String(value ?? '');
  const link = (label, url) => `<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  const escaped = h(text);
  const urlPattern = /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+(?:[/?#][^\s&lt;&gt;]*)?/gi;
  const markdown = [];
  let html = escaped.replace(/\[([^\]]+)\]\((https:\/\/github\.com\/[^)\s]+)\)/gi, (whole, label, url) => {
    if (!PR_PATH.test(url)) return whole;
    const token = `\u0000${markdown.length}\u0000`;
    markdown.push(link(label, url));
    return token;
  });
  html = html.replace(urlPattern, url => {
    if (!PR_PATH.test(url)) return url;
    return link(url, url);
  });
  html = html.replace(/\u0000(\d+)\u0000/g, (_, i) => markdown[Number(i)]);
  if (repo && ['fleet-api', 'aIOS'].includes(repo)) {
    const base = `https://github.com/jasonpirtle/${repo}`;
    html = html.replace(/\b(?:PR\s*)?#(\d+)\b/gi, (match, number) => link(match, `${base}/pull/${number}`));
  }
  return html;
}
