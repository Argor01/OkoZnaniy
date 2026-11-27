from types import SimpleNamespace
from unittest.mock import MagicMock

from django.test import SimpleTestCase

from apps.users.search import display_username_query


class DisplayUsernameSearchTests(SimpleTestCase):
    def candidates(self):
        users = MagicMock()
        users.select_related.return_value = users
        users.filter.return_value.only.return_value.iterator.side_effect = lambda: iter([
            SimpleNamespace(pk=217, display_username='user2972'),
            SimpleNamespace(pk=319, display_username='user2972'),
            SimpleNamespace(pk=2972, display_username='user9876'),
        ])
        return users

    def test_three_formats_and_normalization(self):
        for term in ('user2972', '@user2972', '2972', ' @USER2972 ', '#2972'):
            with self.subTest(term=term):
                self.assertEqual(display_username_query(self.candidates(), term).children,
                                 [('pk__in', [217, 319])])

    def test_partial_search(self):
        self.assertEqual(display_username_query(self.candidates(), 'user29').children,
                         [('pk__in', [217, 319])])

    def test_no_match_and_non_alias_searches(self):
        for term in ('user0000', 'user29720', 'name@example.com', 'name', '', '@', '9' * 200):
            with self.subTest(term=term):
                self.assertEqual(display_username_query(self.candidates(), term).children,
                                 [('pk__in', [])])

    def test_minimal_fields_and_no_custom_alias_scan(self):
        users = self.candidates()
        display_username_query(users, '2972')
        users.select_related.assert_called_once_with(None)
        users.filter.assert_called_once_with(has_custom_username=False)
        users.filter.return_value.only.assert_called_once_with(
            'id', 'username', 'email', 'has_custom_username',
        )
