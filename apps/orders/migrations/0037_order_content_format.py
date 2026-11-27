from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('orders', '0036_transaction_escrow_credit')]

    operations = [
        migrations.AddField(
            model_name='order',
            name='content_format',
            field=models.CharField(
                choices=[('plain', 'Обычный текст'), ('html', 'Форматированный текст')],
                db_default='plain', default='plain', max_length=10, verbose_name='Формат описания',
            ),
        ),
    ]
