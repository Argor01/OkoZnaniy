from django.urls import path, include
from rest_framework.routers import DefaultRouter
from . import views, review_views

router = DefaultRouter()
router.register(r'support-requests', views.SupportRequestViewSet, basename='support-request')
router.register(r'claims', views.ClaimViewSet, basename='claim')
router.register(r'chat-rooms', views.AdminChatRoomViewSet, basename='admin-chat-room')

urlpatterns = [
    path('reviews/', review_views.list_reviews, name='admin-reviews'),
    path('reviews/<str:kind>/<int:review_id>/', review_views.delete_review, name='admin-delete-review'),
    # Router URLs
    path('', include(router.urls)),
    
    # Управление пользователями
    path('users/', views.get_all_users, name='get-all-users'),
    path('users/blocked/', views.get_blocked_users, name='get-blocked-users'),
    path('users/<int:user_id>/block/', views.block_user, name='block-user'),
    path('users/<int:user_id>/unblock/', views.unblock_user, name='unblock-user'),
    path('users/<int:user_id>/change-role/', views.change_user_role, name='change-user-role'),
    
    # Управление заказами
    path('orders/', views.get_all_orders, name='get-all-orders'),
    path('orders/problems/', views.get_problem_orders, name='get-problem-orders'),
    path('orders/<int:order_id>/change-status/', views.change_order_status, name='change-order-status'),
    path('orders/<int:order_id>/restore/', views.restore_order, name='restore-order'),
    path('works/', views.get_ready_works, name='admin-ready-works'),
    path('works/<int:work_id>/approve/', views.approve_ready_work, name='admin-approve-ready-work'),
    path('works/<int:work_id>/reject/', views.reject_ready_work, name='admin-reject-ready-work'),
    
    # Чаты с техподдержкой
    path('support-chats/', views.get_support_chats, name='get-support-chats'),
    path('support-chats/<int:chat_id>/send-message/', views.send_support_chat_message, name='send-support-chat-message'),
    
    # Переписки пользователей
    path('user-chats/', views.get_user_chats, name='get-user-chats'),
    path('platform-conversations/', views.get_user_chats, name='platform-conversations'),
    path('messages/<int:message_id>/report/', views.report_message, name='report-message'),
    
    # Статистика
    path('stats/', views.get_admin_stats, name='admin-stats'),
    
    # История пользователя
    path('users/<int:user_id>/history/', views.get_user_history, name='user-history'),
    path('audit-log/', views.get_audit_log, name='admin-audit-log'),

    # Лента активности тикета
    path('<str:ticket_type>/<int:pk>/activity/', views.get_ticket_activity, name='ticket-activity'),

    # Прямые чаты между сотрудниками
    path('direct-chats/', views.get_direct_chats, name='direct-chats'),
    path('direct-chats/get-or-create/', views.get_or_create_direct_chat, name='direct-chat-create'),
    path('direct-chats/<int:chat_id>/messages/', views.get_direct_chat_messages, name='direct-chat-messages'),
    path('direct-chats/<int:chat_id>/send/', views.send_direct_message, name='direct-chat-send'),
]
