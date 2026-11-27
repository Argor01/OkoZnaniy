from django.test import override_settings
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from apps.users.cookie_auth import REFRESH_COOKIE
from apps.users.models import User

URL = "/api/users/token/refresh/"


@override_settings(SECURE_SSL_REDIRECT=False)
class CookieTokenRefreshTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="refresh-user", password="x-Test-pass-1")

    def post_with(self, value):
        self.client.cookies[REFRESH_COOKIE] = value
        return self.client.post(URL)

    def assert_logged_out(self, response):
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.cookies[REFRESH_COOKIE].value, "")

    def test_garbage_token(self):
        self.assert_logged_out(self.post_with("not-a-token"))

    def test_token_signed_with_another_key(self):
        token = str(RefreshToken.for_user(self.user))
        head, payload, _ = token.split(".")
        self.assert_logged_out(self.post_with(f"{head}.{payload}.{'A' * 43}"))

    def test_valid_token_still_refreshes(self):
        response = self.post_with(str(RefreshToken.for_user(self.user)))
        self.assertEqual(response.status_code, 200)
