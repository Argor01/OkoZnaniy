from django.test import TestCase

from apps.users.models import User
from apps.users.receipt_email import remember_receipt_email


class RememberReceiptEmailTests(TestCase):
    def test_does_not_create_second_account_on_same_email(self):
        User.objects.create_user(username='old_client', email='pavel@example.com', password='Test123!')
        vk_user = User.objects.create_user(username='vk_client', email='', password=None)
        self.assertFalse(remember_receipt_email(vk_user, 'Pavel@Example.com '))
        vk_user.refresh_from_db()
        self.assertEqual(vk_user.email, '')
        self.assertEqual(User.objects.filter(email__iexact='pavel@example.com').count(), 1)

    def test_fills_empty_profile_with_free_email(self):
        user = User.objects.create_user(username='new_client', email='', password=None)
        self.assertTrue(remember_receipt_email(user, ' new@example.com'))
        user.refresh_from_db()
        self.assertEqual(user.email, 'new@example.com')

    def test_keeps_existing_profile_email(self):
        user = User.objects.create_user(username='has_mail', email='mine@example.com', password='Test123!')
        self.assertFalse(remember_receipt_email(user, 'other@example.com'))
        user.refresh_from_db()
        self.assertEqual(user.email, 'mine@example.com')
