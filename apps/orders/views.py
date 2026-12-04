from django.shortcuts import render
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied
from django.shortcuts import get_object_or_404
from django.db import models, transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from datetime import timedelta
from decimal import Decimal
from .models import Order, Transaction, TransactionType, Dispute, OrderFile, OrderComment, Bid, BidStatus, ClientReview
from .serializers import OrderSerializer, AvailableOrderSerializer, TransactionSerializer, DisputeSerializer, OrderFileSerializer, OrderCommentSerializer, BidSerializer
from .services import OrderActionService
from apps.chat.services import ensure_order_chat_started
from apps.notifications.services import NotificationService
from apps.core.safe_notify import safe_call
from apps.wallet.policy import order_quote, money
from apps.wallet.services import InsufficientFunds, WalletService
from rest_framework.parsers import MultiPartParser, FormParser
from django.http import FileResponse, Http404
import mimetypes
import logging
import json

# Create your views here.
logger = logging.getLogger(__name__)


def _order_file_content_type(filename):
    # Minimal container images may lack the system MIME database.
    extension = filename.rsplit('.', 1)[-1].lower()
    office_types = {
        'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'doc': 'application/msword',
        'xls': 'application/vnd.ms-excel',
        'ppt': 'application/vnd.ms-powerpoint',
        'odt': 'application/vnd.oasis.opendocument.text',
        'ods': 'application/vnd.oasis.opendocument.spreadsheet',
        'odp': 'application/vnd.oasis.opendocument.presentation',
    }
    return office_types.get(extension) or mimetypes.guess_type(filename)[0] or 'application/octet-stream'


def _ensure_not_banned_for_contacts(user, action_detail):
    """Проверка бана за обмен контактами с авто-снятием истёкшего временного бана.

    Возвращает Response с 400, если пользователь забанен. Иначе None.
    action_detail — человекочитаемое описание действия, которое блокируется.
    """
    if not user or not user.is_authenticated:
        return None
    if getattr(user, 'role', None) in ('admin', 'director'):
        return None
    if hasattr(user, 'is_contact_ban_active'):
        is_contact_banned = user.is_contact_ban_active()
    else:
        if hasattr(user, 'unban_for_contacts_if_expired'):
            user.unban_for_contacts_if_expired()
        is_contact_banned = getattr(user, 'is_banned_for_contacts', False)
    if is_contact_banned:
        return Response(
            {
                'detail': f'{action_detail} недоступно. Пользователь находится на проверке за обмен контактными данными.',
                'frozen': True,
                'frozen_reason': getattr(user, 'contact_ban_reason', None) or 'Пользователь находится на проверке'
            },
            status=status.HTTP_400_BAD_REQUEST,
        )
    return None


def _is_order_action_allowed(order, user, action_name):
    return OrderActionService.for_user(order, user).get(action_name, False)


def _order_action_unavailable():
    return Response(
        {'detail': 'Action is not available for the current order state.'},
        status=status.HTTP_400_BAD_REQUEST,
    )


def _active_order_hold(order):
    # Расчёт живёт в apps.wallet.policy, чтобы интерфейс и приёмка
    # не разошлись в том, сколько ещё нужно доплатить.
    from apps.wallet.policy import order_active_hold
    return order_active_hold(order)


def _active_order_hold_legacy(order):
    rows = Transaction.objects.filter(
        order=order,
        user=order.client,
        type__in=[
            TransactionType.HOLD,
            TransactionType.RELEASE,
            TransactionType.REFUND,
        ],
    ).values('type').annotate(total=models.Sum('amount'))
    totals = {row['type']: row['total'] for row in rows}
    return (
        (totals.get(TransactionType.HOLD) or 0)
        - (totals.get(TransactionType.RELEASE) or 0)
        - (totals.get(TransactionType.REFUND) or 0)
    )


def _order_payment_amount(order):
    amount = order.final_price if order.final_price is not None else order.budget
    if amount in (None, ''):
        return Decimal('0.00')
    if not isinstance(amount, Decimal):
        amount = Decimal(str(amount))
    return amount.quantize(Decimal('0.01'))


def _approve_review_order_atomically(order, user):
    with transaction.atomic():
        locked_order = Order.objects.select_for_update(of=('self',)).select_related('client', 'expert').get(pk=order.pk)
        if locked_order.client_id != user.id:
            raise PermissionDenied('Недостаточно прав.')
        if locked_order.status != 'review':
            raise ValueError('Принять можно только заказ на проверке.')
        if not _is_order_action_allowed(locked_order, user, 'can_approve_work'):
            raise ValueError('Действие недоступно для текущего состояния заказа.')

        from .services import current_delivery_files
        delivered_files = current_delivery_files(locked_order)
        if not delivered_files or any(f.client_downloaded_at is None for f in delivered_files):
            raise ValueError('Сначала скачайте все файлы готовой работы.')

        payment_amount = _order_payment_amount(locked_order)
        has_direct_payment = Transaction.objects.filter(
            order=locked_order,
            user=locked_order.client,
            type=TransactionType.PURCHASE,
        ).exists()
        if payment_amount > 0 and not has_direct_payment:
            _reserve_order_hold_if_needed(locked_order, payment_amount, 100)

        _release_order_hold_if_any(locked_order)
        locked_order.status = 'completed'
        locked_order.save(update_fields=['status', 'updated_at'])
        return locked_order


def _cancel_overdue_order_atomically(order, user):
    with transaction.atomic():
        locked_order = Order.objects.select_for_update(of=('self',)).select_related('client', 'expert').get(pk=order.pk)
        if locked_order.client_id != user.id:
            raise PermissionDenied('Недостаточно прав.')
        if not locked_order.expert_id:
            raise ValueError('У заказа нет назначенного эксперта.')
        if locked_order.status not in ['in_progress', 'revision']:
            raise ValueError('Отменить можно только заказ в работе.')
        if not locked_order.deadline or locked_order.deadline > timezone.now():
            raise ValueError('Заказ не просрочен.')
        if not _is_order_action_allowed(locked_order, user, 'can_cancel_overdue'):
            raise ValueError('Действие недоступно для текущего состояния заказа.')

        old_status = locked_order.status
        # Предоплата остаётся в эскроу после отмены. Её судьбу решает арбитраж.
        locked_order.status = 'cancelled'
        locked_order.save(update_fields=['status', 'updated_at'])
        return locked_order, old_status


def _reject_review_order_atomically(order, user):
    with transaction.atomic():
        locked_order = Order.objects.select_for_update(of=('self',)).select_related('client', 'expert').get(pk=order.pk)
        if locked_order.client_id != user.id:
            raise PermissionDenied('Недостаточно прав.')
        if locked_order.status != 'review':
            raise ValueError('Отклонить можно только заказ на проверке.')
        if not _is_order_action_allowed(locked_order, user, 'can_reject_work'):
            raise ValueError('Действие недоступно для текущего состояния заказа.')

        old_status = locked_order.status
        # Предоплата остаётся в эскроу после отклонения работы. Её судьбу решает арбитраж.
        locked_order.status = 'cancelled'
        locked_order.save(update_fields=['status', 'updated_at'])
        return locked_order, old_status


def _reserve_order_hold_if_needed(order, amount=None, prepayment_percent=100):
    base = amount if amount is not None else _order_payment_amount(order)
    quote = order_quote(base, client=order.client)
    full_hold = money(quote['base_amount'] + quote['service_fee'])
    try:
        percent = Decimal('100') if prepayment_percent is None else Decimal(str(prepayment_percent))
    except (ArithmeticError, TypeError, ValueError):
        raise ValueError('Предоплата должна быть целым числом от 0 до 100%.') from None
    if not percent.is_finite() or percent != percent.to_integral_value() or not 0 <= percent <= 100:
        raise ValueError('Предоплата должна быть целым числом от 0 до 100%.')
    percent_value = int(percent)
    target_hold = money(full_hold * Decimal(percent_value) / Decimal('100'))
    active_hold = money(_active_order_hold(order))
    if target_hold <= 0 or active_hold >= target_hold:
        return None
    return WalletService.fund_distributed_escrow(client=order.client, expert=order.expert, base_amount=quote['base_amount'], service_fee=quote['service_fee'], fund_amount=target_hold - active_hold, order=order, description=f'Резерв {percent_value}% по заказу #{order.id}')


def _payout_hold_until(base_amount):
    """До какого момента держать выплату автора. None — платить сразу."""
    from django.conf import settings as dj_settings

    days = int(getattr(dj_settings, 'EXPERT_PAYOUT_HOLD_DAYS', 0) or 0)
    if days <= 0:
        return None
    threshold = getattr(dj_settings, 'EXPERT_PAYOUT_HOLD_MIN_AMOUNT', None)
    if threshold is not None and money(base_amount) < money(threshold):
        return None
    return timezone.now() + timedelta(days=days)


