#!/bin/bash
# Выкладка одного коммита из main на прод: бэкап базы -> сборка -> миграции ->
# перезапуск -> проверка -> автоматический откат при неудаче.
# Незакоммиченные правки на сервере НЕ затираются: скрипт просто отказывается.
#
#   ci_deploy.sh <sha>           выложить коммит
#   DRY_RUN=1 ci_deploy.sh <sha> только проверки, ничего не меняет
set -euo pipefail

ROOT=${OKO_ROOT:-/root/OkoZnaniy}
BACKUPS=${OKO_BACKUPS:-/var/backups/okoznaniy}
BASE_URL=${OKO_BASE_URL:-https://okoznaniy.ru}
LOCK=${OKO_LOCK:-/run/oko-deploy.lock}
SERVICES="backend celery celery-beat frontend max-bot vk-order-bot"
HEALTH_TRIES=${HEALTH_TRIES:-36}
HEALTH_PAUSE=${HEALTH_PAUSE:-5}

log() { echo "$(date -u +%FT%TZ) $*"; }
die() { log "DEPLOY_REFUSED: $*" >&2; exit 1; }

images() { local s; for s in $SERVICES; do echo "okoznaniy-$s"; done; }

healthy() {
  local i s state ok
  for ((i = 0; i < HEALTH_TRIES; i++)); do
    ok=1
    for s in $SERVICES nginx postgres redis; do
      state=$(docker compose ps --format '{{.State}} {{.Health}}' "$s" 2>/dev/null || true)
      case "$state" in
        "running "|"running healthy") ;;
        *) ok=0 ;;
      esac
    done
    if [ "$ok" = 1 ] &&
      curl -fsS --max-time 10 -o /dev/null "$BASE_URL/api/health/" &&
      curl -fsS --max-time 10 -o /dev/null "$BASE_URL/"; then
      return 0
    fi
    sleep "$HEALTH_PAUSE"
  done
  return 1
}

rollback() {
  log "ROLLBACK to ${PREVIOUS:0:8}"
  git checkout -q -B production "$PREVIOUS"
  local image
  for image in $(images); do
    if docker image inspect "$image:rollback" >/dev/null 2>&1; then
      docker tag "$image:rollback" "$image:latest"
    fi
  done
  # shellcheck disable=SC2086
  docker compose up -d --no-deps $SERVICES
  if healthy; then log "ROLLBACK_OK"; else log "ROLLBACK_UNHEALTHY: нужен человек"; fi
  log "Миграции автоматически не откатываются. Дамп базы до выкладки: $DUMP"
}

main() {
  local sha=${1:-${SSH_ORIGINAL_COMMAND:-}}
  [[ $sha =~ ^[0-9a-f]{40}$ ]] || die "ожидается полный SHA коммита"

  exec 9>"$LOCK"
  flock -n 9 || die "другая выкладка уже идёт"
  cd "$ROOT"

  local dirty
  dirty=$(git status --porcelain --untracked-files=no)
  [ -z "$dirty" ] || die "на сервере есть незакоммиченные правки ($(echo "$dirty" | wc -l) файлов), сначала закоммитьте их"

  git fetch -q origin main
  git merge-base --is-ancestor "$sha" origin/main || die "коммит ${sha:0:8} не из origin/main"
  PREVIOUS=$(git rev-parse HEAD)
  git merge-base --is-ancestor "$PREVIOUS" "$sha" ||
    die "на сервере есть коммиты, которых нет в ${sha:0:8}: выкладка потеряла бы их"

  if [ "${DRY_RUN:-0}" = 1 ]; then
    log "DRY_RUN_OK ${PREVIOUS:0:8} -> ${sha:0:8}"
    return 0
  fi

  umask 077
  mkdir -p "$BACKUPS"
  DUMP="$BACKUPS/predeploy-$(date -u +%Y%m%d-%H%M%S)-${sha:0:8}.dump"
  docker compose exec -T postgres pg_dump -U postgres -d oko_db -Fc </dev/null >"$DUMP"
  [ -s "$DUMP" ] || die "пустой дамп базы"
  log "backup: $DUMP"
  ls -1t "$BACKUPS"/predeploy-*.dump | tail -n +15 | xargs -r rm -f --

  local image
  for image in $(images); do
    if docker image inspect "$image:latest" >/dev/null 2>&1; then
      docker tag "$image:latest" "$image:rollback"
    fi
  done

  umask 022
  git checkout -q -B production "$sha"

  # Пока идёт сборка, старые контейнеры продолжают работать
  # shellcheck disable=SC2086
  if ! { docker compose config -q && docker compose build $SERVICES; }; then
    log "сборка не удалась"; rollback; exit 1
  fi

  # Миграции один раз и до перезапуска, чтобы сервисы не выполняли их наперегонки
  if ! docker compose run --rm --no-deps -T --entrypoint python backend manage.py migrate --noinput </dev/null; then
    log "миграции не прошли"; rollback; exit 1
  fi

  # shellcheck disable=SC2086
  if ! { docker compose up -d --no-deps $SERVICES &&
    docker compose exec -T nginx nginx -t </dev/null &&
    docker compose exec -T nginx nginx -s reload </dev/null &&
    healthy; }; then
    log "проверка после выкладки не прошла"; rollback; exit 1
  fi

  log "DEPLOY_OK ${sha:0:8}"
}

# Всё в функции: bash прочитает файл целиком до того, как git checkout его заменит
main "$@"; exit
