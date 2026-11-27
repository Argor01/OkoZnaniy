import React, { useEffect, useState } from 'react';
import { Alert, Button, Modal, Space, Typography, Upload, message } from 'antd';
import { apiClient } from '@/api/client';

// Страницу Авито менеджер открывает у себя (закладкой, через буфер или файлом):
// с IP сервера Авито отвечает капчей, а обход блокировок мы не делаем. Разбор как у
// локального сборщика: ссылка на объявление → карточка вокруг неё → поля.

type Item = Record<string, string>;

const IMPORT_HASH = '#avito-import';
const AVITO_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*avito\.ru$/;

// Закладка собирает объявления на открытой выдаче и открывает кабинет с окном импорта.
// Кабинет сообщает «готов», закладка передаёт ему список через postMessage. Если вкладку
// открыть не дали, список копируется в буфер для вставки в окно импорта.
const COLLECTOR = String.raw`(()=>{try{if(!/(^|\.)avito\.ru$/.test(location.hostname)){alert('Откройте выдачу на avito.ru и нажмите закладку там');return}
const OKO='__OKO__';const AD=/^https:\/\/(www\.|m\.)?avito\.ru\/[^?#]+_(\d{6,})(?:[\/?#]|$)/;const abs=h=>{try{return new URL(h,location.href).href}catch(e){return ''}};
const idOf=h=>{const m=abs(h||'').match(AD);return m?m[2]:''};const clean=s=>(s||'').replace(/\s+/g,' ').trim();const lns=el=>(el.innerText||el.textContent||'').split('\n').map(clean).filter(Boolean);const seen={};
for(const a of document.querySelectorAll('a[href]')){const id=idOf(a.getAttribute('href'));if(id&&!seen[id])seen[id]=a}
const rows=[];for(const id in seen){const a=seen[id];let node=a,box=null;for(let i=0;i<12&&node.parentElement;i++){node=node.parentElement;const ids=new Set();
for(const l of node.querySelectorAll('a[href]')){const x=idOf(l.getAttribute('href'));if(x)ids.add(x)}if(ids.size>1)break;box=node}box=box||a;
const lines=lns(box);const q=s=>box.querySelector(s);
const title=clean(q('[itemprop="name"]')?.textContent)||clean(q('[data-marker="item-title"]')?.textContent)||clean(a.title||a.textContent)||lines[0]||'';
const pm=q('meta[itemprop="price"]');let price=pm?pm.getAttribute('content'):'';if(!price)price=lines.find(t=>/^(от\s*)?\d[\d\s ,.]*(\s*₽)?$/.test(t))||'';
let description='';for(const t of lines)if(t.length>70&&t.length>description.length&&t!==title)description=t;
let city=clean(q('[data-marker="item-address"]')?.textContent);if(!city&&description){const k=lines.indexOf(description);const c=k>0?lines[k-1]:'';if(c&&c.length<120&&!/₽|^\d|^от\s*\d/.test(c)&&c!==title)city=c}
let author='';for(const s of box.querySelectorAll('a[href*="/user/"],a[href*="/brands/"],a[href*="/profile/"],[data-marker*="seller"]')){const t=(lns(s)[0]||'').split(/\s*Рейтинг\s*/)[0];if(t&&t.length<150){author=t;break}}
rows.push({id,title,description,price,city,author,url:abs(a.getAttribute('href')).split(/[?#]/)[0],collected_at:new Date().toISOString()})}
if(!rows.length){alert('На странице не нашлось объявлений. Дождитесь загрузки выдачи и нажмите закладку ещё раз');return}
const json=JSON.stringify(rows);const copy=t=>{navigator.clipboard.writeText(json).then(()=>alert('Собрано объявлений: '+rows.length+'. '+t+' Они скопированы: откройте «Агентства» → «Импорт с Авито», нажмите на поле вставки и Ctrl+V'),()=>alert('Не получилось передать объявления. Используйте в окне импорта способ с Ctrl+A и Ctrl+V'))};
const w=window.open(OKO+'/manager?section=agencies${IMPORT_HASH}','oko_avito_import');if(!w){copy('Браузер не дал открыть вкладку.');return}
let sent=false;const onMsg=e=>{if(e.origin===OKO&&e.data==='oko-avito-ready'&&!sent){sent=true;w.postMessage({type:'oko-avito',rows:rows},OKO);window.removeEventListener('message',onMsg)}};
window.addEventListener('message',onMsg);setTimeout(()=>{if(!sent){window.removeEventListener('message',onMsg);copy('Кабинет не ответил, возможно, нужно войти в аккаунт.')}},30000)}catch(e){alert('Сборщик: '+e.message)}})()`;

