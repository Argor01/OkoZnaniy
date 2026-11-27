from rest_framework import serializers
from django.utils.html import strip_tags
from django.conf import settings

from apps.catalog.serializers import SubjectSerializer, WorkTypeSerializer
from .models import Purchase, ReadyWork, ReadyWorkFile

MAX_DESCRIPTION = 200_000


def clean_description(value, content_format):
    """Описание в формате «html» чистим тем же фильтром, что статьи (абзацы, заголовки,
    списки, ссылки), обычный текст — как раньше, без тегов."""
    from html import unescape
    from apps.knowledge.article_content import clean_article_html
    value = value or ''
    if len(value) > MAX_DESCRIPTION:
        raise serializers.ValidationError({'description': 'Описание слишком большое: максимум 200 000 символов с разметкой.'})
    if content_format == 'html':
        body, text = clean_article_html(value)
        if not text.strip():
            raise serializers.ValidationError({'description': 'Добавьте описание работы.'})
        return body
    text = strip_tags(unescape(value)).strip()
    if not text:
        raise serializers.ValidationError({'description': 'Добавьте описание работы.'})
    return text


class AuthorSerializer(serializers.ModelSerializer):
    name = serializers.SerializerMethodField()
    display_username = serializers.CharField(read_only=True)
    rating = serializers.SerializerMethodField()
    avatar = serializers.SerializerMethodField()

    class Meta:
        from django.contrib.auth import get_user_model

        User = get_user_model()
        model = User
        fields = ['id', 'username', 'display_username', 'name', 'rating', 'avatar']

    def get_name(self, obj):
        return obj.display_username

    def get_rating(self, obj):
        return 0

    def get_avatar(self, obj):
        if obj.avatar:
            request = self.context.get('request')
            if request:
                return request.build_absolute_uri(obj.avatar.url)
            return obj.avatar.url
        return None


class ReadyWorkFileSerializer(serializers.ModelSerializer):
    class Meta:
        model = ReadyWorkFile
        fields = ['id', 'name', 'file', 'file_type', 'file_size']


class ReadyWorkSerializer(serializers.ModelSerializer):
    files = serializers.SerializerMethodField()
    subject_name = serializers.CharField(source='subject.name', read_only=True)
    work_type_name = serializers.CharField(source='work_type.name', read_only=True)
    author_name = serializers.CharField(source='author.get_full_name', read_only=True)
    author = AuthorSerializer(read_only=True)
    author_avatar = serializers.SerializerMethodField()
    preview = serializers.SerializerMethodField()
    rating = serializers.SerializerMethodField()
    reviewsCount = serializers.SerializerMethodField()
    purchasesCount = serializers.SerializerMethodField()
    viewsCount = serializers.SerializerMethodField()
    is_favorite = serializers.SerializerMethodField()

    class Meta:
        model = ReadyWork
        fields = [
            'id', 'title', 'description', 'content_format', 'price', 'subject', 'work_type',
            'subject_name', 'work_type_name', 'author',
            'author_name', 'author_avatar', 'preview', 'rating',
            'reviewsCount', 'viewsCount', 'purchasesCount', 'is_favorite',
            'moderation_status', 'is_active', 'created_at', 'updated_at', 'files',
        ]
        read_only_fields = ['author', 'moderation_status', 'created_at', 'updated_at']

    def get_files(self, obj):
        """Прямые ссылки на файлы отдаём только тем, кто имеет на них право.

        Всем остальным — лишь метаданные (имя, тип, размер): витрина остаётся
        информативной, но скачать работу без оплаты нельзя.
        """
        from .models import Purchase

        request = self.context.get('request')
        user = getattr(request, 'user', None)
        files = list(obj.files.all())

        allowed = False
        if user is not None and getattr(user, 'is_authenticated', False):
            if user.is_staff or obj.author_id == user.id:
                allowed = True
            else:
                allowed = Purchase.objects.filter(
                    work=obj,
                    buyer=user,
                    status__in=[
                        Purchase.Status.PAID,
                        Purchase.Status.COMPLETED,
                        Purchase.Status.DISPUTED,
                    ],
                ).exists()

        payload = []
        for f in files:
            item = {
                'id': f.id,
                'name': f.name,
                'file_type': f.file_type,
                'file_size': f.file_size,
            }
            # Прямые ссылки на /media/ не отдаём вообще: скачивание идёт только
            # через эндпоинт с проверкой прав.
            if allowed:
                path = f'/api/shop/works/{obj.pk}/files/{f.id}/download/'
                item['download_url'] = request.build_absolute_uri(path) if request else path
            payload.append(item)
        return payload

    def get_is_favorite(self, obj):
        request = self.context.get('request')
        if request and request.user.is_authenticated:
            if hasattr(obj, 'is_favorite'):
                return obj.is_favorite
            return obj.favorited_by.filter(user=request.user).exists()
        return False

    def get_author_avatar(self, obj):
        if obj.author.avatar:
            request = self.context.get('request')
            if request:
                return request.build_absolute_uri(obj.author.avatar.url)
            return obj.author.avatar.url
        return None

    def get_preview(self, obj):
        if obj.preview:
            request = self.context.get('request')
            if request:
                return request.build_absolute_uri(obj.preview.url)
            return obj.preview.url
        return None

    def get_rating(self, obj):
        return float(getattr(obj, 'rating_avg', None) or 0)

    def get_reviewsCount(self, obj):
        return int(getattr(obj, 'rating_count', None) or 0)

    def get_purchasesCount(self, obj):
        return int(getattr(obj, 'purchase_count', None) or 0)

    def get_viewsCount(self, obj):
        return int(getattr(obj, 'views_count', None) or 0)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if instance.content_format != 'html':
            data['description'] = strip_tags(data.get('description') or '')
        return data

    def create(self, validated_data):
        validated_data['author'] = self.context['request'].user
        return super().create(validated_data)


