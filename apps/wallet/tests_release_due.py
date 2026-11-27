"""Выдержка выплат: несходящийся расчёт не мешает остальным и попадает в список на сверку."""
from datetime import timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone

from apps.catalog.models import Subject, WorkType
from apps.orders.models import Order
from apps.users.models import User
from apps.wallet.models import Settlement
from apps.wallet.tasks import release_due_payouts


class ReleaseDuePayoutsTests(TestCase):
    def make(self, expert_frozen, fee_frozen, suffix):
        client = User.objects.create_user(username=f'rel_client_{suffix}', role='client', password='Test123!')
        expert = User.objects.create_user(username=f'rel_expert_{suffix}', role='expert', password='Test123!')
        fee = User.objects.create_user(username=f'rel_fee_{suffix}', role='client', password='Test123!')
        User.objects.filter(pk=expert.pk).update(frozen_balance=expert_frozen, balance=expert_frozen)
        User.objects.filter(pk=fee.pk).update(frozen_balance=fee_frozen, balance=fee_frozen)
        subject, _ = Subject.objects.get_or_create(name='Release subject')
        work, _ = WorkType.objects.get_or_create(name='Release work')
        order = Order.objects.create(client=client, expert=expert, subject=subject, work_type=work, title='Release',
                                     description='Text', budget=1000, deadline=timezone.now() + timedelta(days=5),
                                     status='completed')
        return Settlement.objects.create(
            order=order, client=client, expert=expert, fee_recipient=fee,
            base_amount=Decimal('1000'), service_fee=Decimal('250'),
            funded_base=Decimal('1000'), funded_service_fee=Decimal('250'),
            release_after=timezone.now() - timedelta(minutes=1),
        )

    def test_inconsistent_settlement_is_reported_and_others_released(self):
        ok = self.make(Decimal('1000'), Decimal('250'), 'ok')
        broken = self.make(Decimal('0'), Decimal('250'), 'broken')
        result = release_due_payouts()
        self.assertEqual(result['released'], 1)
        self.assertEqual(result['inconsistent'], [broken.pk])
        ok.refresh_from_db(); broken.refresh_from_db()
        self.assertTrue(ok.is_released)
        self.assertFalse(broken.is_released)
        expert = User.objects.get(pk=ok.expert_id)
        self.assertEqual(expert.frozen_balance, Decimal('0'))