const bookmarklet = () => 'javascript:' + encodeURIComponent(COLLECTOR.replace('__OKO__', window.location.origin).replace(/\n/g, ''));

const AVITO = 'https://www.avito.ru/';
const AD = /^https:\/\/(www\.|m\.)?avito\.ru\/[^?#]+_(\d{6,})(?:[/?#]|$)/;
const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BR', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'SECTION', 'TABLE', 'TD', 'TH', 'TR', 'UL']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);

const clean = (s?: string | null) => (s || '').replace(/\s+/g, ' ').trim();
const abs = (href: string) => { try { return new URL(href, AVITO).href; } catch { return ''; } };
const idOf = (href: string | null) => abs(href || '').match(AD)?.[2] || '';

// innerText в разобранном документе не работает, поэтому строки собираем сами.
function textLines(root: Element): string[] {
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === 3) { out += node.textContent; return; }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).tagName.toUpperCase();
    if (SKIP.has(tag)) return;
    const block = BLOCK.has(tag);
    if (block) out += '\n';
    node.childNodes.forEach(walk);
    if (block) out += '\n';
  };
  walk(root);
  return out.split('\n').map(clean).filter(Boolean);
}

export function collectAds(doc: Document): Item[] {
  const seen = new Map<string, Element>();
  doc.querySelectorAll('a[href]').forEach(a => { const id = idOf(a.getAttribute('href')); if (id && !seen.has(id)) seen.set(id, a); });
  const rows: Item[] = [];
  seen.forEach((a, id) => {
    let node: Element = a; let box: Element | null = null;
    for (let i = 0; i < 12 && node.parentElement; i++) {
      node = node.parentElement;
      const ids = new Set<string>();
      node.querySelectorAll('a[href]').forEach(l => { const x = idOf(l.getAttribute('href')); if (x) ids.add(x); });
      if (ids.size > 1) break;
      box = node;
    }
    const card = box || a;
    const lines = textLines(card);
    const q = (s: string) => card.querySelector(s);
    const title = clean(q('[itemprop="name"]')?.textContent) || clean(q('[data-marker="item-title"]')?.textContent)
      || clean(a.getAttribute('title') || a.textContent) || lines[0] || '';
    let price = q('meta[itemprop="price"]')?.getAttribute('content') || '';
    if (!price) price = lines.find(t => /^(от\s*)?\d[\d\s ,.]*(\s*₽)?$/.test(t)) || '';
    let description = '';
    for (const t of lines) if (t.length > 70 && t.length > description.length && t !== title) description = t;
    let city = clean(q('[data-marker="item-address"]')?.textContent);
    if (!city && description) {
      const k = lines.indexOf(description); const c = k > 0 ? lines[k - 1] : '';
      if (c && c.length < 120 && !/₽|^\d|^от\s*\d/.test(c) && c !== title) city = c;
    }
    let author = '';
    for (const s of Array.from(card.querySelectorAll('a[href*="/user/"],a[href*="/brands/"],a[href*="/profile/"],[data-marker*="seller"]'))) {
      const t = (textLines(s)[0] || '').split(/\s*Рейтинг\s*/)[0];
      if (t && t.length < 150) { author = t; break; }
    }
    rows.push({ id, title, description, price, city, author, url: abs(a.getAttribute('href') || '').split(/[?#]/)[0], collected_at: new Date().toISOString() });
  });
  return rows;
}

// «Сохранить одним файлом» (.mhtml) кладёт HTML в quoted-printable.
function htmlFromMhtml(text: string): string {
  const start = text.search(/Content-Type:\s*text\/html/i);
  if (start < 0) return text;
  const part = text.slice(start);
  const body = part.slice(part.search(/\r?\n\r?\n/)).split(/\r?\n------/)[0];
  if (!/Content-Transfer-Encoding:\s*quoted-printable/i.test(part.slice(0, 500))) return body;
  const raw = body.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '=' && /^[0-9A-F]{2}$/i.test(raw.slice(i + 1, i + 3))) { bytes.push(parseInt(raw.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(...encoder.encode(raw[i]));
  }
  return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
}

function adsFromHtml(html: string): Item[] {
  return collectAds(new DOMParser().parseFromString(html, 'text/html'));
}

function parseCsv(text: string): Item[] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ';' || ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter(r => r.some(Boolean));
  if (!head) return [];
  const keys = head.map(h => h.trim().toLowerCase());
  return body.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').replace(/^'(?=[=+@-])/, '')])));
}

