from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion

class Migration(migrations.Migration):
    dependencies = [('users', '0036_manager_role')]
    operations = [migrations.CreateModel(
        name='Agency',
        fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('name', models.CharField(max_length=300, verbose_name='Название агентства')),
            ('comments', models.TextField(blank=True, default='', max_length=5000, verbose_name='Комментарии')),
            ('created_at', models.DateTimeField(auto_now_add=True)),
            ('updated_at', models.DateTimeField(auto_now=True)),
            ('assigned_manager', models.ForeignKey(blank=True, null=True, limit_choices_to={'role':'manager'}, on_delete=django.db.models.deletion.SET_NULL, related_name='assigned_agencies', to=settings.AUTH_USER_MODEL, verbose_name='Назначенный менеджер')),
            ('created_by', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='created_agencies', to=settings.AUTH_USER_MODEL, verbose_name='Добавил')),
        ],
        options={'verbose_name':'Агентство','verbose_name_plural':'Агентства','ordering':['name','id']},
    )]
