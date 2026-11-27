from django.test import TestCase, SimpleTestCase
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APIClient
from apps.users.models import User
from .models import Article, ArticleDeletion
from .article_content import clean_article_html, safe_link
import tempfile

class ContentSanitizerTests(SimpleTestCase):
    def test_semantic_format_preserved(self):
        value='<h2>Главное</h2><p><b>Важно</b> и <i>акцент</i>, <u>текст</u> <s>старое</s></p><ol><li>Первое</li></ol><blockquote>Цитата</blockquote><pre><code>&lt;code&gt;</code></pre>'
        out,text=clean_article_html(value);self.assertIn('<strong>Важно</strong>',out);self.assertIn('<em>акцент</em>',out)
        for tag in ['h2','p','u','s','ol','li','blockquote','pre','code']:self.assertIn('<'+tag+'>',out)
        self.assertIn('Первое',text)
    def test_strips_active_content_and_attributes(self):
        out,text=clean_article_html('<p onclick="alert(1)" style="color:red">Текст<img src=x onerror=alert(1)></p><script>alert(2)</script><svg onload=alert(3)><a>bad</a></svg><iframe src=x>bad</iframe>')
        self.assertEqual(out,'<p>Текст</p>');self.assertEqual(text,'Текст')
    def test_url_policy(self):
        for address in ['javascript:alert(1)','data:text/html,x','vbscript:msgbox(1)','//example.com','/relative','https://user:pass@example.com','https://','https://bad:port','java\nscript:x','https://example.com\x00x']:
            with self.subTest(address=address):self.assertIsNone(safe_link(address))
        for address in ['https://example.com/a?q=1&b=2','http://example.com','mailto:test@example.com']:
            with self.subTest(address=address):self.assertEqual(safe_link(address),address)
    def test_encoded_protocol_and_reverse_tabnabbing(self):
        out,_=clean_article_html('<a href="jav&#x61;script:alert(1)">bad</a><a href="https://example.com" target=_self rel=opener onclick=x>good</a>')
        self.assertNotIn('javascript',out);self.assertNotIn('onclick',out);self.assertIn('target="_blank"',out);self.assertIn('noopener noreferrer nofollow ugc',out);self.assertTrue(out.startswith('bad'))
    def test_malformed_markup_remains_inert(self):
        samples=['<svg><style><img src=x onerror=x>','<math><mtext><table><mglyph><style><!--</style><img title="--><img src=1 onerror=x>">','<p><a href="data:text/html,x">bad</p>text','<IMG ""\"><SCRIPT>alert(1)</SCRIPT>">']
        for value in samples:
            out,_=clean_article_html(value)
            for forbidden in ['<img','<svg','<math','<script','onerror=','data:text/html']:self.assertNotIn(forbidden,out.lower())
    def test_escaped_html_in_code_stays_text(self):
        out,_=clean_article_html('<pre>&lt;script&gt;alert(1)&lt;/script&gt;</pre>');self.assertEqual(out,'<pre>&lt;script&gt;alert(1)&lt;/script&gt;</pre>')
    def test_unknown_tags_keep_safe_text(self):
        out,text=clean_article_html('<custom>Смысл</custom>');self.assertEqual(out,'Смысл');self.assertEqual(text,'Смысл')

