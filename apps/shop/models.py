from django.conf import settings
from django.db import models

from apps.catalog.models import Subject, WorkType


class ReadyWork(models.Model):
    class ModerationStatus(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    title = models.CharField("Название", max_length=200)
    description = models.TextField("Описание")
    # Как у статей: «html» хранит очищенную разметку редактора, «plain» — старые
    # описания обычным текстом, их фронт показывает с исходными абзацами.
    content_format = models.CharField(
        "Формат описания", max_length=10,
        choices=[("plain", "Обычный текст"), ("html", "Форматированный текст")],
        default="plain", db_default="plain",
    )
    price = models.DecimalField("Цена", max_digits=10, decimal_places=2)
    subject = models.ForeignKey(
        Subject,
        on_delete=models.CASCADE,
        verbose_name="Предмет",
    )
    work_type = models.ForeignKey(
        WorkType,
        on_delete=models.CASCADE,
        verbose_name="Тип работы",
    )
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        verbose_name="Автор",
        related_name="ready_works",
    )
    preview = models.ImageField(
        "Превью работы",
        upload_to="ready_works/previews/",
        blank=True,
        null=True,
    )
    moderation_status = models.CharField(
        max_length=20,
        choices=ModerationStatus.choices,
        default=ModerationStatus.PENDING,
        db_index=True,
    )
    is_active = models.BooleanField("Активна", default=False)
    created_at = models.DateTimeField("Создано", auto_now_add=True)
    updated_at = models.DateTimeField("Обновлено", auto_now=True)

    class Meta:
        verbose_name = "Готовая работа"
        verbose_name_plural = "Готовые работы"
        ordering = ["-created_at"]

    def __str__(self):
        return self.title


class ReadyWorkFile(models.Model):
    work = models.ForeignKey(
        ReadyWork,
        on_delete=models.CASCADE,
        related_name="files",
        verbose_name="Работа",
    )
    name = models.CharField("Название файла", max_length=255)
    file = models.FileField("Файл", upload_to="ready_works/")
    file_type = models.CharField("Тип файла", max_length=255, blank=True)
    file_size = models.PositiveIntegerField("Размер файла", default=0)
    created_at = models.DateTimeField("Создано", auto_now_add=True)

    class Meta:
        verbose_name = "Файл готовой работы"
        verbose_name_plural = "Файлы готовых работ"

    def __str__(self):
        return f"{self.work.title} - {self.name}"


class Purchase(models.Model):
    class Status(models.TextChoices):
        PAID = "paid", "Оплачена"
        COMPLETED = "completed", "Завершена"
        REFUNDED = "refunded", "Возврат"
        DISPUTED = "disputed", "Спор"

    work = models.ForeignKey(
        ReadyWork,
        on_delete=models.CASCADE,
        verbose_name="Работа",
    )
    buyer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        verbose_name="Покупатель",
        related_name="purchases",
    )
    status = models.CharField(
        "Статус",
        max_length=20,
        choices=Status.choices,
        default=Status.PAID,
        db_index=True,
    )
    price_paid = models.DecimalField("Оплаченная цена", max_digits=10, decimal_places=2)
    delivered_file = models.FileField("Файл работы", upload_to="purchases/", blank=True, null=True)
    delivered_file_name = models.CharField("Имя файла", max_length=255, blank=True, default="")
    delivered_file_type = models.CharField("Тип файла", max_length=255, blank=True, default="")
    delivered_file_size = models.PositiveIntegerField("Размер файла", default=0)
    rating = models.PositiveSmallIntegerField("Оценка", blank=True, null=True)
    rated_at = models.DateTimeField("Дата оценки", blank=True, null=True)
    paid_at = models.DateTimeField("Дата оплаты", auto_now_add=True)
    hold_until = models.DateTimeField(
        "Удержание до",
        help_text="До этой даты покупатель может открыть спор. После — средства переводятся эксперту.",
    )
    created_at = models.DateTimeField("Дата покупки", auto_now_add=True)

    class Meta:
        verbose_name = "Покупка"
        verbose_name_plural = "Покупки"
        ordering = ["-created_at", "-id"]

    def __str__(self):
        return f"{self.buyer.username} купил {self.work.title}"


class FavoriteWork(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="favorite_works",
        verbose_name="Пользователь",
    )
    work = models.ForeignKey(
        ReadyWork,
        on_delete=models.CASCADE,
        related_name="favorited_by",
        verbose_name="Работа",
    )
    created_at = models.DateTimeField("Дата добавления", auto_now_add=True)

    class Meta:
        verbose_name = "Избранная работа"
        verbose_name_plural = "Избранные работы"
        unique_together = ["user", "work"]

    def __str__(self):
        return f"{self.user.username} добавил в избранное {self.work.title}"
