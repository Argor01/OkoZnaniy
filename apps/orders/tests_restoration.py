import uuid
from datetime import timedelta
from decimal import Decimal
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from django.test import TestCase, TransactionTestCase
from django.db import connection, connections, close_old_connections
from django.utils import timezone
from rest_framework.test import APIClient
from apps.users.models import User, PartnerEarning
from apps.orders.models import Order, Transaction, TransactionType, OrderComment, OrderFile, Bid, Dispute
from apps.wallet.models import Settlement
from apps.wallet.services import WalletService
from apps.admin_panel.models import AdminActionLog, Claim
from apps.orders.restoration import preview_order_restoration, restore_order, RestorationError
from apps.notifications.models import Notification

class RestorationFixture:
    def setUp(self):
        self.admin=User.objects.create_user(username='restore-admin',role='admin',first_name='Тестовый',last_name='Админ')
        self.director=User.objects.create_user(username='restore-director',role='director')
        self.client_user=User.objects.create_user(username='restore-client',role='client',balance=5000)
        self.expert=User.objects.create_user(username='restore-expert',role='expert')
        self.order=Order.objects.create(client=self.client_user,expert=self.expert,budget=1000,title='Restore',description='Keep',deadline=timezone.now()+timedelta(days=5),status='in_progress')
        WalletService.fund_distributed_escrow(client=self.client_user,expert=self.expert,base_amount=1000,service_fee=250,fund_amount=1250,order=self.order)
        self.st=Settlement.objects.get(order=self.order)
        Order.objects.filter(pk=self.order.pk).update(status='cancelled');self.order.refresh_from_db()
        self.api=APIClient();self.api.force_authenticate(self.admin)
        self.path=f'/api/admin-panel/orders/{self.order.pk}/restore/'
    def payload(self,**kw):
        p=self.api.get(self.path,secure=True).data
        return {'request_id':str(uuid.uuid4()),'target_status':'revision','reason':'Заказчица случайно отменила вместо доработки','preview_token':p['preview_token'],**kw}
    def cash(self):
        return (list(User.objects.order_by('pk').values_list('pk','balance','frozen_balance','pending_balance','debt_balance')),
                list(Transaction.objects.order_by('pk').values_list('pk','user_id','order_id','type','amount','balance_after')),
                list(Settlement.objects.order_by('pk').values_list('pk','is_released','funded_base','funded_service_fee','refunded_base','refunded_service_fee','release_after')),PartnerEarning.objects.count())
    def post(self,data=None):return self.api.post(self.path,data or self.payload(),format='json',secure=True)

