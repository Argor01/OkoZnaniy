import logging

from celery import shared_task
from django.conf import settings
from django.core.cache import cache
from django.utils import timezone

from vk_order_bot.formatters import format_order
from vk_order_bot.models import OrderSubscriber
from vk_order_bot.sender import VkUserUnavailable, send_message

logger = logging.getLogger(__name__)


def _should_broadcast(order) -> bool:
    if not settings.VK_ORDER_BOT_ENABLED:
        return False
    return order.status == 'new' and order.expert_id is None


@shared_task(bind=True, max_retries=3, default_retry_delay=60)
def broadcast_new_order(self, order_id: int) -> dict:
    from apps.orders.models import Order

    if not settings.VK_ORDER_BOT_ENABLED:
        return {'sent': 0, 'skipped': 'disabled'}

    lock_key = f'vk_order_bot_broadcast_{order_id}'
    if cache.get(lock_key):
        return {'sent': 0, 'skipped': 'duplicate'}

    try:
        order = Order.objects.get(pk=order_id)
    except Order.DoesNotExist:
        return {'sent': 0, 'skipped': 'missing_order'}

    if not _should_broadcast(order):
        return {'sent': 0, 'skipped': 'not_eligible'}

    cache.set(lock_key, True, 60 * 60 * 24)
    text = format_order(order)

    sent = 0
    unavailable = 0
    errors = 0
    for subscriber in OrderSubscriber.objects.filter(is_active=True).iterator():
        try:
            if send_message(subscriber.vk_id, text):
                sent += 1
        except VkUserUnavailable:
            subscriber.is_active = False
            subscriber.unsubscribed_at = timezone.now()
            subscriber.save(update_fields=['is_active', 'unsubscribed_at'])
            unavailable += 1
        except Exception as exc:
            errors += 1
            logger.error('VK order bot: failed for %s: %s', subscriber.vk_id, exc)

    logger.info('VK order bot: order %s broadcast to %s subscribers (unavailable %s, errors %s)',
                order_id, sent, unavailable, errors)
    return {'sent': sent, 'unavailable': unavailable, 'errors': errors}
