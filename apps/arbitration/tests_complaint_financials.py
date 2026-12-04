
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch
from django.test import SimpleTestCase
from apps.arbitration.views import ComplaintViewSet
from apps.wallet.serializers import WalletTransactionSerializer

class ComplaintFinancialTests(SimpleTestCase):
    def test_request_survives_case_creation(self):
        for requirement, percent, kind, expected in [
            ('prepayment_refund', Decimal('50'), 'partial', Decimal('750')),
            ('prepayment_refund', None, 'full', Decimal('1500')),
            ('prepayment_refund_plus_penalty', Decimal('20'), 'partial', Decimal('300')),
            ('no_refund', Decimal('50'), 'none', Decimal('0')),
        ]:
            with self.subTest(requirement=requirement, percent=percent):
                complaint = SimpleNamespace(order=SimpleNamespace(final_price=None, budget=Decimal('1500'), title='Practice'),
                    financial_requirement=requirement, refund_percent=percent,
                    complaint_type='poor_quality', plaintiff=None, defendant=None,
                    description='Original description', is_order_relevant=False, id=1)
                with patch('apps.arbitration.models.ArbitrationCase.objects') as objects:
                    objects.filter.return_value.exclude.return_value.first.return_value = None
                    ComplaintViewSet()._open_case_for_complaint(complaint)
                    fields=objects.create.call_args.kwargs
                    self.assertEqual(fields['refund_type'],kind)
                    self.assertEqual(fields['requested_refund_amount'],expected)
                    self.assertEqual(fields['description'],'Original description')
                    self.assertFalse(fields['deadline_relevant'])
                    self.assertNotIn('approved_refund_percentage',fields)

    def test_reserve_transfer_is_neutral_but_real_debit_is_outgoing(self):
        for previous, expected in [(Decimal('44676'),'neutral'), (Decimal('45876'),'out'), (None,'out')]:
            with self.subTest(previous=previous):
                tx=SimpleNamespace(type='release', balance_after=Decimal('44676'), user_id=42, pk=844,
                    description='Арбитраж: остаток после возврата', get_type_display=lambda: 'Разморозка')
                with patch('apps.wallet.serializers.Transaction.objects') as objects:
                    objects.filter.return_value.order_by.return_value.values_list.return_value.first.return_value=previous
                    serializer=WalletTransactionSerializer()
                    self.assertEqual(serializer.get_direction(tx),expected)
                    if expected=='neutral':
                        self.assertEqual(serializer.get_type_display(tx),'Передано исполнителю из резерва')
                        self.assertIn('Баланс не изменился',serializer.get_description(tx))
