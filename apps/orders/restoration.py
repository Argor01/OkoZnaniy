"""Staff restoration of cancellations; never moves money or releases escrow."""
import hashlib
import json
import uuid
from decimal import Decimal
from django.core import signing
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from apps.orders.models import Order, OrderComment, Transaction, TransactionType, Bid
from apps.wallet.models import Settlement
from apps.wallet.policy import money, order_active_hold, order_payment_amount, order_quote
from apps.users.models import User
from apps.admin_panel.models import AdminActionLog, Claim
from apps.notifications.models import NotificationType
from apps.notifications.services import NotificationService

CANCELLED = {'cancelled', 'canceled'}
TARGETS = {'new': 'В ленту', 'in_progress': 'В работу', 'revision': 'На доработку'}
SALT = 'order-restoration-preview-v1'
ZERO = Decimal('0.00')

class RestorationError(Exception):
    def __init__(self, detail, code='restore_blocked', status=400):
        self.detail, self.code, self.status = detail, code, status
        super().__init__(detail)

def require_staff(actor):
    if not (actor and actor.is_authenticated and actor.is_active and actor.role in {'admin', 'director'}):
        raise RestorationError('Восстанавливать заказы могут только администратор и директор.', 'forbidden', 403)

def _history(order):
    return [{
        'id': row.pk, 'actor_id': row.actor_id,
        'actor_name': row.meta.get('actor_name') or (row.actor.get_full_name() or row.actor.username if row.actor else 'Сотрудник'),
        'old_status': row.meta.get('old_status'), 'new_status': row.meta.get('new_status'),
        'reason': row.meta.get('reason', ''), 'created_at': row.created_at.isoformat(),
        'request_id': row.meta.get('request_id'),
        'old_deadline': row.meta.get('old_deadline'), 'new_deadline': row.meta.get('new_deadline'),
    } for row in AdminActionLog.objects.filter(action='order_restored', object_type='order', object_id=str(order.pk)).select_related('actor')[:20]]

