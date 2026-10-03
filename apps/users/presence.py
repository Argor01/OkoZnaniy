# Track only the authenticated actor on visible-page API requests.
import logging
from datetime import timedelta
from django.db.models import Q
from django.utils import timezone
from .models import User

logger = logging.getLogger(__name__)


class PresenceMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        user = getattr(request, 'user', None)
        if (request.path.startswith('/api/') and response.status_code < 400
                and request.headers.get('X-User-Active') == '1'
                and user is not None and user.is_authenticated and user.is_active):
            now = timezone.now()
            # At most one write per minute; conditional SQL handles concurrent tabs.
            if user.last_seen is None or user.last_seen < now - timedelta(seconds=60):
                try:
                    User.objects.filter(pk=user.pk).filter(
                        Q(last_seen__isnull=True) | Q(last_seen__lt=now - timedelta(seconds=60))
                    ).update(last_seen=now)
                except Exception:
                    logger.exception('Could not record user presence')
        return response
