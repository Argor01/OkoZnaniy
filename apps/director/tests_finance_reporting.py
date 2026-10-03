from datetime import datetime, timedelta
from decimal import Decimal as D
from zoneinfo import ZoneInfo
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from django.test import TestCase, TransactionTestCase, override_settings
from django.db import connection, connections
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate
from apps.users.models import User, PartnerEarning
from apps.users.views import UserViewSet
from apps.users.partner_reporting import dashboard_data
from apps.director.views import DirectorFinanceViewSet, DirectorStatisticsViewSet
from apps.director.finance_reporting import finance_data
from apps.orders.models import Order, Transaction
from apps.catalog.models import Subject, WorkType
from apps.wallet.models import Settlement, WithdrawalRequest
from apps.wallet.services import WalletService

TZ = ZoneInfo('Europe/Moscow')
PARAMS = {'start_date': '2026-10-01', 'end_date': '2026-10-02'}

def api(view, action, user, params=None, method='get', **kwargs):
    req = getattr(APIRequestFactory(), method)('/test/', params or {}, format='json')
    force_authenticate(req, user=user)
    return view.as_view({method: action})(req, **kwargs)

class PartnerReportingTests(TestCase):
    def setUp(self):
        self.partner = User.objects.create_user(username='report-partner', role='partner')
        self.client_user = User.objects.create_user(username='report-client', role='client')
        self.expert = User.objects.create_user(username='report-expert', role='expert')
        # Avoid registration side effects; the test owns every ledger entry.
        User.objects.filter(pk=self.client_user.pk).update(partner=self.partner, partner_linked_at=timezone.now())
        self.client_user.refresh_from_db()
        self.order = Order.objects.create(client=self.client_user, expert=self.expert,
            subject=Subject.objects.create(name='Report'), work_type=WorkType.objects.create(name='Report'),
            title='Report', description='Test', budget=D('4250'),
            deadline=timezone.now()+timedelta(days=5), status='in_progress')
        self.settlement = Settlement.objects.create(order=self.order, client=self.client_user,
            expert=self.expert, fee_recipient=self.partner, base_amount=D('4250'),
            service_fee=D('1062.50'), funded_base=D('2125'), funded_service_fee=D('531.25'))
        Settlement.objects.filter(pk=self.settlement.pk).update(created_at=datetime(2026,10,2,12,tzinfo=TZ))

    def earning(self, amount, when, kind='registration'):
        e = PartnerEarning.objects.create(partner=self.partner, referral=self.client_user,
            order=self.order if kind == 'order' else None, amount=D(amount),
            commission_rate=25, source_amount=100, earning_type=kind, is_paid=True)
        PartnerEarning.objects.filter(pk=e.pk).update(created_at=when)
        return e

    def test_half_payment_separate_from_bonuses(self):
        self.earning('50', datetime(2026,10,1,0,tzinfo=TZ))
        self.earning('50', datetime(2026,10,2,23,59,59,999999,tzinfo=TZ))
        data = dashboard_data(self.partner, PARAMS)
        self.assertEqual(data['financial_summary'], {
            'earned_total': 100.0, 'order_income': 0.0, 'bonuses': 100.0,
            'reserved': 531.25, 'unfunded': 531.25})
        reserve = next(r for r in data['recent_earnings'] if r['is_frozen'])
        self.assertEqual(reserve['expected_commission'], 1062.5)
        self.assertEqual(reserve['unfunded_commission'], 531.25)

    def test_boundaries_include_midnight_exclude_next_day(self):
        for when in [datetime(2026,9,30,23,59,59,tzinfo=TZ), datetime(2026,10,1,0,tzinfo=TZ),
                     datetime(2026,10,2,23,59,59,999999,tzinfo=TZ), datetime(2026,10,3,0,tzinfo=TZ)]:
            self.earning('50', when)
        data = dashboard_data(self.partner, PARAMS)
        self.assertEqual(data['financial_summary']['bonuses'], 100)
        self.assertEqual(len(data['recent_earnings']), 3)
        self.assertEqual(data['monthly_history'][0]['total'], 100)

    def test_more_than_ten_entries_and_no_string_concatenation(self):
        for _ in range(15):
            self.earning('50', datetime(2026,10,1,10,tzinfo=TZ))
        response = api(UserViewSet, 'partner_dashboard', self.partner, PARAMS)
        response.render()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data['recent_earnings']), 16)
        self.assertEqual(response.data['financial_summary']['earned_total'], 750)
        self.assertIsInstance(response.data['recent_earnings'][0]['amount'], float)

    def test_no_period_uses_same_categories(self):
        self.earning('50', datetime(2026,10,1,10,tzinfo=TZ))
        self.assertEqual(dashboard_data(self.partner, {})['financial_summary'],
                         dashboard_data(self.partner, PARAMS)['financial_summary'])

    def test_september_reserve_not_in_october_table_or_totals(self):
        Settlement.objects.filter(pk=self.settlement.pk).update(created_at=datetime(2026,9,30,12,tzinfo=TZ))
        data = dashboard_data(self.partner, PARAMS)
        self.assertEqual(data['recent_earnings'], [])
        self.assertEqual(data['financial_summary']['reserved'], 0)

    def test_actual_release_is_not_double_counted(self):
        Settlement.objects.filter(pk=self.settlement.pk).update(funded_base=4250, funded_service_fee=D('1062.50'))
        User.objects.filter(pk=self.expert.pk).update(balance=4250, frozen_balance=4250)
        User.objects.filter(pk=self.partner.pk).update(balance=D('1062.50'), frozen_balance=D('1062.50'))
        self.settlement.refresh_from_db()
        WalletService.release_distributed_escrow(self.settlement)
        WalletService.release_distributed_escrow(self.settlement)
        data = dashboard_data(self.partner, {})
        self.assertEqual(data['financial_summary']['reserved'], 0)
        self.assertEqual(data['financial_summary']['order_income'], 1062.5)
        self.assertEqual(sum(r['amount'] for r in data['recent_earnings']), 1062.5)
        self.assertEqual(PartnerEarning.objects.filter(order=self.order).count(), 1)

    def test_reports_are_read_only(self):
        before = list(User.objects.values_list('pk','balance','frozen_balance','pending_balance','total_earnings'))
        with connection.execute_wrapper(self.no_writes):
            dashboard_data(self.partner, PARAMS)
        self.assertEqual(before, list(User.objects.values_list('pk','balance','frozen_balance','pending_balance','total_earnings')))

    @staticmethod
    def no_writes(execute, sql, params, many, context):
        assert not sql.lstrip().upper().startswith(('UPDATE', 'INSERT', 'DELETE')), sql
        return execute(sql, params, many, context)

    def test_invalid_period_and_role(self):
        for params in [{'start_date':'bad'}, {'start_date':'2026-10-03','end_date':'2026-10-01'},
                       {'end_date':'9999-12-31'}]:
            self.assertEqual(api(UserViewSet,'partner_dashboard',self.partner,params).status_code,400)
        self.assertEqual(api(UserViewSet,'partner_dashboard',self.client_user,PARAMS).status_code,403)

    def test_unknown_price_is_null_not_budget_or_zero(self):
        director = User.objects.create_user(username='report-director', role='director')
        data = api(DirectorStatisticsViewSet,'client_statistics',director).data
        self.assertIsNone(data['average_order_value'])
        self.assertIsNone(data['average_completed_order_value'])
        Order.objects.filter(pk=self.order.pk).update(final_price=0)
        self.assertEqual(api(DirectorStatisticsViewSet,'client_statistics',director).data['average_order_value'],0)
        Order.objects.filter(pk=self.order.pk).update(final_price=4250)
        self.assertEqual(api(DirectorStatisticsViewSet,'client_statistics',director).data['average_order_value'],4250)

class WithdrawalReportingTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='wr-user',role='expert')
        self.director = User.objects.create_user(username='wr-director',role='director')
        self.tx = Transaction.objects.create(user=self.user,amount=1375,type='withdrawal')
        self.w = WithdrawalRequest.objects.create(user=self.user, amount=D('1354.37'), gross_amount=1375,
            acquiring_fee=D('20.63'), card_number='TEST', transaction=self.tx)
        Transaction.objects.filter(pk=self.tx.pk).update(timestamp=datetime(2026,10,1,12,tzinfo=TZ))
        WithdrawalRequest.objects.filter(pk=self.w.pk).update(created_at=datetime(2026,10,1,12,tzinfo=TZ))

    def reject(self):
        with patch('apps.director.views.timezone.now', return_value=datetime(2026,10,2,12,tzinfo=TZ)):
            return api(DirectorFinanceViewSet,'withdrawal_reject',self.director,method='post',pk=self.w.pk)

    def test_rejected_not_paid_and_return_not_external(self):
        self.assertEqual(self.reject().status_code,200)
        Transaction.objects.filter(type='topup').update(timestamp=datetime(2026,10,2,12,tzinfo=TZ))
        data = finance_data(PARAMS)
        self.assertEqual(data['withdrawals'], {'total':0.0,'count':0})
        self.assertEqual(data['topups'], {'total':0.0,'count':0})
        self.assertEqual(data['withdrawal_returns'], {'total':1354.37,'count':1})
        self.assertEqual(data['rejected_withdrawals']['count'],1)
        self.user.refresh_from_db()
        self.assertEqual(self.user.balance,D('1354.37')) # Policy intentionally unchanged.

    def test_repeat_reject_and_mark_paid_cannot_change_balance(self):
        self.assertEqual(self.reject().status_code,200)
        self.assertEqual(self.reject().status_code,400)
        self.assertEqual(api(DirectorFinanceViewSet,'withdrawal_mark_paid',self.director,method='post',pk=self.w.pk).status_code,400)
        self.assertEqual(Transaction.objects.filter(type='topup').count(),1)

    def test_refund_failure_rolls_back_status(self):
        with patch('apps.wallet.services.WalletService.topup',side_effect=RuntimeError('test failure')):
            # The project's global DRF exception handler converts this to HTTP 500.
            self.assertEqual(self.reject().status_code,500)
        self.w.refresh_from_db()
        self.assertEqual(self.w.status,'pending')
        self.assertEqual(Transaction.objects.filter(type='topup').count(),0)

    def test_paid_uses_net_and_processing_date(self):
        WithdrawalRequest.objects.filter(pk=self.w.pk).update(status='paid',processed_at=datetime(2026,10,2,0,tzinfo=TZ),
            created_at=datetime(2026,9,30,12,tzinfo=TZ))
        data = finance_data(PARAMS)
        self.assertEqual(data['withdrawals']['total'],1354.37)
        self.assertEqual(data['withdrawal_requests']['count'],0)
        WithdrawalRequest.objects.filter(pk=self.w.pk).update(processed_at=datetime(2026,10,3,0,tzinfo=TZ))
        self.assertEqual(finance_data(PARAMS)['withdrawals']['count'],0)

    def test_unverified_return_is_separate(self):
        t=Transaction.objects.create(user=self.user,amount=15,type='topup',
            description=f'Возврат по отклонённому выводу #{self.w.pk}')
        Transaction.objects.filter(pk=t.pk).update(timestamp=datetime(2026,10,1,12,tzinfo=TZ))
        data=finance_data(PARAMS)
        self.assertEqual(data['topups']['total'],0)
        self.assertEqual(data['withdrawal_returns']['total'],0)
        self.assertEqual(data['unclassified_topups']['total'],15)

    def test_finance_endpoint_validation_and_permission(self):
        for params in [{},{'start_date':'bad','end_date':'2026-10-02'},
                       {'start_date':'2026-10-03','end_date':'2026-10-01'}]:
            self.assertEqual(api(DirectorFinanceViewSet,'finance_summary',self.director,params).status_code,400)
        self.assertEqual(api(DirectorFinanceViewSet,'finance_summary',self.user,PARAMS).status_code,403)

class WithdrawalConcurrencyTests(TransactionTestCase):
    def setUp(self):
        self.user=User.objects.create_user(username='race-user',role='expert')
        self.director=User.objects.create_user(username='race-director',role='director')
        self.w=WithdrawalRequest.objects.create(user=self.user,amount=100,gross_amount=110,card_number='TEST')

    def run_race(self, actions):
        barrier=Barrier(2)
        def worker(action):
            connections.close_all()
            try:
                director=User.objects.get(pk=self.director.pk)
                barrier.wait(timeout=10)
                return api(DirectorFinanceViewSet,action,director,method='post',pk=self.w.pk).status_code
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(worker,actions))
        self.assertEqual(sorted(results),[200,400])
        self.w.refresh_from_db()
        self.user.refresh_from_db()
        refunded=self.w.status=='rejected'
        self.assertEqual(self.user.balance,D('100') if refunded else D('0'))
        self.assertEqual(Transaction.objects.filter(type='topup',user=self.user).count(),int(refunded))

    def test_two_rejects_return_only_once(self):
        self.run_race(['withdrawal_reject','withdrawal_reject'])

    def test_paid_and_reject_are_mutually_exclusive(self):
        self.run_race(['withdrawal_mark_paid','withdrawal_reject'])
