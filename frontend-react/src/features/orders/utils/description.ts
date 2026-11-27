import { cleanArticleHtml } from '@/features/knowledge/components/articleContent';

const escape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Короткая строка без знака конца предложения — это заголовок раздела. */
const isHeadingLine = (line: string) =>
  line.length <= 60 && !/[.!?]$/.test(line) && !/^[•\-*–]\s*/.test(line);

/** Старые заказы сохранялись обычным текстом: переносы, пустые строки и
 *  пункты через «•». Превращаем это в абзацы, заголовки и списки, не меняя
 *  сам текст в базе. */
export function legacyOrderDescriptionHtml(value: string): string {
  const lines = String(value || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let bullets: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(`<p>${paragraph.join('<br>')}</p>`);
      paragraph = [];
    }
  };
  const flushBullets = () => {
    if (bullets.length) {
      blocks.push(`<ul>${bullets.map((item) => `<li>${item}</li>`).join('')}</ul>`);
      bullets = [];
    }
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushParagraph();
      flushBullets();
      continue;
    }
    if (/^[•\-*–]\s*/.test(line)) {
      flushParagraph();
      bullets.push(escape(line.replace(/^[•\-*–]\s*/, '')));
      continue;
    }
    flushBullets();
    if (isHeadingLine(line)) {
      flushParagraph();
      blocks.push(`<h3>${escape(line)}</h3>`);
      continue;
    }
    paragraph.push(escape(line));
  }
  flushParagraph();
  flushBullets();
  return blocks.join('');
}

export function orderDescriptionHtml(value: string | undefined, format?: string): string {
  return format === 'html' ? cleanArticleHtml(value || '') : legacyOrderDescriptionHtml(value || '');
}
