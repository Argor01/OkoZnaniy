import React from 'react';
// Render text nodes, never HTML. Only HTTP(S) links are actionable.
export function MessageText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  const pattern = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > 0 && /[\w@:]/.test(text[start - 1])) continue;
    let label = match[0].replace(/[.,!?;:]+$/, '');
    while (label.endsWith(')') && (label.match(/\)/g)?.length || 0) > (label.match(/\(/g)?.length || 0)) label = label.slice(0, -1);
    parts.push(text.slice(offset, start));
    try {
      const url = new URL(label.startsWith('www.') ? `https://${label}` : label);
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error('Invalid URL');
      parts.push(<a key={start} href={url.href} target="_blank" rel="noopener noreferrer nofollow" onClick={e => e.stopPropagation()} style={{ color: 'inherit', textDecoration: 'underline', overflowWrap: 'anywhere' }}>{label}</a>);
    } catch { parts.push(label); }
    offset = start + label.length;
  }
  parts.push(text.slice(offset));
  return <>{parts}</>;
}
