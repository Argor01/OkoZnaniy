"""Provision only the current manager's accepted agencies; no global client directory."""
import secrets
from django.contrib.auth.hashers import make_password
from django.db import connection, transaction
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from .models import Agency, User
from .admin_client_registration import generate_client_password


def eligible_agencies(actor, client_id=None, lock=False):
    qs = Agency.objects.filter(assigned_manager_id=actor.pk, status=Agency.Status.ACCEPTED,
        client_account__role='client', client_account__is_active=True,
        client_account__is_banned_for_contacts=False)
    if not actor.is_active or actor.role != 'manager':
        return qs.none()
    if client_id is not None:
        qs = qs.filter(client_account_id=client_id)
    return qs.select_for_update(of=('self',)) if lock else qs


def account_data(agency, actor):
    if agency.assigned_manager_id != actor.pk or agency.status != Agency.Status.ACCEPTED:
        return None
    user = agency.client_account
    return {'id': user.pk, 'email': user.email, 'is_active': user.is_active,
            'can_order': user.is_active and user.role == 'client' and not user.is_banned_for_contacts} if user else None


class RegistrationInput(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    version = serializers.DateTimeField()
    def validate(self, attrs):
        if set(self.initial_data) - {'email', 'version'}:
            raise serializers.ValidationError('Переданы неподдерживаемые поля регистрации.')
        attrs['email'] = attrs['email'].strip().lower()
        return attrs


def register_agency(view, request, pk):
    from .agencies import AgencyConflict
    from apps.admin_panel.models import AdminActionLog
    data = RegistrationInput(data=request.data)
    data.is_valid(raise_exception=True)
    user = User(username='client_' + secrets.token_hex(12), email=data.validated_data['email'],
        role='client', registration_source='manager_agency', has_custom_username=False,
        is_active=True, is_staff=False, is_superuser=False, email_verified=False)
    password = generate_client_password(user)
    user.password = make_password(password)
    with transaction.atomic():
        agency = view.get_queryset().select_for_update(of=('self',)).filter(pk=pk).first()
        if agency is None or agency.assigned_manager_id != request.user.pk or agency.status != Agency.Status.ACCEPTED:
            raise PermissionDenied('Регистрация доступна только назначенному менеджеру принятого агентства.')
        if agency.client_account_id:
            raise AgencyConflict('Агентство уже зарегистрировано. Обновите страницу: можно размещать заказ.')
        if agency.updated_at != data.validated_data['version']:
            raise AgencyConflict()
        # Match admin provisioning: legacy email has no unique constraint. Serialize
        # check+insert with every writer, including public registration.
        if connection.vendor == 'postgresql':
            with connection.cursor() as cursor:
                cursor.execute('LOCK TABLE ' + connection.ops.quote_name(User._meta.db_table)
                    + ' IN SHARE ROW EXCLUSIVE MODE')
        if User.objects.filter(email__iexact=user.email).exists():
            return Response({'email': ['Аккаунт с такой почтой уже существует. Для привязки существующего аккаунта обратитесь к администратору.']}, status=409)
        user.save(force_insert=True)
        agency.client_account = user
        agency.save(update_fields=['client_account', 'updated_at'])
        AdminActionLog.objects.create(actor=request.user, target_user=user, action='register_client',
            object_type='user', object_id=str(user.pk), description='Регистрация принятого агентства менеджером',
            meta={'source': 'manager_agency', 'agency_id': agency.pk})
    return Response({'agency': view.get_serializer(agency).data,
        'user': account_data(agency, request.user), 'email': user.email, 'password': password}, status=201)
