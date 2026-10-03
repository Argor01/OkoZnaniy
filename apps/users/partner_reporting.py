"""Read-only partner reporting. Reserves are current snapshots, not cash income."""
from decimal import Decimal
from django.conf import settings
from django.db.models import Sum, Q
from django.db.models.functions import TruncMonth
from apps.wallet.models import Settlement
from .models import PartnerEarning
from .partner_admin import period_bounds

ZERO = Decimal('0')

def dashboard_data(user, params):
    lower, upper = period_bounds(params)
    def period(qs):
        if lower is not None:
            qs = qs.filter(created_at__gte=lower)
        if upper is not None:
            qs = qs.filter(created_at__lt=upper)
        return qs

    earnings = period(PartnerEarning.objects.filter(partner=user))
    sums = earnings.aggregate(
        earned=Sum('amount'),
        orders=Sum('amount', filter=Q(earning_type='order')),
        bonuses=Sum('amount', filter=~Q(earning_type='order')),
    )
    settlements = list(period(Settlement.objects.filter(
        fee_recipient=user, is_released=False,
    )).select_related('order', 'client').order_by('-created_at', '-pk'))
    # funded_service_fee is already reduced by refunds in the wallet service.
    reserved = sum((s.funded_service_fee for s in settlements), ZERO)
    unfunded = sum((max(ZERO, s.service_fee - s.refunded_service_fee - s.funded_service_fee)
                    for s in settlements
                    if s.order_id and s.order.status in ('in_progress', 'review', 'revision')), ZERO)
    rows = []
    for s in settlements:
        if s.funded_service_fee <= 0:
            continue
        remaining = max(ZERO, s.service_fee - s.refunded_service_fee - s.funded_service_fee)
        if s.order_id and s.order.status not in ('in_progress', 'review', 'revision'):
            remaining = ZERO
        rows.append({
            'id': -s.pk, 'amount': float(s.funded_service_fee),
            'referral': s.client.display_username, 'earning_type': 'order',
            'created_at': s.created_at, 'is_paid': False, 'is_frozen': True,
            'order_id': s.order_id, 'order_number': f'#{s.order_id}' if s.order_id else None,
            'order_title': s.order.title if s.order_id else None,
            'expected_commission': float(s.service_fee),
            'unfunded_commission': float(remaining),
        })
    for e in earnings.select_related('referral', 'order').order_by('-created_at', '-pk'):
        rows.append({
            'id': e.pk, 'amount': float(e.amount), 'referral': e.referral.display_username,
            'earning_type': e.earning_type, 'created_at': e.created_at,
            'is_paid': e.is_paid, 'is_frozen': False,
            'order_id': e.order_id, 'order_number': f'#{e.order_id}' if e.order_id else None,
            'order_title': e.order.title if e.order_id else None,
        })
    rows.sort(key=lambda row: (row['created_at'], row['id']), reverse=True)
    referrals = user.referrals.all()
    active = referrals.filter(Q(client_orders__isnull=False) | Q(expert_orders__isnull=False)).distinct()
    monthly = earnings.annotate(month=TruncMonth('created_at')).values('month').annotate(
        total=Sum('amount')).order_by('-month')
    return {
        'partner_info': {
            'referral_code': user.referral_code, 'commission_rate': float(user.partner_commission_rate),
            'total_referrals': referrals.count(), 'active_referrals': active.count(),
            'total_earnings': float(sums['earned'] or ZERO),
            'pending_balance': float(user.pending_balance),
            'expected_income': float(unfunded),
        },
        'financial_summary': {
            'earned_total': float(sums['earned'] or ZERO),
            'order_income': float(sums['orders'] or ZERO),
            'bonuses': float(sums['bonuses'] or ZERO),
            'reserved': float(reserved), 'unfunded': float(unfunded),
        },
        'period': {
            'start_date': params.get('start_date'), 'end_date': params.get('end_date'),
            'timezone': settings.TIME_ZONE,
            'reserve_basis': 'current_state_by_settlement_creation',
        },
        'referrals': [{
            'id': r.pk, 'username': r.username, 'display_username': r.display_username,
            'email': r.email, 'role': r.role, 'date_joined': r.date_joined,
            'orders_count': r.client_orders.count() if r.role == 'client' else r.expert_orders.count(),
        } for r in referrals],
        'monthly_history': [{'month': r['month'], 'total': float(r['total'])} for r in monthly],
        'recent_earnings': rows,
    }
