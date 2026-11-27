from django.db import migrations, models
from django.db.models.functions import Lower


class Migration(migrations.Migration):
    dependencies = [('users', '0040_agency_avito')]

    operations = [
        migrations.AddConstraint(
            model_name='user',
            constraint=models.UniqueConstraint(
                Lower('email'),
                condition=models.Q(is_active=True) & ~models.Q(email=''),
                name='user_active_email_ci_unique',
            ),
        ),
    ]
