from django.contrib import admin

from vk_order_bot.models import OrderSubscriber


@admin.register(OrderSubscriber)
class OrderSubscriberAdmin(admin.ModelAdmin):
    list_display = ('vk_id', 'first_name', 'last_name', 'is_active', 'subscribed_at', 'unsubscribed_at')
    list_filter = ('is_active',)
    search_fields = ('vk_id', 'first_name', 'last_name')
    readonly_fields = ('subscribed_at',)
