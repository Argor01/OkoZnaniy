import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Radio, Tooltip } from 'antd';
import { BoldOutlined, ItalicOutlined, UnderlineOutlined, StrikethroughOutlined, UnorderedListOutlined, OrderedListOutlined, LinkOutlined, DisconnectOutlined, UndoOutlined, RedoOutlined, ClearOutlined } from '@ant-design/icons';
import ArticleBody from './ArticleBody';
import { apiClient } from '@/api/client';
import { articleLink, articleText, cleanArticleHtml } from './articleContent';
import styles from './ArticleEditor.module.css';
interface Props { value: string; onChange: (value: string) => void; disabled?: boolean; onUploadingChange?: (uploading: boolean) => void; label?: string; placeholder?: string; allowImages?: boolean; }
export default function ArticleEditor({ value, onChange, disabled = false, onUploadingChange, label = 'Текст статьи', placeholder = 'Начните статью: расскажите о главном, добавьте подзаголовки и источники…', allowImages = true }: Props) {
  const imageInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const [uploading, setUploading] = useState(false);
  const [imageError, setImageError] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const history=useRef<string[]>([value]); const historyIndex=useRef(0);
  const editor=useRef<HTMLDivElement>(null); const selection=useRef<Range | null>(null); const [mode,setMode]=useState<'write'|'preview'>('write');
  const [linkOpen,setLinkOpen]=useState(false); const [linkForm]=Form.useForm(); const [active,setActive]=useState<Record<string,boolean>>({});
  const remember=()=>{const s=window.getSelection();if(s?.rangeCount&&editor.current?.contains(s.anchorNode)&&editor.current.contains(s.focusNode))selection.current=s.getRangeAt(0).cloneRange();};
  const restore=()=>{editor.current?.focus();if(selection.current&&editor.current?.contains(selection.current.commonAncestorContainer)){const s=window.getSelection();s?.removeAllRanges();s?.addRange(selection.current);}};
  const changed=()=>{if(editor.current){const html=editor.current.innerHTML;if(history.current[historyIndex.current]!==html){history.current=history.current.slice(0,historyIndex.current+1);history.current.push(html);if(history.current.length>100)history.current.shift();historyIndex.current=history.current.length-1;}onChange(html);}remember();updateActive();};
  const travel=(direction:number)=>{const next=historyIndex.current+direction;if(!editor.current||next<0||next>=history.current.length)return;historyIndex.current=next;editor.current.innerHTML=history.current[next];const r=document.createRange();r.selectNodeContents(editor.current);r.collapse(false);const selected=getSelection();editor.current.focus();selected?.removeAllRanges();selected?.addRange(r);remember();onChange(history.current[next]);updateActive();};
  const updateActive=()=>{const next:Record<string,boolean>={};for(const cmd of ['bold','italic','underline','strikeThrough','insertUnorderedList','insertOrderedList']){try{next[cmd]=document.queryCommandState(cmd);}catch{next[cmd]=false;}}setActive(next);};
  useEffect(()=>{if(editor.current&&editor.current.innerHTML!==value)editor.current.innerHTML=cleanArticleHtml(value);},[value,mode]);
  useEffect(()=>{const changedSelection=()=>{const s=window.getSelection();if(editor.current?.contains(s?.anchorNode||null)){remember();updateActive();}};document.addEventListener('selectionchange',changedSelection);return()=>document.removeEventListener('selectionchange',changedSelection);},[]);
  const command=(name:string,arg?:string)=>{if(disabled)return;if(name==='undo'){travel(-1);return;}if(name==='redo'){travel(1);return;}restore();document.execCommand('styleWithCSS',false,'false');document.execCommand(name,false,arg);changed();};
  const openLink=()=>{remember();const selected=selection.current?.toString()||'';let anchor:Element|null=null;const node=selection.current?.startContainer;const element=node?.nodeType===Node.ELEMENT_NODE?node as Element:node?.parentElement;anchor=element?.closest('a')||null;linkForm.setFieldsValue({text:anchor?.textContent||selected,url:anchor?.getAttribute('href')||''});setLinkOpen(true);};
  const insertLink=async()=>{try{const values=await linkForm.validateFields();const href=articleLink(values.url);if(!href)return;restore();const range=selection.current;
      const a=document.createElement('a');a.href=href;a.textContent=values.text.trim();a.target='_blank';a.rel='noopener noreferrer nofollow ugc';
      const element=range?.startContainer.nodeType===Node.ELEMENT_NODE?range.startContainer as Element:range?.startContainer.parentElement;
      const existing=element?.closest('a');
      if(existing&&editor.current?.contains(existing)){existing.replaceWith(a);const after=document.createRange();after.setStartAfter(a);after.collapse(true);const s=window.getSelection();s?.removeAllRanges();s?.addRange(after);}
      else {const current=getSelection();if(current?.rangeCount){const r=current.getRangeAt(0);r.deleteContents();r.insertNode(a);r.setStartAfter(a);r.collapse(true);current.removeAllRanges();current.addRange(r);}else editor.current?.append(a);}
      changed();setLinkOpen(false);
    }catch{ /* Form explains invalid values. */ }};
  const uploadImage = async (file?: File) => {
    if (!file || disabled || uploading) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setImageError('Выберите JPG, PNG или WebP размером до 5 МБ.'); return;
    }
    setImageError(''); setUploading(true); onUploadingChange?.(true);
    try {
      const form = new FormData(); form.append('image', file);
      const response = await apiClient.post('/knowledge/articles/upload-image/', form, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (!mounted.current || !editor.current) return;
      const src = response.data.url;
      if (typeof src !== 'string' || !/^\/media\/knowledge\/article-images\/[0-9]+\/[0-9a-f]{32}\.(?:jpg|png|webp)$/.test(src)) throw new Error('Invalid image URL');
      restore();
      const image = document.createElement('img'); image.src = src; image.alt = file.name.replace(/\.[^.]+$/, '').slice(0,500);
      const next = document.createElement('p'); next.append(document.createElement('br'));
      const selected = window.getSelection();
      if (selected?.rangeCount && editor.current.contains(selected.getRangeAt(0).commonAncestorContainer)) {
        const range = selected.getRangeAt(0); range.deleteContents(); range.insertNode(image); image.after(next);
      } else { editor.current.append(image, next); }
      const range = document.createRange(); range.selectNodeContents(next); range.collapse(true);
      selected?.removeAllRanges(); selected?.addRange(range); changed();
    } catch (error: any) {
      if (mounted.current) setImageError(error.response?.data?.image?.[0] || 'Не удалось загрузить изображение. Попробуйте ещё раз.');
    } finally {
      if (mounted.current) { setUploading(false); onUploadingChange?.(false); }
      if (imageInput.current) imageInput.current.value = '';
    }
  };
  const tools:Array<{label:string;command?:string;arg?:string;icon?:React.ReactNode;action?:()=>void}>=[
    {label:'Жирный',command:'bold',icon:<BoldOutlined/>},{label:'Курсив',command:'italic',icon:<ItalicOutlined/>},{label:'Подчёркнутый',command:'underline',icon:<UnderlineOutlined/>},{label:'Зачёркнутый',command:'strikeThrough',icon:<StrikethroughOutlined/>},
    {label:'Обычный текст',command:'formatBlock',arg:'p'},{label:'Заголовок 2',command:'formatBlock',arg:'h2'},{label:'Заголовок 3',command:'formatBlock',arg:'h3'},
    {label:'Маркированный список',command:'insertUnorderedList',icon:<UnorderedListOutlined/>},{label:'Нумерованный список',command:'insertOrderedList',icon:<OrderedListOutlined/>},
    {label:'Цитата',command:'formatBlock',arg:'blockquote'},{label:'Блок кода',command:'formatBlock',arg:'pre'},
    {label:'Вставить изображение',action:()=>{remember();imageInput.current?.click();},icon:<svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="2" y="3" width="16" height="14" rx="3"/><circle cx="6.5" cy="7.5" r="1.3"/><path d="M3 15l4.5-4.5 3 3 2.5-2.5 4 4"/></svg>},
    {label:'Вставить или изменить ссылку',action:openLink,icon:<LinkOutlined/>},{label:'Убрать ссылку',command:'unlink',icon:<DisconnectOutlined/>},
    {label:'Убрать выделение текста',command:'removeFormat',icon:<ClearOutlined/>},{label:'Отменить действие',command:'undo',icon:<UndoOutlined/>},{label:'Повторить действие',command:'redo',icon:<RedoOutlined/>},
  ];
  return <div className={styles.wrapper}>
    <div className={styles.editorHeading}><span>{label} <span aria-hidden="true">*</span></span><Radio.Group disabled={uploading} aria-label="Режим редактора" value={mode} onChange={e=>{remember();setMode(e.target.value);}} optionType="button" options={[{label:'Редактор',value:'write'},{label:'Предпросмотр',value:'preview'}]}/></div>
    <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Выбрать изображение для статьи" onChange={event=>void uploadImage(event.target.files?.[0])}/>
    {uploading && <Alert type="info" showIcon message="Изображение загружается…"/>}
    {imageError && <Alert type="error" showIcon message={imageError} closable onClose={()=>setImageError('')}/>}
    <div className={styles.frame}>
      {mode==='write'?<>
        <div className={styles.toolbar} role="toolbar" aria-label="Форматирование текста">{tools.filter(tool=>allowImages||tool.label!=='Вставить изображение').map(tool=><Tooltip key={tool.label} title={tool.label}><Button type="text" disabled={disabled || uploading} aria-label={tool.label} aria-pressed={tool.command&&tool.command in active?active[tool.command]:undefined} icon={tool.icon} onMouseDown={e=>e.preventDefault()} onClick={()=>tool.action?tool.action():command(tool.command!,tool.arg)}>{!tool.icon?(tool.arg==='h2'?'H2':tool.arg==='h3'?'H3':tool.arg==='p'?'Текст':tool.arg==='blockquote'?'Цитата':'Код'):null}</Button></Tooltip>)}</div>
        <div ref={editor} role="textbox" aria-label={label} aria-multiline="true" aria-required="true" aria-disabled={disabled} tabIndex={0} contentEditable={!disabled && !uploading} suppressContentEditableWarning className={`${styles.editable} ${styles.prose}`} data-placeholder={placeholder} onInput={changed} onMouseUp={remember} onKeyUp={remember} onBlur={remember}
          onPaste={e=>{if(uploading){e.preventDefault();return;}const image=Array.from(e.clipboardData.files).find(file=>file.type.startsWith('image/'));if(image){e.preventDefault();remember();void uploadImage(image);return;}e.preventDefault();const html=e.clipboardData.getData('text/html');remember();restore();const selected=getSelection();if(selected?.rangeCount){const r=selected.getRangeAt(0);r.deleteContents();let fragment:DocumentFragment;if(html){const template=document.createElement('template');template.innerHTML=cleanArticleHtml(html);fragment=template.content;}else{fragment=document.createDocumentFragment();const lines=e.clipboardData.getData('text/plain').split(/\r?\n/);lines.forEach((line,i)=>{if(i)fragment.append(document.createElement('br'));fragment.append(document.createTextNode(line));});}const last=fragment.lastChild;r.insertNode(fragment);if(last){r.setStartAfter(last);r.collapse(true);selected.removeAllRanges();selected.addRange(r);}}changed();}}
          onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();travel(e.shiftKey?1:-1);}else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'){e.preventDefault();travel(1);}}}
          onDrop={e=>e.preventDefault()}
        />
      </>:<div className={styles.preview} aria-label="Предпросмотр статьи">{articleText(value,'html')?<ArticleBody value={value} format="html"/>:<p className={styles.empty}>Здесь появится текст статьи с оформлением.</p>}</div>}
    </div>
    <p className={styles.hint}>Выделите текст, чтобы оформить его или добавить ссылку. Ссылки HTTP(S) и email открываются по нажатию. Кнопка «Вставить изображение» добавляет картинку в текст; можно также вставить её из буфера обмена. JPG, PNG, WebP — до 5 МБ. Другие файлы можно прикрепить ниже.</p>
    <Modal centered okButtonProps={{style:{minHeight:44}}} cancelButtonProps={{style:{minHeight:44}}} open={linkOpen} title="Ссылка в статье" okText="Сохранить ссылку" cancelText="Отмена" onOk={insertLink} onCancel={()=>{setLinkOpen(false);restore();}} destroyOnHidden>
      <Form form={linkForm} layout="vertical">
        <Form.Item name="text" label="Текст ссылки" rules={[{required:true,whitespace:true,message:'Укажите текст ссылки.'}]}><Input aria-label="Текст ссылки" maxLength={500}/></Form.Item>
        <Form.Item name="url" label="Адрес ссылки" rules={[{required:true,message:'Укажите адрес ссылки.'},{validator:async(_,v)=>{if(v&&!articleLink(v))throw new Error('Используйте https://, http:// или mailto:. Опасные адреса запрещены.');}}]}><Input aria-label="Адрес ссылки" placeholder="https://example.com" maxLength={2000}/></Form.Item>
      </Form>
      <Alert type="info" showIcon message="Ссылка откроется в новой вкладке. Проверьте адрес перед публикацией."/>
    </Modal>
  </div>;
}