class OrderRestorationTests(RestorationFixture,TestCase):
    def test_preview_is_read_only(self):
        before=self.cash();n=AdminActionLog.objects.count();comments=OrderComment.objects.count()
        def guard(execute,sql,params,many,context):
            self.assertFalse(sql.lstrip().upper().startswith(('INSERT','UPDATE','DELETE')));return execute(sql,params,many,context)
        with connection.execute_wrapper(guard):r=self.api.get(self.path,secure=True)
        self.assertEqual(r.status_code,200);self.assertTrue(r.data['can_restore']);self.assertEqual(r.data['active_hold'],'1250.00');self.assertEqual([v['value'] for v in r.data['allowed_targets']],['revision','in_progress']);self.assertEqual(before,self.cash());self.assertEqual(n,AdminActionLog.objects.count());self.assertEqual(comments,OrderComment.objects.count())
    def test_restore_to_revision_preserves_every_financial_entry(self):
        before=self.cash();expert_id=self.order.expert_id;old_created=self.order.created_at;old_deadline=self.order.deadline
        OrderFile.objects.create(order=self.order,uploaded_by=self.expert,file='orders/restore-test.docx',file_type='solution')
        r=self.post();self.assertEqual(r.status_code,200,r.data);self.order.refresh_from_db();self.assertEqual(self.order.status,'revision');self.assertEqual(self.order.expert_id,expert_id);self.assertEqual(self.order.created_at,old_created);self.assertEqual(self.order.deadline,old_deadline);self.assertEqual(self.order.files.count(),1);self.assertEqual(before,self.cash())
        a=AdminActionLog.objects.get(action='order_restored');self.assertEqual(a.actor_id,self.admin.pk);self.assertEqual(a.meta['reason'],'Заказчица случайно отменила вместо доработки');self.assertFalse(a.meta['money_moved']);self.assertEqual(OrderComment.objects.filter(order=self.order,author=self.admin).count(),1);self.assertEqual(Notification.objects.filter(related_object_id=self.order.pk).count(),2)
    def test_director_also_allowed(self):
        self.api.force_authenticate(self.director);self.assertEqual(self.post().status_code,200)
    def test_other_roles_cannot_preview_or_restore(self):
        data=self.payload()
        for role in ['client','expert','partner','manager','arbitrator']:
            u=User.objects.create_user(username='restore-'+role+'-blocked',role=role);self.api.force_authenticate(u)
            self.assertEqual(self.api.get(self.path,secure=True).status_code,403,role);self.assertEqual(self.post(data).status_code,403,role)
        self.api.force_authenticate(None);self.assertIn(self.api.get(self.path,secure=True).status_code,[401,403]);self.assertIn(self.post(data).status_code,[401,403])
    def test_inactive_admin_denied(self):
        data=self.payload();self.admin.is_active=False;self.admin.save(update_fields=['is_active']);self.assertEqual(self.post(data).status_code,403)
    def test_reason_required_whitespace_and_long_rejected(self):
        for reason in ['', '  ', None, 'x'*2001]:
            r=self.post(self.payload(reason=reason));self.assertEqual(r.status_code,400);self.assertEqual(r.data['code'],'invalid_reason')
        self.order.refresh_from_db();self.assertEqual(self.order.status,'cancelled')
    def test_unsupported_targets_rejected(self):
        for target in ['completed','review','cancelled',None,[]]:
            r=self.post(self.payload(target_status=target));self.assertEqual(r.status_code,400,r.data)
        self.assertEqual(self.post(self.payload(target_status='new')).status_code,400)
    def test_tampered_preview_and_other_actor_preview_rejected(self):
        self.assertEqual(self.post(self.payload(preview_token='bad')).status_code,409)
        data=self.payload();self.api.force_authenticate(self.director);self.assertEqual(self.post(data).status_code,409)
    def test_order_change_after_preview_requires_refresh(self):
        data=self.payload();Order.objects.filter(pk=self.order.pk).update(title='Changed',updated_at=timezone.now());r=self.post(data);self.assertEqual(r.status_code,409);self.assertEqual(r.data['code'],'stale_preview')
    def test_ledger_change_after_preview_requires_refresh(self):
        data=self.payload();Transaction.objects.create(user=self.client_user,order=self.order,type='hold',amount=1);r=self.post(data);self.assertEqual(r.status_code,409)
    def test_expired_deadline_requires_explicit_future_deadline(self):
        Order.objects.filter(pk=self.order.pk).update(deadline=timezone.now()-timedelta(days=1));r=self.post();self.assertEqual(r.status_code,400);self.assertEqual(r.data['code'],'deadline_required')
        new=timezone.now()+timedelta(days=3);r=self.post(self.payload(deadline=new.isoformat()));self.assertEqual(r.status_code,200,r.data);self.order.refresh_from_db();self.assertEqual(self.order.deadline,new)
    def test_invalid_deadline_rejected_without_writes(self):
        before=self.cash()
        for deadline in ['bad','2026-99-99T10:00:00+03:00','2030-01-01T00:00:00',True,{},(timezone.now()-timedelta(days=1)).isoformat()]:
            r=self.post(self.payload(deadline=deadline));self.assertEqual(r.status_code,400,r.data)
        self.assertEqual(before,self.cash());self.assertEqual(AdminActionLog.objects.filter(action='order_restored').count(),0)
    def test_full_refund_blocks_restore_and_does_not_debit_client_again(self):
        WalletService.refund_distributed_escrow(self.st);before=self.cash();r=self.post();self.assertEqual(r.status_code,409);self.assertIn('возвращались',r.data['detail']);self.assertEqual(before,self.cash())
    def test_partial_refund_blocks(self):
        WalletService.refund_distributed_escrow(self.st,250);self.assertEqual(self.post().status_code,409)
    def test_released_settlement_and_paid_ledger_block(self):
        WalletService.release_distributed_escrow(self.st);before=self.cash();r=self.post();self.assertEqual(r.status_code,409);self.assertEqual(before,self.cash())
    def test_scheduled_release_blocks(self):
        self.st.release_after=timezone.now()+timedelta(days=2);self.st.save(update_fields=['release_after']);self.assertEqual(self.post().status_code,409)
    def test_non_cancelled_order_blocks(self):
        Order.objects.filter(pk=self.order.pk).update(status='review');self.assertFalse(self.api.get(self.path,secure=True).data['can_restore']);self.assertEqual(self.post().status_code,409)
    def test_in_progress_restore(self):
        self.assertEqual(self.post(self.payload(target_status='in_progress')).status_code,200)
    def test_legacy_canceled_spelling_supported(self):
        Order.objects.filter(pk=self.order.pk).update(status='canceled');self.assertEqual(self.post().status_code,200)
    def test_recipient_insufficient_frozen_balance_blocks(self):
        User.objects.filter(pk=self.expert.pk).update(frozen_balance=0);before=self.cash();self.assertEqual(self.post().status_code,409);self.assertEqual(before,self.cash())
    def test_missing_escrow_credit_blocks_legacy_unverified_funds(self):
        Transaction.objects.filter(order=self.order,type='escrow_credit').delete();self.assertEqual(self.post().status_code,409)
    def test_price_change_relative_to_settlement_blocks(self):
        Order.objects.filter(pk=self.order.pk).update(budget=1200);self.assertEqual(self.post().status_code,409)
    def test_unconfirmed_expert_invitation_blocks(self):
        Bid.objects.create(order=self.order,expert=self.expert,amount=1000,status='invited');self.assertEqual(self.post().status_code,409)
    def test_open_dispute_and_frozen_order_block(self):
        Dispute.objects.create(order=self.order,reason='Open');self.assertEqual(self.post().status_code,409);Dispute.objects.all().delete();Order.objects.filter(pk=self.order.pk).update(is_frozen=True);self.assertEqual(self.post().status_code,409)
    def test_open_claim_blocks(self):
        Claim.objects.create(user=self.client_user,order=self.order,claim_type='quality',subject='Quality',description='Test');self.assertEqual(self.post().status_code,409)
    def test_idempotent_retry_one_comment_one_audit_and_notifications(self):
        data=self.payload();a=self.post(data);b=self.post(data);self.assertEqual(a.status_code,200);self.assertEqual(b.status_code,200,b.data);self.assertTrue(b.data['already_applied']);self.assertEqual(a.data['restoration_id'],b.data['restoration_id']);self.assertEqual(AdminActionLog.objects.filter(action='order_restored').count(),1);self.assertEqual(OrderComment.objects.filter(order=self.order).count(),1);self.assertEqual(Notification.objects.filter(related_object_id=self.order.pk).count(),2)
    def test_repeated_request_with_different_payload_is_rejected(self):
        data=self.payload();self.assertEqual(self.post(data).status_code,200);data['reason']='Different';self.assertEqual(self.post(data).status_code,409)
    def test_generic_status_endpoint_cannot_bypass_restore(self):
        r=self.api.post(f'/api/admin-panel/orders/{self.order.pk}/change-status/',{'status':'revision'},format='json',secure=True);self.assertEqual(r.status_code,409);self.order.refresh_from_db();self.assertEqual(self.order.status,'cancelled')
    def test_audit_failure_rolls_back_status_and_comment(self):
        data=self.payload()
        with patch('apps.orders.restoration.AdminActionLog.objects.create',side_effect=RuntimeError('Audit unavailable')):
            self.assertEqual(self.post(data).status_code,500)
        self.order.refresh_from_db();self.assertEqual(self.order.status,'cancelled');self.assertEqual(OrderComment.objects.filter(order=self.order).count(),0)
    def test_notification_record_failure_rolls_back_restoration(self):
        data=self.payload()
        with patch('apps.orders.restoration.NotificationService.create_notification',side_effect=RuntimeError('Notification unavailable')):
            self.assertEqual(self.post(data).status_code,500)
        self.order.refresh_from_db();self.assertEqual(self.order.status,'cancelled');self.assertEqual(AdminActionLog.objects.filter(action='order_restored').count(),0)
    def test_history_available_after_success(self):
        self.post();p=self.api.get(self.path,secure=True).data;self.assertFalse(p['can_restore']);self.assertEqual(len(p['history']),1);self.assertEqual(p['history'][0]['actor_id'],self.admin.pk)
    def test_unassigned_cancelled_returns_to_feed_without_ledger_entries(self):
        o=Order.objects.create(client=self.client_user,title='Unassigned',budget=1000,status='cancelled',deadline=timezone.now()+timedelta(days=5));Order.objects.filter(pk=o.pk).update(created_at=timezone.now()-timedelta(days=30));old=Order.objects.get(pk=o.pk).created_at
        o.refresh_from_db();p=preview_order_restoration(o,self.admin);self.assertTrue(p['can_restore']);self.assertEqual([v['value'] for v in p['allowed_targets']],['new']);before=self.cash()
        order,audit,_=restore_order(o.pk,self.admin,{'request_id':str(uuid.uuid4()),'target_status':'new','reason':'Ошибочная отмена','preview_token':p['preview_token']});self.assertEqual(order.status,'new');self.assertGreater(order.created_at,old);self.assertEqual(audit.meta['original_created_at'],old.isoformat());self.assertEqual(before,self.cash())
    def test_zero_prepayment_accepted_order_can_restore_without_charging(self):
        o=Order.objects.create(client=self.client_user,expert=self.expert,budget=1000,status='cancelled',deadline=timezone.now()+timedelta(days=5));Bid.objects.create(order=o,expert=self.expert,amount=1000,status='accepted',prepayment_percent=0)
        o.refresh_from_db();p=preview_order_restoration(o,self.admin);self.assertTrue(p['can_restore']);before=self.cash();restore_order(o.pk,self.admin,{'request_id':str(uuid.uuid4()),'target_status':'revision','reason':'Ошибочная отмена','preview_token':p['preview_token']});self.assertEqual(before,self.cash())
    def test_unassigned_refund_without_settlement_also_blocks(self):
        o=Order.objects.create(client=self.client_user,title='Refunded legacy',budget=1000,status='cancelled',deadline=timezone.now()+timedelta(days=5))
        Transaction.objects.create(user=self.client_user,order=o,type=TransactionType.REFUND,amount=100)
        o.refresh_from_db();p=preview_order_restoration(o,self.admin);self.assertFalse(p['can_restore']);self.assertTrue(any('возвращались' in b for b in p['blockers']))
    def test_unsigned_refunded_order_cannot_be_republished_with_old_allocation(self):
        WalletService.refund_distributed_escrow(self.st);Order.objects.filter(pk=self.order.pk).update(expert=None);self.assertEqual(self.post(self.payload(target_status='new')).status_code,409)

