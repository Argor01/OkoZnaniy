from django.db import IntegrityError, transaction
from django.test import TestCase

from apps.users.models import User


class ActiveEmailUniqueTests(TestCase):
    def test_second_active_account_on_same_email_is_rejected(self):
        User.objects.create_user(username='first', email='same@example.com', password='Test123!')
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create_user(username='second', email='Same@Example.com', password='Test123!')

    def test_empty_and_inactive_duplicates_are_allowed(self):
        User.objects.create_user(username='a', email='', password='Test123!')
        User.objects.create_user(username='b', email='', password='Test123!')
        User.objects.create_user(username='old', email='old@example.com', password='Test123!', is_active=False)
        User.objects.create_user(username='new', email='old@example.com', password='Test123!')
        self.assertEqual(User.objects.filter(email='old@example.com').count(), 2)
