"""Small, strict HTML vocabulary for article bodies, independent of shop content."""
import html
import re
from html.parser import HTMLParser
from urllib.parse import urlsplit

ALLOWED_TAGS = {'p','br','h2','h3','strong','b','em','i','u','s','strike','ul','ol','li','blockquote','pre','code','div','hr','img'}
ALIASES = {'b':'strong', 'i':'em', 'strike':'s', 'div':'p'}
VOID = {'br','hr','img'}
DROP = {'script','style','iframe','object','embed','svg','math','template','form','textarea','noscript'}
MAX_BODY = 200_000

def safe_link(value):
    value = value.strip()
    if not value or re.search(r'[\s\x00-\x1f\x7f-\x9f]',value): return None
    try:
        parts=urlsplit(value)
        if parts.scheme.lower() in {'http','https'} and parts.hostname and not parts.username and not parts.password:
            # Accessing port catches malformed/invalid authorities too.
            _=parts.port
            return value
        if parts.scheme.lower()=='mailto' and parts.path and '@' in parts.path:
            return value
    except ValueError:
        pass
    return None

def safe_article_image(value):
    # Only raster images uploaded by this application, never external tracking URLs,
    # SVG, data URLs, protocol-relative URLs or arbitrary media files.
    return value if re.fullmatch(r'/media/knowledge/article-images/[0-9]+/[0-9a-f]{32}\.(?:jpg|png|webp)', value or '') else None

class ArticleHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.output=[];self.stack=[];self.suppressed=[];self.text=[]
    def handle_starttag(self,tag,attrs):
        if self.suppressed:
            if tag in DROP and tag not in {'embed'}: self.suppressed.append(tag)
            return
        if tag in DROP:
            if tag not in {'embed'}:self.suppressed.append(tag)
            return
        if tag=='img':
            values=dict(attrs); src=safe_article_image(values.get('src'))
            if src:
                alt=(values.get('alt') or '')[:500]
                self.output.append('<img src="'+html.escape(src,quote=True)+'" alt="'+html.escape(alt,quote=True)+'" loading="lazy" decoding="async">')
        elif tag=='a':
            href=safe_link(dict(attrs).get('href') or '')
            if href:
                self.output.append('<a href="'+html.escape(href,quote=True)+'" target="_blank" rel="noopener noreferrer nofollow ugc">');self.stack.append(('a','a'))
            else:self.stack.append(('a',None))
        elif tag in ALLOWED_TAGS:
            out=ALIASES.get(tag,tag);self.output.append('<'+out+'>')
            if out not in VOID:self.stack.append((tag,out))
    def handle_startendtag(self,tag,attrs):
        self.handle_starttag(tag,attrs)
        if tag not in VOID:self.handle_endtag(tag)
    def handle_endtag(self,tag):
        if self.suppressed:
            if tag==self.suppressed[-1]:self.suppressed.pop()
            return
        for index in range(len(self.stack)-1,-1,-1):
            if self.stack[index][0]==tag:
                for _,out in reversed(self.stack[index:]):
                    if out:self.output.append('</'+out+'>')
                del self.stack[index:];break
    def handle_data(self,data):
        if not self.suppressed:self.output.append(html.escape(data,quote=False));self.text.append(data)
    def result(self):
        for _,out in reversed(self.stack):
            if out:self.output.append('</'+out+'>')
        self.stack=[]
        return ''.join(self.output).strip(), ''.join(self.text).replace('\u200b','').strip()

def clean_article_html(value):
    parser=ArticleHTML();parser.feed(value);parser.close();return parser.result()
