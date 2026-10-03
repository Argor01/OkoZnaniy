from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('users', '0034_user_partner_manager')]
    operations = [migrations.AddField(
        model_name='user', name='last_seen',
        field=models.DateTimeField(null=True, blank=True, editable=False, verbose_name='Last activity'),
    )]