class CreateReadyWorkSerializer(serializers.ModelSerializer):
    preview = serializers.ImageField(required=False)
    work_files = serializers.ListField(
        child=serializers.FileField(),
        required=False,
        write_only=True,
    )

    class Meta:
        model = ReadyWork
        fields = [
            'title', 'description', 'content_format', 'price', 'subject', 'work_type',
            'preview', 'work_files',
        ]

    def validate(self, attrs):
        attrs['description'] = clean_description(attrs.get('description'), attrs.get('content_format', 'plain'))
        return attrs

    def create(self, validated_data):
        work_files = validated_data.pop('work_files', [])
        validated_data['author'] = self.context['request'].user
        moderation_enabled = getattr(settings, 'READY_WORK_MODERATION_ENABLED', False)
        validated_data['moderation_status'] = (
            ReadyWork.ModerationStatus.PENDING
            if moderation_enabled
            else ReadyWork.ModerationStatus.APPROVED
        )
        validated_data['is_active'] = not moderation_enabled

        work = ReadyWork.objects.create(**validated_data)

        for file in work_files:
            ReadyWorkFile.objects.create(
                work=work,
                name=file.name,
                file=file,
                file_type=file.content_type or '',
                file_size=file.size,
            )

        return work



class UpdateReadyWorkSerializer(serializers.ModelSerializer):
    """Editable content only; ownership, moderation and sales are not writable."""
    preview = serializers.ImageField(required=False, allow_null=True)
    work_files = serializers.ListField(
        child=serializers.FileField(), required=False, write_only=True,
    )
    remove_file_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, write_only=True,
    )
    remove_preview = serializers.BooleanField(required=False, write_only=True)
    expected_updated_at = serializers.DateTimeField(required=False, write_only=True)

    class Meta:
        model = ReadyWork
        fields = [
            'title', 'description', 'content_format', 'price', 'subject', 'work_type', 'preview',
            'work_files', 'remove_file_ids', 'remove_preview', 'expected_updated_at',
        ]

    def validate_price(self, value):
        if value <= 0:
            raise serializers.ValidationError('Цена должна быть больше нуля.')
        return value

    def _clean_description_attrs(self, attrs):
        if 'description' in attrs:
            fmt = attrs.get('content_format', getattr(self.instance, 'content_format', 'plain'))
            attrs['description'] = clean_description(attrs['description'], fmt)
        else:
            # Формат меняется только вместе с текстом, иначе старый текст прочитается неверно.
            attrs.pop('content_format', None)
        return attrs

    def validate_preview(self, value):
        if value and value.size > 5 * 1024 * 1024:
            raise serializers.ValidationError('Максимальный размер обложки: 5 МБ.')
        return value

    def validate(self, attrs):
        expected = attrs.pop('expected_updated_at', None)
        if expected is not None and expected != self.instance.updated_at:
            raise serializers.ValidationError(
                'Работа уже изменена в другой вкладке. Обновите страницу перед сохранением.'
            )
        removed = set(attrs.get('remove_file_ids', []))
        existing = set(self.instance.files.values_list('id', flat=True))
        if not removed.issubset(existing):
            raise serializers.ValidationError({'remove_file_ids': 'Файл не принадлежит этой работе.'})
        uploads = attrs.get('work_files', [])
        count = len(existing - removed) + len(uploads)
        if not count:
            raise serializers.ValidationError({'work_files': 'Оставьте хотя бы один файл работы.'})
        maximum = getattr(settings, 'MAX_READY_WORK_FILES', 5)
        if count > maximum:
            raise serializers.ValidationError({'work_files': f'Максимум файлов на работу: {maximum}.'})
        allowed = getattr(settings, 'ALLOWED_EXTENSIONS', [])
        max_size = getattr(settings, 'MAX_UPLOAD_SIZE', 50 * 1024 * 1024)
        for upload in uploads:
            extension = upload.name.rsplit('.', 1)[-1].lower() if '.' in upload.name else ''
            if allowed and extension not in allowed:
                raise serializers.ValidationError({'work_files': 'Неподдерживаемый формат файла.'})
            if upload.size > max_size:
                raise serializers.ValidationError({'work_files': 'Максимальный размер файла: 50 МБ.'})
            if len(upload.name) > 255:
                raise serializers.ValidationError({'work_files': 'Имя файла слишком длинное.'})
        if attrs.get('remove_preview') and attrs.get('preview'):
            raise serializers.ValidationError({'preview': 'Выберите замену или удаление обложки.'})
        return self._clean_description_attrs(attrs)

    def update(self, instance, validated_data):
        uploads = validated_data.pop('work_files', [])
        removed = validated_data.pop('remove_file_ids', [])
        if validated_data.pop('remove_preview', False):
            validated_data['preview'] = None
        if not self.context['request'].user.is_staff:
            moderated = getattr(settings, 'READY_WORK_MODERATION_ENABLED', False)
            validated_data['moderation_status'] = (
                ReadyWork.ModerationStatus.PENDING if moderated else ReadyWork.ModerationStatus.APPROVED
            )
            validated_data['is_active'] = not moderated
        instance = super().update(instance, validated_data)
        # Remove associations, never stored bytes: past purchases reference the
        # originally delivered file and must remain downloadable.
        instance.files.filter(id__in=removed).delete()
        for upload in uploads:
            ReadyWorkFile.objects.create(
                work=instance, name=upload.name, file=upload,
                file_type=upload.content_type or '', file_size=upload.size,
            )
        instance._prefetched_objects_cache = {}
        return instance


class PurchaseSerializer(serializers.ModelSerializer):
    work_title = serializers.CharField(source='work.title', read_only=True)
    work_detail = ReadyWorkSerializer(source='work', read_only=True)
    delivered_file_available = serializers.SerializerMethodField()
    seconds_until_hold_end = serializers.SerializerMethodField()

    class Meta:
        model = Purchase
        fields = [
            'id',
            'work',
            'status',
            'work_title',
            'work_detail',
            'price_paid',
            'rating',
            'rated_at',
            'delivered_file_available',
            'delivered_file_name',
            'delivered_file_type',
            'delivered_file_size',
            'paid_at',
            'hold_until',
            'seconds_until_hold_end',
            'created_at',
        ]
        read_only_fields = ['buyer', 'created_at']

    def get_delivered_file_available(self, obj):
        return bool(obj.delivered_file)

    def get_seconds_until_hold_end(self, obj):
        from django.utils import timezone
        if obj.hold_until is None:
            return None
        if obj.status != Purchase.Status.PAID:
            return 0
        delta = obj.hold_until - timezone.now()
        return max(0, int(delta.total_seconds()))
