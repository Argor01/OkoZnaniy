from allauth.socialaccount.adapter import DefaultSocialAccountAdapter
from allauth.account.adapter import DefaultAccountAdapter
from django.conf import settings


class CustomSocialAccountAdapter(DefaultSocialAccountAdapter):
    """Custom adapter для обработки социальной авторизации"""
    
    def get_callback_url(self, request, app):
        """
        Переопределяем callback URL для использования правильного домена в production
        """
        callback_url = super().get_callback_url(request, app)
        
        # В production используем FRONTEND_URL из настроек
        if not settings.DEBUG and settings.FRONTEND_URL:
            # Заменяем localhost на правильный URL
            if 'localhost' in callback_url or '127.0.0.1' in callback_url:
                from urllib.parse import urlparse, urlunparse
                parsed = urlparse(callback_url)
                frontend_parsed = urlparse(settings.FRONTEND_URL)
                
                # Заменяем scheme и netloc на правильные
                callback_url = urlunparse((
                    frontend_parsed.scheme,
                    frontend_parsed.netloc,
                    parsed.path,
                    parsed.params,
                    parsed.query,
                    parsed.fragment
                ))
        
        return callback_url
    
    def get_app(self, request, provider, client_id=None):
        """
        Переопределяем метод get_app чтобы избежать ошибки MultipleObjectsReturned
        """
        from allauth.socialaccount.models import SocialApp
        from django.contrib.sites.models import Site
        
        try:
            # Пытаемся получить приложение стандартным способом
            return super().get_app(request, provider, client_id)
        except Exception as e:
            # Если возникла ошибка, пытаемся получить первое подходящее приложение
            site = Site.objects.get_current(request)
            apps = SocialApp.objects.filter(provider=provider, sites=site)
            
            if client_id:
                apps = apps.filter(client_id=client_id)
            
            if apps.exists():
                return apps.first()
            
            # Если не нашли по site, ищем любое приложение с этим provider
            apps = SocialApp.objects.filter(provider=provider)
            if client_id:
                apps = apps.filter(client_id=client_id)
            
            if apps.exists():
                return apps.first()
            
            raise e
    
    def pre_social_login(self, request, sociallogin):
        from django.db import transaction
        from django.http import HttpResponseBadRequest
        from allauth.core.exceptions import ImmediateHttpResponse
        from .identity import lock_identity
        from .models import User
        from allauth.socialaccount.models import SocialAccount
        def reject(message):
            raise ImmediateHttpResponse(HttpResponseBadRequest(message))
        if sociallogin.is_existing:
            if not sociallogin.user.is_active:
                reject('Аккаунт заблокирован.')
            return
        email = (sociallogin.account.extra_data.get('email') or '').strip().lower()
        provider = sociallogin.account.provider
        uid = str(sociallogin.account.uid)
        with transaction.atomic():
            lock_identity(provider + ':' + uid)
            if email:
                lock_identity('email:' + email)
            linked = SocialAccount.objects.select_related('user').filter(provider=provider, uid=uid).first()
            if linked:
                if not linked.user.is_active:
                    reject('Аккаунт заблокирован.')
                sociallogin.connect(request, linked.user)
                return
            candidates = list(User.objects.filter(email__iexact=email)[:2]) if email else []
            if candidates:
                reject('Аккаунт с этой почтой уже существует. Войдите по нику или восстановите доступ через поддержку. Новый аккаунт не создан.')
            # Without a provider email let the existing allauth signup form handle it.
            if not email:
                return
            username = email.split('@')[0]
            base = username
            counter = 1
            while User.objects.filter(username=username).exists():
                username = f'{base}{counter}'
                counter += 1
            verified = any(e.verified and e.email.lower() == email for e in sociallogin.email_addresses)
            user = User.objects.create_user(username=username, email=email, password=None,
                first_name=sociallogin.account.extra_data.get('given_name', sociallogin.account.extra_data.get('first_name', '')),
                last_name=sociallogin.account.extra_data.get('family_name', sociallogin.account.extra_data.get('last_name', '')),
                role='client', registration_source=provider, email_verified=verified)
            sociallogin.connect(request, user)

    def populate_user(self, request, sociallogin, data):
        """
        Заполняем данные пользователя из социальной сети
        """
        user = super().populate_user(request, sociallogin, data)
        if not user.pk:
            user.registration_source = sociallogin.account.provider
        
        # Получаем дополнительные данные
        extra_data = sociallogin.account.extra_data
        
        # Для Google
        if sociallogin.account.provider == 'google':
            user.email = extra_data.get('email', '')
            user.first_name = extra_data.get('given_name', '')
            user.last_name = extra_data.get('family_name', '')
            
        # Для VK
        elif sociallogin.account.provider == 'vk':
            user.email = extra_data.get('email', '')
            user.first_name = extra_data.get('first_name', '')
            user.last_name = extra_data.get('last_name', '')
        
        return user
    
    def save_user(self, request, sociallogin, form=None):
        """
        Сохраняем пользователя после авторизации через социальную сеть
        """
        user = super().save_user(request, sociallogin, form)
        
        # Устанавливаем роль по умолчанию если не установлена
        if not user.role:
            user.role = 'client'
            user.save()
        
        return user


class CustomAccountAdapter(DefaultAccountAdapter):
    """Custom adapter для обработки обычной авторизации"""
    
    def is_open_for_signup(self, request):
        """
        Разрешаем регистрацию
        """
        return True
    
    def save_user(self, request, user, form, commit=True):
        """
        Сохраняем пользователя при регистрации
        """
        user = super().save_user(request, user, form, commit=False)
        
        # Устанавливаем роль по умолчанию
        if not user.role:
            user.role = 'client'
        
        if commit:
            user.save()
        
        return user
