from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone

from vk_order_bot.formatters import format_order
from vk_order_bot.models import OrderSubscriber
from vk_order_bot.sender import VkUserUnavailable
from vk_order_bot.tasks import broadcast_new_order


class FormatterTests(TestCase):
    @override_settings(FRONTEND_URL='https://example.test')
    def test_format_order_contains_budget_and_link(self):
        from apps.orders.models import Order

        order = Order(id=77, title='Тестовая работа', budget=Decimal('1500.00'),
                      price_type='fixed', description='Описание', status='new')
        text = format_order(order)
        self.assertIn('№77', text)
        self.assertIn('1500.00 ₽', text)
        self.assertIn('https://example.test/orders/77', text)


class BroadcastTests(TestCase):
    def setUp(self):
        from apps.orders.models import Order
        from apps.users.models import User

        cache.clear()
        client = User.objects.create_user(username='vk_bot_client', password='x')
        self.order = Order.objects.create(
            client=client, title='Заказ для рассылки', budget=Decimal('500.00'),
            deadline=timezone.now() + timedelta(days=3), status='new',
        )
        self.active = OrderSubscriber.objects.create(vk_id=111, first_name='A', is_active=True)
        OrderSubscriber.objects.create(vk_id=222, first_name='B', is_active=False)

    @override_settings(VK_ORDER_BOT_ENABLED=True)
    @patch('vk_order_bot.tasks.send_message', return_value=True)
    def test_sends_only_to_active_subscribers(self, send):
        result = broadcast_new_order(self.order.id)
        self.assertEqual(result['sent'], 1)
        send.assert_called_once()
        self.assertEqual(send.call_args.args[0], 111)

    @override_settings(VK_ORDER_BOT_ENABLED=True)
    @patch('vk_order_bot.tasks.send_message', return_value=True)
    def test_duplicate_is_skipped(self, send):
        broadcast_new_order(self.order.id)
        result = broadcast_new_order(self.order.id)
        self.assertEqual(result['skipped'], 'duplicate')
        send.assert_called_once()

    @override_settings(VK_ORDER_BOT_ENABLED=True)
    @patch('vk_order_bot.tasks.send_message', side_effect=VkUserUnavailable('blocked'))
    def test_unavailable_subscriber_is_deactivated(self, send):
        broadcast_new_order(self.order.id)
        self.active.refresh_from_db()
        self.assertFalse(self.active.is_active)
