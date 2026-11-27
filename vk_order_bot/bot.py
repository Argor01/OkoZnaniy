import os
import sys
import time
import logging

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

import vk_api
from vk_api.bot_longpoll import VkBotLongPoll, VkBotEventType
from django.conf import settings
from django.utils import timezone

from vk_order_bot.formatters import help_text, welcome_text
from vk_order_bot.models import OrderSubscriber

logging.basicConfig(level=logging.INFO, format='%(levelname)s %(asctime)s %(name)s %(message)s')
logger = logging.getLogger(__name__)

TOKEN = settings.VK_ORDER_BOT_TOKEN
GROUP_ID = settings.VK_ORDER_BOT_GROUP_ID

if not TOKEN or not GROUP_ID:
    logger.error('VK_ORDER_BOT_TOKEN / VK_ORDER_BOT_GROUP_ID are not set')
    sys.exit(1)


def _reply(vk, peer_id, text):
    vk.messages.send(peer_id=peer_id, message=text[:4096], random_id=0)


def _get_name(vk, vk_id):
    try:
        users = vk.users.get(user_ids=vk_id)
        if users:
            return users[0].get('first_name', ''), users[0].get('last_name', '')
    except Exception:
        logger.exception('VK order bot: cannot fetch user %s', vk_id)
    return '', ''


def handle_message(event, vk):
    message = event.obj.message
    vk_id = message.get('from_id')
    peer_id = message.get('peer_id')
    text = (message.get('text') or '').strip().lower()
    if not vk_id or not peer_id:
        return

    payload = message.get('payload')
    if payload:
        try:
            import json
            parsed = json.loads(payload)
            if isinstance(parsed, dict) and 'command' in parsed:
                text = str(parsed['command']).lower()
        except (ValueError, TypeError):
            pass

    if text in ('/start', 'start', 'начать', 'старт', 'подписаться'):
        first, last = _get_name(vk, vk_id)
        subscriber, created = OrderSubscriber.objects.update_or_create(
            vk_id=vk_id,
            defaults={
                'first_name': first,
                'last_name': last,
                'is_active': True,
                'unsubscribed_at': None,
            },
        )
        subscriber.save(update_fields=['first_name', 'last_name', 'is_active', 'unsubscribed_at'])
        _reply(vk, peer_id, welcome_text(first))
        logger.info('VK order bot: subscriber %s %s', vk_id, 'created' if created else 'reactivated')
    elif text in ('/stop', 'stop', 'стоп', 'отписаться'):
        updated = OrderSubscriber.objects.filter(vk_id=vk_id, is_active=True).update(
            is_active=False, unsubscribed_at=timezone.now()
        )
        _reply(vk, peer_id, 'Вы отписались от рассылки заказов. /start — чтобы вернуться.')
        logger.info('VK order bot: subscriber %s unsubscribed (%s)', vk_id, updated)
    elif text in ('/status', 'status', 'статус'):
        active = OrderSubscriber.objects.filter(vk_id=vk_id, is_active=True).exists()
        _reply(vk, peer_id, 'Подписка активна.' if active else 'Подписки нет. /start — подписаться.')
    elif text in ('/help', 'help', 'помощь', '?'):
        _reply(vk, peer_id, help_text())
    else:
        _reply(vk, peer_id, 'Не понял команду. Напишите /help.')


def main():
    logger.info('Starting VK order broadcast bot, group %s', GROUP_ID)
    session = vk_api.VkApi(token=TOKEN)
    vk = session.get_api()

    while True:
        try:
            longpoll = VkBotLongPoll(session, int(GROUP_ID))
            for event in longpoll.listen():
                if event.type == VkBotEventType.MESSAGE_NEW:
                    try:
                        handle_message(event, vk)
                    except Exception:
                        logger.exception('VK order bot: error handling message')
        except Exception:
            logger.exception('VK order bot: long poll error, reconnecting')
            time.sleep(15)


if __name__ == '__main__':
    main()
