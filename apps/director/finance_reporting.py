"""Classify reporting without rewriting any historical ledger entry."""
import re
from datetime import timedelta
from django.utils import timezone
from decimal import Decimal
from django.db.models import Sum
from apps.orders.models import Transaction, TransactionType
from apps.wallet.models import WithdrawalRequest, Settlement
from apps.users.models import User
from apps.users.partner_admin import period_bounds

ZERO = Decimal('0')
RETURN_PATTERN = re.compile(r'^Возврат по отклонённому выводу #([0-9]+)(?::.*)?$', re.DOTALL)

def reserve_snapshot():
    """Live wallet reserves, deliberately independent from the report period.

    Settlement snapshots are not wallet balances (legacy allocations may not
    have actually funded their recipients). Never manufacture or release funds
    while reading this report.
    """
    now = timezone.now()
    users = User.objects.all()
    def frozen(qs):
        return float(qs.aggregate(total=Sum('frozen_balance'))['total'] or ZERO)
    platform = users.filter(username='_system_commission')
    experts = users.filter(role='expert').exclude(username='_system_commission')
    partners = users.filter(role='partner').exclude(username='_system_commission')
    other = users.exclude(username='_system_commission').exclude(role__in=['expert', 'partner'])
    overdue = Settlement.objects.filter(
        is_released=False, release_after__lte=now - timedelta(minutes=40),
    ).exclude(order__is_frozen=True)
    return {
        'as_of': now.isoformat(), 'scope': 'current_all_periods',
        'platform_frozen': frozen(platform), 'expert_frozen': frozen(experts),
        'partner_frozen': frozen(partners), 'other_frozen': frozen(other),
        'overdue_unreleased_count': overdue.count(),
        'overdue_order_ids': list(overdue.exclude(order_id=None).order_by('order_id').values_list('order_id', flat=True)[:20]),
    }


def finance_data(params):
    lower, upper = period_bounds(params)
    def period(qs, field):
        if lower is not None:
            qs = qs.filter(**{field + '__gte': lower})
        if upper is not None:
            qs = qs.filter(**{field + '__lt': upper})
        return qs
    def amounts(qs):
        return {'total': float(qs.aggregate(total=Sum('amount'))['total'] or ZERO), 'count': qs.count()}

    tx = period(Transaction.objects.all(), 'timestamp')
    topups = tx.filter(type=TransactionType.TOPUP)
    candidates = list(topups.filter(description__startswith='Возврат по отклонённому выводу #'))
    matches = [(t, RETURN_PATTERN.fullmatch(t.description)) for t in candidates]
    ids = [int(m.group(1)) for _, m in matches if m]
    rejected = {w.pk: w for w in WithdrawalRequest.objects.filter(pk__in=ids, status='rejected')}
    return_ids = []
    for t, match in matches:
        w = rejected.get(int(match.group(1))) if match else None
        if w and w.user_id == t.user_id and w.amount == t.amount:
            return_ids.append(t.pk)
    # A legacy refund is identified by exact reference plus user, status and amount.
    # Unmatched candidates are shown separately, never silently called external topups.
    unknown_ids = [t.pk for t in candidates if t.pk not in return_ids]
    external = topups.exclude(pk__in=[t.pk for t in candidates])
    withdrawals = WithdrawalRequest.objects.all()
    paid = period(withdrawals.filter(status='paid'), 'processed_at')
    rejected_period = period(withdrawals.filter(status='rejected'), 'processed_at')
    requests = period(withdrawals, 'created_at')
    result = {
        'period': f"{params.get('start_date')} - {params.get('end_date')}",
        'timezone': 'Europe/Moscow',
        'topups': amounts(external),
        'withdrawals': amounts(paid),
        'withdrawal_requests': amounts(requests),
        'pending_withdrawals': amounts(requests.filter(status='pending')),
        'rejected_withdrawals': amounts(rejected_period),
        'withdrawal_returns': amounts(topups.filter(pk__in=return_ids)),
        'unclassified_topups': amounts(topups.filter(pk__in=unknown_ids)),
        'unlinked_withdrawals': amounts(tx.filter(type=TransactionType.WITHDRAWAL, withdrawal_requests__isnull=True)),
        'refunds': amounts(tx.filter(type=TransactionType.REFUND)),
        'commissions': amounts(tx.filter(type=TransactionType.COMMISSION))['total'],
        'payouts': amounts(tx.filter(type=TransactionType.PAYOUT))['total'],
    }
    # Kept for API compatibility. Arbitration refunds are internal wallet movements;
    # this legacy metric must not be presented as a bank reconciliation.
    result['net_cash_flow'] = round(result['topups']['total'] - result['withdrawals']['total'] - result['refunds']['total'], 2)
    result['withdrawal_basis'] = 'net_paid_amount_by_processed_at'
    result['reserves_snapshot'] = reserve_snapshot()
    return result
