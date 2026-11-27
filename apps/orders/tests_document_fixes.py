from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch, Mock
from django.test import TestCase, RequestFactory
from django.contrib.auth import authenticate
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.exceptions import AuthenticationFailed
from apps.users.models import User
from apps.users.serializers import CustomRegisterSerializer, CustomTokenObtainPairSerializer
from apps.catalog.models import Subject, WorkType
from apps.orders.models import Order
from apps.admin_panel.models import AdminActionLog
from allauth.socialaccount.models import SocialAccount
from apps.users.vkid import vkid_callback, SESSION_STATE, SESSION_VERIFIER

class DocumentFixTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.director = User.objects.create_user(username='doc_director', role='director', password='Test123!')
        self.admin = User.objects.create_user(username='doc_admin', role='admin', password='Test123!')
        self.owner = User.objects.create_user(username='doc_client', email='owner@example.test', role='client', password='Test123!', phone='79991112233')
        self.expert = User.objects.create_user(username='doc_expert', role='expert', password='Test123!')
        self.subject = Subject.objects.create(name='Doc subject')
        self.work = WorkType.objects.create(name='Doc work')
    def payload(self, **kw):
        p = dict(title='Document regression', description='Text', subject_id=self.subject.pk, work_type_id=self.work.pk,
                 deadline=(timezone.now()+timedelta(days=5)).isoformat(), price_type='fixed', budget='1100', on_behalf_of=self.owner.pk)
        p.update(kw); return p
    def create(self, actor=None, **kw):
        self.api.force_authenticate(actor or self.director)
        return self.api.post('/api/orders/orders/', self.payload(**kw), format='json')
    def test_director_creates_for_client_and_audits(self):
        response=self.create(); self.assertEqual(response.status_code,201,response.data)
        order=Order.objects.get(pk=response.data['id']); self.assertEqual(order.client_id,self.owner.pk)
        self.assertTrue(AdminActionLog.objects.filter(actor=self.director,target_user=self.owner,object_id=str(order.pk),action='order_created_on_behalf').exists())
        self.owner.refresh_from_db();self.assertEqual(self.owner.balance,0)
        self.assertEqual(response.data['agreed_quote']['client_amount'],'1375.00')
    def test_staff_create_for_expert_without_changing_role(self):
        for actor in (self.admin, self.director):
            response = self.create(actor, on_behalf_of=self.expert.pk)
            self.assertEqual(response.status_code, 201, response.data)
            order = Order.objects.get(pk=response.data['id'])
            self.assertEqual(order.client_id, self.expert.pk)
            self.assertIsNone(order.expert_id)
            self.expert.refresh_from_db()
            self.assertEqual(self.expert.role, 'expert')
            self.assertEqual(self.expert.balance, 0)
            self.assertTrue(AdminActionLog.objects.filter(actor=actor, target_user=self.expert, object_id=str(order.pk), action='order_created_on_behalf').exists())
            self.api.force_authenticate(self.expert)
            detail = self.api.get(f'/api/orders/orders/{order.pk}/')
            self.assertEqual(detail.status_code, 200, detail.data)
            self.assertTrue(detail.data['available_actions']['can_edit'])
            self.assertFalse(detail.data['available_actions']['can_bid'])
            self.api.force_authenticate(actor)
            upload = self.api.post(f'/api/orders/orders/{order.pk}/files/', {'file': SimpleUploadedFile('task.txt', b'Expert-owned task'), 'file_type': 'task'}, format='multipart')
            self.assertEqual(upload.status_code, 201, upload.data)

    def test_unavailable_expert_target_rejected(self):
        for field in ('is_active', 'is_banned_for_contacts'):
            self.expert.is_active = field != 'is_active'
            self.expert.is_banned_for_contacts = field == 'is_banned_for_contacts'
            self.expert.save(update_fields=['is_active', 'is_banned_for_contacts'])
            response = self.create(on_behalf_of=self.expert.pk)
            self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(Order.objects.count(), 0)

    def test_expert_normal_create_unchanged(self):
        self.api.force_authenticate(self.expert)
        payload = self.payload(); payload.pop('on_behalf_of')
        response = self.api.post('/api/orders/orders/', payload, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['client']['id'], self.expert.pk)

    def test_staff_search_finds_exact_expert_email(self):
        self.expert.email = 'expert-owner@example.test'
        self.expert.save(update_fields=['email'])
        for actor in (self.admin, self.director):
            self.api.force_authenticate(actor)
            response = self.api.get('/api/users/admin_all_users/', {'role': 'expert', 'search': 'EXPERT-OWNER@example.test'})
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual([row['id'] for row in response.data], [self.expert.pk])

    def test_admin_creates_for_client(self):
        response=self.create(self.admin); self.assertEqual(response.status_code,201,response.data)
        self.assertEqual(response.data['client']['id'],self.owner.pk)
    def test_ordinary_user_cannot_impersonate(self):
        for u in (self.owner,self.expert):
            response=self.create(u);self.assertEqual(response.status_code,400,response.data)
        self.assertEqual(Order.objects.count(),0)
    def test_inactive_or_staff_target_rejected(self):
        self.owner.is_active=False;self.owner.save(update_fields=['is_active'])
        for target in (self.owner.pk,self.admin.pk,self.director.pk,999999):
            response=self.create(on_behalf_of=target);self.assertEqual(response.status_code,400,response.data)
    def test_negotiable_order_has_no_fabricated_quote(self):
        response=self.create(price_type='negotiable',budget=None)
        self.assertEqual(response.status_code,201,response.data);self.assertIsNone(response.data['agreed_quote'])
    def test_quote_examples(self):
        for author, client in [('500','625.00'),('1000','1250.00'),('4250','5312.50')]:
            response=self.create(budget=author);self.assertEqual(response.status_code,201,response.data)
            self.assertEqual(response.data['agreed_quote']['client_amount'],client)
    def test_owner_normal_create_unchanged(self):
        self.api.force_authenticate(self.owner);p=self.payload();p.pop('on_behalf_of')
        response=self.api.post('/api/orders/orders/',p,format='json');self.assertEqual(response.status_code,201,response.data)
        self.assertEqual(response.data['client']['id'],self.owner.pk)
    def test_creation_actor_can_upload_task_not_solution(self):
        response=self.create();self.assertEqual(response.status_code,201,response.data)
        url=f"/api/orders/orders/{response.data['id']}/files/"
        upload=self.api.post(url,{'file':SimpleUploadedFile('task.txt',b'Task instructions'),'file_type':'task'},format='multipart')
        self.assertEqual(upload.status_code,201,upload.data)
        upload=self.api.post(url,{'file':SimpleUploadedFile('answer.txt',b'answer'),'file_type':'solution'},format='multipart')
        self.assertEqual(upload.status_code,403,upload.data)
    def test_unrelated_admin_cannot_upload(self):
        response=self.create();self.api.force_authenticate(self.admin)
        upload=self.api.post(f"/api/orders/orders/{response.data['id']}/files/",{'file':SimpleUploadedFile('task.txt',b'task'),'file_type':'task'},format='multipart')
        self.assertEqual(upload.status_code,403,upload.data)
    def test_director_report_and_detail(self):
        response=self.create();detail=self.api.get(f"/api/orders/orders/{response.data['id']}/")
        self.assertEqual(detail.status_code,200,detail.data)
        report=self.api.get('/api/users/admin_order_report/');self.assertEqual(report.status_code,200,report.data)
        self.assertEqual(report.data[0]['agreed_quote']['client_amount'],'1375.00')
        self.api.force_authenticate(self.owner);self.assertEqual(self.api.get('/api/users/admin_order_report/').status_code,403)
    def test_search_by_nickname_id_phone_vk(self):
        SocialAccount.objects.create(user=self.owner,provider='vk',uid='90901010')
        self.api.force_authenticate(self.director)
        for term in ('@doc_client',str(self.owner.pk),'79991112233','https://vk.com/id90901010','OWNER@example.test'):
            response=self.api.get('/api/users/admin_all_users/',{'search':term})
            self.assertEqual(response.status_code,200,response.data);self.assertIn(self.owner.pk,[row['id'] for row in response.data])
            row=next(x for x in response.data if x['id']==self.owner.pk)
            self.assertIn('partner',row);self.assertIn('date_joined',row)
    def test_ambiguous_email_never_picks_first(self):
        User.objects.create_user(username='doc_duplicate',email='OWNER@example.test',password='Other123!',is_active=False)
        self.assertIsNone(authenticate(username='owner@example.test',password='Test123!'))
        self.assertEqual(authenticate(username='doc_client',password='Test123!').pk,self.owner.pk)
        with self.assertRaises(AuthenticationFailed):
            CustomTokenObtainPairSerializer().validate({'username':'owner@example.test','password':'Test123!'})
    def test_unique_email_is_case_insensitive(self):
        self.assertEqual(authenticate(username='OWNER@EXAMPLE.TEST',password='Test123!').pk,self.owner.pk)
    def test_register_rejects_existing_email(self):
        s=CustomRegisterSerializer(data={'email':'OWNER@example.test','password':'Test123!','password2':'Test123!'})
        self.assertFalse(s.is_valid());self.assertIn('email',s.errors)
    def vk(self, profile, referral=None):
        req=RequestFactory().get('/api/users/vkid/callback/',{'code':'test-code','state':'test-state'})
        req.session={SESSION_STATE:'test-state',SESSION_VERIFIER:'test-verifier', 'vkid_referral':referral or ''}
        token=Mock();token.json.return_value={'access_token':'test-token'}
        info=Mock();info.json.return_value={'user':profile}
        with patch('apps.users.vkid.requests.post',side_effect=[token,info]): return vkid_callback(req)
    def test_vk_new_identity_persisted_and_reused(self):
        profile={'user_id':'909090','email':'vknew@example.test','first_name':'New'}
        response=self.vk(profile);self.assertEqual(response.status_code,302)
        u=User.objects.get(vk_id=909090);self.assertFalse(u.has_usable_password())
        self.assertTrue(SocialAccount.objects.filter(user=u,provider='vk',uid='909090').exists())
        before=User.objects.count();self.vk(profile);self.assertEqual(User.objects.count(),before)
    def test_vk_email_collision_does_not_link_or_duplicate(self):
        before=User.objects.count();response=self.vk({'user_id':'909091','email':self.owner.email})
        self.assertIn('existing_email_login_required',response.url)
        self.assertEqual(User.objects.count(),before);self.assertFalse(SocialAccount.objects.filter(uid='909091').exists())
    def test_vk_existing_social_identity_wins_over_email(self):
        SocialAccount.objects.create(user=self.owner,provider='vk',uid='909092')
        User.objects.create_user(username='other_duplicate',email=self.owner.email,is_active=False)
        response=self.vk({'user_id':'909092','email':self.owner.email})
        self.assertIn('google-callback?code=',response.url)
        self.owner.refresh_from_db();self.assertEqual(self.owner.vk_id,909092)
    def test_vk_blocked_user_cannot_login(self):
        SocialAccount.objects.create(user=self.owner,provider='vk',uid='909093')
        self.owner.is_active=False;self.owner.save(update_fields=['is_active'])
        response=self.vk({'user_id':'909093','email':self.owner.email});self.assertIn('account_inactive',response.url)

    def test_vk_referral_is_preserved_only_on_signup(self):
        partner=User.objects.create_user(username='doc_partner',role='partner')
        profile={'user_id':'909094','email':'referral@example.test'}
        self.vk(profile,partner.referral_code)
        user=User.objects.get(vk_id=909094)
        self.assertEqual(user.partner_id,partner.pk);self.assertIsNotNone(user.partner_linked_at)
        self.assertEqual(partner.referrals.count(),1)
        self.vk(profile,'nonexistent')
        user.refresh_from_db();self.assertEqual(user.partner_id,partner.pk)
        self.assertEqual(partner.earnings.filter(referral=user,earning_type='registration').count(),0)
    def test_vk_no_referral_does_not_change_existing_account(self):
        SocialAccount.objects.create(user=self.owner,provider='vk',uid='909095')
        partner=User.objects.create_user(username='doc_partner2',role='partner')
        self.vk({'user_id':'909095','email':self.owner.email},partner.referral_code)
        self.owner.refresh_from_db();self.assertIsNone(self.owner.partner_id)
    def test_owner_cannot_be_changed_via_update(self):
        response=self.create();self.api.force_authenticate(self.owner)
        reply=self.api.patch(f"/api/orders/orders/{response.data['id']}/",{'on_behalf_of':self.expert.pk},format='json')
        self.assertEqual(reply.status_code,400)
        self.assertEqual(Order.objects.get(pk=response.data['id']).client_id,self.owner.pk)
    def test_social_adapter_refuses_email_only_link(self):
        from allauth.socialaccount.models import SocialLogin
        from allauth.core.exceptions import ImmediateHttpResponse
        from apps.users.adapters import CustomSocialAccountAdapter
        login=SocialLogin(user=User(),account=SocialAccount(provider='google',uid='unlinked',extra_data={'email':self.owner.email}))
        with self.assertRaises(ImmediateHttpResponse):
            CustomSocialAccountAdapter().pre_social_login(RequestFactory().get('/'),login)
        self.assertFalse(SocialAccount.objects.filter(uid='unlinked').exists())