def _state(order, settlement=None):
    if settlement is None:
        settlement = Settlement.objects.filter(order_id=order.pk).first()
    tx = Transaction.objects.filter(order_id=order.pk)
    rows = list(tx.values('user_id', 'type').annotate(total=Sum('amount')).order_by('user_id', 'type'))
    totals = {(r['user_id'], r['type']): money(r['total']) for r in rows}
    client_refunds = totals.get((order.client_id, TransactionType.REFUND), ZERO)
    active_hold = money(order_active_hold(order))
    released = tx.filter(type__in=[TransactionType.RELEASE, TransactionType.PAYOUT, TransactionType.PARTNER_PAYOUT, TransactionType.COMMISSION, TransactionType.PURCHASE]).exists()
    blockers = []
    if order.status not in CANCELLED:
        blockers.append('Восстанавливать можно только отменённый заказ.')
    # Keep dispute checks read-only (do not call helpers that auto-unban users).
    from apps.orders.models import Dispute
    from apps.arbitration.models import ArbitrationCase
    open_dispute = (order.is_frozen or Dispute.objects.filter(order=order, resolved=False).exists()
                    or Claim.objects.filter(order=order).exclude(status='completed').exists()
                    or ArbitrationCase.objects.filter(order=order).exclude(status__in=['closed', 'rejected', 'draft']).exists())
    if open_dispute:
        blockers.append('Заказ заблокирован или по нему открыт спор. Сначала завершите разбирательство.')
    if not order.client.is_active or getattr(order.client, 'is_banned_for_contacts', False):
        blockers.append('Аккаунт заказчика заблокирован. Восстановление недоступно.')
    if order.expert_id and (not order.expert.is_active or getattr(order.expert, 'is_banned_for_contacts', False)):
        blockers.append('Аккаунт исполнителя заблокирован. Восстановление недоступно.')
    if released or (settlement and (settlement.is_released or settlement.release_after is not None)):
        blockers.append('По заказу уже было списание/начисление или назначена выплата. Нужна финансовая сверка; повторная выплата запрещена.')
    if client_refunds > ZERO or (settlement and money(settlement.refunded_base + settlement.refunded_service_fee) > ZERO):
        blockers.append('Средства уже возвращались заказчику. Требуется сверка и отдельное повторное резервирование; восстановление не списывает деньги.')
    if order.expert_id:
        targets = ['revision', 'in_progress']
        if Bid.objects.filter(order=order, expert_id=order.expert_id, status='invited').exists() and not Bid.objects.filter(order=order, expert_id=order.expert_id, status='accepted').exists():
            blockers.append('Исполнитель ещё не подтвердил назначение. Сначала сверите приглашение; нельзя восстановлением пропускать согласие исполнителя.')
        if order.final_price is None and order.budget is None:
            blockers.append('Неизвестна сумма заказа. Сначала сверите согласованную стоимость.')
        if settlement:
            funded = money(settlement.funded_base + settlement.funded_service_fee)
            expected_quote = order_quote(order_payment_amount(order), client=order.client)
            if money(settlement.base_amount) != expected_quote['base_amount'] or money(settlement.service_fee) != expected_quote['service_fee']:
                blockers.append('Согласованная стоимость или сервисный сбор изменились относительно расчёта. Требуется финансовая сверка.')
            if settlement.client_id != order.client_id or settlement.expert_id != order.expert_id:
                blockers.append('Участники расчёта не совпадают с заказом. Требуется финансовая сверка.')
            if funded != active_hold or funded < ZERO:
                blockers.append('Резерв заказа не совпадает с журналом операций. Требуется финансовая сверка.')
            allocations = {}
            for uid, amount in [(settlement.expert_id, settlement.funded_base), (settlement.fee_recipient_id, settlement.funded_service_fee)]:
                allocations[uid] = money(allocations.get(uid, ZERO) + amount)
            recipients = {u.pk: u for u in User.objects.filter(pk__in=allocations)}
            for uid, amount in allocations.items():
                net_credit = totals.get((uid, TransactionType.ESCROW_CREDIT), ZERO) - totals.get((uid, TransactionType.CLAWBACK), ZERO)
                user = recipients.get(uid)
                if amount < ZERO or net_credit != amount or not user or money(user.frozen_balance) < amount or money(user.balance) < money(user.frozen_balance):
                    blockers.append('Замороженные средства получателей не подтверждают резерв заказа. Требуется финансовая сверка.')
                    break
            if funded == ZERO and order_payment_amount(order) > ZERO and not Bid.objects.filter(order=order, expert_id=order.expert_id, status='accepted', prepayment_percent=0).exists():
                blockers.append('Заказ не имеет подтверждённой предоплаты. Требуется отдельное резервирование средств.')
        elif active_hold != ZERO:
            blockers.append('Есть старый резерв без расчёта распределения. Требуется финансовая сверка.')
        elif order_payment_amount(order) > ZERO and not Bid.objects.filter(order=order, expert_id=order.expert_id, status='accepted', prepayment_percent=0).exists():
            blockers.append('Заказ не имеет подтверждённой предоплаты. Требуется отдельное резервирование средств.')
    else:
        targets = ['new']
        if settlement or active_hold != ZERO or Bid.objects.filter(order=order, status__in=['accepted', 'invited']).exists():
            blockers.append('У заказа без исполнителя остались расчёт или принятая ставка. Сначала сверите назначение и резерв.')
    allocations = {'base': str(settlement.funded_base) if settlement else '0.00', 'fee': str(settlement.funded_service_fee) if settlement else '0.00'}
    state = {
        'order_id': order.pk, 'status': order.status, 'updated_at': order.updated_at.isoformat(),
        'client_id': order.client_id, 'expert_id': order.expert_id, 'deadline': order.deadline.isoformat() if order.deadline else None,
        'budget': str(money(order.budget)) if order.budget is not None else None, 'final_price': str(money(order.final_price)) if order.final_price is not None else None, 'targets': targets,
        'blocked': list(dict.fromkeys(blockers)), 'active_hold': str(active_hold), 'refunds': str(client_refunds),
        'settlement': ({'id': settlement.pk, 'released': settlement.is_released, 'release_after': str(settlement.release_after),
                        'client': settlement.client_id, 'expert': settlement.expert_id, 'recipient': settlement.fee_recipient_id,
                        **allocations, 'refunded_base': str(settlement.refunded_base), 'refunded_fee': str(settlement.refunded_service_fee)} if settlement else None),
        'ledger': [{'user': r['user_id'], 'type': r['type'], 'amount': str(r['total'])} for r in rows],
    }
    digest = hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()
    return state, digest

def preview_order_restoration(order, actor):
    require_staff(actor)
    state, digest = _state(order)
    return {
        'order': {'id': order.pk, 'title': order.title, 'status': order.status, 'deadline': order.deadline,
                  'client': {'id': order.client_id, 'name': order.client.get_full_name() or order.client.username},
                  'expert': ({'id': order.expert_id, 'name': order.expert.get_full_name() or order.expert.username} if order.expert_id else None)},
        'allowed_targets': [{'value': t, 'label': TARGETS[t]} for t in state['targets']],
        'can_restore': not state['blocked'], 'blockers': state['blocked'],
        'deadline_required': not order.deadline or order.deadline <= timezone.now(),
        'active_hold': state['active_hold'], 'refunded_amount': state['refunds'],
        'financial_note': ('Существующий резерв сохраняется. Нового списания, возврата или выплаты не будет.' if money(state['active_hold']) > ZERO
                           else 'Денежных операций при восстановлении не будет. Оплата при дальнейшей работе проверяется обычным порядком.'),
        'preview_token': signing.dumps({'order': order.pk, 'actor': actor.pk, 'digest': digest}, salt=SALT),
        'history': _history(order),
    }

