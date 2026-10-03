from datetime import timedelta
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken
from .models import User
from .serializers import UserSerializer, PublicUserProfileSerializer


@override_settings(SECURE_SSL_REDIRECT=False, ALLOWED_HOSTS=['testserver'],
    CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}},
    EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class PresenceTests(TestCase):
    def setUp(self):
        self.actor = User.objects.create_user(username='presence_actor', role='client')
        self.target = User.objects.create_user(username='presence_target', role='expert')
        self.api = APIClient()
        self.api.cookies['oko_access'] = str(AccessToken.for_user(self.actor))

    def test_unknown_is_not_online(self):
        self.assertIsNone(self.actor.last_seen)
        self.assertFalse(self.actor.is_online)

    def test_online_window(self):
        self.actor.last_seen = timezone.now() - timedelta(minutes=4)
        self.assertTrue(self.actor.is_online)
        self.actor.last_seen = timezone.now() - timedelta(minutes=5)
        self.assertFalse(self.actor.is_online)
        self.actor.last_seen = timezone.now() + timedelta(minutes=1)
        self.assertFalse(self.actor.is_online)

    def test_blocked_is_not_online(self):
        self.actor.last_seen = timezone.now()
        self.actor.is_active = False
        self.assertFalse(self.actor.is_online)

    def test_cookie_heartbeat_updates_actor_only(self):
        res = self.api.post('/api/users/presence/', {'id': self.target.pk, 'last_seen': '2099-01-01'}, HTTP_X_USER_ACTIVE='1')
        self.assertEqual(res.status_code, 204)
        self.actor.refresh_from_db(); self.target.refresh_from_db()
        self.assertTrue(self.actor.is_online)
        self.assertIsNone(self.target.last_seen)
        self.assertIsNone(self.actor.last_login)

    def test_bearer_heartbeat(self):
        self.api.cookies.clear()
        self.api.credentials(HTTP_AUTHORIZATION='Bearer ' + str(AccessToken.for_user(self.actor)))
        self.assertEqual(self.api.post('/api/users/presence/', HTTP_X_USER_ACTIVE='1').status_code, 204)
        self.actor.refresh_from_db(); self.assertTrue(self.actor.is_online)

    def test_background_does_not_update(self):
        self.api.post('/api/users/presence/', HTTP_X_USER_ACTIVE='0')
        self.actor.refresh_from_db(); self.assertIsNone(self.actor.last_seen)

    def test_no_header_does_not_update(self):
        self.api.post('/api/users/presence/')
        self.actor.refresh_from_db(); self.assertIsNone(self.actor.last_seen)

    def test_anonymous_cannot_heartbeat(self):
        self.api.cookies.clear()
        self.assertIn(self.api.post('/api/users/presence/', HTTP_X_USER_ACTIVE='1').status_code, [401,403])
        self.actor.refresh_from_db(); self.assertIsNone(self.actor.last_seen)

    def test_viewing_profile_marks_viewer_not_target(self):
        res = self.api.get(f'/api/users/{self.target.pk}/', HTTP_X_USER_ACTIVE='1')
        self.assertEqual(res.status_code, 200)
        self.assertIsNone(res.data['last_seen']); self.assertFalse(res.data['is_online'])
        self.actor.refresh_from_db(); self.target.refresh_from_db()
        self.assertTrue(self.actor.is_online); self.assertIsNone(self.target.last_seen)

    def test_failed_request_does_not_update(self):
        self.api.get('/api/users/999999999/', HTTP_X_USER_ACTIVE='1')
        self.actor.refresh_from_db(); self.assertIsNone(self.actor.last_seen)

    def test_writes_limited_to_one_per_minute(self):
        stamp = timezone.now() - timedelta(seconds=20)
        User.objects.filter(pk=self.actor.pk).update(last_seen=stamp)
        self.api.post('/api/users/presence/', HTTP_X_USER_ACTIVE='1')
        self.actor.refresh_from_db(); self.assertEqual(self.actor.last_seen, stamp)
        stamp = timezone.now() - timedelta(seconds=61)
        User.objects.filter(pk=self.actor.pk).update(last_seen=stamp)
        self.api.post('/api/users/presence/', HTTP_X_USER_ACTIVE='1')
        self.actor.refresh_from_db(); self.assertGreater(self.actor.last_seen, stamp)

    def test_serializer_fields_are_read_only(self):
        for serializer in (UserSerializer, PublicUserProfileSerializer):
            fields = serializer().fields
            self.assertTrue(fields['last_seen'].read_only)
            self.assertTrue(fields['is_online'].read_only)

    def test_admin_lists_return_presence(self):
        self.actor.role='admin'; self.actor.save(update_fields=['role'])
        for url in ['/api/users/admin_all_users/', '/api/admin-panel/users/']:
            res=self.api.get(url)
            self.assertEqual(res.status_code,200)
            target=next(row for row in res.data if row['id']==self.target.pk)
            self.assertIn('last_seen',target); self.assertIn('is_online',target)
