from django.db import migrations, models

class Migration(migrations.Migration):
    dependencies = [('users', '0037_agency')]
    operations = [migrations.AddField(
        model_name='agency', name='status',
        field=models.CharField('Статус', max_length=20, default='new', choices=[
            ('new', 'Новый'), ('review', 'На рассмотрении'), ('rejected', 'Отказ'), ('accepted', 'Принят')]),
    )]
