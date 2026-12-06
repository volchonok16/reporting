# Dogtags Manager в Reporting

Dogtags запускается вместе с Reporting и доступен во вкладке на `https://t2product.ru`. Вход и права проверяет Reporting; отдельного логина нет. Архив общий для пользователей с доступом к вкладке.

## Запуск на сервере

Дополнительные переменные Dogtags для новой установки не требуются. Модуль включён по умолчанию. Backend ходит на `http://dogtags-api:8000`; в той же сети контейнер отвечает и на `reporting-dogtags-api`. Публичный Origin наследуется из `APP_PUBLIC_URL` Reporting (`https://t2product.ru`).

База Dogtags — **отдельная БД `dogtags` на общем PostgreSQL Reporting** (не отдельный контейнер). Роль приложения `dogtags` получает пароль из secret volume; пользователи `alex` и `ivan` имеют полные права на эту БД. RabbitMQ по-прежнему отдельный, со своим случайным паролем.

Используйте актуальные исходники, прежнее имя Compose-проекта и настроенный HTTPS Reporting, например `APP_PUBLIC_URL=https://t2product.ru`. Это общая настройка платформы. При смене адреса повторите штатное развёртывание. Для совместимости со старым HTTP-развёртыванием Reporting API Dogtags использует прежний приватный loopback Origin между контейнерами; публичные HTTP origins в Dogtags не разрешаются. Это не добавляет TLS к HTTP-сайту: для публичного t2product.ru используйте HTTPS.

### Закрытый контур

Подготовьте общий offline-bundle Reporting для архитектуры сервера. Dogtags включён в него по умолчанию. Отдельный архив и второй Compose-проект не нужны. В поставке должны быть:

- `reporting/dogtags-manager:reporting-v2`;
- `reporting/dogtags-rabbitmq:4.2`;
- общий `reporting/postgres:16-alpine` (БД `dogtags` создаётся при старте модуля).

Из корня проекта на сервере, подставив путь к архиву:

```bash
sudo bash scripts/offline-deploy.sh /path/to/reporting-offline.tar --with-ssl --t2product --tunnel
```

TLS-сертификаты должны быть подготовлены для серверного nginx. Скрипт загружает готовые образы и запускает стек без скачивания зависимостей из закрытого контура.

### Сервер с доступом к зависимостям

```bash
bash scripts/compose-up.sh prod --build
sudo bash deploy/setup-nginx-ssl.sh --t2product
```

Одноразовый `dogtags-secrets` создаёт секреты без подключения к сети. `dogtags-db-prepare` создаёт роль/БД `dogtags` на Reporting PostgreSQL и выдаёт права `alex`/`ivan`. `dogtags-init` применяет миграции и первоначальные правила, затем запускаются API и обработчики. Существующие правила и архив сохраняются.

## Безопасность и изоляция

Пароли генерируются независимо криптографическим генератором: по 48 случайных байт. Они не входят в исходники, образы или Docker-конфигурацию окружения сервисов-потребителей. Файлы имеют права `0400`, каталоги — `0700`; потребители получают их только на чтение. При запуске значения загружаются в окружение самих процессов, поэтому root-администратор или владелец доступа к Docker всё равно может их прочитать.

Секрет роли БД хранится в volume `dogtags-postgres-secrets`, секрет очереди — в `dogtags-rabbitmq-secrets`. Контейнер подготовки секретов не ходит в сеть и завершается до остальных компонентов Dogtags.

Очередь и Python-зависимости Dogtags отделены от остальных приложений. Долговечные байты артефактов хранятся в PostgreSQL (`storage_blobs` в БД `dogtags`); staging и Path-кэш — в volume `dogtags-scratch`. Порты сервисов Dogtags не публикуются на сервере. Подключение к БД — через общий инстанс Reporting (`127.0.0.1:${POSTGRES_PORT}`), база `dogtags`. Пользователи работают через HTTPS и авторизацию Reporting; Dogtags сохраняет проверку CSRF. Cookie ограничена путём `/api/dogtags-manager`.

Приватные Docker-сети не заменяют защиту сервера, HTTPS и контроль доступа к Docker. Эта интеграция не является аудитом безопасности всей платформы.

## Фоновая обработка

RabbitMQ хранит очередь и возвращает неподтверждённые задания после сбоя обработчика. PostgreSQL хранит состояние и аренду задания, предотвращая публикацию результата устаревшей попыткой.

Dispatcher проверяет задания раз в секунду вместо прежних 10 секунд. Это сокращает ожидание выдачи задания; время обработки файла зависит от его размера и ресурсов сервера. Worker выполняет до `PROCESSING_SLOTS` заданий одновременно (по умолчанию 2, совпадает с Celery `--concurrency`), имеет лимит 2 CPU и 4 GiB памяти; DuckDB ограничен 1 GiB на задачу. Scratch-кэш blob ограничен `BLOB_CACHE_MAX_BYTES` (по умолчанию 2 GiB) с LRU-вытеснением. Обработка выполняется отдельно от backend Reporting.

## Обновление существующей установки

Если Dogtags ещё не запускался на сервере, перенос не нужен.

Если он уже работает с ранее заданными паролями, оставьте `REPORTING_DOGTAGS_POSTGRES_PASSWORD` и `REPORTING_DOGTAGS_RABBITMQ_PASSWORD` в окружении на первое обновление. Подготовка импортирует их в постоянные secret volumes. После успешного запуска эти строки можно удалить из `.env`. Несовпадение с уже сохранённым секретом останавливает запуск; автоматической смены пароля нет.

