import hashlib
from django.db import connection


def lock_identity(value):
    key = int.from_bytes(hashlib.sha256(value.encode()).digest()[:8], 'big', signed=True)
    with connection.cursor() as cursor:
        cursor.execute('SELECT pg_advisory_xact_lock(%s)', [key])
