"""Search generated public usernames without confusing their suffix with a user ID."""
import re

from django.db.models import Q


def display_username_query(users, term):
    """Use the canonical model property and retain all alias collisions."""
    term = term.strip().lstrip('@#').strip().lower()
    if not term or not re.fullmatch(r'(?:user)?[0-9]{1,4}|user', term):
        return Q(pk__in=[])
    candidates = users.select_related(None).filter(has_custom_username=False).only(
        'id', 'username', 'email', 'has_custom_username',
    )
    ids = [user.pk for user in candidates.iterator()
           if term in user.display_username.lower()]
    return Q(pk__in=ids)