class RestorationConcurrencyTests(RestorationFixture,TransactionTestCase):
    reset_sequences=True
    def concurrent(self,same_request):
        data=self.payload();barrier=Barrier(2)
        def worker(i):
            close_old_connections();actor=User.objects.get(pk=self.admin.pk);payload={**data}
            if not same_request:payload['request_id']=str(uuid.uuid4())
            barrier.wait()
            try:
                o,a,replayed=restore_order(self.order.pk,actor,payload);return (200,a.pk,replayed)
            except RestorationError as e:return (e.status,None,False)
            finally:connections['default'].close()
        with ThreadPoolExecutor(max_workers=2) as pool:return list(pool.map(worker,range(2)))
    def test_parallel_same_request_applies_once(self):
        result=self.concurrent(True);self.assertEqual([r[0] for r in result],[200,200]);self.assertEqual(result[0][1],result[1][1]);self.assertEqual(AdminActionLog.objects.filter(action='order_restored').count(),1);self.assertEqual(OrderComment.objects.filter(order=self.order).count(),1)
    def test_parallel_different_requests_only_one_applies(self):
        result=self.concurrent(False);self.assertEqual(sorted(r[0] for r in result),[200,409]);self.assertEqual(AdminActionLog.objects.filter(action='order_restored').count(),1)
