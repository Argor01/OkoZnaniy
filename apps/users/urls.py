from django.contrib import admin
from django.urls import path, include
from rest_framework.routers import DefaultRouter
from . import views, vkid
from .admin_client_registration import AdminRegisterClientView
from .account_security import PasswordSecurityView
from .cookie_views import CookieTokenRefreshView, CookieLogoutView
from .agencies import AgencyViewSet
from .manager_turnovers import ManagerTurnoversView

"""config URL Configuration

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/3.2/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""

router = DefaultRouter()
router.register('agencies', AgencyViewSet, basename='manager-agency')
router.register('', views.UserViewSet)

urlpatterns = [
    path('manager_turnovers/', ManagerTurnoversView.as_view(), name='manager-turnovers'),
    path('admin_register_client/', AdminRegisterClientView.as_view(), name='admin-register-client'),
    path('password/change/', PasswordSecurityView.as_view(), name='password-change'),
    path('password/recovery/', PasswordSecurityView.as_view(operation='request'), name='password-recovery'),
    path('password/recovery/confirm/', PasswordSecurityView.as_view(operation='confirm'), name='password-recovery-confirm'),
    path('token/', views.CustomTokenObtainPairView.as_view(), name='token_obtain_pair'),
    path('token/refresh/', CookieTokenRefreshView.as_view(), name='token_refresh'),
    path('token/logout/', CookieLogoutView.as_view(), name='token_logout'),
    path('reset-password/', views.UserViewSet.as_view({'post': 'request_password_reset'}), name='user-reset-password'),
    path('reset-password/verify/', views.UserViewSet.as_view({'post': 'verify_reset_code'}), name='user-verify-reset-code'),
    path('reset-password/confirm/', views.UserViewSet.as_view({'post': 'reset_password_with_code'}), name='user-reset-password-confirm'),
    path('telegram_auth_status/<str:auth_id>/', views.telegram_auth_status, name='telegram_auth_status'),
    path('max_auth_status/<str:auth_id>/', views.max_auth_status, name='max_auth_status'),
    path('google/callback/', views.google_callback, name='google_callback'),
    path('oauth/exchange/', views.oauth_exchange, name='oauth_exchange'),
    path('vk/callback/', views.vk_callback, name='vk_callback'),
    path('vkid/login/', vkid.vkid_login, name='vkid_login'),
    path('vkid/callback/', vkid.vkid_callback, name='vkid_callback'),
    
    # Специфичные маршруты должны идти перед общими router.urls
    path('partners_list/', views.UserViewSet.as_view({'get': 'partners_list'}), name='partners_list'),
    path('partner_dashboard/', views.UserViewSet.as_view({'get': 'partner_dashboard'}), name='partner_dashboard'),
    path('generate_referral_link/', views.UserViewSet.as_view({'post': 'generate_referral_link'}), name='generate_referral_link'),
    path('admin_partners/', views.UserViewSet.as_view({'get': 'admin_partners'}), name='admin_partners'),
    path('admin_earnings/', views.UserViewSet.as_view({'get': 'admin_earnings'}), name='admin_earnings'),
    path('admin_mark_earning_paid/', views.UserViewSet.as_view({'post': 'admin_mark_earning_paid'}), name='admin_mark_earning_paid'),
    path('recent_users/', views.UserViewSet.as_view({'get': 'recent_users'}), name='recent_users'),
    path('all_users/', views.UserViewSet.as_view({'get': 'all_users'}), name='all_users'),
    path('my_friends/', views.UserViewSet.as_view({'get': 'my_friends'}), name='my_friends'),
    path('<int:pk>/add_friend/', views.UserViewSet.as_view({'post': 'add_friend'}), name='add_friend'),
    path('<int:pk>/remove_friend/', views.UserViewSet.as_view({'post': 'remove_friend'}), name='remove_friend'),
    path('support_user/', views.UserViewSet.as_view({'get': 'support_user'}), name='support_user'),
    path('client_orders/', views.UserViewSet.as_view({'get': 'client_orders'}), name='client_orders'),
    path('submit_improvement_suggestion/', views.UserViewSet.as_view({'post': 'submit_improvement_suggestion'}), name='submit_improvement_suggestion'),
    path('improvement_suggestions/', views.UserViewSet.as_view({'get': 'improvement_suggestions'}), name='improvement_suggestions'),
    path('update_me/', views.UserViewSet.as_view({'put': 'update_me', 'patch': 'update_me'}), name='update_me'),
    path('submit_expert_application/', views.UserViewSet.as_view({'post': 'submit_expert_application'}), name='submit_expert_application'),
    path('admin_arbitrators/', views.UserViewSet.as_view({'get': 'admin_arbitrators'}), name='admin_arbitrators'),
    path('directors/', views.UserViewSet.as_view({'get': 'directors'}), name='directors'),
    path('contact_banned_users/', views.UserViewSet.as_view({'get': 'contact_banned_users'}), name='contact_banned_users'),
    path('me/', views.UserViewSet.as_view({'get': 'me'}), name='user_me'),

    # VK bot endpoints
    path('vk/link/', views.UserViewSet.as_view({'post': 'vk_link'}), name='vk_link'),
    path('vk/unlink/', views.UserViewSet.as_view({'delete': 'vk_unlink'}), name='vk_unlink'),
    path('vk/status/', views.UserViewSet.as_view({'get': 'vk_status'}), name='vk_status'),
    path('notifications/vk/', views.UserViewSet.as_view({'patch': 'vk_notifications_settings'}), name='vk_notifications_settings'),
    path('vk_auth_status/<str:auth_id>/', views.vk_auth_status, name='vk_auth_status'),

    # Общие маршруты router должны идти в конце
    path('', include(router.urls)),
]