@transaction.atomic
def restore_order(order_id, actor, data):
    require_staff(actor)
    from collections.abc import Mapping
    if not isinstance(data, Mapping):
        raise RestorationError('Ожидается объект с параметрами восстановления.', 'invalid_payload')
    try:
        request_id = str(uuid.UUID(str(data.get('request_id', ''))))
    except (ValueError, AttributeError):
        raise RestorationError('Не указан корректный идентификатор операции.', 'invalid_request_id')
    target = data.get('target_status')
    reason = data.get('reason')
    if not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > 2000:
        raise RestorationError('Укажите причину восстановления (до 2000 символов).', 'invalid_reason')
    reason = reason.strip()
    if not isinstance(target, str) or target not in TARGETS:
        raise RestorationError('Недопустимый статус восстановления.', 'invalid_target')
    raw_deadline = data.get('deadline')
    payload_hash = hashlib.sha256(json.dumps({'target': target, 'reason': reason, 'deadline': raw_deadline}, sort_keys=True).encode()).hexdigest()
    try:
        order = Order.objects.select_for_update(of=('self',)).select_related('client', 'expert').get(pk=order_id)
    except Order.DoesNotExist:
        raise RestorationError('Заказ не найден.', 'not_found', 404)
    previous = AdminActionLog.objects.filter(action='order_restored', object_type='order', object_id=str(order.pk), actor=actor, meta__request_id=request_id).first()
    if previous:
        if previous.meta.get('payload_hash') != payload_hash:
            raise RestorationError('Эта операция уже выполнена с другими параметрами.', 'idempotency_conflict', 409)
        return order, previous, True
    settlement = Settlement.objects.select_for_update().filter(order=order).first()
    user_ids = {order.client_id, order.expert_id}
    if settlement: user_ids.add(settlement.fee_recipient_id)
    users = {u.pk:u for u in User.objects.select_for_update().filter(pk__in=[v for v in user_ids if v]).order_by('pk')}
    order.client = users[order.client_id]
    if order.expert_id: order.expert = users[order.expert_id]
    state, digest = _state(order, settlement)
    if state['blocked']:
        raise RestorationError(' '.join(state['blocked']), 'restore_blocked', 409)
    try:
        signed = signing.loads(data.get('preview_token', ''), salt=SALT, max_age=900)
    except (signing.BadSignature, TypeError):
        raise RestorationError('Проверка устарела. Обновите данные перед подтверждением.', 'stale_preview', 409)
    if signed != {'order': order.pk, 'actor': actor.pk, 'digest': digest}:
        raise RestorationError('Заказ или его резерв изменился. Обновите данные перед подтверждением.', 'stale_preview', 409)
    if target not in state['targets']:
        raise RestorationError('Этот статус не подходит текущему назначению исполнителя.', 'invalid_target')
    deadline = order.deadline
    if raw_deadline is not None:
        if not isinstance(raw_deadline, str): raise RestorationError('Укажите корректный срок сдачи.', 'invalid_deadline')
        try:
            deadline = parse_datetime(raw_deadline)
        except ValueError:
            deadline = None
        if deadline is None or timezone.is_naive(deadline): raise RestorationError('Срок должен содержать дату, время и часовой пояс.', 'invalid_deadline')
    if deadline is None or deadline <= timezone.now():
        raise RestorationError('Старый срок истёк. Укажите новый срок сдачи в будущем.', 'deadline_required')
    old_status, old_deadline, old_created_at = order.status, order.deadline, order.created_at
    order.status, order.deadline = target, deadline
    fields = ['status', 'deadline', 'updated_at']
    if target == 'new':
        order.created_at = timezone.now(); fields.append('created_at')
    order.save(update_fields=fields)
    actor_name = actor.get_full_name() or actor.username
    audit = AdminActionLog.objects.create(
        actor=actor, target_user=order.client, action='order_restored', object_type='order', object_id=str(order.pk),
        description=f'Заказ №{order.pk} восстановлен: {old_status} → {target}. Причина: {reason}',
        meta={'request_id': request_id, 'payload_hash': payload_hash, 'actor_name': actor_name,
              'old_status': old_status, 'new_status': target, 'reason': reason,
              'old_deadline': old_deadline.isoformat() if old_deadline else None, 'new_deadline': deadline.isoformat(),
              'original_created_at': old_created_at.isoformat(), 'new_created_at': order.created_at.isoformat(),
              'active_hold_preserved': state['active_hold'], 'money_moved': False},
    )
    OrderComment.objects.create(order=order, author=actor,
        text=f'Администратор {actor_name} восстановил заказ: {order.get_status_display()}. Причина: {reason}')
    for recipient in {order.client_id: order.client, **({order.expert_id: order.expert} if order.expert_id else {})}.values():
        NotificationService.create_notification(recipient=recipient, type=NotificationType.STATUS_CHANGED,
            title=f'Заказ №{order.pk} восстановлен',
            message=f'Заказ восстановлен администратором. Статус: {order.get_status_display()}. Причина: {reason}',
            related_object_id=order.pk, related_object_type='order',
            data={'order_id': order.pk, 'old_status': old_status, 'new_status': target, 'restoration_id': audit.pk, 'target': f'/orders/{order.pk}'})
    return order, audit, False
