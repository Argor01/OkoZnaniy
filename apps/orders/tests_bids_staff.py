"""Отклики на заказ видят админ и директор (правка 19.10: «ставки авторов с комиссией в кабинете админа»).

У сотрудников роль, а не флаг is_staff, поэтому раньше им приходил пустой список откликов.
Сотрудник видит и ставку автора, и сумму для клиента с комиссией.
"""
from datetime import timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import Subject, WorkType
from apps.orders.models import Bid, Order
from apps.users.models import User


class StaffSeesBidsTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.client_user = User.objects.create_user(username='bids_client', role='client', password='Test123!')
        self.expert = User.objects.create_user(username='bids_expert', role='expert', password='Test123!')
        self.other_expert = User.objects.create_user(username='bids_expert2', role='expert', password='Test123!')
        self.stranger = User.objects.create_user(username='bids_stranger', role='client', password='Test123!')
        subject = Subject.objects.create(name='Bids subject')
        work = WorkType.objects.create(name='Bids work')
        self.order = Order.objects.create(client=self.client_user, title='Bids', description='Text', subject=subject,
                                          work_type=work, deadline=timezone.now() + timedelta(days=5), budget=Decimal('1000'))
        Bid.objects.create(order=self.order, expert=self.expert, amount=Decimal('1000'))
        Bid.objects.create(order=self.order, expert=self.other_expert, amount=Decimal('2000'))

    def bids(self, user):
        self.api.force_authenticate(user)
        response = self.api.get(f'/api/orders/orders/{self.order.pk}/bids/')
        self.assertEqual(response.status_code, 200, response.data)
        data = response.data.get('results', response.data) if isinstance(response.data, dict) else response.data
        return data

    def test_admin_and_director_see_all_bids_with_client_amount(self):
        for role in ('admin', 'director'):
            staff = User.objects.create_user(username=f'bids_{role}', role=role, password='Test123!')
            self.assertFalse(staff.is_staff)
            data = self.bids(staff)
            self.assertEqual(len(data), 2, role)
            by_amount = {Decimal(b['amount']): Decimal(b['client_amount']) for b in data}
            self.assertGreater(by_amount[Decimal('1000')], Decimal('1000'))

    def test_owner_sees_all_expert_sees_own_stranger_none(self):
        self.assertEqual(len(self.bids(self.client_user)), 2)
        own = self.bids(self.expert)
        self.assertEqual([b['expert']['id'] for b in own], [self.expert.id])
        self.assertEqual(self.bids(self.stranger), [])