Если найдены существующие данные очереди, но нет сохранённого секрета или прежнего пароля, подготовка завершится ошибкой вместо генерации нового несовместимого пароля.

Удалите прежнее `REPORTING_DOGTAGS_ENABLED=0`, если модуль был явно выключен. Флаг со значением 0 остаётся способом аварийного отключения. Прежний `DOGTAGS_MANAGER_ORIGIN` остаётся необязательным переопределением; удалите его для наследования адреса Reporting.

Перед обновлением сохраняйте согласованный backup БД `dogtags` (логический dump), файлов и secret volumes. При восстановлении или смене Compose-проекта переносите их вместе; сохраняйте имя узла RabbitMQ. Не выполняйте `down -v` для рабочих данных. Volumes: `dogtags-rabbitmq-data`, `dogtags-artifacts`, `dogtags-scratch`, `dogtags-postgres-secrets`, `dogtags-rabbitmq-secrets`. Том `dogtags-postgres-data` больше не используется (устаревший отдельный PostgreSQL).

### Перенос артефактов с диска в `storage_blobs`

После обновления кода и alembic `0015`–`0018` (метаданные, индексы, чанки и `chunk_count` создаются в `dogtags-init`):

1. Импорт существующих объектов (идемпотентно):  
   `"${COMPOSE[@]}" exec dogtags-api python -m app.storage.migrate_objects_to_db`  
   (`Settings` читает `POSTGRES_PASSWORD_FILE`, отдельный `runtime_secrets run` не обязателен.)
2. Убедиться, что `STORAGE_BACKEND=postgres` (значение по умолчанию в compose) и перезапустить `dogtags-api` / `dogtags-worker` / `dogtags-dispatcher`.
3. Smoke: загрузить CSV, дождаться обработки, скачать комплект; `SELECT count(*) FROM storage_blobs`.
4. Откат при необходимости: `REPORTING_DOGTAGS_STORAGE_BACKEND=local` и рестарт (нужен непустой volume `dogtags-artifacts`).

### Миграция с отдельного контейнера `dogtags-postgres`

1. Снимите dump: `docker exec reporting-dogtags-postgres-1 pg_dump -U dogtags -d dogtags --no-owner --no-acl > dogtags.dump.sql`
2. Обновите compose и выполните `bash scripts/compose-up.sh …`
3. После `dogtags-db-prepare` / `dogtags-init` при необходимости восстановите данные в БД `dogtags` на Reporting PostgreSQL
4. Остановите и удалите контейнер/том старого `dogtags-postgres` (не трогая `dogtags-postgres-secrets`)

### Ошибка при первом импорте прежних паролей

Этот порядок применим только к неудачному первому импорту, когда оба прежних действующих пароля известны и проверены. Для установки с автоматически созданными паролями он не подходит: удаление единственных секретов лишит доступа к данным.

Исправьте прежние значения в серверном `.env`. До повторного импорта остановите и удалите только контейнеры Dogtags, сохранив data volumes:

```bash
source scripts/resolve-compose.sh offline-tunnel
"${COMPOSE[@]}" stop dogtags-api dogtags-worker dogtags-dispatcher dogtags-init dogtags-db-prepare dogtags-rabbitmq dogtags-secrets
"${COMPOSE[@]}" rm -f dogtags-api dogtags-worker dogtags-dispatcher dogtags-init dogtags-db-prepare dogtags-rabbitmq dogtags-secrets
```

По конфигурации Compose определите фактические имена volumes `dogtags-postgres-secrets` и `dogtags-rabbitmq-secrets` с учётом имени проекта или external overrides. Удалите только эти два ошибочно импортированных secret volumes, затем повторите штатное развёртывание с проверенными прежними паролями. Не удаляйте `dogtags-rabbitmq-data`, `dogtags-artifacts` или `dogtags-scratch`; не используйте `down -v`.

Первый импорт сохраняет предоставленные значения до запуска RabbitMQ и подготовки БД. Он не подтверждает правильность прежних паролей: это проверяется подключением приложения и обработчиком очереди после старта сервисов.

## Проверка после запуска

Из корня проекта на сервере в Bash:

```bash
source scripts/resolve-compose.sh offline-tunnel
"${COMPOSE[@]}" ps -a
"${COMPOSE[@]}" exec dogtags-api python -c \
  "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/api/health').read().decode())"
curl --fail https://t2product.ru/api/health
```

Подключение к БД с хоста (DBeaver): host `127.0.0.1`, port `${POSTGRES_PORT}` (часто `5433`), database `dogtags`, user `alex` / `ivan`.

Для установки с доступом к зависимостям выберите режим `prod`. Адрес `127.0.0.1` относится к проверке внутри контейнера на сервере.

`dogtags-secrets` и `dogtags-db-prepare` / `dogtags-init` должны завершиться с кодом 0; API и RabbitMQ — быть healthy; worker и dispatcher — работать. После входа в Reporting обработайте синтетический CSV и скачайте результат. Полный порядок приёмки: [verification.md](verification.md).

Фактическую готовность `t2product.ru` подтверждает серверная приёмка. Известные ошибки исходных domain-тестов Dogtags и общего TypeScript-check Reporting остаются отдельными ограничениями, описанными в документе приёмки.
