from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion

class Migration(migrations.Migration):
    dependencies = [('users', '0035_user_last_seen')]
    operations = [
        migrations.AlterField(model_name='user', name='role', field=models.CharField(
            choices=[('client','Client'),('expert','Expert'),('admin','Admin'),('director','Director'),('partner','Partner'),('manager','Manager')], default='client', max_length=20)),
        migrations.AlterField(model_name='user', name='partner_manager', field=models.ForeignKey(
            blank=True, null=True, limit_choices_to={'role':'manager'}, on_delete=django.db.models.deletion.SET_NULL,
            related_name='managed_partners', to=settings.AUTH_USER_MODEL, verbose_name='Менеджер партнера')),
    ]
