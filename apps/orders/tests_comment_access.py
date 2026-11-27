from datetime import timedelta

from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.orders.models import Order, OrderComment
from apps.users.models import User

PASSWORD = "Probe-pass-12345"


@override_settings(SECURE_SSL_REDIRECT=False)
class OrderCommentAccessTests(APITestCase):
    def setUp(self):
        mk = lambda n, role: User.objects.create_user(
            username=n, password=PASSWORD, role=role, email=f"{n}@example.test",
        )
        self.client_user = mk("comment-client", "client")
        self.expert_user = mk("comment-expert", "expert")
        self.outsider = mk("comment-outsider", "client")
        self.admin = mk("comment-admin", "admin")
        self.order = Order.objects.create(
            client=self.client_user, expert=self.expert_user, title="Private order",
            description="secret", deadline=timezone.now() + timedelta(days=5), budget=1000,
        )
        OrderComment.objects.create(order=self.order, author=self.client_user, text="private text")
        self.url = f"/api/orders/orders/{self.order.pk}/comments/"

    def test_outsider_cannot_list_comments(self):
        self.client.force_authenticate(self.outsider)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["results"], [])

    def test_participant_can_list_comments(self):
        self.client.force_authenticate(self.client_user)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data["results"]), 1)

    def test_expert_can_list_comments(self):
        self.client.force_authenticate(self.expert_user)
        response = self.client.get(self.url)
        self.assertEqual(len(response.data["results"]), 1)

    def test_admin_can_list_comments(self):
        self.client.force_authenticate(self.admin)
        response = self.client.get(self.url)
        self.assertEqual(len(response.data["results"]), 1)

    def test_outsider_cannot_create_comment(self):
        self.client.force_authenticate(self.outsider)
        response = self.client.post(self.url, {"text": "hi"})
        self.assertEqual(response.status_code, 403)
