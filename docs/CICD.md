# CI/CD

| Файл | Когда запускается | Что делает |
|---|---|---|
| `.github/workflows/ci.yml` | pull request, push в `dev`, перед выкладкой | запрет секретов в git, все тесты Django, проверка миграций, сборка фронтенда и образов |
| `.github/workflows/deploy.yml` | push в `main` | CI, затем выкладка этого коммита (после подтверждения) |
| `.github/workflows/e2e.yml` | вручную | Playwright |
| `scripts/ci_deploy.sh` | на сервере | бэкап базы, сборка, миграции, перезапуск, проверка, откат |

Скрипт отказывается работать, если на сервере есть незакоммиченные правки или коммиты,
которых нет в выкладываемой версии. Миграции при откате не отменяются: дамп базы до
каждой выкладки лежит в `/var/backups/okoznaniy/` (последние 14).

После включения **код на сервере руками не правят**: изменения идут через pull request.

## Включение (по порядку)

1. **Секреты.** Репозиторий сделать приватным. Заменить всё, что было в `.env.bak_live`,
   убрать файл из git: `git rm --cached .env.bak_live`. Удаление из текущей версии
   не убирает его из истории, поэтому замена ключей обязательна.
2. **Зафиксировать состояние сервера** в отдельной ветке, проверить список файлов,
   открыть pull request в `main`, дождаться зелёного CI.
3. **Ключ только для выкладки** (на своём компьютере):
   `ssh-keygen -t ed25519 -f oko_deploy -N "" -C github-deploy`
4. **На сервере** (путь вне репозитория, чтобы push не менял сам сценарий выкладки):
   `install -m 755 /root/OkoZnaniy/scripts/ci_deploy.sh /usr/local/sbin/oko-deploy`
   и строка в `/root/.ssh/authorized_keys`:
   `restrict,command="/usr/local/sbin/oko-deploy" ssh-ed25519 AAAA... github-deploy`
5. **GitHub → Settings → Environments → production:** включить Required reviewers,
   добавить секреты `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` (содержимое `oko_deploy`),
   `DEPLOY_KNOWN_HOSTS` (вывод `ssh-keyscan -t ed25519 <хост>`, сверить отпечаток с сервером).
6. **GitHub → Settings → Branches:** для `main` требовать pull request и успешный CI.
7. Пробный запуск на сервере: `DRY_RUN=1 /usr/local/sbin/oko-deploy <sha>`.
8. **GitHub → Settings → Variables:** `DEPLOY_ENABLED=true`.

Обновление самого сценария выкладки: повторить шаг 4.
