import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from apps.orders.models import Order

o = Order.objects.get(pk=704)
for i, line in enumerate((o.description or '').split('\n')):
    print(f'{i:03d} [{len(line):3d}] {line!r}')
