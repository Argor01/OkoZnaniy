from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from django.test import SimpleTestCase
from apps.orders import views


class PrepaymentPercentRegressionTests(SimpleTestCase):
    def setUp(self):
        self.order = SimpleNamespace(id=641, client=object(), expert=object())
        self.quote = patch.object(views, 'order_quote', return_value={
            'base_amount': Decimal('1600.00'), 'service_fee': Decimal('400.00'),
        })
        self.hold = patch.object(views, '_active_order_hold', return_value=Decimal('0'))
        self.fund = patch.object(views.WalletService, 'fund_distributed_escrow')
        self.quote.start()
        self.active = self.hold.start()
        self.funding = self.fund.start()
        self.addCleanup(self.quote.stop)
        self.addCleanup(self.hold.stop)
        self.addCleanup(self.fund.stop)

    def reserve(self, percent):
        return views._reserve_order_hold_if_needed(self.order, Decimal('1600.00'), percent)

    def test_every_integer_percent_is_accepted(self):
        for percent in range(101):
            with self.subTest(percent=percent):
                self.funding.reset_mock()
                self.reserve(percent)
                if percent:
                    self.assertEqual(self.funding.call_args.kwargs['fund_amount'], Decimal(20 * percent))
                else:
                    self.funding.assert_not_called()

    def test_49_percent_preserves_980_rubles(self):
        self.reserve(49)
        self.funding.assert_called_once()
        kwargs = self.funding.call_args.kwargs
        self.assertEqual(kwargs['fund_amount'], Decimal('980.00'))
        self.assertEqual(kwargs['base_amount'], Decimal('1600.00'))
        self.assertEqual(kwargs['service_fee'], Decimal('400.00'))

    def test_default_percent_is_full_payment(self):
        self.reserve(None)
        self.assertEqual(self.funding.call_args.kwargs['fund_amount'], Decimal('2000.00'))

    def test_numeric_integer_strings_are_accepted(self):
        self.reserve('49')
        self.assertEqual(self.funding.call_args.kwargs['fund_amount'], Decimal('980.00'))

    def test_invalid_percent_never_funds(self):
        for percent in (-1, 101, 49.5, '49.5', 'bad', '', 'NaN', 'Infinity', '-Infinity', True):
            with self.subTest(percent=percent):
                with self.assertRaises(ValueError):
                    self.reserve(percent)
        self.funding.assert_not_called()

    def test_existing_hold_is_not_charged_twice(self):
        self.active.return_value = Decimal('980.00')
        self.assertIsNone(self.reserve(49))
        self.funding.assert_not_called()

    def test_only_missing_hold_is_funded(self):
        self.active.return_value = Decimal('400.00')
        self.reserve(49)
        self.assertEqual(self.funding.call_args.kwargs['fund_amount'], Decimal('580.00'))
