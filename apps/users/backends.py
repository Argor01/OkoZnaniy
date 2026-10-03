from django.contrib.auth.backends import ModelBackend
from django.contrib.auth import get_user_model
from django.core.exceptions import PermissionDenied

User = get_user_model()


class EmailOrUsernameBackend(ModelBackend):
    # Never select an arbitrary account when an email is shared.
    def authenticate(self, request, username=None, password=None, **kwargs):
        if username is None or password is None:
            return None
        identifier = username.strip()
        users = User.objects.filter(email__iexact=identifier) if '@' in identifier else User.objects.filter(username=identifier)
        candidates = list(users[:2])
        if len(candidates) > 1:
            User().set_password(password)
            raise PermissionDenied('Ambiguous email: use the account username.')
        if not candidates:
            User().set_password(password)
            return None
        user = candidates[0]
        if user.check_password(password) and self.user_can_authenticate(user):
            return user
        return None
