import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from apps.orders.models import Order
from apps.orders.serializers import AvailableOrderSerializer, OrderSerializer

o = Order.objects.filter(pk=704).first()
print('FOUND', bool(o))
if o:
    d = o.description or ''
    print('format=', o.content_format)
    print('len=', len(d))
    print('newlines=', d.count('\n'), 'br=', d.count('<br'), 'p=', d.count('<p'), 'nbsp=', d.count('&nbsp;'))
    print('--- RAW START ---')
    print(repr(d[:2000]))
    print('--- RAW END ---')
    print('AVAILABLE:', repr(AvailableOrderSerializer(o).data.get('description'))[:500])
    print('DETAIL FMT:', OrderSerializer(o).data.get('content_format'))