class ArticleFormattingApiTests(TestCase):
    def setUp(self):
        self.author=User.objects.create_user(username='article-author',role='expert');self.other=User.objects.create_user(username='article-other',role='client');self.admin=User.objects.create_user(username='article-admin',role='admin',is_staff=True)
        self.api=APIClient();self.api.force_authenticate(self.author);self.path='/api/knowledge/articles/'
    def create(self,**extra):
        return self.api.post(self.path,{'title':'Оформленная статья','description':'<h2>План</h2><p><strong>Текст</strong> <a href="https://example.com">Источник</a></p>','content_format':'html',**extra},format='json',secure=True)
    def test_create_read_list_keep_html_format(self):
        response=self.create();self.assertEqual(response.status_code,201,response.data);article=Article.objects.get(pk=response.data['id']);self.assertEqual(article.content_format,'html');self.assertIn('<strong>Текст</strong>',article.description)
        self.api.force_authenticate(None);detail=self.api.get(f'{self.path}{article.pk}/',secure=True);self.assertEqual(detail.status_code,200);self.assertEqual(detail.data['content_format'],'html');self.assertIn('<h2>План</h2>',detail.data['description']);listing=self.api.get(self.path,secure=True);self.assertEqual(listing.data[0]['content_format'],'html')
    def test_plain_legacy_not_interpreted_or_rewritten(self):
        body='Две строки\nПример <b>тега</b> & символ';response=self.create(description=body,content_format='plain');article=Article.objects.get(pk=response.data['id']);self.assertEqual(article.description,body);self.assertEqual(article.content_format,'plain')
    def test_old_client_defaults_to_plain(self):
        response=self.api.post(self.path,{'title':'Без формата','description':'Строка\nhttps://example.com'},format='json',secure=True);self.assertEqual(response.status_code,201);self.assertEqual(Article.objects.get(pk=response.data['id']).content_format,'plain')
    def test_unsafe_html_cleaned_on_save(self):
        response=self.create(description='<p onclick=x>Безопасно</p><script>alert(1)</script><a href="javascript:x">текст</a>');self.assertEqual(response.status_code,201);self.assertEqual(Article.objects.get(pk=response.data['id']).description,'<p>Безопасно</p>текст')
    def test_empty_formatted_body_rejected(self):
        for value in ['<p><br></p>','<div>&nbsp;</div>','<script>alert(1)</script>','<img src=x>','<p>\u200b</p>']:
            with self.subTest(value=value):self.assertEqual(self.create(description=value).status_code,400)
        self.assertEqual(Article.objects.count(),0)
    def test_unknown_format_rejected(self):self.assertEqual(self.create(content_format='markdown').status_code,400)
    def test_size_limit(self):self.assertEqual(self.create(description='x'*200001).status_code,400)
    def test_anonymous_cannot_publish(self):self.api.force_authenticate(None);self.assertIn(self.create().status_code,[401,403])
    def test_update_is_sanitized_and_format_survives_partial_update(self):
        article=Article.objects.create(title='Test',description='<p>Old</p>',content_format='html',author=self.author);r=self.api.patch(f'{self.path}{article.pk}/',{'description':'<p onclick=x>Новый</p><script>x</script>'},format='json',secure=True);self.assertEqual(r.status_code,200,r.data);article.refresh_from_db();self.assertEqual(article.content_format,'html');self.assertEqual(article.description,'<p>Новый</p>')
    def test_other_user_cannot_update_article(self):
        article=Article.objects.create(title='Test',description='Текст',author=self.author);self.api.force_authenticate(self.other);r=self.api.patch(f'{self.path}{article.pk}/',{'description':'Чужой текст'},format='json',secure=True);self.assertEqual(r.status_code,403);article.refresh_from_db();self.assertEqual(article.description,'Текст')
    def test_admin_publish_and_update(self):
        self.api.force_authenticate(self.admin);response=self.create();self.assertEqual(response.status_code,201);article=Article.objects.create(title='Test',description='Текст',author=self.author);r=self.api.patch(f'{self.path}{article.pk}/',{'description':'<h3>Правка</h3>','content_format':'html'},format='json',secure=True);self.assertEqual(r.status_code,200)
    def test_deletion_snapshot_and_restore_preserve_format(self):
        article=Article.objects.create(title='Test',description='<h2>Не потерять</h2>',content_format='html',author=self.author);self.api.force_authenticate(self.admin);r=self.api.post(f'{self.path}{article.pk}/delete_with_reason/',{'reason':'Test'},format='json',secure=True);self.assertEqual(r.status_code,204,r.data);deletion=ArticleDeletion.objects.get();self.assertEqual(deletion.article_content_format,'html');r=self.api.post(f'{self.path}deletions/{deletion.pk}/resolve_dispute/',{'decision':'restored'},format='json',secure=True);self.assertEqual(r.status_code,200,r.data);restored=Article.objects.get();self.assertEqual(restored.content_format,'html');self.assertEqual(restored.description,'<h2>Не потерять</h2>')
    def test_legacy_deletion_restores_plain(self):
        deletion=ArticleDeletion.objects.create(article_title='Legacy',article_description='Текст <b>пример</b>',author=self.author,deleted_by=self.admin,reason='Test');self.api.force_authenticate(self.admin);r=self.api.post(f'{self.path}deletions/{deletion.pk}/resolve_dispute/',{'decision':'restored'},format='json',secure=True);self.assertEqual(r.status_code,200);article=Article.objects.get();self.assertEqual(article.content_format,'plain');self.assertEqual(article.description,deletion.article_description)
    def test_uploads_still_attached(self):
        with tempfile.TemporaryDirectory() as directory,override_settings(MEDIA_ROOT=directory):
            response=self.api.post(self.path,{'title':'Файлы','description':'<p>Файлы к статье</p>','content_format':'html','files':SimpleUploadedFile('source.txt',b'Test file',content_type='text/plain')},format='multipart',secure=True);self.assertEqual(response.status_code,201,response.data);article=Article.objects.get();self.assertEqual(article.files.count(),1)
