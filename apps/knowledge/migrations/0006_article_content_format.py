from django.db import migrations, models

class Migration(migrations.Migration):
    dependencies = [('knowledge', '0005_alter_answer_content')]
    operations = [
        migrations.AddField(model_name='article',name='content_format',field=models.CharField(choices=[('plain','Обычный текст'),('html','Форматированный текст')],default='plain',db_default='plain',max_length=10,verbose_name='Формат статьи')),
        migrations.AddField(model_name='articledeletion',name='article_content_format',field=models.CharField(choices=[('plain','Обычный текст'),('html','Форматированный текст')],default='plain',db_default='plain',max_length=10,verbose_name='Формат статьи')),
    ]
