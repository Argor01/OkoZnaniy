from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('users', '0039_agency_client_account')]

    operations = [
        migrations.AddField('agency', 'source', models.CharField(default='manual', max_length=20, verbose_name='Источник')),
        migrations.AddField('agency', 'avito_url', models.URLField(blank=True, default='', max_length=500, verbose_name='Ссылка на Авито')),
        migrations.AddField('agency', 'avito_seller', models.CharField(blank=True, db_index=True, default='', max_length=300, verbose_name='Продавец на Авито (ключ)')),
        migrations.AddField('agency', 'city', models.CharField(blank=True, default='', max_length=200, verbose_name='Город')),
        migrations.AddField('agency', 'avito_listings', models.JSONField(blank=True, default=list, verbose_name='Объявления на Авито')),
    ]
