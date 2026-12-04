
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from apps.catalog.models import Subject, WorkType
from apps.orders.models import Order, Transaction, OrderFile
from apps.notifications.models import Notification, ExternalDelivery
from apps.orders.services import OrderActionService

@override_settings(SECURE_SSL_REDIRECT=False)
class AssignedOrderEditingTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        User=get_user_model()
        cls.owner=User.objects.create_user(username='edit_owner',password=None,role='client')
        cls.author=User.objects.create_user(username='edit_author',password=None,role='expert')
        cls.other=User.objects.create_user(username='edit_other',password=None,role='client')
        cls.subject=Subject.objects.create(name='Edit subject')
        cls.work_type=WorkType.objects.create(name='Edit work')
    def setUp(self):
        self.order=Order.objects.create(client=self.owner,expert=self.author,
            title='Original',description='Original description',deadline=timezone.now()+timedelta(days=5),
            budget=Decimal('1500'),status='in_progress',subject=self.subject,work_type=self.work_type)
        self.api=APIClient()
        self.api.force_authenticate(self.owner)
        self.url=f'/api/orders/orders/{self.order.pk}/'
        p=patch('apps.chat.websocket_utils.notify_new_notification')
        p.start(); self.addCleanup(p.stop)
        p=patch('apps.notifications.delivery.publish')
        p.start(); self.addCleanup(p.stop)
    def update(self,payload):
        return self.api.patch(self.url,payload,format='json')
    def test_owner_edit_notifies_assigned_author_without_payments(self):
        self.assertTrue(OrderActionService.for_user(self.order,self.owner)['can_edit'])
        r=self.update({'title':'Updated','description':'New task','client_note':'Private note'})
        self.assertEqual(r.status_code,200,r.content)
        self.order.refresh_from_db()
        self.assertEqual(self.order.budget,Decimal('1500'))
        n=Notification.objects.get(type='order_updated')
        self.assertEqual(n.recipient_id,self.author.pk)
        self.assertEqual(n.related_object_id,self.order.pk)
        self.assertEqual(n.data['changed_fields'],['Название','Описание'])
        self.assertNotIn('Private note',n.message)
        self.assertEqual(ExternalDelivery.objects.filter(event_key=f'notification:{n.pk}').count(),1)
        self.assertFalse(Transaction.objects.filter(order=self.order).exists())
    def test_note_and_noop_do_not_notify(self):
        self.assertEqual(self.update({'client_note':'Secret'}).status_code,200)
        self.assertEqual(self.update({'title':'Original'}).status_code,200)
        self.assertFalse(Notification.objects.filter(type='order_updated').exists())
    def test_two_edits_both_notify(self):
        self.assertEqual(self.update({'description':'Edit one'}).status_code,200)
        self.assertEqual(self.update({'description':'Edit two'}).status_code,200)
        self.assertEqual(Notification.objects.filter(type='order_updated').count(),2)
    def test_outsider_and_author_cannot_edit(self):
        for user in (self.other,self.author):
            self.api.force_authenticate(user)
            self.assertEqual(self.update({'title':'Forbidden'}).status_code,403)
        self.order.refresh_from_db()
        self.assertEqual(self.order.title,'Original')
    def test_assigned_price_and_service_fields_protected(self):
        for payload in ({'budget':2000},{'price_type':'negotiable'},{'is_frozen':False},{'status':'completed'}):
            self.assertEqual(self.update(payload).status_code,400,payload)
        self.order.refresh_from_db()
        self.assertEqual(self.order.budget,Decimal('1500'))
        self.assertEqual(self.order.status,'in_progress')
    def test_closed_and_frozen_orders_not_editable(self):
        for state in ('completed','cancelled','expired'):
            self.order.status=state;self.order.save(update_fields=['status'])
            self.assertFalse(OrderActionService.for_user(self.order,self.owner)['can_edit'])
            self.assertEqual(self.update({'title':'Forbidden'}).status_code,403)
        self.order.status='in_progress';self.order.is_frozen=True
        self.order.save(update_fields=['status','is_frozen'])
        self.assertEqual(self.update({'title':'Forbidden'}).status_code,403)
    def test_deadline_edit_notifies_and_unchanged_overdue_is_allowed(self):
        self.order.deadline=timezone.now()-timedelta(days=1)
        self.order.save(update_fields=['deadline'])
        self.assertEqual(self.update({'description':'Clarification'}).status_code,200)
        future=timezone.now()+timedelta(days=3)
        self.assertEqual(self.update({'deadline':future.isoformat()}).status_code,200)
        self.assertTrue(Notification.objects.filter(type='order_updated',data__changed_fields=['Срок сдачи']).exists())
        self.assertEqual(self.update({'deadline':(timezone.now()-timedelta(days=3)).isoformat()}).status_code,400)
    def test_without_author_edit_does_not_notify(self):
        self.order.expert=None;self.order.status='new';self.order.save(update_fields=['expert','status'])
        self.assertEqual(self.update({'title':'Free order'}).status_code,200)
        self.assertFalse(Notification.objects.filter(type='order_updated').exists())
    def test_failure_to_persist_notification_rolls_back_order(self):
        with patch('apps.notifications.services.NotificationService.notify_order_updated',side_effect=RuntimeError('outbox unavailable')):
            self.assertEqual(self.update({'title':'Must rollback'}).status_code,500)
        self.order.refresh_from_db()
        self.assertEqual(self.order.title,'Original')

    def test_attachment_changes_notify_author(self):
        from tempfile import TemporaryDirectory
        from django.core.files.uploadedfile import SimpleUploadedFile
        with TemporaryDirectory() as temp_dir, override_settings(MEDIA_ROOT=temp_dir):
            with self.captureOnCommitCallbacks(execute=True):
                response=self.api.post(self.url+'files/',{
                    'file':SimpleUploadedFile('task.txt',b'Updated task',content_type='text/plain'),
                    'file_type':'task',
                },format='multipart')
            self.assertEqual(response.status_code,201,response.content)
            self.assertTrue(Notification.objects.filter(recipient=self.author,type='file_uploaded').exists())
            response=self.api.delete(self.url+f"files/{response.data['id']}/")
            self.assertEqual(response.status_code,204,response.content)
            self.assertTrue(Notification.objects.filter(recipient=self.author,type='order_updated').exists())
