from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from apps.catalog.models import Subject, WorkType
from apps.shop.models import ReadyWork, ReadyWorkFile

User = get_user_model()


class ShopDescriptionFormatTests(TestCase):
    def setUp(self):
        self.author = User.objects.create_user(username='fmt_author', role='expert', password='Test123!')
        self.api = APIClient()
        self.api.force_authenticate(self.author)
        self.subject = Subject.objects.create(name='Бухучёт для формата')
        self.work_type = WorkType.objects.create(name='ВКР для формата')

    def create(self, description, content_format='html'):
        return self.api.post('/api/shop/works/', {
            'title': 'Диплом', 'description': description, 'content_format': content_format,
            'price': '1000', 'subject': self.subject.id, 'work_type': self.work_type.id,
        }, format='multipart')

    def test_html_keeps_structure_and_drops_unsafe(self):
        r = self.create('<h2>Содержание</h2><ol><li>Введение</li><li>Глава 1</li></ol>'
                        '<p onclick="x()">Текст <b>жирный</b></p><script>alert(1)</script>')
        self.assertEqual(r.status_code, 201, r.content[:300])
        work = ReadyWork.objects.get(pk=r.json()['id'])
        self.assertEqual(work.content_format, 'html')
        self.assertIn('<h2>Содержание</h2>', work.description)
        self.assertIn('<li>Глава 1</li>', work.description)
        self.assertIn('<strong>жирный</strong>', work.description.replace('<b>', '<strong>').replace('</b>', '</strong>'))
        self.assertNotIn('script', work.description)
        self.assertNotIn('onclick', work.description)
        detail = self.api.get(f'/api/shop/works/{work.id}/').json()
        self.assertEqual(detail['content_format'], 'html')
        self.assertIn('<h2>Содержание</h2>', detail['description'])

    def test_empty_html_is_rejected(self):
        r = self.create('<p><br></p>')
        self.assertEqual(r.status_code, 400)
        self.assertIn('description', r.json())

    def test_edit_switches_old_plain_work_to_html(self):
        work = ReadyWork.objects.create(author=self.author, title='Старая', description='Строка один\nСтрока два',
                                        price=Decimal('500'), subject=self.subject, work_type=self.work_type)
        self.assertEqual(work.content_format, 'plain')
        ReadyWorkFile.objects.create(work=work, name='work.txt', file=SimpleUploadedFile('work.txt', b'x'), file_type='text/plain')
        r = self.api.patch(f'/api/shop/works/{work.id}/', {'description': '<p>Новый <em>текст</em></p>',
                                                            'content_format': 'html'}, format='multipart')
        self.assertEqual(r.status_code, 200, r.content[:300])
        work.refresh_from_db()
        self.assertEqual((work.content_format, work.description), ('html', '<p>Новый <em>текст</em></p>'))
        r = self.api.patch(f'/api/shop/works/{work.id}/', {'content_format': 'plain'}, format='multipart')
        work.refresh_from_db()
        self.assertEqual(work.content_format, 'html')
