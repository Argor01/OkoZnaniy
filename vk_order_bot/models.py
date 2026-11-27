from django.db import models


class OrderSubscriber(models.Model):
    vk_id = models.BigIntegerField(unique=True)
    first_name = models.CharField(max_length=150, blank=True)
    last_name = models.CharField(max_length=150, blank=True)
    is_active = models.BooleanField(default=True)
    subscribed_at = models.DateTimeField(auto_now_add=True)
    unsubscribed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'vk_order_bot_subscriber'
        ordering = ['-subscribed_at']

    def __str__(self):
        return f'{self.vk_id} ({self.first_name} {self.last_name})'.strip()
