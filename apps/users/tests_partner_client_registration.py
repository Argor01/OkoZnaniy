from django.contrib.auth import get_user_model
from django.test import TestCase
from django.core.cache import cache
from rest_framework.test import APIRequestFactory, force_authenticate
from apps.admin_panel.models import AdminActionLog
from apps.users.admin_client_registration import AdminRegisterClientView

User = get_user_model()


class PartnerClientRegistrationTests(TestCase):
    def setUp(self):
        cache.clear()
        self.admin = User.objects.create_user(username='staff', role='admin')
        self.director = User.objects.create_user(username='director', role='director')
        self.partner = User.objects.create_user(username='my_partner', role='partner',
            first_name='Иван Петрович', last_name='Иванов', has_custom_username=True, referral_code='TEST2026')
        self.factory = APIRequestFactory()

    def request(self, method='post', actor=None, **data):
        request = getattr(self.factory, method)('/api/users/admin_register_client/', data, format='json')
        if actor is not None:
            force_authenticate(request, user=actor)
        return AdminRegisterClientView.as_view()(request)

    def test_admin_registration_without_partner(self):
        response = self.request(actor=self.admin, email=' New@Example.ru ')
        self.assertEqual(response.status_code, 201)
        user = User.objects.get(pk=response.data['user']['id'])
        self.assertEqual(user.email, 'new@example.ru')
        self.assertTrue(user.check_password(response.data['password']))
        self.assertEqual(user.role, 'client')
        self.assertIsNone(user.partner_id)
        self.assertIsNone(user.partner_linked_at)
        self.assertIn('no-store', response['Cache-Control'])
        self.assertEqual(AdminActionLog.objects.get(target_user=user).actor, self.admin)

    def test_director_registration_by_code(self):
        response = self.request(actor=self.director, email='new@example.ru', referral_code=' test2026 ')
        self.assertEqual(response.status_code, 201)
        user = User.objects.get(pk=response.data['user']['id'])
        self.assertEqual(user.partner_id, self.partner.pk)
        self.assertIsNotNone(user.partner_linked_at)
        self.assertEqual(response.data['user']['partner']['id'], self.partner.pk)
        log = AdminActionLog.objects.get(target_user=user)
        self.assertEqual(log.actor_id, self.director.pk)
        self.assertEqual(log.meta['partner_selection'], 'referral_code')

    def test_registration_by_partner_id(self):
        response = self.request(actor=self.admin, email='new@example.ru', partner_id=self.partner.pk)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(User.objects.get(pk=response.data['user']['id']).partner_id, self.partner.pk)

    def test_unknown_code_does_not_create_client(self):
        response = self.request(actor=self.admin, email='new@example.ru', referral_code='NOPE')
        self.assertEqual(response.status_code, 400)
        self.assertIn('referral_code', response.data)
        self.assertFalse(User.objects.filter(email='new@example.ru').exists())

    def test_non_partner_id_rejected(self):
        response = self.request(actor=self.admin, email='new@example.ru', partner_id=self.director.pk)
        self.assertEqual(response.status_code, 400)
        self.assertFalse(User.objects.filter(email='new@example.ru').exists())

    def test_inactive_partner_rejected(self):
        self.partner.is_active = False
        self.partner.save(update_fields=['is_active'])
        for values in ({'partner_id': self.partner.pk}, {'referral_code': self.partner.referral_code}):
            response = self.request(actor=self.admin, email='new@example.ru', **values)
            self.assertEqual(response.status_code, 400)
        self.assertFalse(User.objects.filter(email='new@example.ru').exists())

    def test_both_selection_methods_rejected(self):
        response = self.request(actor=self.admin, email='new@example.ru',
                                partner_id=self.partner.pk, referral_code='TEST2026')
        self.assertEqual(response.status_code, 400)

    def test_duplicate_email_rejected(self):
        User.objects.create_user(username='existing', email='NEW@example.ru')
        response = self.request(actor=self.director, email='new@example.ru', partner_id=self.partner.pk)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(User.objects.filter(email__iexact='new@example.ru').count(), 1)

    def test_untrusted_fields_rejected(self):
        for values in ({'role': 'director'}, {'is_superuser': True}, {'partner': self.partner.pk}):
            response = self.request(actor=self.admin, email='new@example.ru', **values)
            self.assertEqual(response.status_code, 400)

    def test_other_roles_cannot_register_or_search(self):
        for role in ('client', 'expert', 'partner'):
            account = User.objects.create_user(username='denied_'+role, role=role)
            for method in ('get', 'post'):
                response = self.request(method, actor=account, email='new@example.ru', search='my_partner')
                self.assertEqual(response.status_code, 403)

    def test_unauthenticated_and_inactive_staff_denied(self):
        self.assertIn(self.request(email='new@example.ru').status_code, (401, 403))
        self.admin.is_active = False
        self.assertEqual(self.request(actor=self.admin, email='new@example.ru').status_code, 403)

    def test_search_by_username_and_full_name(self):
        for term in ('@my_partner', 'Иванов Иван', 'Петрович Иванов', 'Иван'):
            response = self.request('get', actor=self.director, search=term)
            self.assertEqual(response.status_code, 200)
            self.assertEqual([row['id'] for row in response.data], [self.partner.pk])
            self.assertNotIn('email', response.data[0])
            self.assertNotIn('password', response.data[0])

    def test_search_display_username_and_referral_code(self):
        self.partner.has_custom_username = False
        self.partner.save(update_fields=['has_custom_username'])
        response = self.request('get', actor=self.admin, search='@'+self.partner.display_username)
        self.assertIn(self.partner.pk, [row['id'] for row in response.data])
        response = self.request('get', actor=self.admin, referral_code='test2026')
        self.assertEqual([row['id'] for row in response.data], [self.partner.pk])

    def test_empty_and_inactive_search(self):
        for term in ('', '@', 'nothing-found'):
            self.assertEqual(self.request('get', actor=self.admin, search=term).data, [])
        self.partner.is_active = False
        self.partner.save(update_fields=['is_active'])
        self.assertEqual(self.request('get', actor=self.admin, search='my_partner').data, [])

    def test_search_limited_to_50_partners(self):
        User.objects.bulk_create([User(username='many_'+str(i), role='partner', first_name='Совпадение') for i in range(55)])
        response = self.request('get', actor=self.admin, search='Совпадение')
        self.assertEqual(len(response.data), 50)

    def test_partner_lookup_does_not_consume_registration_limit(self):
        for _ in range(31):
            self.assertEqual(self.request('get', actor=self.admin, search='my_partner').status_code, 200)
        self.assertEqual(self.request(actor=self.admin, email='new@example.ru').status_code, 201)