export function parseAvitoFile(text: string): Item[] {
  const body = text.replace(/^﻿/, '').trim();
  if (/^(MIME-Version|From):/i.test(body)) return adsFromHtml(htmlFromMhtml(body));
  if (/^</.test(body)) return adsFromHtml(body);
  if (body.startsWith('[') || body.startsWith('{')) {
    const data = JSON.parse(body);
    const list = Array.isArray(data) ? data : data.items;
    if (!Array.isArray(list)) throw new Error('В файле нет списка объявлений');
    return list;
  }
  return parseCsv(body);
}

const NOTHING_FOUND = 'Объявлений не нашлось. Нужна страница выдачи Авито со списком объявлений: дождитесь её загрузки и попробуйте ещё раз.';

interface Result { created: number; updated: number; new_listings: number; skipped: number; sellers: number }

export default function AvitoImport({ onImported }: { onImported: () => void }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const reset = () => { setItems(null); setSources([]); setResult(null); };
  const add = (found: Item[], source: string) => {
    if (!found.length) { message.error(NOTHING_FOUND); return; }
    setResult(null);
    setSources(prev => [...prev, source]);
    setItems(prev => {
      const byKey = new Map<string, Item>();
      for (const item of [...(prev || []), ...found]) byKey.set(item.id || item.url || JSON.stringify(item), item);
      return Array.from(byKey.values());
    });
    message.success(`Найдено объявлений: ${found.length}`);
  };

  // Вкладку открыла закладка с Авито: говорим ей, что готовы, и ждём список.
  useEffect(() => {
    if (window.location.hash !== IMPORT_HASH || !window.opener) return;
    const onMessage = (event: MessageEvent) => {
      if (!AVITO_ORIGIN.test(event.origin) || event.data?.type !== 'oko-avito' || !Array.isArray(event.data.rows)) return;
      const rows: Item[] = event.data.rows.slice(0, 2000).map((row: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(row || {}).map(([key, value]) => [key, String(value ?? '')])));
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      reset(); setOpen(true); add(rows, 'закладка');
    };
    window.addEventListener('message', onMessage);
    const ping = () => { try { window.opener?.postMessage('oko-avito-ready', '*'); } catch { /* вкладка Авито закрыта */ } };
    ping();
    const timer = window.setInterval(ping, 1000);
    const stop = window.setTimeout(() => window.clearInterval(timer), 15000);
    return () => { window.removeEventListener('message', onMessage); window.clearInterval(timer); window.clearTimeout(stop); };
  }, []);

  const onPaste = (event: React.ClipboardEvent) => {
    event.preventDefault();
    const html = event.clipboardData.getData('text/html');
    const text = event.clipboardData.getData('text/plain').trim();
    try {
      if (html) add(adsFromHtml(html), 'вставка страницы');
      else if (text.startsWith('[')) add(parseAvitoFile(text), 'вставка от закладки');
      else message.error('В буфере нет страницы. На Авито нажмите Ctrl+A, потом Ctrl+C и вставьте сюда ещё раз.');
    } catch { message.error('Не удалось разобрать вставленное. Скопируйте страницу Авито ещё раз.'); }
  };

  const send = async () => {
    if (!items) return;
    setBusy(true);
    try {
      const { data } = await apiClient.post('/users/agencies/import-avito/', { items });
      setResult(data); setItems(null); setSources([]); onImported();
      message.success(`Готово: новых агентств ${data.created}, обновлено ${data.updated}`);
    } catch (error: any) {
      message.error(error.response?.data?.detail || 'Не удалось загрузить объявления');
    } finally { setBusy(false); }
  };

  return <>
    <Button onClick={() => { reset(); setOpen(true); }}>Импорт с Авито</Button>
    <Modal open={open} title="Импорт с Авито" onCancel={() => setOpen(false)} footer={null} width={640} className="manager-agency-modal">
      <Typography.Paragraph strong>Через закладку (удобнее всего)</Typography.Paragraph>
      <Typography.Paragraph>
        Один раз перетащите эту кнопку мышкой на панель закладок:{' '}
        {/* React не пропускает javascript:-ссылки через разметку, адрес ставим при монтировании */}
        <a ref={el => { el?.setAttribute('href', bookmarklet()); }} className="ant-btn ant-btn-primary" style={{ display: 'inline-flex', alignItems: 'center' }}
          onClick={event => { event.preventDefault(); message.info('Кнопку нужно перетащить на панель закладок, а нажимать уже на странице Авито'); }}>
          В Око Знаний
        </a>
      </Typography.Paragraph>
      <Typography.Paragraph type="secondary">
        Панели закладок не видно? Нажмите Ctrl+Shift+B. Не перетаскивается? Нажмите Ctrl+D, чтобы создать любую закладку, затем «Изменить» и вставьте в поле адреса код:{' '}
        <Button size="small" onClick={() => { void navigator.clipboard.writeText(bookmarklet()).then(() => message.success('Код закладки скопирован')); }}>Скопировать код</Button>
      </Typography.Paragraph>
      <Typography.Paragraph>
        Дальше откройте на Авито выдачу, например «курсовые» в услугах, пролистайте до конца и нажмите закладку. Откроется эта страница со списком объявлений, останется нажать «Загрузить».
      </Typography.Paragraph>
      <Typography.Paragraph strong style={{ marginTop: 16 }}>Без закладки: скопировать и вставить</Typography.Paragraph>
      <Typography.Paragraph>На странице Авито нажмите Ctrl+A, потом Ctrl+C. Вернитесь сюда, нажмите на поле ниже и нажмите Ctrl+V.</Typography.Paragraph>
      {/* contentEditable нужен только чтобы браузер разрешил вставку, печатать в поле нельзя */}
      <div role="textbox" aria-label="Вставьте страницу Авито" tabIndex={0} contentEditable suppressContentEditableWarning
        onPaste={onPaste} onDrop={event => event.preventDefault()}
        onKeyDown={event => { if (!(event.ctrlKey || event.metaKey) && event.key !== 'Tab') event.preventDefault(); }}
        style={{ border: '1px dashed #d9d9d9', borderRadius: 8, padding: 16, minHeight: 64, textAlign: 'center', background: '#fafafa', cursor: 'text', outline: 'none', caretColor: 'transparent' }}>
        Нажмите сюда и вставьте страницу (Ctrl+V)
      </div>
      <Typography.Paragraph strong style={{ marginTop: 16 }}>Без закладки: сохранить страницу файлом</Typography.Paragraph>
      <Typography.Paragraph>На странице Авито нажмите Ctrl+S и сохраните. Перетащите сохранённый файл сюда, можно сразу несколько.</Typography.Paragraph>
      <Upload.Dragger accept=".html,.htm,.mhtml,.mht,.json,.csv" multiple showUploadList={false}
        beforeUpload={file => {
          file.text().then(text => {
            try { add(parseAvitoFile(text), file.name); }
            catch (error: any) { message.error(`Не удалось прочитать ${file.name}: ${error.message}`); }
          });
          return false;
        }}>
        <p style={{ margin: 16 }}>Перетащите сюда сохранённую страницу или нажмите, чтобы выбрать</p>
      </Upload.Dragger>
      {items && <Alert style={{ marginTop: 16 }} type="info" showIcon
        message={`Объявлений к загрузке: ${items.length}`}
        description={`Добавлено: ${sources.join(', ')}. Можно добавить ещё страницы, повторы не задвоятся, объявления одного продавца склеятся в одно агентство.`}
        action={<Space direction="vertical"><Button type="primary" loading={busy} onClick={() => void send()}>Загрузить</Button><Button onClick={reset}>Отмена</Button></Space>} />}
      {result && <Alert style={{ marginTop: 16 }} type="success" showIcon
        message={`Новых агентств: ${result.created}, обновлено: ${result.updated}`}
        description={`Новых объявлений: ${result.new_listings}. Продавцов: ${result.sellers}.${result.skipped ? ` Пропущено строк: ${result.skipped}.` : ''} Новые агентства стоят со статусом «Новый», выберите себя менеджером, чтобы взять их в работу.`} />}
    </Modal>
  </>;
}
