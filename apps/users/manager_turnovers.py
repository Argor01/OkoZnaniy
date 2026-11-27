"""Read-only current-manager turnover: completed deal value, never commission."""
from decimal import Decimal
from django.db.models import Count, F, Q, Sum
from django.db.models.functions import Coalesce
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.orders.models import Order
from apps.shop.models import Purchase
from .agencies import IsActiveManager
from .models import Agency, User

ZERO = Decimal('0.00')


def completed_totals(partner_ids, client_ids):
    """Batch aggregates; a deal appears once per partner even on both sides.

    Shop purchases are separate deals, not Order rows. Only completed states
    count. Final discounted order price wins over budget (including zero).
    A missing price remains unknown, rather than silently becoming zero.
    """
    partners = {pk: [ZERO, 0, 0] for pk in partner_ids}
    clients = {pk: [ZERO, 0, 0] for pk in client_ids}

    def add(queryset, group, price, destination, sign=1):
        for row in queryset.order_by().values(group).annotate(
            deal_sum=Sum(price), deal_count=Count('pk'),
            missing_count=Count('pk', filter=Q(**{f'{price}__isnull': True})),
        ):
            bucket = destination[row[group]]
            bucket[0] += sign * (row['deal_sum'] or ZERO)
            bucket[1] += sign * row['deal_count']
            bucket[2] += sign * row['missing_count']

    orders = Order.objects.filter(status='completed').annotate(
        deal_price=Coalesce('final_price', 'budget'))
    purchases = Purchase.objects.filter(status=Purchase.Status.COMPLETED)
    for queryset, buyer, seller, price in (
        (orders, 'client', 'expert', 'deal_price'),
        (purchases, 'buyer', 'work__author', 'price_paid'),
    ):
        if partners:
            buy_group, sell_group = f'{buyer}__partner_id', f'{seller}__partner_id'
            add(queryset.filter(**{f'{buy_group}__in': partner_ids}), buy_group, price, partners)
            add(queryset.filter(**{f'{sell_group}__in': partner_ids}), sell_group, price, partners)
            # Inclusion-exclusion, not Sum(distinct=...), which loses different
            # orders with equal prices. Both referrals belonging to one partner
            # must not double that partner's turnover.
            add(queryset.filter(**{f'{buy_group}__in': partner_ids, buy_group: F(sell_group)}),
                buy_group, price, partners, sign=-1)
        if clients:
            add(queryset.filter(**{f'{buyer}_id__in': client_ids}), f'{buyer}_id', price, clients)
    return partners, clients


def amount_fields(bucket):
    amount, count, missing = bucket
    return {'turnover': None if missing else str(amount.quantize(Decimal('0.01'))),
        'turnover_state': 'missing_price' if missing else 'calculated',
        'completed_deals': count, 'missing_prices': missing}


class ManagerTurnoversView(APIView):
    permission_classes = [IsActiveManager]

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response['Cache-Control'] = 'no-store, private'
        response['Pragma'] = 'no-cache'
        return response

    def get(self, request):
        # The actor, never a supplied manager/user ID, determines the scope.
        partners = list(User.objects.filter(role='partner', partner_manager=request.user)
            .only('id', 'username', 'first_name', 'last_name', 'is_verified', 'is_active')
            .order_by('id'))
        agencies = list(Agency.objects.filter(assigned_manager=request.user)
            .only('id', 'name', 'status', 'client_account_id').order_by('name', 'id'))
        partner_totals, client_totals = completed_totals(
            [p.pk for p in partners],
            list({a.client_account_id for a in agencies if a.client_account_id}))
        rows = []
        partner_summary, agency_summary = [ZERO, 0, 0], [ZERO, 0, 0]
        for partner in partners:
            bucket = partner_totals[partner.pk]
            partner_summary = [a+b for a,b in zip(partner_summary, bucket)]
            rows.append({'key': f'partner-{partner.pk}', 'id': partner.pk, 'kind': 'partner',
                'name': partner.get_full_name().strip() or partner.username,
                'username': partner.username, 'status': 'verified' if partner.is_verified else 'unverified',
                'is_active': partner.is_active, **amount_fields(bucket)})
        for agency in agencies:
            bucket = client_totals.get(agency.client_account_id, [ZERO, 0, 0])
            agency_summary = [a+b for a,b in zip(agency_summary, bucket)]
            rows.append({'key': f'agency-{agency.pk}', 'id': agency.pk, 'kind': 'agency',
                'name': agency.name, 'username': None, 'status': agency.status,
                'is_active': None, **amount_fields(bucket)})
        rows.sort(key=lambda row: (row['turnover'] is None,
            -Decimal(row['turnover']) if row['turnover'] is not None else ZERO,
            row['name'].casefold(), row['key']))
        partner_result, agency_result = amount_fields(partner_summary), amount_fields(agency_summary)
        return Response({'results': rows, 'count': len(rows),
            'partner_count': len(partners), 'agency_count': len(agencies),
            'partner_turnover': partner_result['turnover'],
            'partner_turnover_state': partner_result['turnover_state'],
            'agency_turnover': agency_result['turnover'],
            'agency_turnover_state': agency_result['turnover_state'],
            'missing_prices': partner_summary[2]+agency_summary[2],
            'period': 'all_time', 'turnover_basis': 'completed_deal_value',
            'partner_turnover_basis': 'completed_deal_value'})
