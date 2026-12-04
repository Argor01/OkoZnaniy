from rest_framework import serializers
from .models import Order, Transaction, TransactionType, Dispute, OrderFile, OrderComment, Bid
from .services import OrderActionService
from apps.catalog.models import Subject, Topic, WorkType, Complexity
from apps.catalog.serializers import SubjectSerializer, TopicSerializer, WorkTypeSerializer, ComplexitySerializer
from apps.catalog.services import PricingService
from apps.users.serializers import PublicUserProfileSerializer
from django.utils import timezone
from rest_framework.reverse import reverse
from decimal import Decimal

from apps.knowledge.article_content import clean_article_html

MAX_ORDER_BUDGET = 99_999_999.99
MAX_ORDER_DESCRIPTION = 200_000


def clean_order_description(value, content_format='plain'):
    """Описание заказа: HTML очищается тем же фильтром, что статьи и готовые работы.

    Обычный текст остаётся нетронутым — в нём сохраняются переводы строк,
    которые фронтенд отображает как абзацы.
    """
    value = value or ''
    if len(value) > MAX_ORDER_DESCRIPTION:
        raise serializers.ValidationError(
            {'description': 'Описание слишком большое: максимум 200 000 символов с разметкой.'}
        )
    if content_format == 'html':
        body, text = clean_article_html(value)
        if not text.strip():
            raise serializers.ValidationError({'description': 'Добавьте описание заказа.'})
        return body
    return value


class OrderFileSerializer(serializers.ModelSerializer):
    uploaded_by = PublicUserProfileSerializer(read_only=True)
    file_type_display = serializers.CharField(source='get_file_type_display', read_only=True)
    file_url = serializers.SerializerMethodField()
    view_url = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()
    filename = serializers.SerializerMethodField()
    file_size = serializers.SerializerMethodField()

    def get_filename(self, obj):
        return obj.filename() if obj.file else ''

    class Meta:
        model = OrderFile
        fields = [
            'id', 'file', 'file_type', 'file_type_display', 'uploaded_by',
            'created_at', 'expert_viewed_at', 'client_downloaded_at', 'description', 'file_url', 'view_url', 'download_url', 'filename', 'file_size'
        ]
        read_only_fields = ['uploaded_by', 'created_at', 'expert_viewed_at', 'client_downloaded_at']

    def get_file_url(self, obj):
        if obj.file:
            request = self.context.get('request')
            if request:
                return request.build_absolute_uri(obj.file.url)
        return None

    def get_view_url(self, obj):
        request = self.context.get('request')
        if not request:
            return None
        return reverse(
            'order-files-view',
            kwargs={'order_pk': obj.order_id, 'pk': obj.pk},
            request=request,
        )

    def get_download_url(self, obj):
        request = self.context.get('request')
        if not request:
            return None
        return reverse(
            'order-files-download',
            kwargs={'order_pk': obj.order_id, 'pk': obj.pk},
            request=request,
        )

    def get_file_size(self, obj):
        if not obj.file:
            return "0 B"
        try:
            size = obj.file.size
        except (FileNotFoundError, OSError):
            return "0 B"
        for unit in ['B', 'KB', 'MB', 'GB']:
            if size < 1024:
                return f"{size:.1f} {unit}"
            size /= 1024
        return f"{size:.1f} TB"

class OrderCommentSerializer(serializers.ModelSerializer):
    author = PublicUserProfileSerializer(read_only=True)

    class Meta:
        model = OrderComment
        fields = ['id', 'text', 'author', 'created_at']
        read_only_fields = ['author']