def _release_order_hold_if_any(order):
    active_hold = money(_active_order_hold(order))
    if active_hold <= 0 or not order.expert_id:
        return None
    quote = order_quote(_order_payment_amount(order), client=order.client)
    expected = money(quote['base_amount'] + quote['service_fee'])
    if active_hold < expected:
        raise InsufficientFunds('Заказ оплачен не полностью.')
    settlement = getattr(order, 'wallet_settlement', None)
    if settlement is not None:
        hold_until = _payout_hold_until(quote['base_amount'])
        if hold_until is not None:
            # Заказ крупный: деньги остаются у автора замороженными, пока
            # не выйдет срок. Разморозит их задача по расписанию.
            settlement.release_after = hold_until
            settlement.save(update_fields=['release_after'])
            return {'settlement': settlement, 'release_after': hold_until}
        return WalletService.release_distributed_escrow(settlement, description=f'Распределение оплаты по заказу #{order.id}')
    return WalletService.release_order_payment(client=order.client, expert=order.expert, base_amount=quote['base_amount'], service_fee=quote['service_fee'], order=order, description=f'Распределение оплаты по заказу #{order.id}')


def _refund_order_hold_if_any(order):
    amount = money(_active_order_hold(order))
    if amount > 0:
        settlement = getattr(order, 'wallet_settlement', None)
        if settlement is not None:
            return WalletService.refund_distributed_escrow(settlement, amount, description=f'Возврат резерва по заказу #{order.id}')
        return WalletService.refund_hold(order.client, amount, order=order, description=f'Возврат резерва по заказу #{order.id}')


