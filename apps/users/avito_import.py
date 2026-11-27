"""Импорт объявлений Авито в список агентств.

Объявления менеджер собирает сам в своём браузере (закладка «Собрать с Авито» или
локальный сборщик) и загружает файлом: с IP сервера Авито отвечает капчей, а обход
блокировок мы не делаем. Здесь только разбор, проверка и склейка по продавцу.
"""
import re
from urllib.parse import urlsplit

from django.db import transaction

from .models import Agency

MAX_ITEMS = 2000
MAX_LISTINGS_PER_AGENCY = 50
AD_ID = re.compile(r'_(\d{6,})(?:[/?#]|$)')


def _clean(value, limit):
    return re.sub(r'\s+', ' ', str(value or '')).strip()[:limit]


def seller_key(author: str) -> str:
    return _clean(author, 300).lower().replace('ё', 'е')


def normalize(item):
    """Одно объявление → словарь или None, если это не объявление Авито."""
    if not isinstance(item, dict):
        return None
    url = _clean(item.get('url'), 500).split('#')[0].split('?')[0]
    parts = urlsplit(url)
    host = (parts.hostname or '').lower()
    if parts.scheme != 'https' or not (host == 'avito.ru' or host.endswith('.avito.ru')):
        return None
    ad_id = _clean(item.get('id'), 20)
    if not ad_id.isdigit():
        m = AD_ID.search(url)
        ad_id = m.group(1) if m else ''
    title = _clean(item.get('title'), 300)
    author = _clean(item.get('author'), 300)
    if not ad_id or not (author or title):
        return None
    return {'id': ad_id, 'url': url, 'title': title, 'author': author,
            'price': _clean(item.get('price'), 80), 'city': _clean(item.get('city'), 200),
            'description': _clean(item.get('description'), 600)}


def import_items(items, user):
    if not isinstance(items, list):
        raise ValueError('Ожидается список объявлений.')
    if len(items) > MAX_ITEMS:
        raise ValueError(f'За один раз можно загрузить до {MAX_ITEMS} объявлений.')
    groups, skipped = {}, 0
    for raw in items:
        item = normalize(raw)
        if item is None:
            skipped += 1
            continue
        key = seller_key(item['author']) or f"ad:{item['id']}"
        groups.setdefault(key, {})[item['id']] = item
    created = updated = new_listings = 0
    with transaction.atomic():
        for key, listings in groups.items():
            agency = Agency.objects.select_for_update().filter(avito_seller=key).order_by('id').first()
            first = next(iter(listings.values()))
            if agency is None:
                stored = list(listings.values())[:MAX_LISTINGS_PER_AGENCY]
                Agency.objects.create(
                    name=first['author'] or first['title'], source='avito', avito_seller=key,
                    avito_url=first['url'], city=first['city'], avito_listings=stored, created_by=user,
                )
                created += 1
                new_listings += len(stored)
                continue
            known = {str(x.get('id')) for x in agency.avito_listings or []}
            fresh = [x for ad_id, x in listings.items() if ad_id not in known]
            if not fresh:
                continue
            agency.avito_listings = (list(agency.avito_listings or []) + fresh)[:MAX_LISTINGS_PER_AGENCY]
            fields = ['avito_listings', 'updated_at']
            if not agency.avito_url:
                agency.avito_url = fresh[0]['url']; fields.append('avito_url')
            if not agency.city and fresh[0]['city']:
                agency.city = fresh[0]['city']; fields.append('city')
            agency.save(update_fields=fields)
            updated += 1
            new_listings += len(fresh)
    return {'created': created, 'updated': updated, 'new_listings': new_listings, 'skipped': skipped,
            'sellers': len(groups)}
