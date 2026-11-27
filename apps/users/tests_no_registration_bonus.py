from decimal import Decimal
from django.test import TestCase
from django.contrib.auth import get_user_model
from apps.users.models import PartnerEarning
from apps.users.serializers import CustomRegisterSerializer
from rest_framework.test import APIRequestFactory,force_authenticate
from apps.users.admin_client_registration import AdminRegisterClientView
User=get_user_model()
class NoRegistrationBonusTests(TestCase):
 def setUp(self):
  self.partner=User.objects.create_user(username='nobonus_partner',email='partner@example.test',role='partner')
 def unchanged(self):
  self.partner.refresh_from_db()
  self.assertEqual(self.partner.balance,Decimal('0'))
  self.assertEqual(self.partner.pending_balance,Decimal('0'))
  self.assertEqual(self.partner.total_earnings,Decimal('0'))
  self.assertFalse(PartnerEarning.objects.filter(partner=self.partner).exists())
 def test_direct_client_and_expert_signup_no_bonus(self):
  for role in ('client','expert'):
   User.objects.create_user(username=role,email=f'{role}@example.test',role=role,partner=self.partner)
  self.unchanged();self.assertEqual(self.partner.total_referrals,2)
 def test_public_referral_signup_no_bonus(self):
  serializer=CustomRegisterSerializer(data={'email':'new@example.test','password':'secret123','password2':'secret123','role':'client','referral_code':self.partner.referral_code})
  self.assertTrue(serializer.is_valid(),serializer.errors);u=serializer.save();self.assertEqual(u.partner_id,self.partner.pk)
  self.unchanged();self.assertEqual(self.partner.total_referrals,1)
 def test_admin_and_director_registration_no_bonus(self):
  for role in ('admin','director'):
   staff=User.objects.create_user(username=role,role=role)
   request=APIRequestFactory().post('/api/users/admin_register_client/',{'email':f'{role}-client@example.test','partner_id':self.partner.pk},format='json')
   force_authenticate(request,user=staff);response=AdminRegisterClientView.as_view()(request)
   self.assertEqual(response.status_code,201,response.data)
  self.unchanged();self.assertEqual(self.partner.total_referrals,2)
 def test_existing_bonus_is_not_deleted_or_debited(self):
  ref=User.objects.create_user(username='old',role='client')
  earning=PartnerEarning.objects.create(partner=self.partner,referral=ref,earning_type='registration',amount=Decimal('50'),source_amount=Decimal('50'),commission_rate=Decimal('0'))
  User.objects.filter(pk=self.partner.pk).update(pending_balance=Decimal('50'),total_earnings=Decimal('50'))
  User.objects.create_user(username='new_ref',role='client',partner=self.partner)
  self.partner.refresh_from_db();self.assertTrue(PartnerEarning.objects.filter(pk=earning.pk).exists());self.assertEqual(self.partner.pending_balance,Decimal('50'));self.assertEqual(self.partner.total_earnings,Decimal('50'))
