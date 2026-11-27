from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion

class Migration(migrations.Migration):
    dependencies = [('users', '0038_agency_status')]
    operations = [migrations.AddField(model_name='agency', name='client_account',
        field=models.OneToOneField(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT,
            related_name='registered_agency', to=settings.AUTH_USER_MODEL,
            limit_choices_to={'role': 'client'}, verbose_name='Аккаунт агентства'))]
