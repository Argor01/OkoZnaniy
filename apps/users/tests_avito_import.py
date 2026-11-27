from django.test import TestCase
from rest_framework.test import APIClient

from apps.users.models import Agency, User


def ad(ad_id, author, city='Чита', title='Курсовые на заказ'):
    return {'id': str(ad_id), 'title': title, 'author': author, 'city': city, 'price': 'от 500',
            'url': f'https://www.avito.ru/chita/predlozheniya_uslug/kursovye_{ad_id}?context=x', 'description': 'Текст'}


class AvitoImportTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.manager = User.objects.create_user(username='avito_manager', role='manager', password='Test123!')
        self.api.force_authenticate(self.manager)

    def post(self, items):
        return self.api.post('/api/users/agencies/import-avito/', {'items': items}, format='json')

    def test_groups_by_seller_dedupes_and_lists(self):
        r = self.post([ad(7000001, 'Елена Иванова'), ad(7000002, 'елена  иванова'), ad(7000003, 'Easyhelp'),
                       {'url': 'https://evil.example/x_7000004', 'author': 'X'}, 'мусор'])
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data['created'], r.data['skipped'], r.data['new_listings']), (2, 2, 3))
        elena = Agency.objects.get(avito_seller='елена иванова')
        self.assertEqual(elena.source, 'avito')
        self.assertEqual(elena.avito_url, 'https://www.avito.ru/chita/predlozheniya_uslug/kursovye_7000001')
        self.assertEqual(len(elena.avito_listings), 2)
        again = self.post([ad(7000001, 'Елена Иванова'), ad(7000005, 'Елена Иванова')])
        self.assertEqual((again.data['created'], again.data['updated'], again.data['new_listings']), (0, 1, 1))
        listed = self.api.get('/api/users/agencies/', {'source': 'avito'}).data['results']
        self.assertEqual({a['name']: a['avito_listings_count'] for a in listed}, {'Елена Иванова': 3, 'Easyhelp': 1})

    def test_only_managers_and_limits(self):
        client = User.objects.create_user(username='avito_client', role='client', password='Test123!')
        self.api.force_authenticate(client)
        self.assertEqual(self.post([ad(7000001, 'A')]).status_code, 403)
        self.api.force_authenticate(self.manager)
        self.assertEqual(self.post('не список').status_code, 400)