class BidSerializer(serializers.ModelSerializer):
    expert = PublicUserProfileSerializer(read_only=True)
    expert_rating = serializers.SerializerMethodField()
    # Ставка эксперта является его собственным предложением и не ограничивается
    # бюджетом клиента. Ограничиваем только форматом поля и общим максимумом.
    amount = serializers.DecimalField(
        max_digits=10,
        decimal_places=2,
        min_value=Decimal('0'),
        max_value=Decimal(str(MAX_ORDER_BUDGET)),
    )

    client_amount = serializers.SerializerMethodField()

    class Meta:
        model = Bid
        fields = ['id', 'order', 'expert', 'amount', 'client_amount', 'prepayment_percent', 'comment', 'created_at', 'status', 'expert_rating']
        read_only_fields = ['id', 'expert', 'created_at', 'order', 'status', 'expert_rating', 'client_amount']

    def get_client_amount(self, obj):
        """Итоговая сумма для клиента: ставка автора + сервисный сбор.

        Клиенту показываем одно число, без расшифровки комиссии — ровно
        столько резервируется и списывается при оплате заказа.
        """
        from apps.wallet.policy import order_quote

        quote = order_quote(obj.amount, client=obj.order.client)
        return str(quote['base_amount'] + quote['service_fee'])

    def get_expert_rating(self, obj):
        try:
            return obj.expert.statistics.average_rating
        except Exception:
            return 0

class OrderPriceBreakdownSerializer(serializers.Serializer):
    base_price = serializers.DecimalField(max_digits=10, decimal_places=2)
    complexity_adjustment = serializers.DecimalField(max_digits=10, decimal_places=2)
    urgency_adjustment = serializers.DecimalField(max_digits=10, decimal_places=2)
    requirements_adjustment = serializers.DecimalField(max_digits=10, decimal_places=2)
    final_price = serializers.DecimalField(max_digits=10, decimal_places=2)

class AvailableOrderSerializer(serializers.ModelSerializer):
    subject = SubjectSerializer(read_only=True)
    work_type = WorkTypeSerializer(read_only=True)
    topic = TopicSerializer(read_only=True)
    complexity = ComplexitySerializer(read_only=True)
    client = PublicUserProfileSerializer(read_only=True)
    files = OrderFileSerializer(many=True, read_only=True)
    responses_count = serializers.IntegerField(read_only=True)
    user_has_bid = serializers.SerializerMethodField()
    available_actions = serializers.SerializerMethodField()

    class Meta:
        model = Order
        fields = [
            'id', 'title', 'description', 'content_format', 'budget', 'price_type', 'deadline', 'status', 'created_at',
            'subject', 'topic', 'work_type', 'complexity', 'custom_subject', 'custom_work_type',
            'additional_requirements', 'client', 'files', 'responses_count', 'user_has_bid',
            'available_actions'
        ]

    def get_user_has_bid(self, obj):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if not user or getattr(user, 'role', None) != 'expert':
            return False
        try:
            if hasattr(obj, '_prefetched_objects_cache') and 'bids' in obj._prefetched_objects_cache:
                return any(getattr(bid, 'expert_id', None) == user.id for bid in obj.bids.all())
        except Exception:
            pass
        return Bid.objects.filter(order=obj, expert=user).exists()

    def get_available_actions(self, obj):
        request = self.context.get('request')
        user = getattr(request, 'user', None) if request else None
        return OrderActionService.for_user(obj, user)

