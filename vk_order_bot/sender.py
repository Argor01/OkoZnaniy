import logging
import random

import vk_api
from django.conf import settings

logger = logging.getLogger(__name__)


class VkUserUnavailable(Exception):
    pass


class VkBroadcastError(Exception):
    pass


def _get_api():
    token = settings.VK_ORDER_BOT_TOKEN
    if not token:
        raise VkBroadcastError('VK_ORDER_BOT_TOKEN is not set')
    session = vk_api.VkApi(token=token)
    return session.get_api()


def send_message(vk_id: int, text: str) -> bool:
    if not vk_id:
        return False
    try:
        api = _get_api()
        api.messages.send(
            user_id=int(vk_id),
            message=text[:4096],
            random_id=random.randint(1, 2 ** 31),
        )
        logger.info('VK order bot: message sent to %s', vk_id)
        return True
    except vk_api.exceptions.ApiError as exc:
        if exc.code in (901, 902):
            logger.warning('VK order bot: user %s unavailable (code %s)', vk_id, exc.code)
            raise VkUserUnavailable(str(exc)) from exc
        logger.error('VK order bot: API error for %s: %s', vk_id, exc.code)
        raise VkBroadcastError(str(exc)) from exc
    except Exception as exc:
        logger.exception('VK order bot: unexpected error for %s', vk_id)
        raise VkBroadcastError(str(exc)) from exc