class OrderViewSet(viewsets.ModelViewSet):
    queryset = Order.objects.all()
    serializer_class = OrderSerializer
    permission_classes = [permissions.IsAuthenticated]

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        accessible = self.get_object()
        order = Order.objects.select_for_update().get(pk=accessible.pk)
        if not OrderActionService.for_user(order, request.user)['can_edit']:
            raise PermissionDenied('Редактировать можно только свой активный заказ, не замороженный претензией.')
        allowed = {
            'title', 'description', 'content_format', 'deadline', 'subject_id', 'topic_id',
            'work_type_id', 'complexity_id', 'custom_topic', 'custom_subject',
            'custom_work_type', 'additional_requirements', 'client_note', 'budget', 'price_type',
        }
        from rest_framework.exceptions import ValidationError
        unsupported = set(request.data) - allowed
        if unsupported:
            raise ValidationError({key: 'Это поле нельзя изменять через редактирование заказа.' for key in unsupported})
        serializer = self.get_serializer(order, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        if order.expert_id:
            for field in ('budget', 'price_type'):
                if field in serializer.validated_data:
                    value = serializer.validated_data[field]
                    current = getattr(order, field)
                    equal = value == current
                    if field == 'budget' and value is not None and current is not None:
                        equal = money(value) == money(current)
                    if not equal:
                        raise ValidationError({field: 'После назначения исполнителя согласованную цену менять нельзя.'})
        labels = {
            'title': 'Название', 'description': 'Описание', 'content_format': 'Формат описания',
            'deadline': 'Срок сдачи', 'subject': 'Предмет', 'topic': 'Тема',
            'work_type': 'Тип работы', 'complexity': 'Сложность', 'custom_topic': 'Тема',
            'custom_subject': 'Предмет', 'custom_work_type': 'Тип работы',
            'additional_requirements': 'Дополнительные требования',
        }
        changed = list(dict.fromkeys(label for field, label in labels.items()
            if field in serializer.validated_data and getattr(order, field) != serializer.validated_data[field]))
        serializer.save()
        if changed and order.expert_id:
            NotificationService.notify_order_updated(order, changed)
        return Response(serializer.data)

    def perform_destroy(self, instance):
        """Запрещаем удаление заказов, которые уже в работе.
        Завершённые заказы с финансовыми транзакциями удалять нельзя —
        это уничтожит записи леджера (CASCADE на Transaction.order)."""
        user = self.request.user

        if instance.client_id != user.id:
            raise PermissionDenied('Только клиент может удалять свой заказ')

        if instance.status not in ('new', 'completed', 'expired'):
            raise PermissionDenied(
                f'Нельзя удалить заказ в статусе "{instance.status}". '
                'Удаление возможно только для заказов в статусе "new" или "expired".'
            )

        if instance.status == 'new':
            if instance.expert_id:
                raise PermissionDenied('Нельзя удалить заказ с назначенным экспертом')
            if instance.bids.filter(status='accepted').exists():
                raise PermissionDenied('Нельзя удалить заказ с принятой ставкой')

        if instance.status == 'completed':
            from apps.orders.models import Transaction as Tx
            if Tx.objects.filter(order=instance).exists():
                raise PermissionDenied(
                    'Нельзя удалить завершённый заказ — есть финансовые записи. '
                    'Используйте архивирование вместо удаления.'
                )

        # Возврат холда при удалении заказа с фиксированной ценой
        if instance.price_type == 'fixed':
            _refund_order_hold_if_any(instance)

        instance.delete()

    @staticmethod
    def _inactive_unassigned_filter():
        return models.Q(
            status='new',
            expert__isnull=True,
            created_at__lte=timezone.now() - timedelta(days=OrderActionService.INACTIVE_UNASSIGNED_DAYS),
        )

    def retrieve(self, request, *args, **kwargs):
        order = get_object_or_404(self.serializer_class.Meta.model, pk=kwargs.get('pk'))
        user = request.user
        
        # Staff, клиент заказа или эксперт заказа - полный доступ
        if user.is_staff or getattr(user, 'role', None) in ('admin', 'director') or order.client_id == user.id or order.expert_id == user.id:
            serializer = self.get_serializer(order)
            return Response(serializer.data)
        
        # Клиенты могут просматривать любые заказы (для ознакомления)
        if getattr(user, 'role', None) == 'client':
            serializer = self.get_serializer(order)
            return Response(serializer.data)
        
        # Эксперты могут просматривать только доступные заказы
        if getattr(user, 'role', None) == 'expert' and order.status == 'new' and order.expert_id is None:
            serializer = self.get_serializer(order)
            return Response(serializer.data)
        
        return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)

    def get_queryset(self):
        user = self.request.user
        queryset = self.queryset.prefetch_related(
            'bids__expert', 'files', 'comments', 'subject', 'topic', 'work_type', 'complexity'
        ).select_related('client', 'expert', 'expert_rating')
        
        # Staff видят все заказы
        if user.is_staff or (self.action in ('list', 'retrieve') and getattr(user, 'role', None) in ('admin', 'director')):
            base_queryset = queryset
        # Клиенты видят все заказы (для ознакомления в ленте)
        elif getattr(user, 'role', None) == 'client':
            base_queryset = queryset
        # Эксперты видят только свои заказы (как клиент или как исполнитель)
        elif getattr(user, 'role', None) == 'expert':
            base_filter = models.Q(client=user) | models.Q(expert=user)
            base_queryset = queryset.filter(base_filter)
        # Остальные пользователи видят только свои заказы
        else:
            base_filter = models.Q(client=user) | models.Q(expert=user)
            base_queryset = queryset.filter(base_filter)
        
        # Добавляем фильтрацию по статусу
        status = self.request.query_params.get('status')
        if status:
            base_queryset = base_queryset.filter(status=status)
        
        # Добавляем сортировку
        ordering = self.request.query_params.get('ordering', '-created_at')
        base_queryset = base_queryset.order_by(ordering)
        
        return base_queryset

    def get_serializer_class(self):
        if self.action == 'available':
            return AvailableOrderSerializer
        return super().get_serializer_class()

    def destroy(self, request, *args, **kwargs):
        """Удаление доступно клиенту только для собственных заказов в допустимых статусах."""
        return super().destroy(request, *args, **kwargs)

    def create(self, request, *args, **kwargs):
        if getattr(request.user, 'role', None) in ('partner', 'manager') and not request.data.get('on_behalf_of'):
            return Response({'on_behalf_of': ['Выберите своего клиента или эксперта.']},
                            status=status.HTTP_400_BAD_REQUEST)
        blocked = _ensure_not_banned_for_contacts(request.user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        try:
            return super().create(request, *args, **kwargs)
        except Exception as e:
            logger.error(f"[OrderViewSet.create] Unhandled error for user {request.user.id}: {e}", exc_info=True)
            from rest_framework.exceptions import ValidationError as DRFValidationError
            if isinstance(e, DRFValidationError):
                raise
            return Response(
                {'detail': 'Ошибка при создании заказа. Пожалуйста, попробуйте снова.'},
                status=status.HTTP_400_BAD_REQUEST
            )

    def perform_create(self, serializer):
        # Дополнительная валидация дедлайна
        deadline = serializer.validated_data.get('deadline')
        if deadline and deadline <= timezone.now():
            from rest_framework.exceptions import ValidationError
            raise ValidationError({
                'deadline': 'Дедлайн не может быть в прошлом'
            })
        
        from apps.users.models import User
        from apps.admin_panel.models import AdminActionLog
        from rest_framework.exceptions import ValidationError
        target_id = serializer.validated_data.pop('on_behalf_of', None)
        with transaction.atomic():
            owner = self.request.user
            if target_id is not None:
                if self.request.user.role == 'manager':
                    from apps.users.agency_registration import eligible_agencies
                    if eligible_agencies(self.request.user, target_id, lock=True).first() is None:
                        raise ValidationError({'on_behalf_of': 'Агентство должно быть принято и назначено вам.'})
                owner = User.objects.select_for_update().filter(pk=target_id, role__in=('client', 'expert'), is_active=True).first()
                if (owner is None or getattr(owner, 'is_banned_for_contacts', False)
                        or (self.request.user.role == 'partner' and owner.partner_id != self.request.user.pk)):
                    raise ValidationError({'on_behalf_of': 'Заказчик недоступен для размещения заказа.'})
            order = serializer.save(client=owner)
            if target_id is not None:
                AdminActionLog.objects.create(actor=self.request.user, target_user=owner,
                    action='order_created_on_behalf', object_type='order', object_id=str(order.pk),
                    description='Заказ размещён от имени клиента или эксперта',
                    meta={'client_id': owner.pk, 'actor_role': self.request.user.role})

            from django.conf import settings as django_settings
            if (django_settings.VK_ORDER_BOT_ENABLED and order.status == 'new'
                    and order.expert_id is None):
                from vk_order_bot.tasks import broadcast_new_order
                transaction.on_commit(lambda: broadcast_new_order.delay(order.pk))

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def partner_customers(self, request):
        """Only the authenticated partner's eligible order owners, never the global directory."""
        if getattr(request.user, 'role', None) != 'partner':
            raise PermissionDenied('Доступно только партнерам.')
        from apps.users.models import User
        from urllib.parse import urlparse
        users = User.objects.filter(partner_id=request.user.pk, role__in=('client', 'expert'),
                                    is_active=True, is_banned_for_contacts=False).order_by('username', 'pk')
        search = (request.query_params.get('search') or '').strip()
        if search:
            term = search.lstrip('@#').strip()
            if 'vk.com/' in term or 'vk.ru/' in term:
                term = urlparse(term if '://' in term else 'https://' + term).path.strip('/')
            if not term:
                return Response([])
            query = (models.Q(username__icontains=term) | models.Q(email__icontains=term)
                     | models.Q(first_name__icontains=term) | models.Q(last_name__icontains=term)
                     | models.Q(phone__icontains=term))
            numeric = term[2:] if term.startswith('id') else term
            if numeric.isdigit() and len(numeric) < 19:
                query |= models.Q(pk=int(numeric)) | models.Q(vk_id=int(numeric))
                query |= models.Q(socialaccount__provider='vk', socialaccount__uid=numeric)
            users = users.filter(query).distinct()
        return Response(list(users.values('id', 'username', 'email', 'phone', 'role', 'is_active')))

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def available(self, request):
        """Список доступных заказов для исполнителя (новые, без назначенного эксперта)."""
        user = request.user
        blocked = _ensure_not_banned_for_contacts(user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        if not user.is_staff and getattr(user, 'role', None) != 'expert':
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        queryset = (
            self.queryset.filter(status='new', expert__isnull=True)
            .exclude(self._inactive_unassigned_filter())
            .select_related('subject', 'topic', 'work_type', 'complexity', 'client')
            .prefetch_related('files__uploaded_by', 'bids')
            .annotate(responses_count=models.Count('bids', distinct=True))
            .order_by('-created_at', '-id')
        )
        
        try:
            page = self.paginate_queryset(queryset)
            if page is not None:
                serializer = self.get_serializer(page, many=True)
                return self.get_paginated_response(serializer.data)
            serializer = self.get_serializer(queryset, many=True)
            return Response(serializer.data)
        except Exception as e:
            # Логируем ошибку для отладки
            import logging
            logger = logging.getLogger(__name__)
            logger.error(f"Ошибка при получении доступных заказов: {str(e)}")
            
            # Возвращаем пустой список вместо ошибки 500
            return Response({
                'results': [],
                'count': 0,
                'error': 'Произошла ошибка при загрузке заказов. Попробуйте позже.'
            }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated],
            url_path='shared', url_name='shared')
    def shared_orders(self, request):
        """Заказы, в которых участвуют текущий пользователь и заданный.

        Возвращаются только те заказы, где один из них заказчик, а другой —
        исполнитель. Чужие заказы через этот эндпоинт не раскрываются.
        """
        from django.contrib.auth import get_user_model

        me = request.user
        try:
            other_id = int(request.query_params.get('user_id'))
        except (TypeError, ValueError):
            return Response({'user_id': 'Укажите корректный ID пользователя.'},
                            status=status.HTTP_400_BAD_REQUEST)

        User = get_user_model()
        if not User.objects.filter(pk=other_id, is_active=True).exists():
            return Response({'detail': 'Пользователь не найден.'}, status=status.HTTP_404_NOT_FOUND)
        if other_id == me.id:
            return Response([])

        mutual = (
            (models.Q(client=me) & models.Q(expert_id=other_id)) |
            (models.Q(expert=me) & models.Q(client_id=other_id))
        )
        orders = (
            Order.objects.filter(mutual)
            .select_related('client', 'expert', 'subject', 'work_type')
            .distinct()
            .order_by('-created_at')[:100]
        )
        serializer = AvailableOrderSerializer(orders, many=True, context={'request': request})
        return Response(serializer.data)

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def client_available_orders(self, request):
        """Заказы клиента, доступные для привязки оффера.

        Возвращает все заказы указанного клиента со статусом ``new``
        без назначенного эксперта, независимо от типа цены.
        Доступно экспертам и staff.
        """
        user = request.user
        if not user.is_staff and getattr(user, 'role', None) not in ('expert', 'admin'):
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)

        client_id = request.query_params.get('client_id')
        if not client_id:
            return Response({'detail': 'Параметр client_id обязателен.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            client_id = int(client_id)
        except (TypeError, ValueError):
            return Response({'detail': 'client_id должен быть числом.'}, status=status.HTTP_400_BAD_REQUEST)

        eligible = models.Q(status='new', expert__isnull=True)
        if user.is_staff:
            eligible |= models.Q(status__in=['in_progress', 'revision'], expert__isnull=False)
        else:
            eligible |= models.Q(status__in=['in_progress', 'revision'], expert=user)

        orders = (
            Order.objects.filter(client_id=client_id)
            .filter(eligible)
            .select_related('subject', 'work_type')
            .distinct()
            .order_by('-created_at')
        )

        serializer = OrderSerializer(orders, many=True, context={'request': request})
        return Response(serializer.data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def reactivate(self, request, pk=None):
        order = self.get_object()
        user = request.user
        if order.client_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)

        # Можно активировать: новый без эксперта (просроченный по 7 дням) или истёкший
        if order.expert_id is not None:
            return Response({'detail': 'Активировать можно только заказ без эксперта.'}, status=status.HTTP_400_BAD_REQUEST)

        if order.status == 'expired':
            pass  # OK — истёкший заказ можно продлить
        elif order.status == 'new':
            if not Order.objects.filter(pk=order.pk).filter(self._inactive_unassigned_filter()).exists():
                return Response({'detail': 'Заказ не находится в неактивных.'}, status=status.HTTP_400_BAD_REQUEST)
        else:
            return Response({'detail': 'Активировать можно только новый или истёкший заказ.'}, status=status.HTTP_400_BAD_REQUEST)

        order.created_at = timezone.now()
        order.status = 'new'
        order.save(update_fields=['created_at', 'status', 'updated_at'])
        return Response(self.get_serializer(order).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def take(self, request, pk=None):
        """Взять заказ в работу (только для роли expert)."""
        # Не используем get_object(), чтобы не упереться в get_queryset с фильтрацией по пользователю
        order = get_object_or_404(self.serializer_class.Meta.model, pk=pk)
        user = request.user
        blocked = _ensure_not_banned_for_contacts(user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        # Простейшая проверка роли для MVP
        if getattr(user, 'role', None) != 'expert':
            return Response({'detail': 'Только эксперт может взять заказ.'}, status=status.HTTP_403_FORBIDDEN)
        # Нельзя брать собственный заказ клиента
        if getattr(order, 'client_id', None) == user.id:
            return Response({'detail': 'Нельзя взять собственный заказ.'}, status=status.HTTP_400_BAD_REQUEST)
        if order.expert_id:
            return Response({'detail': 'У заказа уже есть назначенный эксперт.'}, status=status.HTTP_400_BAD_REQUEST)
        if order.status != 'new':
            return Response({'detail': 'Взять можно только заказ в статусе new.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            with transaction.atomic():
                order.expert = user
                _reserve_order_hold_if_needed(order)
                order.status = 'in_progress'
                order.save(update_fields=['expert', 'status', 'updated_at'])
        except InsufficientFunds:
            return Response(
                {'detail': 'Недостаточно средств на кошельке заказчика. Пополните баланс перед стартом заказа.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        _direct_chat, order_chat, _order_message = ensure_order_chat_started(
            order,
            sender=order.client,
            text=f'Заказ #{order.id} принят в работу',
        )
        response_data = self.get_serializer(order).data
        response_data['chat_id'] = order_chat.id
        return Response(response_data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def complete(self, request, pk=None):
        """Завершить заказ (эксперт переводит в done)."""
        order = self.get_object()
        user = request.user
        blocked = _ensure_not_banned_for_contacts(user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        if getattr(user, 'role', None) != 'expert':
            return Response({'detail': 'Только эксперт может завершать заказ.'}, status=status.HTTP_403_FORBIDDEN)
        if order.expert_id != user.id:
            return Response({'detail': 'Вы не являетесь исполнителем этого заказа.'}, status=status.HTTP_403_FORBIDDEN)
        if order.status != 'in_progress':
            return Response({'detail': 'Завершить можно только заказ в работе.'}, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            order.status = 'review'
            order.save(update_fields=['status', 'updated_at'])
        serializer = self.get_serializer(order)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def submit(self, request, pk=None):
        """Эксперт отправляет работу на проверку: in_progress -> review."""
        order = self.get_object()
        user = request.user
        blocked = _ensure_not_banned_for_contacts(user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        if getattr(user, 'role', None) != 'expert' or order.expert_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if order.status not in ['in_progress', 'revision']:
            return Response({'detail': 'Отправить на проверку можно только из статусов in_progress или revision.'}, status=status.HTTP_400_BAD_REQUEST)
        if order.deadline and order.deadline <= timezone.now():
            return Response({'detail': 'Срок сдачи истёк.'}, status=status.HTTP_400_BAD_REQUEST)
        if not _is_order_action_allowed(order, user, 'can_submit_work'):
            return _order_action_unavailable()
        with transaction.atomic():
            order.status = 'review'
            order.save(update_fields=['status', 'updated_at'])
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def extend_deadline(self, request, pk=None):
        """Клиент продлевает дедлайн просроченного заказа: deadline -> новое значение, статус -> in_progress."""
        order = self.get_object()
        user = request.user
        if order.client_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if not order.expert_id:
            return Response({'detail': 'У заказа нет назначенного эксперта.'}, status=status.HTTP_400_BAD_REQUEST)
        if order.status not in ['in_progress', 'revision']:
            return Response({'detail': 'Продлить дедлайн можно только для заказа в работе.'}, status=status.HTTP_400_BAD_REQUEST)
        if not order.deadline or order.deadline > timezone.now():
            return Response({'detail': 'Заказ не просрочен.'}, status=status.HTTP_400_BAD_REQUEST)

        if not _is_order_action_allowed(order, user, 'can_extend_deadline'):
            return _order_action_unavailable()

        new_deadline_raw = request.data.get('deadline')
        new_deadline = parse_datetime(new_deadline_raw) if isinstance(new_deadline_raw, str) else None
        if not new_deadline:
            return Response({'deadline': 'Некорректный дедлайн.'}, status=status.HTTP_400_BAD_REQUEST)
        if timezone.is_naive(new_deadline):
            new_deadline = timezone.make_aware(new_deadline, timezone.get_current_timezone())
        if new_deadline <= timezone.now():
            return Response({'deadline': 'Дедлайн не может быть в прошлом.'}, status=status.HTTP_400_BAD_REQUEST)

        old_status = order.status
        order.deadline = new_deadline
        order.status = 'in_progress'
        order.save(update_fields=['deadline', 'status', 'updated_at'])

        if order.expert_id:
            safe_call(NotificationService.create_notification,
                recipient=order.expert,
                type='status_changed',
                title='Дедлайн продлён',
                message=f"Клиент продлил дедлайн по заказу №{order.id} до {timezone.localtime(order.deadline).strftime('%d.%m.%Y %H:%M')}",
                related_object_id=order.id,
                related_object_type='order',
                data={'order_id': order.id, 'old_status': old_status, 'new_status': order.status})
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def cancel_overdue(self, request, pk=None):
        """Клиент отменяет просроченный заказ: статус -> cancelled + уведомление эксперту."""
        order = self.get_object()
        user = request.user
        if order.client_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if not order.expert_id:
            return Response({'detail': 'У заказа нет назначенного эксперта.'}, status=status.HTTP_400_BAD_REQUEST)
        if order.status not in ['in_progress', 'revision']:
            return Response({'detail': 'Отменить можно только заказ в работе.'}, status=status.HTTP_400_BAD_REQUEST)
        if not order.deadline or order.deadline > timezone.now():
            return Response({'detail': 'Заказ не просрочен.'}, status=status.HTTP_400_BAD_REQUEST)

        if not _is_order_action_allowed(order, user, 'can_cancel_overdue'):
            return _order_action_unavailable()

        try:
            order, old_status = _cancel_overdue_order_atomically(order, user)
        except InsufficientFunds:
            return Response(
                {'detail': 'Не удалось вернуть резерв по заказу. Проверьте баланс клиента.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except ValueError as exc:
            return Response({'detail': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        if order.expert_id:
            safe_call(NotificationService.create_notification,
                recipient=order.expert,
                type='status_changed',
                title='Заказ отменён',
                message=f"Клиент отменил заказ №{order.id} из-за просрочки.",
                related_object_id=order.id,
                related_object_type='order',
                data={'order_id': order.id, 'old_status': old_status, 'new_status': order.status})
            try:
                from apps.experts.services import ExpertStatisticsService
                ExpertStatisticsService.update_expert_statistics(order.expert)
            except Exception:
                pass
        return Response(self.get_serializer(order).data)


    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def accept_bid(self, request, pk=None):
        """Клиент выбирает исполнителя и отправляет приглашение на принятие заказа."""
        blocked = _ensure_not_banned_for_contacts(request.user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        order = self.get_object()
        user = request.user
        
        # Проверка прав: клиент-владелец, staff или director
        user_role = getattr(user, 'role', None)
        is_owner = order.client_id == user.id
        is_staff = user.is_staff or user_role in ['director', 'admin', 'arbitrator']
        
        # Логирование для отладки
        logger.info(f"accept_bid: user={user.id}, role={user_role}, is_owner={is_owner}, is_staff={is_staff}, order_client={order.client_id}")
        
        if not (is_owner or is_staff):
            logger.warning(f"accept_bid: Недостаточно прав для user={user.id}, role={user_role}")
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        
        if not _is_order_action_allowed(order, user, 'can_accept_bid'):
            return _order_action_unavailable()

        bid_id = request.data.get('bid_id')
        if not bid_id:
            return Response({'bid_id': 'Не указан ID ставки'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            bid = Bid.objects.select_related('expert', 'order').get(id=bid_id, order=order)
        except Bid.DoesNotExist:
            return Response({'detail': 'Ставка не найдена'}, status=status.HTTP_404_NOT_FOUND)

        # Договорную ставку (без конкретной цены) назначить нельзя — только чат.
        if bid.amount is None or bid.amount <= 0:
            return Response(
                {'detail': 'У исполнителя договорная цена. Согласуйте стоимость в чате — '
                           'назначить исполнителя без конкретной цены нельзя.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            with transaction.atomic():
                if order.expert_id and order.expert_id != bid.expert_id and order.status == 'awaiting_expert_acceptance':
                    return Response({'detail': 'Заказ уже ожидает ответа другого исполнителя.'}, status=status.HTTP_400_BAD_REQUEST)
                if order.status not in ['new', 'awaiting_expert_acceptance']:
                    return Response({'detail': 'Выбрать исполнителя можно только для нового заказа.'}, status=status.HTTP_400_BAD_REQUEST)

                order.expert = bid.expert
                order.budget = bid.amount
                order.status = 'awaiting_expert_acceptance'
                order.save(update_fields=['expert', 'budget', 'status', 'updated_at'])

                Bid.objects.filter(order=order, expert=bid.expert).update(status=BidStatus.INVITED)

                _reserve_order_hold_if_needed(order, bid.amount, bid.prepayment_percent)
        except InsufficientFunds:
            return Response(
                {'detail': 'Недостаточно средств на балансе для назначения исполнителя. '
                           'Пополните баланс в разделе «Кошелёк» — '
                           'общение с исполнителем в чате остаётся доступным.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        logger.info(f"Заказ {order.id} ожидает ответа эксперта {bid.expert.id}")

        try:
            safe_call(NotificationService.create_notification,
                recipient=bid.expert,
                type='expert_invitation',
                title=f'Заказчик выбрал вас для заказа №{order.id}',
                message=f'Заказчик выбрал вас исполнителем по заказу №{order.id}. Откройте заказ и примите или отклоните его.',
                related_object_id=order.id,
                related_object_type='order',
                data={'order_id': order.id, 'bid_id': bid.id, 'action_required': 'expert_assignment_response'})
        except Exception as e:
            logger.error(f"Ошибка при отправке уведомлений: {str(e)}")

        response_data = OrderSerializer(order).data
        response_data['selected_bid_id'] = bid.id
        return Response(response_data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated], url_path='pay-remaining')
    def pay_remaining(self, request, pk=None):
        order = self.get_object()
        if order.client_id != request.user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if order.status not in ['awaiting_expert_acceptance', 'in_progress', 'review', 'revision']:
            return Response({'detail': 'Доплата недоступна для текущего статуса.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            tx = _reserve_order_hold_if_needed(order, _order_payment_amount(order), 100)
        except InsufficientFunds:
            return Response({'detail': 'Недостаточно средств для доплаты.'}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'detail': 'Заказ оплачен полностью.', 'transaction_id': (tx.get('transaction').id if isinstance(tx, dict) and tx.get('transaction') else (tx.id if tx else None))})

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def accept_assignment(self, request, pk=None):
        """Эксперт принимает приглашение и только после этого заказ стартует."""
        order = self.get_object()
        user = request.user
        blocked = _ensure_not_banned_for_contacts(user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        if getattr(user, 'role', None) != 'expert' or order.expert_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if order.status != 'awaiting_expert_acceptance':
            return Response({'detail': 'Заказ не ожидает подтверждения исполнителя.'}, status=status.HTTP_400_BAD_REQUEST)

        if not _is_order_action_allowed(order, user, 'can_accept_assignment'):
            return _order_action_unavailable()

        bid = Bid.objects.filter(order=order, expert=user, status=BidStatus.INVITED).first()
        if not bid:
            return Response({'detail': 'Для этого заказа не найдено активное приглашение.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                _reserve_order_hold_if_needed(order, bid.amount, bid.prepayment_percent)
                bid.status = BidStatus.ACCEPTED
                bid.save(update_fields=['status'])
                order.budget = bid.amount
                order.status = 'in_progress'
                order.save(update_fields=['budget', 'status', 'updated_at'])
        except InsufficientFunds:
            return Response(
                {'detail': 'Недостаточно средств на кошельке заказчика. Пополните баланс перед стартом заказа.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        _direct_chat, chat, _order_message = ensure_order_chat_started(
            order,
            sender=order.client,
            text=f'Заказ #{order.id} принят в работу',
        )

        safe_call(
            NotificationService.create_notification,
            recipient=order.client,
            type='expert_response',
            title=f'Исполнитель принял заказ №{order.id}',
            message=f'Эксперт {user.get_full_name() or user.username} принял ваш заказ и приступил к работе.',
            related_object_id=order.id,
            related_object_type='order',
            data={'order_id': order.id, 'expert_id': user.id, 'accepted': True},
        )

        response_data = OrderSerializer(order).data
        response_data['chat_id'] = chat.id
        return Response(response_data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def decline_assignment(self, request, pk=None):
        """Эксперт отклоняет приглашение на заказ."""
        order = self.get_object()
        user = request.user
        blocked = _ensure_not_banned_for_contacts(user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        if getattr(user, 'role', None) != 'expert' or order.expert_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if order.status != 'awaiting_expert_acceptance':
            return Response({'detail': 'Заказ не ожидает подтверждения исполнителя.'}, status=status.HTTP_400_BAD_REQUEST)

        if not _is_order_action_allowed(order, user, 'can_decline_assignment'):
            return _order_action_unavailable()

        bid = Bid.objects.filter(order=order, expert=user, status=BidStatus.INVITED).first()
        if not bid:
            return Response({'detail': 'Для этого заказа не найдено активное приглашение.'}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            bid.status = BidStatus.REJECTED
            bid.save(update_fields=['status'])
            order.expert = None
            order.status = 'new'
            order.save(update_fields=['expert', 'status', 'updated_at'])
        
        # Возврат холда, так как эксперт отказался
        if order.price_type == 'fixed':
            _refund_order_hold_if_any(order)

        safe_call(
            NotificationService.create_notification,
            recipient=order.client,
            type='expert_response',
            title=f'Исполнитель отклонил заказ №{order.id}',
            message=f'Эксперт {user.get_full_name() or user.username} отклонил приглашение по вашему заказу. Вы можете выбрать другого исполнителя.',
            related_object_id=order.id,
            related_object_type='order',
            data={'order_id': order.id, 'expert_id': user.id, 'accepted': False},
        )

        return Response(OrderSerializer(order).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def reject_bid(self, request, pk=None):
        """Клиент отклоняет ставку."""
        order = self.get_object()
        user = request.user
        if order.client_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        bid_id = request.data.get('bid_id')
        if not bid_id:
            return Response({'bid_id': 'Не указан ID ставки'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            bid = Bid.objects.get(id=bid_id, order=order)
        except Bid.DoesNotExist:
            return Response({'detail': 'Ставка не найдена'}, status=status.HTTP_404_NOT_FOUND)
        
        bid.status = 'rejected'
        bid.save(update_fields=['status'])
        return Response(OrderSerializer(order).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def cancel_bid(self, request, pk=None):
        """Эксперт отменяет свою ставку."""
        order = self.get_object()
        user = request.user
        if getattr(user, 'role', None) != 'expert':
             return Response({'detail': 'Только эксперт может отменять ставку.'}, status=status.HTTP_403_FORBIDDEN)
        
        try:
            bid = Bid.objects.get(order=order, expert=user)
        except Bid.DoesNotExist:
             return Response({'detail': 'Ставка не найдена'}, status=status.HTTP_404_NOT_FOUND)

        if not _is_order_action_allowed(order, user, 'can_cancel_bid'):
            return _order_action_unavailable()

        bid.status = 'cancelled'
        bid.save(update_fields=['status'])
        return Response(OrderSerializer(order).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def approve(self, request, pk=None):
        """Клиент принимает работу: review -> completed."""
        order = self.get_object()
        user = request.user
        if order.client_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if order.status != 'review':
            return Response({'detail': 'Принять можно только из статуса review.'}, status=status.HTTP_400_BAD_REQUEST)
        if not _is_order_action_allowed(order, user, 'can_approve_work'):
            return _order_action_unavailable()

        try:
            order = _approve_review_order_atomically(order, user)
        except InsufficientFunds:
            return Response(
                {'detail': 'Недостаточно средств для доплаты и завершения заказа.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except ValueError as exc:
            return Response({'detail': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        if order.expert_id:
            try:
                from apps.experts.models import ExpertStatistics
                stats, _ = ExpertStatistics.objects.get_or_create(expert=order.expert)
                stats.update_statistics()
            except Exception:
                pass
        try:
            NotificationService.notify_order_completed(order)
        except Exception:
            pass
        return Response(self.get_serializer(order).data)

        with transaction.atomic():
            order = Order.objects.select_for_update().select_related('client', 'expert').get(pk=order.pk)
            payment_amount = _order_payment_amount(order)
            active_hold = _active_order_hold(order)
            has_direct_payment = Transaction.objects.filter(
                order=order,
                user=order.client,
                type=TransactionType.PURCHASE,
            ).exists()
        approve_quote = order_quote(payment_amount, client=order.client)
        required_hold = money(approve_quote['base_amount'] + approve_quote['service_fee'])
        if payment_amount > 0 and active_hold < required_hold and not has_direct_payment:
            return Response(
                {'detail': 'Средства по заказу не зарезервированы. Принятие работы и завершение заказа недоступны.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            _release_order_hold_if_any(order)
        except InsufficientFunds:
            return Response(
                {'detail': 'Не удалось выпустить резерв по заказу. Проверьте баланс клиента.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        order.status = 'completed'
        order.save(update_fields=['status', 'updated_at'])
        if order.expert_id:
            from apps.experts.models import ExpertStatistics

            stats, _ = ExpertStatistics.objects.get_or_create(expert=order.expert)
            stats.update_statistics()
        # Шлём уведомление о завершении заказа + просьбу клиенту оставить отзыв.
        try:
            NotificationService.notify_order_completed(order)
        except Exception:
            pass
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def revision(self, request, pk=None):
        blocked = _ensure_not_banned_for_contacts(request.user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        """Клиент отправляет на доработку: review -> revision."""
        order = self.get_object()
        user = request.user
        revision_comment = str(request.data.get('comment') or '').strip()
        if not revision_comment:
            revision_comment = str(request.query_params.get('comment') or '').strip()
        if not revision_comment:
            revision_comment = str(request.headers.get('X-Revision-Comment') or '').strip()
        if not revision_comment:
            try:
                raw_body = request.body.decode('utf-8') if getattr(request, 'body', None) else ''
                parsed = json.loads(raw_body) if raw_body else {}
                revision_comment = str((parsed or {}).get('comment') or '').strip()
            except Exception:
                revision_comment = ''
        if order.client_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if order.status != 'review':
            return Response({'detail': 'На доработку можно отправить только из статуса review.'}, status=status.HTTP_400_BAD_REQUEST)
        if not revision_comment:
            return Response({'detail': 'Комментарий для доработки обязателен.'}, status=status.HTTP_400_BAD_REQUEST)
        if not _is_order_action_allowed(order, user, 'can_request_revision'):
            return _order_action_unavailable()

        order.status = 'revision'
        order.save(update_fields=['status', 'updated_at'])
        if order.expert_id and order.client_id:
            from apps.chat.models import Chat, Message

            chat, created = Chat.objects.get_or_create(
                order=order,
                client=order.client,
                expert=order.expert,
            )
            if created:
                chat.participants.add(order.client, order.expert)
            message_text = f'Клиент вернул работу на доработку\nКомментарий: {revision_comment}'
            message = Message(
                chat=chat,
                sender=order.client,
                text=message_text,
                message_type='system',
                offer_data={'revision_comment': revision_comment},
            )
            message.full_clean()
            message.save()
            safe_call(
                NotificationService.create_notification,
                recipient=order.expert,
                type='status_changed',
                title='Работа отправлена на доработку',
                message=(
                    f'Клиент вернул заказ №{order.id} на доработку. '
                    f'Комментарий: {revision_comment}'
                ),
                related_object_id=order.id,
                related_object_type='order',
                data={
                    'order_id': order.id,
                    'old_status': 'review',
                    'new_status': 'revision',
                    'revision_comment': revision_comment,
                    'target': f'/orders/{order.id}',
                },
            )
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def reject(self, request, pk=None):
        """Клиент отклоняет работу: review -> cancelled."""
        order = self.get_object()
        user = request.user
        if order.client_id != user.id:
            return Response({'detail': 'Недостаточно прав.'}, status=status.HTTP_403_FORBIDDEN)
        if order.status != 'review':
            return Response({'detail': 'Отклонить можно только из статуса review.'}, status=status.HTTP_400_BAD_REQUEST)
        if not _is_order_action_allowed(order, user, 'can_reject_work'):
            return _order_action_unavailable()

        try:
            order, old_status = _reject_review_order_atomically(order, user)
        except InsufficientFunds:
            return Response(
                {'detail': 'Не удалось вернуть резерв по заказу. Проверьте баланс клиента.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except ValueError as exc:
            return Response({'detail': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        if order.expert_id:
            safe_call(NotificationService.notify_status_changed, order, old_status)
        return Response(self.get_serializer(order).data)

        try:
            _refund_order_hold_if_any(order)
        except InsufficientFunds:
            return Response(
                {'detail': 'Не удалось вернуть резерв по заказу. Проверьте баланс клиента.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        old_status = order.status
        order.status = 'cancelled'
        order.save(update_fields=['status', 'updated_at'])
        if order.expert_id:
            safe_call(NotificationService.notify_status_changed, order, old_status)
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'])
    def take_order(self, request, pk=None):
        """DEPRECATED: use ``take`` instead. Kept for backwards compatibility."""
        return self.take(request, pk)

    @action(detail=True, methods=['post'])
    def complete_order(self, request, pk=None):
        """DEPRECATED: use ``complete`` instead. Kept for backwards compatibility."""
        return self.complete(request, pk)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def create_dispute(self, request, pk=None):
        """Создание спора клиентом по заказу"""
        order = self.get_object()
        user = request.user
        
        # Проверяем права
        if order.client_id != user.id:
            return Response(
                {'error': 'Только клиент может создать спор по своему заказу'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # Проверяем, что заказ в подходящем статусе
        if order.status not in ['completed', 'review']:
            return Response(
                {'error': 'Спор можно создать только для завершенных заказов или заказов на проверке'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        # Проверяем, что спор еще не создан
        if hasattr(order, 'dispute'):
            return Response(
                {'error': 'Спор по этому заказу уже существует'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        if not _is_order_action_allowed(order, user, 'can_open_dispute'):
            return _order_action_unavailable()

        reason = request.data.get('reason', '').strip()
        if not reason:
            return Response(
                {'error': 'Укажите причину спора'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        if len(reason) < 10:
            return Response(
                {'error': 'Причина спора должна содержать минимум 10 символов'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        # Создаем спор
        dispute = Dispute.objects.create(
            order=order,
            reason=reason
        )
        
        # Отправляем уведомление администраторам
        from apps.notifications.services import NotificationService
        safe_call(NotificationService.notify_dispute_created, dispute)
        
        serializer = DisputeSerializer(dispute)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated], url_path='create-client-review')
    def create_client_review(self, request, pk=None):
        order = self.get_object()
        if order.expert_id != request.user.id:
            return Response({'error': 'Только исполнитель заказа может оставить отзыв клиенту'}, status=status.HTTP_403_FORBIDDEN)
        if order.status != 'completed':
            return Response({'error': 'Отзыв можно оставить только после завершения заказа'}, status=status.HTTP_400_BAD_REQUEST)
        rating = request.data.get('rating')
        try:
            rating = int(rating)
            if rating < 1 or rating > 5:
                raise ValueError
        except (TypeError, ValueError):
            return Response({'error': 'Оценка должна быть числом от 1 до 5'}, status=status.HTTP_400_BAD_REQUEST)
        if ClientReview.objects.filter(order=order).exists():
            return Response({'error': 'Отзыв о клиенте уже оставлен'}, status=status.HTTP_400_BAD_REQUEST)
        review = ClientReview.objects.create(
            order=order,
            expert=request.user,
            client=order.client,
            rating=rating,
            comment=(request.data.get('comment') or '').strip(),
        )
        return Response({'id': review.id, 'rating': review.rating, 'comment': review.comment, 'created_at': review.created_at}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def create_review(self, request, pk=None):
        """Создание отзыва о работе эксперта"""
        order = self.get_object()
        user = request.user
        
        # Проверяем права: отзыв может оставить только владелец заказа
        if order.client_id != user.id:
            return Response(
                {'error': 'Только клиент может оставить отзыв'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # Проверяем, что заказ завершен
        if order.status != 'completed':
            return Response(
                {'error': 'Отзыв можно оставить только после завершения заказа'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        # Проверяем, что есть эксперт
        if not order.expert_id:
            return Response(
                {'error': 'У заказа нет исполнителя'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        if not _is_order_action_allowed(order, user, 'can_create_review'):
            return _order_action_unavailable()

        rating = request.data.get('rating')
        comment = request.data.get('comment', '').strip()
        
        if not rating:
            return Response(
                {'error': 'Оценка обязательна'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            rating = int(rating)
            if rating < 1 or rating > 5:
                raise ValueError()
        except (ValueError, TypeError):
            return Response(
                {'error': 'Оценка должна быть числом от 1 до 5'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        # Создаем или обновляем отзыв (единая модель ExpertReview)
        from apps.experts.models import ExpertReview

        review, created = ExpertReview.objects.update_or_create(
            order=order,
            defaults={
                'expert': order.expert,
                'client': user,
                'rating': rating,
                'comment': comment,
            }
        )
        
        # Обновляем статистику эксперта
        from apps.experts.models import ExpertStatistics
        stats, _ = ExpertStatistics.objects.get_or_create(expert=order.expert)
        stats.update_statistics()

        # Уведомление эксперту о новом/обновлённом отзыве
        try:
            NotificationService.notify_review_received(review)
        except Exception:
            pass

        # Снимаем напоминание клиенту "оставьте отзыв" (если оно есть)
        try:
            from apps.notifications.models import Notification, NotificationType
            Notification.objects.filter(
                recipient=user,
                type=NotificationType.REVIEW_REQUEST,
                related_object_type='order',
                related_object_id=order.id,
                is_read=False,
            ).update(is_read=True)
        except Exception:
            pass

        # Возвращаем данные отзыва
        return Response({
            'id': review.id,
            'rating': review.rating,
            'comment': review.comment,
            'created_at': review.created_at.isoformat(),
        }, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def freeze(self, request, pk=None):
        """Заморозить заказ"""
        order = self.get_object()
        user = request.user
        
        # Проверяем права: админ или участник заказа
        is_admin = user.role == 'admin'
        is_client = order.client_id == user.id
        is_expert = order.expert_id == user.id
        
        if not (is_admin or is_client or is_expert):
            return Response(
                {'detail': 'Недостаточно прав для заморозки заказа'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        reason = request.data.get('reason', 'Заморожено пользователем').strip()
        order.freeze(reason)
        
        return Response(OrderSerializer(order).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def unfreeze(self, request, pk=None):
        """Разморозить заказ"""
        order = self.get_object()
        user = request.user
        
        # Проверяем права: админ или участник заказа
        is_admin = user.role == 'admin'
        is_client = order.client_id == user.id
        is_expert = order.expert_id == user.id
        
        if not (is_admin or is_client or is_expert):
            return Response(
                {'detail': 'Недостаточно прав для разморозки заказа'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        order.unfreeze()
        
        return Response(OrderSerializer(order).data)

class TransactionViewSet(viewsets.ModelViewSet):
    queryset = Transaction.objects.all()
    serializer_class = TransactionSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.is_staff:
            return Transaction.objects.all()
        return Transaction.objects.filter(user=user)

class DisputeViewSet(viewsets.ModelViewSet):
    queryset = Dispute.objects.all()
    serializer_class = DisputeSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.is_staff or getattr(user, 'role', None) == 'admin':
            return Dispute.objects.all()
        return Dispute.objects.filter(order__client=user)

    @action(detail=True, methods=['post'])
    def resolve(self, request, pk=None):
        dispute = self.get_object()
        user = request.user
        
        # Проверяем права: админ или назначенный арбитр
        is_admin = user.is_staff or getattr(user, 'role', None) == 'admin'
        is_assigned_arbitrator = dispute.arbitrator == user
        
        if not (is_admin or is_assigned_arbitrator):
            return Response(
                {"error": "Только администратор или назначенный арбитр может решить спор"},
                status=status.HTTP_403_FORBIDDEN
            )
        
        dispute.resolved = True
        # Не перезаписываем арбитра, если он уже назначен
        if not dispute.arbitrator:
            dispute.arbitrator = request.user
        dispute.result = request.data.get('result', '')
        dispute.save()
        
        # Уведомляем участников о решении спора
        from apps.notifications.services import NotificationService
        safe_call(NotificationService.notify_dispute_resolved, dispute)
        
        return Response(DisputeSerializer(dispute).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def assign_arbitrator(self, request, pk=None):
        """Назначение арбитра на спор (только для админов)"""
        dispute = self.get_object()
        user = request.user
        
        if user.role != 'admin':
            return Response(
                {'error': 'Только администратор может назначать арбитров'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        arbitrator_id = request.data.get('arbitrator_id')
        if not arbitrator_id:
            return Response(
                {'error': 'Укажите ID арбитра'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            from apps.users.models import User
            arbitrator = User.objects.get(id=arbitrator_id, role='arbitrator')
        except User.DoesNotExist:
            return Response(
                {'error': 'Арбитр не найден'},
                status=status.HTTP_404_NOT_FOUND
            )
        
        dispute.arbitrator = arbitrator
        dispute.save()
        
        # Отправляем уведомление арбитру
        from apps.notifications.services import NotificationService
        safe_call(NotificationService.notify_arbitrator_assigned, dispute)
        
        serializer = DisputeSerializer(dispute)
        return Response(serializer.data)

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def my_disputes(self, request):
        """Получить споры для арбитра"""
        user = request.user
        
        if user.role == 'arbitrator':
            # Споры, назначенные на этого арбитра
            disputes = Dispute.objects.filter(arbitrator=user, resolved=False)
        elif user.role == 'admin':
            # Все нерешенные споры для админа
            disputes = Dispute.objects.filter(resolved=False)
        else:
            return Response(
                {'error': 'Доступно только для арбитров и администраторов'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # Возвращаем в том же формате, что и основной list endpoint
        serializer = DisputeSerializer(disputes, many=True)
        return Response({
            'count': disputes.count(),
            'next': None,
            'previous': None,
            'results': serializer.data
        })

class OrderFileViewSet(viewsets.ModelViewSet):
    serializer_class = OrderFileSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = (MultiPartParser, FormParser)

    def get_queryset(self):
        order_pk = self.kwargs.get('order_pk')
        user = self.request.user
        # Клиент или эксперт заказа, staff - полный доступ
        order = get_object_or_404(Order, pk=order_pk)
        is_participant = user.is_staff or order.client_id == user.id or order.expert_id == user.id
        # Эксперты могут просматривать файлы доступных заказов: без задания
        # не понять, браться ли за работу.
        is_public_expert = (
            getattr(user, 'role', None) == 'expert' and order.status == 'new' and order.expert_id is None
        )
        # Раньше здесь любому клиенту открывались файлы ЛЮБОГО заказа
        # «для ознакомления» — вместе с чужими готовыми работами.
        if not (is_participant or is_public_expert):
            return OrderFile.objects.none()
        return OrderFile.objects.filter(
            order_id=order_pk
        ).select_related('order', 'uploaded_by')

    @transaction.atomic
    def perform_create(self, serializer):
        blocked = _ensure_not_banned_for_contacts(self.request.user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            raise PermissionDenied(blocked.data.get('detail'))
        order = Order.objects.select_for_update().get(id=self.kwargs['order_pk'])
        from apps.admin_panel.models import AdminActionLog
        actor = self.request.user
        manager_allowed = False
        if actor.role == 'manager':
            from apps.users.agency_registration import eligible_agencies
            manager_allowed = eligible_agencies(actor, order.client_id, lock=True).first() is not None
        delegated = (getattr(actor, 'role', None) in ('admin', 'director', 'partner', 'manager')
                     and (actor.role != 'manager' or manager_allowed)
                     and (actor.role != 'partner' or (order.client.partner_id == actor.pk
                          and order.client.role in ('client', 'expert') and order.client.is_active
                          and not order.client.is_banned_for_contacts))
                     and order.status == 'new' and order.expert_id is None
                     and serializer.validated_data.get('file_type', 'task') == 'task'
                     and AdminActionLog.objects.filter(actor=actor, action='order_created_on_behalf',
                         object_type='order', object_id=str(order.pk), target_user_id=order.client_id).exists())
        if not delegated:
            if not (actor == order.client or actor == order.expert):
                raise PermissionDenied('Только участники заказа могут добавлять файлы')
            action_name = 'can_upload_task_files' if actor == order.client else 'can_upload_work'
            if not _is_order_action_allowed(order, actor, action_name):
                raise PermissionDenied('Action is not available for the current order state.')

        # Keep later uploads in the current delivery, including legacy/chat batches.
        # The order lock also serializes uploads against acceptance.
        if actor == order.expert and serializer.validated_data.get('file_type') in ('solution', 'revision') and order.status == 'review':
            import re
            from uuid import uuid4
            from .services import current_delivery_files
            existing = current_delivery_files(order)
            match = re.search(r'chat_delivery_batch_id:([^\s;]+)', existing[0].description or '') if existing else None
            batch_id = match.group(1) if match else uuid4().hex
            if not match:
                for item in existing:
                    item.description = f'{item.description or ""}; chat_delivery_batch_id:{batch_id}'
                    item.save(update_fields=['description'])
            description = re.sub(r'chat_delivery_batch_id:[^\s;]+', '', serializer.validated_data.get('description', ''))
            serializer.validated_data['description'] = f'{description.strip("; ")}; chat_delivery_batch_id:{batch_id}'

        order_file = serializer.save(
            order_id=self.kwargs['order_pk'],
            uploaded_by=self.request.user
        )
        transaction.on_commit(lambda: safe_call(NotificationService.notify_file_uploaded, order_file))

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['request'] = self.request
        return context

    def destroy(self, request, *args, **kwargs):
        try:
            instance = self.get_object()
        except Http404:
            return Response(status=status.HTTP_204_NO_CONTENT)
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def perform_destroy(self, instance):
        order = instance.order
        user = self.request.user
        file_type = str(instance.file_type or '').lower()
        description = str(instance.description or '')
        was_delivered_work = file_type in ['solution', 'revision'] or 'chat_delivery_message_id:' in description
        if file_type == 'task' and user.id == order.client_id and not OrderActionService.for_user(order, user)['can_edit']:
            raise PermissionDenied('Изменение файлов недоступно для текущего состояния заказа.')
        can_delete = (
            user.is_staff
            or instance.uploaded_by_id == user.id
            or order.client_id == user.id
            or order.expert_id == user.id
        )
        if not can_delete:
            raise PermissionDenied('Недостаточно прав для удаления файла.')

        instance_id = instance.id
        storage_file = instance.file
        storage = getattr(storage_file, 'storage', None) if storage_file else None
        storage_name = getattr(storage_file, 'name', None) if storage_file else None

        instance.delete()

        if storage and storage_name:
            try:
                storage.delete(storage_name)
            except Exception:
                logger.warning(
                    'Failed to delete order file from storage',
                    exc_info=True,
                    extra={
                        'order_id': getattr(order, 'id', None),
                        'file_id': instance_id,
                        'file_name': storage_name,
                    },
                )

        if file_type == 'task' and user.id == order.client_id and order.expert_id:
            safe_call(NotificationService.notify_order_updated, order, ['Файлы задания (удаление)'])

        if was_delivered_work and order.status == 'review':
            has_delivered_files = OrderFile.objects.filter(order=order).filter(
                models.Q(file_type__in=['solution', 'revision']) | models.Q(description__icontains='chat_delivery_message_id:')
            ).exists()
            if not has_delivered_files:
                order.status = 'in_progress'
                order.save(update_fields=['status', 'updated_at'])

    def _ensure_work_is_paid(self, request, order_file):
        """Готовую работу заказчик получает только после полной оплаты.

        До этого момента в резерве лежит лишь предоплата: открыв файл,
        можно было забрать работу и остаток не вносить. Автора и эксперта
        это не касается — они работу и создали.
        """
        if order_file.file_type not in ('solution', 'revision'):
            return None
        user = request.user
        order = order_file.order
        if user.is_staff or order.client_id != user.id:
            return None
        from apps.wallet.policy import order_remaining_payment

        try:
            remaining = order_remaining_payment(order)
        except Exception:  # noqa: BLE001
            logger.exception('Payment verification failed for order file')
            return Response({'detail': 'Не удалось проверить оплату. Повторите попытку позже.'}, status=503)
        if remaining > 0:
            # Браузер пришёл сам (прямой переход по ссылке на файл) —
            # служебная страница с JSON ему не объяснит ничего. Возвращаем
            # человека на заказ, где есть кнопка доплаты.
            if 'text/html' in (request.META.get('HTTP_ACCEPT') or ''):
                from django.conf import settings as dj_settings
                from django.shortcuts import redirect

                base = (getattr(dj_settings, 'FRONTEND_URL', '') or '').rstrip('/')
                return redirect(
                    f'{base}/orders/{order.id}'
                    f'?payment_required=1&remaining={remaining}'
                )
            return Response(
                {
                    'detail': (
                        'Работа доступна после полной оплаты заказа. '
                        f'Осталось внести {remaining} ₽.'
                    ),
                    'code': 'payment_required',
                    'remaining_payment': str(remaining),
                },
                status=status.HTTP_402_PAYMENT_REQUIRED,
            )
        return None

    def _mark_expert_view(self, request, order_file):
        user = request.user
        if (
            getattr(user, 'role', None) == 'expert'
            and user.id != order_file.uploaded_by_id
            and order_file.expert_viewed_at is None
        ):
            order_file.expert_viewed_at = timezone.now()
            order_file.save(update_fields=['expert_viewed_at'])

    @action(detail=True, methods=['get'])
    def download(self, request, order_pk=None, pk=None):
        order_file = self.get_object()
        denied = self._ensure_work_is_paid(request, order_file)
        if denied is not None:
            return denied
        self._mark_expert_view(request, order_file)
        file_handle = order_file.file.open()
        from apps.core.protected_media import _mark_received
        _mark_received(order_file, request.user)
        
        # Получаем MIME-тип файла
        content_type = _order_file_content_type(order_file.file.name)
            
        # Создаем HTTP-ответ с файлом
        response = FileResponse(
            file_handle, content_type=content_type,
            as_attachment=True, filename=order_file.filename(),
        )
        response['Content-Length'] = order_file.file.size
        
        return response

    @action(detail=True, methods=['get'])
    def view(self, request, order_pk=None, pk=None):
        order_file = self.get_object()
        denied = self._ensure_work_is_paid(request, order_file)
        if denied is not None:
            return denied
        self._mark_expert_view(request, order_file)
        file_handle = order_file.file.open()
        from apps.core.protected_media import _mark_received
        _mark_received(order_file, request.user)

        # Получаем MIME-тип файла
        content_type = _order_file_content_type(order_file.file.name)

        # Inline просмотр в браузере (если браузер умеет отображать данный тип)
        response = FileResponse(
            file_handle, content_type=content_type,
            as_attachment=False, filename=order_file.filename(),
        )
        response['Content-Length'] = order_file.file.size

        return response

class OrderCommentViewSet(viewsets.ModelViewSet):
    serializer_class = OrderCommentSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        order_pk = self.kwargs['order_pk']
        user = self.request.user
        order = get_object_or_404(Order, pk=order_pk)
        is_participant = (
            user.is_staff
            or getattr(user, 'role', None) in ('admin', 'director', 'arbitrator')
            or order.client_id == user.id
            or order.expert_id == user.id
        )
        # Раньше любой вошедший пользователь читал переписку по чужому
        # заказу, подставив его номер в URL.
        if not is_participant:
            return OrderComment.objects.none()
        return OrderComment.objects.filter(order_id=order_pk)

    def perform_create(self, serializer):
        blocked = _ensure_not_banned_for_contacts(self.request.user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            raise PermissionDenied(blocked.data.get('detail'))
        order = Order.objects.get(id=self.kwargs['order_pk'])
        if not (self.request.user == order.client or self.request.user == order.expert):
            raise PermissionDenied(
                'Только клиент и эксперт могут оставлять комментарии'
            )
        comment = serializer.save(
            order_id=self.kwargs['order_pk'],
            author=self.request.user
        )
        safe_call(NotificationService.notify_new_comment, comment)

BID_STAFF_ROLES = ('admin', 'director')


class BidViewSet(viewsets.ModelViewSet):
    serializer_class = BidSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        order_id = self.kwargs['order_pk']
        order = get_object_or_404(Order, id=order_id)
        user = self.request.user

        # Доступ к откликам:
        # - клиент (автор заказа) видит все отклики
        # - staff, админ и директор видят все: у сотрудников роль, а не флаг is_staff,
        #   и без этого в кабинете админа список откликов приходил пустым
        # - эксперт видит только свой отклик
        if user.is_staff or getattr(user, 'role', None) in BID_STAFF_ROLES or order.client_id == user.id:
            return Bid.objects.filter(order_id=order_id).select_related('expert', 'order')

        if getattr(user, 'role', None) == 'expert':
            return Bid.objects.filter(order_id=order_id, expert_id=user.id).select_related('expert', 'order')

        return Bid.objects.none()

    def create(self, request, *args, **kwargs):
        blocked = _ensure_not_banned_for_contacts(request.user, '\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0435')
        if blocked is not None:
            return blocked
        # #1: запрет на повторный отклик одного и того же эксперта.
        # На уровне БД unique_together (order, expert) и так не даст вставку,
        # но perform_create раньше делал get_or_create + update — после чего
        # сабмит «второго отклика» молча обновлял первый и слал уведомление
        # повторно. Теперь — если активный отклик уже есть, возвращаем 400.
        order_id = self.kwargs.get('order_pk')
        if order_id and getattr(request.user, 'role', None) == 'expert':
            from .models import Bid as _Bid, BidStatus as _BS
            existing = _Bid.objects.filter(
                order_id=order_id,
                expert_id=request.user.id,
                status=_BS.ACTIVE,
            ).first()
            if existing:
                return Response(
                    {
                        'detail': 'Вы уже откликнулись на этот заказ.',
                        'bid_id': existing.id,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
        return super().create(request, *args, **kwargs)

    def perform_update(self, serializer):
        """Эксперт правит собственную активную ставку, пока заказ свободен."""
        bid = self.get_object()
        user = self.request.user

        if bid.expert_id != user.id and not user.is_staff:
            raise PermissionDenied('Можно редактировать только свою ставку.')
        if bid.status != BidStatus.ACTIVE:
            raise PermissionDenied('Редактировать можно только активную ставку.')
        if bid.order.status != 'new':
            raise PermissionDenied('Заказ уже в работе — ставку изменить нельзя.')
        if bid.order.expert_id:
            raise PermissionDenied('Исполнитель уже назначен — ставку изменить нельзя.')

        serializer.save()

    def perform_create(self, serializer):
        order_id = self.kwargs['order_pk']
        order = get_object_or_404(Order, id=order_id)
        
        # Проверяем права
        user = self.request.user
        if getattr(user, 'role', None) != 'expert':
            raise PermissionDenied('Только эксперт может делать ставку.')
        
        if order.client_id == user.id:
            raise PermissionDenied('Нельзя ставить на свой заказ.')
        
        if order.status != 'new':
            raise PermissionDenied('Откликнуться можно только на новый заказ.')

        if order.expert_id:
            raise PermissionDenied('У заказа уже есть назначенный эксперт. Заказчик должен выбрать исполнителя вручную.')
        
        if not _is_order_action_allowed(order, user, 'can_bid'):
            raise PermissionDenied('Action is not available for the current order state.')

        # Повторный активный отклик отсекается в create(). Старые завершенные
        # отклики удаляем, затем сохраняем новый через serializer, чтобы DRF
        # гарантированно вернул созданный объект с id в ответе.
        Bid.objects.filter(
            order=order,
            expert=user,
        ).exclude(status=BidStatus.ACTIVE).delete()

        bid = serializer.save(
            order=order,
            expert=user,
            status=BidStatus.ACTIVE,
        )

        try:
            safe_call(
                NotificationService.notify_new_bid,
                order=order,
                bid=bid,
                expert=user,
                is_updated=False,
            )
        except Exception:
            logger.exception("Не удалось создать уведомление о новом отклике", extra={"order_id": order.id, "bid_id": bid.id, "expert_id": user.id})
