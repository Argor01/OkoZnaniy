from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from datetime import timedelta
from rest_framework import status
from rest_framework.test import APIClient

from apps.catalog.models import Subject, WorkType
from apps.orders.models import Order

User = get_user_model()


@override_settings(SECURE_SSL_REDIRECT=False)
class OrderDescriptionFormatTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.subject = Subject.objects.create(name="Формат — Алгебра")
        cls.work_type = WorkType.objects.create(name="Формат — Контрольная")
        cls.client_user = User.objects.create_user(
            username="fmt_order_client", password="Test123!", role="client"
        )

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.client_user)

    def create(self, description, content_format='html'):
        return self.api.post('/api/orders/orders/', {
            'title': 'Заказ с оформлением',
            'description': description,
            'content_format': content_format,
            'subject_id': self.subject.id,
            'work_type_id': self.work_type.id,
            'deadline': (timezone.now() + timedelta(days=7)).isoformat(),
            'budget': '1000',
            'price_type': 'fixed',
        }, format='json')

    def test_html_keeps_paragraphs_and_inline_formatting(self):
        response = self.create(
            '<h2>Содержание</h2><ol><li>Введение</li><li>Глава 1</li></ol>'
            '<p onclick="x()">Текст <b>жирный</b> и <em>курсив</em></p><script>alert(1)</script>'
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.content[:300])
        order = Order.objects.get(pk=response.json()['id'])
        self.assertEqual(order.content_format, 'html')
        self.assertIn('<h2>Содержание</h2>', order.description)
        self.assertIn('<li>Глава 1</li>', order.description)
        self.assertIn('<strong>жирный</strong>', order.description)
        self.assertIn('<em>курсив</em>', order.description)
        self.assertNotIn('script', order.description)
        self.assertNotIn('onclick', order.description)
        detail = self.api.get(f'/api/orders/orders/{order.id}/').json()
        self.assertEqual(detail['content_format'], 'html')
        self.assertIn('<h2>Содержание</h2>', detail['description'])

    def test_plain_text_keeps_line_breaks(self):
        response = self.create('Строка один\nСтрока два', content_format='plain')
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.content[:300])
        order = Order.objects.get(pk=response.json()['id'])
        self.assertEqual(order.content_format, 'plain')
        self.assertEqual(order.description, 'Строка один\nСтрока два')

    def test_empty_html_rejected(self):
        response = self.create('<p><br></p>')
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('description', response.json())
