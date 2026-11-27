from django.db import transaction
from django.db.models import Q
from rest_framework import mixins, permissions, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, PermissionDenied
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from .models import Agency, User

class IsActiveManager(permissions.BasePermission):
    def has_permission(self, request, view):
        user=request.user
        return bool(user and user.is_authenticated and user.is_active and user.role=='manager')

class AgencyConflict(APIException):
    status_code=409
    default_detail='Запись уже изменена другим менеджером. Обновите список и откройте запись заново.'
    default_code='agency_conflict'

def manager_data(user):
    if user is None:return None
    return {'id':user.pk,'name':user.get_full_name().strip() or user.username or f'Менеджер #{user.pk}',
            'active':bool(user.is_active and user.role=='manager')}

class AgencySerializer(serializers.ModelSerializer):
    assigned_manager=serializers.PrimaryKeyRelatedField(queryset=User.objects.filter(role='manager',is_active=True),allow_null=True,required=False)
    client_registered=serializers.SerializerMethodField()
    client_account=serializers.SerializerMethodField()
    manager=serializers.SerializerMethodField()
    version=serializers.DateTimeField(write_only=True,required=False)
    avito_listings_count=serializers.SerializerMethodField()
    class Meta:
        model=Agency
        fields=['id','name','assigned_manager','manager','status','comments','created_at','updated_at','version','client_registered','client_account',
                'source','avito_url','city','avito_listings_count']
        read_only_fields=['id','manager','created_at','updated_at','source','avito_url','city','avito_listings_count']
    def get_client_registered(self, obj):return bool(obj.client_account_id)
    def get_client_account(self, obj):
        from .agency_registration import account_data
        return account_data(obj, self.context['request'].user)
    def get_manager(self, obj):return manager_data(obj.assigned_manager)
    def get_avito_listings_count(self, obj):return len(obj.avito_listings or [])
    def validate(self,attrs):
        if isinstance(self.initial_data.get('assigned_manager'),bool):
            raise serializers.ValidationError({'assigned_manager':'Выберите действующего менеджера.'})
        version=attrs.pop('version',None)
        if self.instance is not None:
            if version is None:raise serializers.ValidationError({'version':'Обновите список перед сохранением.'})
            if version!=self.instance.updated_at:raise AgencyConflict()
        actor=self.context['request'].user
        target=attrs.get('assigned_manager', self.instance.assigned_manager if self.instance else None)
        target_id=target.pk if target else None
        if self.instance is None:
            if target_id not in (None, actor.pk):
                raise PermissionDenied('Можно назначить только себя.')
            if attrs.get('status', Agency.Status.NEW)!=Agency.Status.NEW:
                raise serializers.ValidationError({'status':'Новое агентство создаётся со статусом «Новый».'})
            if attrs.get('comments') and target_id!=actor.pk:
                raise PermissionDenied('Для добавления комментариев сначала выберите себя менеджером.')
            return attrs
        owner=self.instance.assigned_manager_id==actor.pk
        assignment_changed=target_id!=self.instance.assigned_manager_id
        if assignment_changed:
            # Check the stored status BEFORE this request. Resetting and claiming
            # another manager's agency in the same PATCH must never bypass ownership.
            if self.instance.status!=Agency.Status.NEW:
                raise PermissionDenied('Переназначение доступно только в статусе «Новый». Назначенный менеджер должен сначала изменить статус.')
            if target_id!=actor.pk:
                raise PermissionDenied('В списке менеджеров можно выбрать только себя.')
            if not owner and set(attrs)!={'assigned_manager'}:
                raise PermissionDenied('Сначала выберите себя менеджером, затем изменяйте данные агентства.')
        elif not owner:
            raise PermissionDenied('Изменять агентство может только назначенный менеджер. Выберите себя, если статус «Новый».')
        return attrs

class AgencyPagination(PageNumberPagination):
    page_size=20
    page_size_query_param='page_size'
    max_page_size=100

class AgencyViewSet(mixins.ListModelMixin,mixins.CreateModelMixin,mixins.RetrieveModelMixin,mixins.UpdateModelMixin,viewsets.GenericViewSet):
    permission_classes=[IsActiveManager]
    serializer_class=AgencySerializer
    pagination_class=AgencyPagination
    http_method_names=['get','post','put','patch','head','options']
    def get_queryset(self):
        # This NEW shared agency list never exposes partners, earnings or contact accounts.
        qs=Agency.objects.select_related('assigned_manager','client_account').all()
        search=(self.request.query_params.get('search') or '').strip()[:300]
        if self.action=='list' and search:qs=qs.filter(Q(name__icontains=search)|Q(comments__icontains=search)|Q(city__icontains=search))
        if self.action=='list' and self.request.query_params.get('source') in ('avito','manual'):qs=qs.filter(source=self.request.query_params['source'])
        if self.action in {'update','partial_update'}:qs=qs.select_for_update(of=('self',))
        return qs.order_by('name','id')
    def perform_create(self,serializer):serializer.save(created_by=self.request.user)
    def update(self,request,*args,**kwargs):
        with transaction.atomic():return super().update(request,*args,**kwargs)
    @action(detail=False,methods=['post'],url_path='import-avito')
    def import_avito(self,request):
        from .avito_import import import_items
        items=request.data.get('items') if isinstance(request.data,dict) else request.data
        try:result=import_items(items,request.user)
        except ValueError as error:return Response({'detail':str(error)},status=400)
        return Response(result)

    @action(detail=False,methods=['get'],url_path='managers')
    def managers(self,request):
        users=User.objects.filter(role='manager').order_by('first_name','last_name','username','id')
        return Response([manager_data(user) for user in users])

    def finalize_response(self, request, response, *args, **kwargs):
        response=super().finalize_response(request,response,*args,**kwargs)
        response['Cache-Control']='no-store, private'
        response['Pragma']='no-cache'
        return response

    def get_throttles(self):
        if self.action=='register_client':
            from .admin_client_registration import ClientRegistrationThrottle
            return [ClientRegistrationThrottle()]
        return super().get_throttles()

    @action(detail=False,methods=['get'],url_path='registration-candidates')
    def registration_candidates(self,request):
        qs=self.get_queryset().filter(assigned_manager=request.user,status=Agency.Status.ACCEPTED)
        page=self.paginate_queryset(qs)
        return self.get_paginated_response(self.get_serializer(page,many=True).data)

    @action(detail=True,methods=['post'],url_path='register-client')
    def register_client(self,request,pk=None):
        from .agency_registration import register_agency
        return register_agency(self,request,pk)
