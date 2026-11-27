from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo
from django.test import TestCase
from rest_framework.test import APIClient
from .models import User, PartnerEarning

class ManagerCabinetTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.director = User.objects.create_user(username='mc-director', role='director')
        self.admin = User.objects.create_user(username='mc-admin', role='admin')
        self.manager = User.objects.create_user(username='mc-manager', email='manager@example.test', role='manager', password='manager-test-password')
        self.other = User.objects.create_user(username='mc-other', role='manager')
        self.inactive = User.objects.create_user(username='mc-inactive', role='manager', is_active=False)
        self.mine = User.objects.create_user(username='mc-mine', role='partner', partner_manager=self.manager)
        self.foreign = User.objects.create_user(username='mc-foreign', role='partner', partner_manager=self.other)
        self.unassigned = User.objects.create_user(username='mc-free', role='partner')
        self.referral = User.objects.create_user(username='mc-referral', role='client')
        for partner, source in [(self.mine, '100'), (self.foreign, '900')]:
            e = PartnerEarning.objects.create(partner=partner, referral=self.referral, source_amount=Decimal(source), amount=Decimal(source)/4, commission_rate=Decimal('25'))
            PartnerEarning.objects.filter(pk=e.pk).update(created_at=datetime(2026,10,14,23,59,59,tzinfo=ZoneInfo('Europe/Moscow')))
        self.api.force_authenticate(self.manager)

    def report(self, **params):
        return self.api.get('/api/users/manager_partners/', params)

    def assign(self, manager_id, actor=None):
        self.api.force_authenticate(actor or self.director)
        return self.api.patch(f'/api/users/{self.mine.pk}/admin_update_partner/', {'partner_manager_id':manager_id}, format='json')

    def test_report_only_assigned_partners_and_scoped_totals(self):
        response=self.report(); self.assertEqual(response.status_code,200)
        self.assertEqual([row['id'] for row in response.data],[self.mine.pk])
        self.assertEqual(response.data[0]['total_turnover'],100)
        self.assertEqual(response.data[0]['total_earnings'],25)

    def test_url_params_cannot_change_scope(self):
        response=self.report(manager_id=self.other.pk, partner_id=self.foreign.pk, partner_manager_id=self.other.pk)
        self.assertEqual([row['id'] for row in response.data],[self.mine.pk])

    def test_moscow_day_boundaries(self):
        response=self.report(start_date='2026-10-14',end_date='2026-10-14')
        self.assertEqual(response.data[0]['total_turnover'],100)
        response=self.report(start_date='2026-10-15',end_date='2026-10-15')
        self.assertEqual(response.data[0]['total_turnover'],0)

    def test_invalid_calendar_period(self):
        self.assertEqual(self.report(start_date='bad').status_code,400)
        self.assertEqual(self.report(start_date='2026-10-15',end_date='2026-10-14').status_code,400)

    def test_empty_assignments(self):
        User.objects.filter(pk=self.mine.pk).update(partner_manager=None)
        self.assertEqual(self.report().data,[])

    def test_assignment_revoked_immediately(self):
        User.objects.filter(pk=self.mine.pk).update(partner_manager=self.other)
        self.assertEqual(self.report().data,[])
        self.assertEqual(self.api.get(f'/api/users/{self.mine.pk}/').status_code,404)

    def test_foreign_partner_cannot_be_opened_or_updated_by_id(self):
        self.assertEqual(self.api.get(f'/api/users/{self.foreign.pk}/').status_code,404)
        self.assertEqual(self.api.get(f'/api/users/{self.foreign.username}/').status_code,404)
        response=self.api.patch(f'/api/users/{self.mine.pk}/',{'first_name':'Hacked'},format='json')
        self.assertEqual(response.status_code,404)
        self.mine.refresh_from_db();self.assertEqual(self.mine.first_name,'')

    def test_manager_cannot_access_admin_reports_or_mutations(self):
        for path in ['/api/users/admin_partners/','/api/users/admin_earnings/','/api/users/admin_all_users/','/api/users/admin_partner_managers/','/api/director/partners/','/api/director/personnel/']:
            self.assertEqual(self.api.get(path).status_code,403,path)
        response=self.api.patch(f'/api/users/{self.mine.pk}/admin_update_partner/',{'partner_manager_id':self.manager.pk,'partner_commission_rate':99},format='json')
        self.assertEqual(response.status_code,403)

    def test_director_can_assign_reassign_and_clear(self):
        self.assertEqual(self.assign(self.other.pk).status_code,200)
        self.mine.refresh_from_db();self.assertEqual(self.mine.partner_manager_id,self.other.pk)
        self.assertEqual(self.assign(None).status_code,200)
        self.mine.refresh_from_db();self.assertIsNone(self.mine.partner_manager_id)
        self.assertEqual(self.assign(self.manager.pk).status_code,200)

    def test_assignment_requires_active_manager_role(self):
        for value in [self.admin.pk,self.director.pk,self.inactive.pk,999999,True]:
            self.assertEqual(self.assign(value).status_code,400)
        self.mine.refresh_from_db();self.assertEqual(self.mine.partner_manager_id,self.manager.pk)

    def test_only_director_can_assign(self):
        for actor in [self.admin,self.manager,self.mine,self.referral]:
            self.assertEqual(self.assign(self.other.pk,actor).status_code,403)

    def test_manager_options_only_active_managers(self):
        self.api.force_authenticate(self.director)
        response=self.api.get('/api/users/admin_partner_managers/')
        self.assertEqual({row['id'] for row in response.data},{self.manager.pk,self.other.pk})

    def test_other_roles_cannot_use_manager_report(self):
        for actor in [self.admin,self.director,self.mine,self.referral,self.inactive]:
            self.api.force_authenticate(actor);self.assertEqual(self.report().status_code,403)
        self.api.force_authenticate(None);self.assertIn(self.report().status_code,[401,403])

    def test_director_can_register_manager_without_privilege_escalation(self):
        self.api.force_authenticate(self.director)
        response=self.api.post('/api/director/personnel/register/',{'role':'manager','email':'new-manager@example.test','username':'new-manager','password':'new-manager-test'},format='json')
        self.assertEqual(response.status_code,201,response.data)
        u=User.objects.get(pk=response.data['id']);self.assertEqual(u.role,'manager');self.assertFalse(u.is_staff);self.assertFalse(u.is_superuser)

    def test_public_signup_cannot_create_manager(self):
        self.api.force_authenticate(None)
        response=self.api.post('/api/users/',{'role':'manager','email':'bad-manager@example.test','password':'new-manager-test','password2':'new-manager-test'},format='json')
        self.assertEqual(response.status_code,400)
        self.assertFalse(User.objects.filter(email='bad-manager@example.test').exists())

    def test_manager_cannot_change_own_role(self):
        response=self.api.patch('/api/users/update_me/',{'role':'director'},format='json')
        self.assertEqual(response.status_code,200)
        self.manager.refresh_from_db();self.assertEqual(self.manager.role,'manager')

    def test_directory_and_recent_users_cannot_leak_foreign_partners(self):
        from django.utils import timezone
        User.objects.filter(pk__in=[self.mine.pk,self.foreign.pk]).update(last_login=timezone.now())
        for url in ['/api/users/all_users/','/api/users/recent_users/']:
            response=self.api.get(url)
            self.assertEqual(response.status_code,200)
            self.assertEqual({row['id'] for row in response.data},{self.mine.pk})

    def test_preexisting_friends_cannot_leak_foreign_partners(self):
        from .models import Friendship
        for target in [self.mine,self.foreign]:
            Friendship.objects.create(from_user=self.manager,to_user=target)
        response=self.api.get('/api/users/my_friends/')
        self.assertEqual(response.status_code,200)
        self.assertEqual({row['id'] for row in response.data},{self.mine.pk})

    def test_manager_can_login_with_ordinary_credentials(self):
        self.api.force_authenticate(None)
        response=self.api.post('/api/users/token/',{'username':self.manager.username,'password':'manager-test-password'},format='json')
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(response.data['user']['role'],'manager')
        self.assertIn('oko_access',response.cookies)
