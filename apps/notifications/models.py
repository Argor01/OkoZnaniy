from django.db import models
from django.conf import settings
from django.utils import timezone


class NotificationType(models.TextChoices):
    NEW_ORDER = 'new_order', 'Новый заказ'
    NEW_BID = 'new_bid', 'Новый отклик'
    ORDER_TAKEN = 'order_taken', 'Заказ принят'
    ORDER_ASSIGNED = 'order_assigned', 'Заказ назначен'
    FILE_UPLOADED = 'file_uploaded', 'Загружен файл'
    NEW_COMMENT = 'new_comment', 'Новый комментарий'
    ORDER_UPDATED = 'order_updated', 'Заказ изменён'
    STATUS_CHANGED = 'status_changed', 'Изменен статус'
    DEADLINE_SOON = 'deadline_soon', 'Скоро дедлайн'
    DOCUMENT_VERIFIED = 'document_verified', 'Документ проверен'
    SPECIALIZATION_VERIFIED = 'specialization_verified', 'Специализация подтверждена'
    REVIEW_RECEIVED = 'review_received', 'Получен отзыв'
    NEW_RATING = 'new_rating', 'Новый рейтинг'
    RATING_MILESTONE = 'rating_milestone', 'Достижение рейтинга'
    PAYMENT_RECEIVED = 'payment_received', 'Получена оплата'
    ORDER_COMPLETED = 'order_completed', 'Заказ завершен'
    NEW_CONTACT = 'new_contact', 'Новое обращение'
    APPLICATION_SUBMITTED = 'application_submitted', 'Анкета подана'
    APPLICATION_APPROVED = 'application_approved', 'Анкета одобрена'
    APPLICATION_REJECTED = 'application_rejected', 'Анкета отклонена'
    EXPERT_VIOLATION = 'expert_violation', 'Нарушение правил экспертом'
    NEW_ANSWER = 'new_answer', 'Новый ответ на вопрос'
    COMPLAINT_FILED = 'complaint_filed', 'На вас подана претензия'
    REVIEW_REQUEST = 'review_request', 'Оставьте отзыв о работе'
    REVIEW_REPLY = 'review_reply', 'Ответ на ваш отзыв'
    REVIEW_APPEAL = 'review_appeal', 'Обжалование отзыва'
    ORDER_EXPIRED = 'order_expired', 'Срок заказа истёк'
    NEW_MESSAGE = 'new_message', 'Новое сообщение'


class Notification(models.Model):
    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='notifications',
        verbose_name="Получатель"
    )
    type = models.CharField(
        max_length=30,  # Увеличиваем длину для новых типов
        choices=NotificationType.choices,
        verbose_name="Тип уведомления"
    )
    title = models.CharField(
        max_length=255,
        verbose_name="Заголовок"
    )
    message = models.TextField(
        verbose_name="Сообщение"
    )
    data = models.JSONField(
        default=dict,
        blank=True,
        verbose_name="Дополнительные данные"
    )
    related_object_id = models.IntegerField(
        null=True,
        blank=True,
        verbose_name="ID связанного объекта"
    )
    related_object_type = models.CharField(
        max_length=50,
        null=True,
        blank=True,
        verbose_name="Тип связанного объекта"
    )
    is_read = models.BooleanField(
        default=False,
        verbose_name="Прочитано"
    )
    created_at = models.DateTimeField(
        default=timezone.now,
        verbose_name="Создано"
    )
    expires_at = models.DateTimeField(
        null=True,
        blank=True,
        verbose_name="Истекает"
    )

    class Meta:
        verbose_name = "Уведомление"
        verbose_name_plural = "Уведомления"
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['recipient', '-created_at']),
            models.Index(fields=['type', 'is_read']),
            models.Index(fields=['expires_at']),
            models.Index(fields=['is_read', 'created_at']),
            models.Index(fields=['related_object_type', 'related_object_id']),
        ]

    def __str__(self):
        return f"{self.title} ({self.get_type_display()})"

    def mark_as_read(self):
        self.is_read = True
        self.save(update_fields=['is_read'])

    @property
    def is_expired(self):
        if self.expires_at:
            return timezone.now() > self.expires_at
        return False 


class ExternalDelivery(models.Model):
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    event_key = models.CharField(max_length=160, unique=True)
    channel = models.CharField(max_length=32)
    title = models.CharField(max_length=255)
    body = models.TextField()
    path = models.CharField(max_length=255, default='/notifications')
    state = models.CharField(max_length=20, default='pending', db_index=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.CharField(max_length=120, blank=True)
    next_attempt = models.DateTimeField(default=timezone.now, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class LandingInquiry(models.Model):
    kind = models.CharField(max_length=20, choices=[('vacancy', 'Вакансия'), ('agency', 'Агентство')])
    vacancy = models.CharField(max_length=100, blank=True)
    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    message = models.TextField(blank=True)
    consent = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    emailed_at = models.DateTimeField(null=True, blank=True)
    processed = models.BooleanField(default=False)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'Заявка с сайта'
        verbose_name_plural = 'Заявки с сайта'

    def __str__(self):
        return f'{self.get_kind_display()} #{self.pk}: {self.name}'
