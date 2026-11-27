import os
from celery import Celery
from celery.schedules import crontab

# Установка переменной окружения для настроек проекта
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')

app = Celery('config')

# Загрузка настроек из Django settings
app.config_from_object('django.conf:settings', namespace='CELERY')

# Автоматическое обнаружение и регистрация задач из приложений
app.autodiscover_tasks()
# vk_bot is not a Django app, so autodiscovery cannot find its tasks.
app.conf.imports = tuple(app.conf.imports or ()) + ('vk_bot.tasks', 'vk_order_bot.tasks')

# Настройка периодических задач
app.conf.beat_schedule = {
    'dispatch-external-notifications': {
        'task': 'apps.notifications.tasks.dispatch_external_notifications',
        'schedule': 60.0,
    },
    'update-expert-statistics': {
        'task': 'apps.experts.tasks.update_all_experts_statistics',
        'schedule': crontab(hour='*/6'),  # Каждые 6 часов
    },
    'check-order-deadlines': {
        'task': 'apps.notifications.tasks.check_deadlines',
        'schedule': crontab(minute='*/30'),  # Каждые 30 минут
    },
    'cleanup-old-notifications': {
        'task': 'apps.notifications.tasks.cleanup_old_notifications',
        'schedule': crontab(hour='3', minute='0'),  # Каждый день в 3:00
    },
    'expire-old-orders': {
        'task': 'apps.orders.tasks.expire_old_orders',
        'schedule': crontab(hour='4', minute='0'),  # Каждый день в 4:00
    },
    'release-ready-work-holds': {
        'task': 'apps.shop.tasks.release_ready_work_holds',
        'schedule': crontab(minute='*/15'),
    },
    # Уведомление от эквайера может не дойти, а деньги у человека уже
    # списаны. Поэтому раз в пять минут спрашиваем шлюз сами.
    'reconcile-pending-payments': {
        'task': 'apps.payments.tasks.reconcile_pending_payments',
        'schedule': crontab(minute='*/5'),
    },
    # Взгляд с другой стороны: вдруг шлюз принял оплату по платежу,
    # ссылку на который наша запись потеряла.
    # Выдержка выплат авторам: когда срок вышел, деньги размораживаются.
    'release-due-payouts': {
        'task': 'apps.wallet.tasks.release_due_payouts',
        'schedule': crontab(minute='*/20'),
    },
    'reconcile-gateway-payments': {
        'task': 'apps.payments.tasks.reconcile_gateway_payments',
        'schedule': crontab(minute='*/30'),
    },
}

@app.task(bind=True)
def debug_task(self):
    print(f'Request: {self.request!r}') 