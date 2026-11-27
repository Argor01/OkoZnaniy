"""Admin/director client provisioning. The generated password is returned once."""
import secrets
import string

from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import connection, transaction
from django.db.models import Q
from django.utils import timezone

from rest_framework import permissions, serializers, status
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from apps.admin_panel.models import AdminActionLog
from .search import display_username_query

User = get_user_model()


class IsClientRegistrationAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated
                    and request.user.is_active and request.user.role in ('admin', 'director'))


class ClientRegistrationThrottle(UserRateThrottle):
    scope = 'admin_client_registration'
    rate = '30/hour'


class PartnerLookupThrottle(UserRateThrottle):
    scope = 'admin_registration_partner_lookup'
    rate = '120/minute'


class ClientEmailSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    partner_id = serializers.IntegerField(required=False, min_value=1)
    referral_code = serializers.CharField(required=False, max_length=20, allow_blank=True)

    def validate(self, attrs):
        if set(self.initial_data) - {'email', 'partner_id', 'referral_code'}:
            raise serializers.ValidationError('Переданы неподдерживаемые поля регистрации.')
        if attrs.get('partner_id') and attrs.get('referral_code'):
            raise serializers.ValidationError('Выберите партнёра либо по коду, либо через поиск.')
        attrs['email'] = attrs['email'].strip().lower()
        return attrs


def generate_client_password(user):
    alphabet = string.ascii_letters + string.digits + '!@#$%*+-_'
    while True:
        password = ''.join(secrets.choice(alphabet) for _ in range(20))
        if not all(any(c in group for c in password) for group in
                   [string.ascii_lowercase, string.ascii_uppercase, string.digits, '!@#$%*+-_']):
            continue
        try:
            validate_password(password, user=user)
        except ValidationError:
            continue
        return password


class AdminRegisterClientView(APIView):
    permission_classes = [IsClientRegistrationAdmin]
    throttle_classes = [ClientRegistrationThrottle]

    def get_throttles(self):
        if self.request.method == 'GET':
            return [PartnerLookupThrottle()]
        return super().get_throttles()

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response['Cache-Control'] = 'no-store, private'
        response['Pragma'] = 'no-cache'
        return response

    def get(self, request):
        """Bounded partner lookup, without exposing private contact details."""
        term = (request.query_params.get('search') or '').strip()[:150]
        code = (request.query_params.get('referral_code') or '').strip()[:20]
        partners = User.objects.filter(role='partner', is_active=True)
        if code:
            partners = partners.filter(referral_code__iexact=code)
        elif term:
            term = term.lstrip('@#').strip()
            if not term:
                return Response([])
            names = Q()
            for word in term.split():
                names &= Q(first_name__icontains=word) | Q(last_name__icontains=word)
            partners = partners.filter(Q(username__icontains=term) | names
                                       | display_username_query(partners, term)).distinct()
        else:
            return Response([])
        return Response([self.partner_data(partner) for partner in partners.order_by('id')[:50]])

    @staticmethod
    def partner_data(partner):
        return {'id': partner.pk, 'username': partner.username,
                'display_username': partner.display_username,
                'first_name': partner.first_name, 'last_name': partner.last_name}

    def post(self, request):
        serializer = ClientEmailSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data['email']
        user = User(username='client_' + secrets.token_hex(12), email=email,
                    role='client', registration_source='admin', has_custom_username=False,
                    is_active=True, is_staff=False, is_superuser=False, email_verified=False)
        password = generate_client_password(user)
        user.password = make_password(password)
        with transaction.atomic():
            # Email is not unique in the legacy schema. Serialize this brief
            # check/insert against all other user writes, including public signup.
            with connection.cursor() as cursor:
                cursor.execute('LOCK TABLE ' + connection.ops.quote_name(User._meta.db_table)
                               + ' IN SHARE ROW EXCLUSIVE MODE')
            if User.objects.filter(email__iexact=email).exists():
                return Response({'email': ['Аккаунт с такой почтой уже существует. Найдите его в поиске выше.']},
                                status=status.HTTP_409_CONFLICT)
            partner = None
            attrs = serializer.validated_data
            if attrs.get('partner_id') or attrs.get('referral_code'):
                partners = User.objects.filter(role='partner', is_active=True)
                if attrs.get('partner_id'):
                    partners = partners.filter(pk=attrs['partner_id'])
                    field = 'partner_id'
                else:
                    partners = partners.filter(referral_code__iexact=attrs['referral_code'])
                    field = 'referral_code'
                matches = list(partners[:2])
                if len(matches) != 1:
                    raise serializers.ValidationError({field: ['Действующий партнёр не найден. Проверьте код или выберите партнёра заново.']})
                partner = matches[0]
                user.partner = partner
                user.partner_linked_at = timezone.now()
            user.save(force_insert=True)
            AdminActionLog.objects.create(
                actor=request.user, target_user=user, action='register_client',
                object_type='user', object_id=str(user.pk),
                description='Регистрация клиента на странице размещения задания',
                meta={'source': 'create_for_client', 'partner_id': user.partner_id,
                      'partner_selection': 'referral_code' if attrs.get('referral_code') else 'search' if partner else None},
            )
        return Response({'user': {'id': user.pk, 'username': user.username,
                                 'display_username': user.display_username,
                                 'email': user.email, 'role': user.role,
                                 'is_active': user.is_active,
                                 'partner': self.partner_data(partner) if partner else None},
                         'email': user.email, 'password': password},
                        status=status.HTTP_201_CREATED)
