import DOMPurify from 'dompurify';
export const ARTICLE_TAGS = ['p','div','br','h2','h3','strong','b','em','i','u','s','strike','ul','ol','li','blockquote','pre','code','hr','a','img'];
export function articleLink(value: string): string | null {
  let address = value.trim();
  if (!address || /[\s\u0000-\u001f\u007f-\u009f]/.test(address)) return null;
  if (/^(?:www\.|[a-z\d\u0400-\u04ff][a-z\d.\-\u0400-\u04ff]*\.[a-z\u0400-\u04ff]{2,}(?:[/:?#]|$))/i.test(address)) address = `https://${address}`;
  try {
    const url = new URL(address);
    if (['http:', 'https:'].includes(url.protocol) && url.hostname && !url.username && !url.password) return url.href;
    if (url.protocol === 'mailto:' && url.pathname.includes('@')) return address;
  } catch { /* Invalid address. */ }
  return null;
}
export function cleanArticleHtml(value: string): string {
  const container = document.createElement('div');
  container.innerHTML = DOMPurify.sanitize(value, { ALLOWED_TAGS: ARTICLE_TAGS, ALLOWED_ATTR: ['href','src','alt'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });
  container.querySelectorAll('a').forEach(anchor => {
    const href = articleLink(anchor.getAttribute('href') || '');
    if (!href) anchor.replaceWith(...Array.from(anchor.childNodes));
    else { anchor.setAttribute('href', href); anchor.setAttribute('target', '_blank'); anchor.setAttribute('rel', 'noopener noreferrer nofollow ugc'); }
  });
  container.querySelectorAll('img').forEach(image => {
    const src = image.getAttribute('src') || '';
    if (!/^\/media\/knowledge\/article-images\/[0-9]+\/[0-9a-f]{32}\.(?:jpg|png|webp)$/.test(src)) image.remove();
    else {
      image.setAttribute('alt', (image.getAttribute('alt') || '').slice(0, 500));
      image.setAttribute('loading', 'lazy'); image.setAttribute('decoding', 'async');
    }
  });
  return container.innerHTML;
}
export function articleText(value: string, format?: string): string {
  if (format !== 'html') return value || '';
  const container = document.createElement('div'); container.innerHTML = cleanArticleHtml(value || '');
  container.querySelectorAll('br').forEach(el => el.replaceWith('\n'));
  container.querySelectorAll('p,div,h2,h3,li,blockquote,pre').forEach(el => el.append('\n'));
  return (container.textContent || '').replace(/\u200b/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
const escape = (s: string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export function articleHtml(value: string, format?: string): string {
  const container = document.createElement('div');
  container.innerHTML = format === 'html' ? cleanArticleHtml(value || '') : `<p>${escape(value || '').replace(/\r?\n/g,'<br>')}</p>`;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT); const nodes: Text[] = [];
  while (walker.nextNode()) { const node=walker.currentNode as Text; if (!node.parentElement?.closest('a,code,pre')) nodes.push(node); }
  for (const node of nodes) {
    const value = node.data; const pattern = /\b(?:https?:\/\/|www\.)[^\s<>]+/gi; let match; let previous = 0; const fragment = document.createDocumentFragment(); let found = false;
    while ((match=pattern.exec(value))) {
      let label = match[0].replace(/[.,;:!?]+$/g,'');
      while (label.endsWith(')') && (label.match(/\)/g)||[]).length > (label.match(/\(/g)||[]).length) label=label.slice(0,-1);
      const href=articleLink(label); if (!href) continue;
      found = true;fragment.append(value.slice(previous, match.index));const a=document.createElement('a');a.href=href;a.textContent=label;a.target='_blank';a.rel='noopener noreferrer nofollow ugc';fragment.append(a);previous=match.index+label.length;
    }
    if(found){fragment.append(value.slice(previous));node.replaceWith(fragment);}
  }
  return container.innerHTML;
}
