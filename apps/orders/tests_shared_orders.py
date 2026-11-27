from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import Subject, WorkType
from apps.orders.models import Order

User = get_user_model()


@override_settings(SECURE_SSL_REDIRECT=False)
class SharedOrdersEndpointTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.subject = Subject.objects.create(name='Shared — Предмет')
        cls.work_type = WorkType.objects.create(name='Shared — Тип')
        cls.client_user = User.objects.create_user(username='shared_client', password='Test123!', role='client')
        cls.expert = User.objects.create_user(username='shared_expert', password='Test123!', role='expert')
        cls.stranger = User.objects.create_user(username='shared_stranger', password='Test123!', role='client')

        deadline = timezone.now() + timedelta(days=7)
        cls.mutual = Order.objects.create(
            client=cls.client_user, expert=cls.expert, title='Совместный заказ',
            description='Описание', subject=cls.subject, work_type=cls.work_type,
            budget=1000, deadline=deadline, status='in_progress',
        )
        Order.objects.create(
            client=cls.stranger, expert=cls.expert, title='Чужой заказ',
            description='Описание', subject=cls.subject, work_type=cls.work_type,
            budget=500, deadline=deadline, status='in_progress',
        )
        Order.objects.create(
            client=cls.client_user, expert=None, title='Без исполнителя',
            description='Описание', subject=cls.subject, work_type=cls.work_type,
            budget=100, deadline=deadline, status='new',
        )

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.client_user)

    def get_shared(self, user_id):
        return self.api.get('/api/orders/orders/shared/', {'user_id': user_id})

    def test_returns_only_orders_between_two_users(self):
        response = self.get_shared(self.expert.id)
        self.assertEqual(response.status_code, 200, response.content[:300])
        data = response.json()
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]['id'], self.mutual.id)
        self.assertEqual(data[0]['title'], 'Совместный заказ')

    def test_returns_nothing_for_own_id(self):
        response = self.get_shared(self.client_user.id)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])

    def test_returns_nothing_for_unrelated_user(self):
        response = self.get_shared(self.stranger.id)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])

    def test_unknown_user(self):
        response = self.get_shared(999999)
        self.assertEqual(response.status_code, 404)

    def test_invalid_user_id(self):
        response = self.get_shared('abc')
        self.assertEqual(response.status_code, 400)