class OrderSerializer(serializers.ModelSerializer):
    on_behalf_of = serializers.IntegerField(write_only=True, required=False, min_value=1)
    agreed_quote = serializers.SerializerMethodField()

    def get_agreed_quote(self, obj):
        from apps.wallet.policy import order_quote, order_payment_amount
        if obj.budget is None and obj.final_price is None:
            return None
        quote = order_quote(order_payment_amount(obj), client=obj.client)
        return {'author_amount': str(quote['base_amount']), 'service_fee': str(quote['service_fee']),
                'client_amount': str(quote['base_amount'] + quote['service_fee']),
                'bank_fee': str(quote['acquiring_fee'])}

    def validate_on_behalf_of(self, value):
        request = self.context.get('request')
        if not request or getattr(request.user, 'role', None) not in ('admin', 'director', 'partner', 'manager'):
            raise serializers.ValidationError('Недостаточно прав для размещения от имени клиента.')
        if self.instance is not None:
            raise serializers.ValidationError('Нельзя менять владельца существующего заказа.')
        from apps.users.models import User
        targets = User.objects.filter(pk=value, role__in=('client', 'expert'), is_active=True)
        if request.user.role == 'partner':
            targets = targets.filter(partner_id=request.user.pk, is_banned_for_contacts=False)
        if request.user.role == 'manager':
            from apps.users.agency_registration import eligible_agencies
            if not eligible_agencies(request.user, value).exists():
                raise serializers.ValidationError('Выберите своё принятое и зарегистрированное агентство.')
        if not targets.exists():
            raise serializers.ValidationError('Выберите доступного клиента или эксперта из своего списка.' if request.user.role == 'partner'
                                              else 'Выберите активный аккаунт клиента или эксперта.')
        return value

    current_delivery_file_ids = serializers.SerializerMethodField()

    def get_current_delivery_file_ids(self, obj):
        from .services import current_delivery_files
        return [f.pk for f in current_delivery_files(obj)]

    client = PublicUserProfileSerializer(read_only=True)
    expert = PublicUserProfileSerializer(read_only=True)
    subject = SubjectSerializer(read_only=True)
    topic = TopicSerializer(read_only=True)
    work_type = WorkTypeSerializer(read_only=True)
    complexity = ComplexitySerializer(read_only=True)
    files = OrderFileSerializer(many=True, read_only=True)
    comments = OrderCommentSerializer(many=True, read_only=True)
    bids = BidSerializer(many=True, read_only=True)
    price_breakdown = OrderPriceBreakdownSerializer(read_only=True)
    rating = serializers.SerializerMethodField()
    user_has_bid = serializers.SerializerMethodField()
    is_overdue = serializers.SerializerMethodField()
    payment_status = serializers.SerializerMethodField()
    available_actions = serializers.SerializerMethodField()
    remaining_payment = serializers.SerializerMethodField()
    paid_amount = serializers.SerializerMethodField()
    expert_reserved = serializers.SerializerMethodField()
    expert_payout_after = serializers.SerializerMethodField()
    client_review = serializers.SerializerMethodField(read_only=True)
    
    # Явно указываем budget как FloatField для корректной сериализации
    budget = serializers.FloatField(required=False, allow_null=True)
    price_type = serializers.ChoiceField(choices=Order.PRICE_TYPE_CHOICES, required=False, default='fixed')

    # Поля для создания/обновления заказа
    subject_id = serializers.PrimaryKeyRelatedField(
        source='subject', write_only=True, queryset=Subject.objects.all(), required=False, allow_null=True
    )
    topic_id = serializers.PrimaryKeyRelatedField(
        source='topic', write_only=True, queryset=Topic.objects.all(), required=False, allow_null=True
    )
    custom_topic = serializers.CharField(write_only=True, required=False, allow_blank=True)
    custom_subject = serializers.CharField(required=False, allow_blank=True)
    work_type_id = serializers.PrimaryKeyRelatedField(
        source='work_type', write_only=True, queryset=WorkType.objects.all(), required=False, allow_null=True
    )
    custom_work_type = serializers.CharField(required=False, allow_blank=True)
    complexity_id = serializers.PrimaryKeyRelatedField(
        source='complexity', write_only=True, queryset=Complexity.objects.all(), required=False, allow_null=True
    )
    additional_requirements = serializers.JSONField(required=False)

    class Meta:
        model = Order
        fields = [
            'id', 'client', 'expert', 'subject', 'topic', 'work_type', 
            'complexity', 'title', 'description', 'content_format', 'deadline', 'budget', 'price_type',
            'status', 'created_at', 'updated_at', 'files', 'comments', 'bids',
            'subject_id', 'topic_id', 'work_type_id', 'complexity_id',
            'custom_topic', 'custom_subject', 'custom_work_type', 
            'additional_requirements', 'price_breakdown', 'rating',
            'user_has_bid', 'is_overdue', 'is_frozen', 'frozen_reason', 'frozen_at',
            'client_note', 'payment_status', 'remaining_payment', 'paid_amount', 'expert_reserved',
            'expert_payout_after',
            'available_actions', 'client_review', 'current_delivery_file_ids', 'on_behalf_of', 'agreed_quote',
        ]
        read_only_fields = [
            'client', 'expert', 'status', 'created_at',
            'updated_at', 'client_review'
        ]

    def validate(self, data):
        # Логируем входящие данные для отладки
        import logging
        logger = logging.getLogger(__name__)
        logger.info(f"[OrderSerializer] Validating data: {data}")
        logger.info(f"[OrderSerializer] subject type: {type(data.get('subject'))}, value: {data.get('subject')}")
        logger.info(f"[OrderSerializer] work_type type: {type(data.get('work_type'))}, value: {data.get('work_type')}")

        # Форматирование описания сохраняем в виде HTML (абзацы, списки, жирный/курсив).
        # Формат меняется только вместе с текстом, чтобы старые заказы не были
        # внезапно переинтерпретированы как HTML.
        if 'description' in data:
            fmt = data.get('content_format') or (
                getattr(self.instance, 'content_format', 'plain') if self.instance else 'plain'
            )
            if fmt not in ('plain', 'html'):
                raise serializers.ValidationError({'content_format': 'Неизвестный формат описания.'})
            data['description'] = clean_order_description(data['description'], fmt)
            data['content_format'] = fmt
        else:
            data.pop('content_format', None)

        # Проверяем, что указан либо предмет из списка, либо произвольный предмет
        if not data.get('subject', getattr(self.instance, 'subject', None)) and not data.get('custom_subject', getattr(self.instance, 'custom_subject', '')):
            raise serializers.ValidationError({
                'subject_id': 'Укажите предмет из списка или введите произвольный предмет'
            })
        
        # Проверяем, что указан либо тип работы из списка, либо произвольный тип
        if not data.get('work_type', getattr(self.instance, 'work_type', None)) and not data.get('custom_work_type', getattr(self.instance, 'custom_work_type', '')):
            raise serializers.ValidationError({
                'work_type_id': 'Укажите тип работы из списка или введите произвольный тип'
            })
        
        # Проверяем, что указана либо тема из списка, либо произвольная тема
        # if not data.get('topic') and not data.get('custom_topic'):
        #     raise serializers.ValidationError({
        #         'topic': 'Укажите тему из списка или введите произвольную тему'
        #     })

        
        # Проверяем, что тема принадлежит выбранному предмету (если выбрана из списка)
        if data.get('topic') and data.get('subject'):
            if data['topic'].subject != data['subject']:
                raise serializers.ValidationError({
                    'topic': 'Выбранная тема не принадлежит указанному предмету'
                })
        
        # Проверяем дедлайн
        if data.get('deadline'):
            if data['deadline'] <= timezone.now() and data['deadline'] != getattr(self.instance, 'deadline', None):
                raise serializers.ValidationError({
                    'deadline': 'Дедлайн не может быть в прошлом'
                })
        
        # Проверяем цену
        budget = data.get('budget', getattr(self.instance, 'budget', None))
        price_type = data.get('price_type', getattr(self.instance, 'price_type', 'fixed'))
        if budget == '':
            budget = None
            if 'budget' in data:
                data['budget'] = None
        if price_type == 'fixed' and budget is None:
            raise serializers.ValidationError({
                'budget': 'Укажите стоимость заказа'
            })
        if budget is not None:
            if budget <= 0:
                raise serializers.ValidationError({
                    'budget': 'Цена должна быть больше 0'
                })
            if budget > MAX_ORDER_BUDGET:
                raise serializers.ValidationError({
                    'budget': f'Цена не может превышать {MAX_ORDER_BUDGET:,.2f}'.replace(',', ' ')
                })
        
        return data

    def get_user_has_bid(self, obj):
        request = self.context.get('request')
        user = getattr(request, 'user', None) if request else None
        if not user or not getattr(user, 'is_authenticated', False):
            return False
        if getattr(user, 'role', None) != 'expert':
            return False
        try:
            bids_rel = getattr(obj, 'bids', None)
            if bids_rel is not None and hasattr(bids_rel, 'all'):
                return any(getattr(b, 'expert_id', None) == user.id for b in bids_rel.all())
            return Bid.objects.filter(order=obj, expert=user).exists()
        except Exception:
            return False

    def get_is_overdue(self, obj):
        try:
            if getattr(obj, 'is_frozen', False):
                return False
            if obj.status not in ['in_progress', 'revision']:
                return False
            if not obj.deadline:
                return False
            return obj.deadline <= timezone.now()
        except Exception:
            return False

    def get_expert_reserved(self, obj):
        """Сколько по заказу уже зарезервировано за автором.

        Деньги переведены ему и заморожены: тратить нельзя, но они его.
        Размораживаются при приёмке работы.
        """
        try:
            from apps.wallet.models import Settlement

            settlement = Settlement.objects.filter(order=obj, is_released=False).first()
            return str(settlement.funded_base) if settlement else '0.00'
        except Exception:  # noqa: BLE001
            return '0.00'

    def get_expert_payout_after(self, obj):
        """Когда деньги автора выйдут из выдержки. None — уже выплачены."""
        try:
            from apps.wallet.models import Settlement

            settlement = Settlement.objects.filter(order=obj, is_released=False).first()
            return settlement.release_after if settlement else None
        except Exception:  # noqa: BLE001
            return None

    def get_paid_amount(self, obj):
        from apps.wallet.policy import order_paid_amount
        return str(order_paid_amount(obj))

    def get_remaining_payment(self, obj):
        """Сколько заказчику осталось довнести, чтобы принять работу."""
        try:
            from apps.wallet.policy import order_remaining_payment
            return str(order_remaining_payment(obj))
        except Exception:  # noqa: BLE001
            return '0.00'

    def get_payment_status(self, obj):
        """Expose whether the order has already been funded."""
        if obj.transactions.filter(
            type__in=[TransactionType.RELEASE, TransactionType.PURCHASE],
        ).exists():
            return 'paid'
        return 'pending'

    def get_client_review(self, obj):
        try:
            review = obj.client_review
            return {'id': review.id, 'rating': review.rating, 'comment': review.comment, 'created_at': review.created_at}
        except Exception:
            return None

    def get_available_actions(self, obj):
        request = self.context.get('request')
        user = getattr(request, 'user', None) if request else None
        return OrderActionService.for_user(obj, user)

    def create(self, validated_data):
        request = self.context.get('request')
        if request and hasattr(request, 'user'):
            validated_data.setdefault('client', request.user)
        additional_requirements = validated_data.pop('additional_requirements', None)
        custom_subject = validated_data.pop('custom_subject', None)
        custom_work_type = validated_data.pop('custom_work_type', None)
        
        # Если указан произвольный предмет, создаем или находим его
        if custom_subject and not validated_data.get('subject'):
            subject, _ = Subject.objects.get_or_create(
                name=custom_subject,
                defaults={'slug': custom_subject.lower().replace(' ', '-')}
            )
            validated_data['subject'] = subject
        
        # Если указан произвольный тип работы, создаем или находим его
        if custom_work_type and not validated_data.get('work_type'):
            work_type, _ = WorkType.objects.get_or_create(
                name=custom_work_type,
                defaults={
                    'slug': custom_work_type.lower().replace(' ', '-'),
                    'base_price': 1000,  # Базовая цена по умолчанию
                    'estimated_time': 7  # 7 дней по умолчанию
                }
            )
            validated_data['work_type'] = work_type
        
        # Проверяем дедлайн еще раз перед расчетом цены
        deadline = validated_data.get('deadline')
        if deadline and deadline <= timezone.now():
            raise serializers.ValidationError({
                'deadline': 'Дедлайн не может быть в прошлом'
            })
        
        # Проверяем, что цена больше 0 (если указана)
        budget = validated_data.get('budget')
        if budget is not None and budget <= 0:
            raise serializers.ValidationError({
                'budget': 'Цена должна быть больше 0'
            })
        if budget is not None and budget > MAX_ORDER_BUDGET:
            raise serializers.ValidationError({
                'budget': f'Цена не может превышать {MAX_ORDER_BUDGET:,.2f}'.replace(',', ' ')
            })
        
                                        
        # Создаем заказ
        order = super().create(validated_data)
        
        return order

    def to_representation(self, instance):
        data = super().to_representation(instance)
        
        # Добавляем информацию о споре, если он существует
        if hasattr(instance, 'dispute') and instance.dispute:
            data['dispute'] = {
                'id': instance.dispute.id,
                'resolved': instance.dispute.resolved
            }
        else:
            data['dispute'] = None
        
        # Показываем произвольную тему, если она есть
        if instance.custom_topic:
            data['topic'] = {
                'id': None,
                'name': instance.custom_topic,
                'slug': '',
                'description': 'Произвольная тема',
                'subject': instance.subject.id if instance.subject else None,
                'subject_name': instance.subject.name if instance.subject else '',
                'is_active': True,
                'complexity_level': 1,
                'keywords': '',
                'orders_count': 0,
                'completed_orders_count': 0
            }
        
        # Добавляем разбивку цены (упрощенная версия без сложности)
        if instance.work_type and instance.deadline:
            try:
                base_price = float(instance.work_type.base_price or 0)
                estimated_time = getattr(instance.work_type, 'estimated_time', None)
                if estimated_time and estimated_time > 0:
                    urgency_multiplier = float(PricingService._calculate_urgency_multiplier(
                        estimated_time,
                        instance.deadline
                    ))
                else:
                    urgency_multiplier = 1.0
                final_price = base_price * urgency_multiplier
                
                data['price_breakdown'] = {
                    'base_price': base_price,
                    'complexity_adjustment': 0.0,
                    'urgency_adjustment': final_price - base_price,
                    'requirements_adjustment': 0.0,
                    'discount_amount': 0.0,
                    'final_price': final_price
                }
            except Exception:
                # Если расчет цены не удался — показываем базовую цену
                try:
                    base_price = float(instance.work_type.base_price or 0)
                except Exception:
                    base_price = 0.0
                data['price_breakdown'] = {
                    'base_price': base_price,
                    'complexity_adjustment': 0.0,
                    'urgency_adjustment': 0.0,
                    'requirements_adjustment': 0.0,
                    'discount_amount': 0.0,
                    'final_price': base_price
                }
        
        return data

    def get_rating(self, obj):
        """Получаем рейтинг заказа с полной информацией"""
        try:
            if hasattr(obj, 'expert_rating') and obj.expert_rating:
                return {
                    'id': obj.expert_rating.id,
                    'rating': obj.expert_rating.rating,
                    'comment': obj.expert_rating.comment,
                    'created_at': obj.expert_rating.created_at
                }
        except Exception:
            pass
        return None

class TransactionSerializer(serializers.ModelSerializer):
    user = PublicUserProfileSerializer(read_only=True)
    type_display = serializers.CharField(source='get_type_display', read_only=True)
    
    class Meta:
        model = Transaction
        fields = ['id', 'user', 'order', 'amount', 'type', 'type_display', 'timestamp']
        read_only_fields = ['timestamp']

class DisputeSerializer(serializers.ModelSerializer):
    arbitrator = PublicUserProfileSerializer(read_only=True)
    order = serializers.SerializerMethodField()
    
    class Meta:
        model = Dispute
        fields = ['id', 'order', 'reason', 'resolved', 'result', 'arbitrator', 'created_at']
        read_only_fields = ['created_at', 'resolved', 'result', 'arbitrator']
    
    def get_order(self, obj):
        return {
            'id': obj.order.id,
            'title': obj.order.title or 'Без названия',
            'client': {
                'id': obj.order.client.id,
                'username': obj.order.client.username
            },
            'expert': {
                'id': obj.order.expert.id,
                'username': obj.order.expert.username
            } if obj.order.expert else None
        }
