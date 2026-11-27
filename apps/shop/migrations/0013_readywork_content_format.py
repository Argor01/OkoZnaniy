from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('shop', '0012_alter_purchase_delivered_file_type_and_more')]

    operations = [
        migrations.AddField(
            model_name='readywork',
            name='content_format',
            field=models.CharField(
                choices=[('plain', 'Обычный текст'), ('html', 'Форматированный текст')],
                db_default='plain', default='plain', max_length=10, verbose_name='Формат описания',
            ),
        ),
    ]
