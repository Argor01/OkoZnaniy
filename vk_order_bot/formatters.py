from django.conf import settings


def _label(value, fallback='Не указан'):
    if value is None or value == '':
        return fallback
    return str(value)


def _catalog_name(obj):
    if obj is None:
        return None
    return getattr(obj, 'name', None) or getattr(obj, 'title', None)


def format_order(order) -> str:
    subject = _label(_catalog_name(getattr(order, 'subject', None))
                     or getattr(order, 'custom_subject', None), 'Не указан')
    work_type = _label(_catalog_name(getattr(order, 'work_type', None))
                       or getattr(order, 'custom_work_type', None), 'Не указан')
    budget = (f'{order.budget} ₽' if getattr(order, 'price_type', 'fixed') == 'fixed'
              else 'Договорная')
    deadline = order.deadline.strftime('%d.%m.%Y') if getattr(order, 'deadline', None) else 'Не указан'
    description = _label(getattr(order, 'description', None), '')
    if len(description) > 300:
        description = description[:297] + '...'

    lines = [
        f'📦 Новый заказ №{order.id}',
        '',
        f'📌 {_label(order.title, "Без названия")}',
        f'📚 Предмет: {subject}',
        f'🔧 Тип работы: {work_type}',
        f'💰 Бюджет: {budget}',
        f'⏰ Дедлайн: {deadline}',
    ]
    if description:
        lines += ['', description]
    lines += ['', f'🔗 {settings.FRONTEND_URL}/orders/{order.id}']
    return '\n'.join(lines)


def welcome_text(first_name: str) -> str:
    return (
        f'👋 Привет, {first_name or "друг"}!\n\n'
        'Вы подписались на рассылку новых заказов OkoZnaniy.\n'
        'Как только появится заказ без исполнителя, мы пришлём его сюда.\n\n'
        'Команды: /stop — отписаться, /status — статус, /help — помощь.'
    )


def help_text() -> str:
    return (
        '📋 Команды бота рассылки заказов:\n\n'
        '/start — подписаться на рассылку\n'
        '/stop — отписаться от рассылки\n'
        '/status — показать статус подписки\n'
        '/help — эта справка'
    )
