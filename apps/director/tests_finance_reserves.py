from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch
from django.test import TestCase
from django.db import connection
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate
from apps.users.models import User
from apps.orders.models import Order, Transaction
from apps.catalog.models import Subject, WorkType
from apps.wallet.models import Settlement
from apps.director.finance_reporting import reserve_snapshot, finance_data
from apps.director.views import DirectorFinanceViewSet, _platform_financial_metrics

class FinanceReservesTests(TestCase):
    def setUp(self):
        self.director=User.objects.create_user(username='reserve-director',role='director')
        self.client_user=User.objects.create_user(username='reserve-client')
        self.expert=User.objects.create_user(username='reserve-expert',role='expert',balance=1000,frozen_balance=900)
        self.partner=User.objects.create_user(username='reserve-partner',role='partner',balance=350,frozen_balance=300)
        self.system=User.objects.create_user(username='_system_commission',is_active=False,balance=200,frozen_balance=125)
        self.other=User.objects.create_user(username='reserve-other',role='admin',balance=50,frozen_balance=50)
        self.subject=Subject.objects.create(name='Reserve test');self.work_type=WorkType.objects.create(name='Reserve test')
    def settlement(self,when,is_frozen=False):
        order=Order.objects.create(client=self.client_user,expert=self.expert,subject=self.subject,work_type=self.work_type,title='Reserve',description='Test',budget=500,deadline=timezone.now()+timedelta(days=1),status='completed',is_frozen=is_frozen)
        return Settlement.objects.create(order=order,client=self.client_user,expert=self.expert,fee_recipient=self.system,base_amount=500,service_fee=125,funded_base=500,funded_service_fee=125,release_after=when)
    def test_actual_wallet_balances_not_allocation_snapshots(self):
        self.settlement(timezone.now()+timedelta(days=1));self.settlement(timezone.now()+timedelta(days=2))
        s=reserve_snapshot();self.assertEqual(s['platform_frozen'],125);self.assertEqual(s['expert_frozen'],900);self.assertEqual(s['partner_frozen'],300);self.assertEqual(s['other_frozen'],50)
    def test_calendar_does_not_relabel_live_snapshot_as_period_flow(self):
        a=finance_data({'start_date':'2026-09-01','end_date':'2026-09-30'})['reserves_snapshot'];b=finance_data({'start_date':'2026-10-01','end_date':'2026-10-31'})['reserves_snapshot']
        self.assertEqual(a['scope'],'current_all_periods');self.assertEqual(a['platform_frozen'],b['platform_frozen']);self.assertIn('as_of',b)
    def test_overdue_only_after_grace_and_not_blocked_by_dispute(self):
        now=timezone.now();due=self.settlement(now-timedelta(days=1));self.settlement(now-timedelta(minutes=10));self.settlement(now+timedelta(days=1));self.settlement(now-timedelta(days=1),True)
        s=reserve_snapshot();self.assertEqual(s['overdue_unreleased_count'],1);self.assertEqual(s['overdue_order_ids'],[due.order_id])
    def test_live_report_does_not_create_system_or_write_balances(self):
        self.system.delete();before=list(User.objects.values_list('id','balance','frozen_balance'))
        def guard(execute,sql,params,many,context):
            self.assertFalse(sql.lstrip().upper().startswith(('INSERT','UPDATE','DELETE')));return execute(sql,params,many,context)
        with connection.execute_wrapper(guard):
            s=finance_data({'start_date':'2026-10-01','end_date':'2026-10-31'})['reserves_snapshot']
        self.assertEqual(s['platform_frozen'],0);self.assertEqual(before,list(User.objects.values_list('id','balance','frozen_balance')))
    def test_reserves_and_payouts_are_not_added_to_or_subtracted_from_commission(self):
        Transaction.objects.create(user=self.system,type='commission',amount=125)
        Transaction.objects.create(user=self.expert,type='payout',amount=500)
        Transaction.objects.create(user=self.partner,type='partner_payout',amount=100)
        now=timezone.now();m=_platform_financial_metrics(now-timedelta(days=1),now+timedelta(days=1))
        self.assertEqual(m['net_profit'],Decimal('125'));self.assertEqual(m['expert_payouts'],Decimal('500'));self.assertEqual(m['partner_payouts'],Decimal('100'))
    def test_director_summary_includes_snapshot(self):
        r=APIRequestFactory().get('/api/director/finance/finance-summary/',{'start_date':'2026-10-01','end_date':'2026-10-31'});force_authenticate(r,self.director)
        response=DirectorFinanceViewSet.as_view({'get':'finance_summary'})(r);self.assertEqual(response.status_code,200);self.assertEqual(response.data['reserves_snapshot']['platform_frozen'],125)
    def test_manager_cannot_read_director_wallet_reserves(self):
        manager=User.objects.create_user(username='reserve-manager',role='manager');r=APIRequestFactory().get('/api/director/finance/finance-summary/',{'start_date':'2026-10-01','end_date':'2026-10-31'});force_authenticate(r,manager)
        self.assertEqual(DirectorFinanceViewSet.as_view({'get':'finance_summary'})(r).status_code,403)
