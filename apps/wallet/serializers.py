from rest_framework import serializers
from apps.orders.models import Transaction


class WalletBalanceSerializer(serializers.Serializer):
    balance = serializers.DecimalField(max_digits=12, decimal_places=2)
    frozen_balance = serializers.DecimalField(max_digits=12, decimal_places=2)
    pending_balance = serializers.DecimalField(max_digits=12, decimal_places=2)
    debt_balance = serializers.DecimalField(max_digits=12, decimal_places=2)
    available_balance = serializers.DecimalField(max_digits=12, decimal_places=2)
    # Сколько заказчик держит в резерве по незавершённым заказам.
    reserved_on_orders = serializers.DecimalField(
        max_digits=12, decimal_places=2, required=False)


class WalletStatsSerializer(serializers.Serializer):
    total_topup = serializers.DecimalField(max_digits=12, decimal_places=2)
    total_spent = serializers.DecimalField(max_digits=12, decimal_places=2)
    total_earned = serializers.DecimalField(max_digits=12, decimal_places=2)


class WalletTransactionSerializer(serializers.ModelSerializer):
    type_display = serializers.SerializerMethodField()
    description = serializers.SerializerMethodField()
    direction = serializers.SerializerMethodField()
    order_id = serializers.IntegerField(read_only=True)

    class Meta:
        model = Transaction
        fields = [
            'id', 'amount', 'type', 'type_display', 'direction',
            'description', 'order_id', 'balance_after', 'timestamp',
        ]

    def _is_reserve_transfer(self, obj):
        if obj.type != 'release' or obj.balance_after is None:
            return False
        if not hasattr(obj, '_wallet_reserve_transfer'):
            previous = Transaction.objects.filter(
                user_id=obj.user_id, pk__lt=obj.pk,
            ).order_by('-pk').values_list('balance_after', flat=True).first()
            obj._wallet_reserve_transfer = previous is not None and previous == obj.balance_after
        return obj._wallet_reserve_transfer

    def get_type_display(self, obj):
        if self._is_reserve_transfer(obj):
            return 'Передано исполнителю из резерва'
        return obj.get_type_display()

    def get_description(self, obj):
        if self._is_reserve_transfer(obj):
            return 'Передано исполнителю из резерва. Баланс не изменился.' + (
                f' {obj.description}' if obj.description else ''
            )
        return obj.description

    def get_direction(self, obj) -> str:
        if self._is_reserve_transfer(obj):
            return 'neutral'
        income = {'topup', 'payout', 'refund', 'partner_payout', 'commission', 'escrow_credit'}
        return 'in' if obj.type in income else 'out'


class TopupRequestSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=100)
    payment_method = serializers.ChoiceField(
        choices=['tbank', 'sberpay_qr', 'sberbank', 'card', 'sbp', 'yookassa'],
        default='sberpay_qr',
    )
    # Нужна только тем, у кого в профиле нет ни почты, ни телефона:
    # без контакта чек по 54-ФЗ не сформировать.
    receipt_email = serializers.EmailField(required=False, allow_blank=True)


import re


class WithdrawRequestSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=100)
    card_number = serializers.CharField(max_length=32)

    def validate_card_number(self, value):
        digits = re.sub(r'\D', '', value)
        if len(digits) < 16 or len(digits) > 19:
            raise serializers.ValidationError('Введите корректный номер карты')
        return digits
