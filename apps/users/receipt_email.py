from .models import User


def remember_receipt_email(user, email) -> bool:
    """Почту из чека или соцсети кладём в профиль, только если в профиле почты нет
    и она не занята другим аккаунтом. Иначе на одну почту окажутся два аккаунта,
    и вход по почте и сброс пароля для неё перестанут работать."""
    email = (email or '').strip()
    if not email or (user.email or '').strip():
        return False
    if User.objects.filter(email__iexact=email).exclude(pk=user.pk).exists():
        return False
    user.email = email
    user.save(update_fields=['email'])
    return True
