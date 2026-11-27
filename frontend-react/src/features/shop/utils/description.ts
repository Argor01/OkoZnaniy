import { articleText, cleanArticleHtml } from '@/features/knowledge/components/articleContent';

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function decodeEntities(value: string): string {
  const area = document.createElement('textarea');
  area.innerHTML = value;
  return area.value;
}

// Пункт закончен, если строка кончается номером страницы, знаком препинания или скобкой.
const ITEM_END = /[\d.!?:;…)»]\s*$/;
// Строка из одного номера («2.1», «Глава 1.») — начало пункта, его текст идёт следом.
const NUMBERING = /^((\d+\.)*\d+\.?|(глава|раздел|часть)\s+[\dIVXLC]+\.?)$/i;
const isHeading = (line: string) =>
  !/^\d/.test(line) && line.length <= 40 && line.split(' ').length <= 3 && line === line.toUpperCase() && /[A-ZА-ЯЁ]/.test(line);

/** Старые описания вставлялись из Word обычным текстом: переносы внутри пункта
 *  там случайные. Склеиваем строку с предыдущей, пока пункт не закончен, а пустые
 *  строки, заголовки и пункты оглавления оставляем отдельными абзацами. */
export function legacyDescriptionHtml(value: string): string {
  const blocks: string[] = [];
  let current = '';
  for (const raw of decodeEntities(value || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) { if (current) blocks.push(current); current = ''; continue; }
    if (!current) current = line;
    else if (NUMBERING.test(current)) current += ` ${line}`;
    else if (ITEM_END.test(current) || isHeading(current) || isHeading(line)) { blocks.push(current); current = line; }
    else current += ` ${line}`;
  }
  if (current) blocks.push(current);
  return blocks.map(block => `<p>${escape(block)}</p>`).join('');
}

export function shopDescriptionHtml(value: string | undefined, format?: string): string {
  return format === 'html' ? cleanArticleHtml(value || '') : legacyDescriptionHtml(value || '');
}

export function shopDescriptionText(value: string | undefined, format?: string): string {
  return articleText(shopDescriptionHtml(value, format), 'html');
}
