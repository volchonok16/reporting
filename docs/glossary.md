# Глоссарий базы данных reporting

Описание **всех таблиц**, **полей** и **представлений** PostgreSQL-базы `reporting`. Имена полей одинаковы для задач из Jira, TFS, Trello и прочих систем; сырые значения источника хранятся отдельно там, где это указано.

На том же инстансе PostgreSQL есть отдельная БД **`dogtags`** (Dogtags Manager): схема управляется alembic модуля `dogtags-manager`, не миграциями `db/migrations/*`. Пользователи `alex` и `ivan` имеют полные права и на `reporting`, и на `dogtags`. Долговечные байты артефактов — таблица `storage_blobs` (см. ниже); staging и кэш Path — volume `dogtags-scratch`. См. [docker.md](docker.md), [dogtags-manager/README.md](../dogtags-manager/README.md).

**Связанные документы:** [teams.md](teams.md) · [database-overview.md](database-overview.md) · [data-dictionary.md](data-dictionary.md) · [auth-and-roles.md](auth-and-roles.md) · [admin-guide.md](admin-guide.md) · [documentation-gaps.md](documentation-gaps.md) · DDL: [../db/schema.sql](../db/schema.sql)

---

## Термины

| Термин | Значение |
|--------|----------|
| **Каноническое поле** | Поле в нашей БД с фиксированным именем (`start_date`, `title`, `team_id` и т.д.) |
| **Поле источника** | Имя поля в Jira/TFS/Trello; задаётся в `field_mapping.source_field_path` |
| **Канонический статус** | Единый статус из справочника `canonical_status` |
| **Каноническая команда** | Запись в справочнике `team`; код задаёт ETL, без seed в схеме |
| **Сырой статус** | Статус как в источнике (`task.source_status`, список Trello, State в TFS) |
| **Сырая команда** | Значение до нормализации (`task.source_team`: доска, тег, area) |
| **Категория статуса** | Группа для отчётов: `backlog`, `active`, `waiting`, `done`, `cancelled` |
| **Внешний ID** | Идентификатор задачи/комментария в исходной системе |
| **ЗНИ** | Запрос на изменение (TFS: `Запрос на изменение`); в БД `task_type = change_request` |
| **Продукт** | Карточка TFS типа `Продукт` в области `Tele2\B2B Product`; в БД `task_type = product`, дочерние ЗНИ через `parent_task_id`; **Владелец проекта** = **Заказчик ЗНИ** (`Logrocon.PO` → `extra_json.customer_name` / `project_owner`); `board_code` / `board_name` — доска по `System.AreaPath`; в Excel-выгрузке ЗНИ — колонка **«Продукт»** (`номер: название`, ссылка на TFS) |
| **Ошибка** | Дефект TFS (`Ошибка`); в БД `task_type = error`, связь с ЗНИ через `parent_task_id` |
| **ETL / синхронизация** | Выгрузка из TFS в `task`; аудит в `sync_run` |

---

## Команды — краткий обзор

Подробно: **[teams.md](teams.md)**.

| Сущность | Назначение |
|----------|------------|
| `team` | Справочник команд (пустой до ETL) |
| `task.team_id` | **Главное поле** для фильтрации в отчётах |
| `task.source_team` | Сырое значение из API |
| `project.team_id` | Команда по умолчанию для доски/проекта |
| `source_team_mapping` | Правила: доска / тег / area → `team_id` |

Одна каноническая команда может объединять задачи из Jira и TFS. Записи в `team` создаёт ETL; правила — в `source_team_mapping` (доска, тег и т.д.).

**Миграции схемы** `reporting` выполняются от пользователя `reporting` (владелец таблиц), не от `alex`/`ivan`. После миграций или DDL от backend — `bash scripts/grant-db-users.sh` (права alex/ivan на таблицы `reporting` и, если есть, `dogtags`). См. [docker.md](docker.md).

---

## source_system — внешние системы

Реестр систем, из которых загружаются задачи.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | smallserial | Первичный ключ |
| `code` | varchar(32) | Уникальный код системы: `jira`, `tfs`, `trello`, `other` |
| `name` | varchar(128) | Человекочитаемое название («Atlassian Jira») |
| `base_url` | text | Базовый URL инстанса (для ссылок и ETL) |
| `is_active` | boolean | Участвует ли система в синхронизации |
| `created_at` | timestamptz | Дата добавления записи в справочник |

---

## canonical_status — единые статусы

Нормализованные статусы для отчётов и расчёта времени. Все источники приводятся сюда через `source_status_mapping`.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | serial | Первичный ключ |
| `code` | varchar(64) | Уникальный код: `backlog`, `in_progress`, `done` и т.д. |
| `name` | varchar(128) | Отображаемое имя («В работе», «Готово») |
| `category` | varchar(32) | Категория для аналитики: `backlog` — время в бэклоге; `active` — в работе; `waiting` — ожидание/блок; `done` / `cancelled` — завершение |
| `sort_order` | int | Порядок на диаграммах и в отчётах |
| `is_terminal` | boolean | `true` — задача считается завершённой (не попадает в «открытые») |

**Предзаполненные коды:** `backlog`, `todo`, `in_progress`, `in_review`, `blocked`, `done`, `cancelled`.

---

## source_status_mapping — маппинг статусов источника

Соответствие названия статуса в Jira/TFS/Trello нашему `canonical_status`.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | serial | Первичный ключ |
| `source_system_id` | smallint | Ссылка на `source_system` |
| `source_status_name` | varchar(255) | Имя статуса в источнике (например «In Progress», имя списка Trello) |
| `canonical_status_id` | int | Целевой канонический статус |
| `project_external_key` | varchar(64) | Ключ проекта, если маппинг только для него; `NULL` — для всей системы |

---

## field_mapping — маппинг полей источника

Правила преобразования полей внешней системы в канонические поля `task` и связанных сущностей. Заполняется на этапе интеграции.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | serial | Первичный ключ |
| `source_system_id` | smallint | Система-источник |
| `source_entity` | varchar(64) | Тип сущности в API: `issue`, `work_item`, `card`, `comment` |
| `source_field_path` | varchar(255) | Путь к полю в ответе API (например `fields.customfield_10001`, `System.State`) |
| `canonical_field` | varchar(128) | Имя целевого поля у нас: `title`, `start_date`, `story_points` |
| `transform_rule` | text | Опциональное правило преобразования (формула, справочник, формат даты) |
| `is_required` | boolean | Обязательно ли поле при загрузке |
| `notes` | text | Комментарий для администратора / аналитика |

---

## team — команда (каноническая)

Единый справочник команд для фильтрации в отчётах. **Без начальных данных** — команды добавляет ETL/скрипт.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `code` | varchar(64) | Уникальный slug; задаёт скрипт загрузки |
| `name` | varchar(255) | Отображаемое имя |
| `is_active` | boolean | Учитывается в отчётах |
| `created_at` | timestamptz | Дата создания записи |

---

## source_team_mapping — определение команды из источника

Правила для ETL: по какому признаку в Jira/TFS/Trello назначить `team_id`. Заполняется позже (доска, тег, area path и т.д.).

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | serial | Первичный ключ |
| `source_system_id` | smallint | Источник |
| `team_id` | bigint | Целевая команда |
| `match_type` | varchar(32) | Тип признака: `board_name`, `tag`, `label`, `iteration_path`, `area_path`, `project_key`, `component` |
| `match_value` | varchar(500) | Значение или шаблон |
| `is_regex` | boolean | `match_value` — регулярное выражение |
| `project_external_key` | varchar(64) | Ограничение правила проектом; `NULL` — глобально |
| `priority` | int | Приоритет при нескольких совпадениях (больше = важнее) |
| `is_active` | boolean | Правило активно |
| `notes` | text | Комментарий |

Правила в `source_team_mapping` заполняются вместе со скриптом ETL (доска, тег, area path).

---

## zni_board — конфиг досок ЗНИ

Список досок для синка TFS и UI. Seed: `db/migrations/043_zni_boards.sql`. Backend загружает активные строки в кэш при старте (`load_boards`).

| Поле | Тип | Описание |
|------|-----|----------|
| `code` | varchar(64) PK | Стабильный ключ (`digital_streams_b2b`, `b2b_product_core`, …) |
| `alias` | varchar(255) | Короткое имя в UI: Digital, CORE, Bercut, ESB, CRM… (`BoardOut.displayName`). Несколько строк с одним alias — одна вкладка; синк и дашборд объединяют все `area_path` |
| `board_name` | varchar(255) | Имя доски / значение `task.source_team` |
| `area_path` | varchar(500) | `System.AreaPath` для WIQL |
| `sync_tags` | text | Теги синка ЗНИ через запятую |
| `sync_tags_match` | text | `any` (по умолчанию) — достаточно любого тега из `sync_tags`; `all` — ЗНИ должна иметь **все** перечисленные теги (напр. `b2b_product,УКП_приоритет`) |
| `other_tags` | text | Другие теги (алиасы тегов) через запятую |
| `exclude_sync_tags` | text | Исключающие теги через запятую (`EFO,not_product`) |
| `exclude_sync_states` | text | Исключающие статусы через запятую |
| `error_sync_tags` | text | Теги ошибок через запятую |
| `project` / `project_id` / `team_id` | varchar | TFS Team Project и GUID |
| `launching_soon_states` / `launched_states` / `in_progress_states` | text | Статусы метрик через запятую |
| `launching_soon_triage_values` | text | Значения Triage для «Скоро запуск» |
| `incident_error_area_path` | varchar | Area инцидентов (Bercut) |
| `incident_error_sync_tags` | text | Теги инцидентов через запятую |
| `sort_order` | int | Порядок в селекте досок |
| `is_active` | boolean | Участвует в синке и UI |
| `include_in_all_boards` | boolean | Вкладка «Все доски». `true` по умолчанию. `false` — ЗНИ этой строки не попадают в «Все доски», своя вкладка и синк остаются. Миграция `085_zni_board_include_in_all.sql` |

---

## person — человек (исполнитель, автор)

Единый профиль человека независимо от учёток в Jira/TFS/Trello.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `email` | varchar(255) | Email (уникальный, если задан) |
| `display_name` | varchar(255) | Отображаемое имя |
| `is_active` | boolean | Учитывается ли в отчётах |
| `created_at` | timestamptz | Дата появления в БД |

---

## person_external — учётка во внешней системе

Связь одного `person` с ID пользователя в конкретной системе (для маппинга assignee/reporter при ETL).

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `person_id` | bigint | Ссылка на `person` |
| `source_system_id` | smallint | Система, где существует учётка |
| `external_user_id` | varchar(255) | ID пользователя в API источника |
| `external_username` | varchar(255) | Логин или имя в источнике |

---

## project — проект / пространство / доска

Контейнер задач в источнике. Один проект принадлежит одной `source_system`.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `source_system_id` | smallint | Откуда загружен проект |
| `external_key` | varchar(64) | Ключ в источнике: Jira project key, id доски Trello, имя проекта TFS |
| `name` | varchar(255) | Название проекта |
| `team_id` | bigint | Команда по умолчанию для проекта; fallback, если у задачи не задан `task.team_id` |
| `is_active` | boolean | Участвует в синхронизации |
| `created_at` | timestamptz | Дата первой загрузки |

**Соответствие:** Jira — Project; TFS — Team Project; Trello — Board.

Если все задачи доски относятся к одной команде — достаточно `project.team_id`. Если команда различается по задачам — ETL заполняет `task.team_id` по `source_team_mapping`.

---

## release — релиз / версия

Версия продукта или целевая дата отгрузки для группировки задач в отчётах.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `project_id` | bigint | Проект, к которому относится релиз |
| `external_id` | varchar(255) | ID версии в источнике (если есть) |
| `name` | varchar(255) | Название релиза / Fix Version / milestone |
| `version` | varchar(64) | Номер версии (1.2.0) |
| `planned_release_date` | date | Плановая дата релиза |
| `actual_release_date` | date | Фактическая дата выхода |
| `status` | varchar(32) | Состояние релиза: `planned`, `released`, `cancelled` |
| `created_at` | timestamptz | Дата создания записи в БД |

---

## task — задача (единая модель)

Центральная сущность: карточка, work item, issue. Уникальность: пара (`source_system_id`, `external_id`).

### Идентификация и связи

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Внутренний первичный ключ |
| `uuid` | uuid | Стабильный UUID для внешних интеграций и ссылок |
| `source_system_id` | smallint | Система-источник |
| `external_id` | varchar(255) | ID или ключ задачи в источнике |
| `external_url` | text | Прямая ссылка на задачу в веб-интерфейсе источника |
| `project_id` | bigint | Проект / доска |
| `team_id` | bigint | Каноническая команда (FK → `team`) — основное поле для фильтрации |
| `parent_task_id` | bigint | Родительская задача (Продукт → ЗНИ, ЗНИ → Ошибка, epic → story) |

### Содержание

| Поле | Тип | Описание |
|------|-----|----------|
| `title` | varchar(1000) | Заголовок задачи (`System.Title`). ЗНИ с маркером `[EFO]` не синкаются и не попадают в Excel |
| `description` | text | Полное описание |
| `task_type` | varchar(64) | Тип: `change_request` (ЗНИ), `product` (Продукт), `error` (Ошибка), `story`, `bug`, `epic`, `task`, `feature` |
| `priority` | varchar(32) | Приоритет: `critical`, `high`, `medium`, `low` (единая шкала) |

### Статус

| Поле | Тип | Описание |
|------|-----|----------|
| `canonical_status_id` | int | Текущий канонический статус (для отчётов и фильтров) |
| `source_status` | varchar(255) | Статус в терминах источника (колонка, список, State) |
| `source_team` | varchar(255) | Команда как пришла из источника (до маппинга в `team_id`) |

### Участники

| Поле | Тип | Описание |
|------|-----|----------|
| `assignee_id` | bigint | Текущий исполнитель (`person`) |
| `reporter_id` | bigint | Автор / создатель с точки зрения бизнеса (`person`) |

### Даты жизненного цикла

| Поле | Тип | Описание |
|------|-----|----------|
| `created_at` | timestamptz | Когда задача создана в источнике |
| `updated_at` | timestamptz | Последнее изменение в источнике |
| `start_date` | date | Дата начала работ (план или факт) |
| `due_date` | date | Срок исполнения / дедлайн |
| `release_date` | date | Целевая дата попадания в релиз |
| `resolved_at` | timestamptz | Когда задача переведена в «решена» |
| `closed_at` | timestamptz | Когда задача закрыта окончательно |

### Оценки трудозатрат

| Поле | Тип | Описание |
|------|-----|----------|
| `story_points` | numeric(10,2) | Story points или аналог оценки объёма |
| `original_estimate_hours` | numeric(10,2) | Первоначальная оценка в часах |
| `remaining_hours` | numeric(10,2) | Оставшиеся часы |
| `completed_hours` | numeric(10,2) | Затраченные часы |

### Релиз и итерация

| Поле | Тип | Описание |
|------|-----|----------|
| `release_id` | bigint | Основной релиз задачи |
| `sprint_name` | varchar(255) | Имя спринта (Jira Sprint и аналоги) |
| `iteration_path` | varchar(500) | Путь итерации в TFS (`System.IterationPath`); заполняется при sync, также дублируется в `extra_json.iteration_path` |

### Метки и сырьё

| Поле | Тип | Описание |
|------|-----|----------|
| `labels` | text[] | Метки / теги |
| `components` | text[] | Компоненты продукта (Jira components и аналоги) |
| `extra_json` | jsonb | Поля источника, ещё не перенесённые в канонические колонки |

### Служебные

| Поле | Тип | Описание |
|------|-----|----------|
| `first_synced_at` | timestamptz | Первая загрузка в нашу БД |
| `last_synced_at` | timestamptz | Последнее обновление при синхронизации |

---

## zni_external_data — внешние поля ЗНИ

Локальные данные карточки ЗНИ, **не приходят из TFS** и не затираются синхронизацией. Заполняются в дашборде ЗНИ (`PATCH /api/tasks/{id}/external-data`, page ACL `zni`). Остальные поля — пользователь с доступом к вкладке ЗНИ; **`actual_period`** («Фактическая дата месяц/квартал») — только администратор и только в статусах из `ZNI_ACTUAL_PERIOD_EDITABLE_STATES`. Одна строка на `task.id`.

Отображение в `GET /api/dashboard` (без записи в БД, пока пользователь не сохранит вручную):

- если `desired_date` пустая — в ответе подставляется плановая дата задачи (`planned_date` / допполе плана); флаг `desiredDateFromPlan=true`;
- если `actual_period` пустой:
  - для ЗНИ в статусе Closed — дата перехода в Closed (`closed_at` / `closed_transitions`); флаг `actualPeriodFromClosed=true`;
  - иначе — дата первого перехода в Pilot (`pilot_transitions` / `pilotEnteredAt`); флаг `actualPeriodFromPilot=true`;
  - ручное сохранение по-прежнему только в разрешённых статусах;
- ЗНИ без заказчика (`Заказчик` / `Заказчик ЗНИ` / `customer_name` в `extra_json`) показываются в таблице с `missingCustomer=true` (подсветка строки). Без фильтра по заказчику в метрики дашборда такие строки не входят; при выборе `customer=__none__` входят. Фильтр UI/API `customer` — мультивыбор (несколько query-параметров, логика ИЛИ); `customer=__none__` — без заказчика; `customer=<ФИО>` — точное совпадение (без учёта регистра). Карточки метрик считаются по той же выборке, что таблица: поиск, статус, заказчик, квартал, бронь ЕЦТ, теги, связанное окружение и период. В ответе — `availableCustomers`. Standalone incident-ошибки Bercut без `customer_name` скрываются при фильтре по конкретному заказчику и остаются, если среди выбранных есть `__none__`.

| Поле | Тип | Описание |
|------|-----|----------|
| `task_id` | bigint PK | ЗНИ (`task.id`, `task_type = change_request`); ON DELETE CASCADE |
| `priority` | varchar(255) | Приоритет |
| `category_id` | bigint FK → `zni_category` | Категория (выбор из справочника); ON DELETE SET NULL |
| `commercial_effect` | text | Коммерческий эффект |
| `actual_period` | varchar(128) | Фактическая дата месяц/квартал. Редактирование только в статусах из `ZNI_ACTUAL_PERIOD_EDITABLE_STATES` (по умолчанию `UAT,Pilot,Closed`) — колонка доски или `System.State`. Если пусто: для Closed — дата входа в Closed, иначе — дата входа в Pilot |
| `desired_date` | date | Желаемая дата. Если пусто — в UI/API подставляется плановая дата |
| `comment` | text | Комментарий |
| `plan_quarter` | varchar(16) | Заявленный квартал закрытия, канон `YYYY-Qn` (например `2026-Q1`). Не из TFS и не колонка «План квартала» (итерация). Если квартал закончился, а ЗНИ не закрыта в его последний день или раньше — строка в таблице и в Excel розовая `#FF3495` |
| `updated_at` | timestamptz | Последнее сохранение |

## zni_category — справочник категорий ЗНИ

Значения допполя «Категория» на дашборде ЗНИ. Список правится **непосредственно в БД** (`zni_category`); UI только читает активные значения (`GET /api/zni/categories`). Seed: Госинициативы, Флайты, Качественные (без эффекта), Операционка (без денег), Операционка (с деньгами), Решения руководства, Проект ком.эффектом.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial PK | Идентификатор |
| `name` | varchar(255) | Название категории (уникально без учёта регистра) |
| `sort_order` | int | Порядок в списке выбора |
| `is_active` | boolean | Активна (показывается в селекте) |
| `created_at` | timestamptz | Создание |
| `updated_at` | timestamptz | Обновление |

---

## app_notification — уведомление приложения

Сообщения пользователям (всем активным `org_user`, выбранным пользователям или по отделам) **без учёта ролей, вкладок и ограничений доступа**. Получать и читать могут все пользователи с учётной записью, включая Voice-only. Создаёт **только администратор** (`org_user.role=admin` или PAT). В UI — колокольчик; тип `popup` дополнительно сразу показывает модальное окно по центру экрана и звук.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `title` | varchar(255) | Заголовок |
| `body` | text | Текст |
| `audience` | varchar(32) | `all` / `users` / `departments` |
| `delivery` | varchar(16) | `inbox` — только колокольчик; `popup` — колокольчик + модальное окно по центру |
| `created_by_org_user_id` | bigint | Автор (`org_user`); NULL для PAT |
| `created_at` | timestamptz | Когда создано |

## app_notification_recipient — получатель уведомления

Развёрнутый список получателей на момент отправки.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `notification_id` | bigint | Уведомление |
| `org_user_id` | bigint | Получатель |
| `read_at` | timestamptz | Прочитано |
| `popup_shown_at` | timestamptz | Показано всплывающее |
| `created_at` | timestamptz | Когда создана запись |

---

## task_release — задача в нескольких релизах

Связь многие-ко-многим, если в источнике у задачи несколько Fix Versions / релизов.

| Поле | Тип | Описание |
|------|-----|----------|
| `task_id` | bigint | Задача (часть PK) |
| `release_id` | bigint | Релиз (часть PK) |

---

## task_comment — комментарий к задаче

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `task_id` | bigint | Задача |
| `source_system_id` | smallint | Система, откуда взят комментарий |
| `external_comment_id` | varchar(255) | ID комментария в источнике (уникален в рамках системы) |
| `author_id` | bigint | Автор (`person`) |
| `body` | text | Текст комментария |
| `is_internal` | boolean | Внутренний комментарий (виден не всем), типично для Jira |
| `created_at` | timestamptz | Время создания в источнике |
| `updated_at` | timestamptz | Время последнего редактирования |
| `synced_at` | timestamptz | Время загрузки в нашу БД |

---

## task_status_history — история смены статусов

Каждая запись — одно событие смены статуса (changelog Jira, revision TFS, перемещение карточки между списками Trello).

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `task_id` | bigint | Задача |
| `from_canonical_status_id` | int | Статус до смены (может быть `NULL` при создании) |
| `to_canonical_status_id` | int | Статус после смены |
| `from_source_status` | varchar(255) | Сырой статус до смены |
| `to_source_status` | varchar(255) | Сырой статус после смены |
| `changed_at` | timestamptz | Момент смены |
| `changed_by_id` | bigint | Кто изменил (`person`) |
| `source_event_id` | varchar(255) | ID события в источнике (дедупликация ETL) |
| `synced_at` | timestamptz | Когда событие записано у нас |

---

## task_status_duration — время нахождения в статусе

Интервал пребывания задачи в одном каноническом статусе. Основа для метрик «сколько в бэклоге» и «сколько в In Progress».

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `task_id` | bigint | Задача |
| `canonical_status_id` | int | Статус, в котором измеряется интервал |
| `entered_at` | timestamptz | Вход в статус |
| `left_at` | timestamptz | Выход из статуса; `NULL` — задача ещё в этом статусе |
| `duration_seconds` | bigint | Длительность в секундах (пересчитывается триггером при заполнении `left_at`) |
| `is_current` | boolean | `true` — текущий открытый интервал для этой задачи |
| `source_status` | varchar(255) | Сырой статус источника на момент интервала |

**Время в бэклоге:** сумма `duration_seconds` по строкам, где у статуса `canonical_status.category = 'backlog'`.

---

## task_status_duration_agg — агрегат времени по статусу

Предрасчитанная сумма секунд по паре (задача, статус) для ускорения FineBI.

| Поле | Тип | Описание |
|------|-----|----------|
| `task_id` | bigint | Задача (часть PK) |
| `canonical_status_id` | int | Статус (часть PK) |
| `total_seconds` | bigint | Суммарное время в этом статусе |
| `last_entered_at` | timestamptz | Последний вход в этот статус |

---

## task_assignee_history — история исполнителя

Если assignee менялся, хранятся периоды ответственности.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `task_id` | bigint | Задача |
| `assignee_id` | bigint | Исполнитель; `NULL` — снят с задачи |
| `assigned_at` | timestamptz | Начало периода |
| `unassigned_at` | timestamptz | Конец периода; `NULL` — ещё назначен |

---

## auth_session — сессия веб-приложения

Серверное хранение метаданных входа и (при необходимости) учётных данных TFS для синхронизации. Клиент получает только `sessionId` (заголовок `X-Session-Id` / для фото `<img>` — query `sid`). Подробная матрица ролей и ACL: [auth-and-roles.md](auth-and-roles.md).

| Способ входа | `auth_mode` | PAT в payload |
|--------------|-------------|---------------|
| Логин/пароль (`org_user` / `APP_AUTH_*`) | `app_user` | **Не хранится** — sentinel; при sync подставляется `TFS_SYNC_PAT` с сервера |
| PAT (legacy) | `pat` | PAT пользователя (вход по PAT в API отключён) |

Срок жизни: `SESSION_TTL_HOURS` (по умолчанию 720 часов, 30 суток) от последней активности. `created_at` сдвигается при обращении, но не чаще раза в час. Неактивный / удалённый `org_user` — сессия отзывается при обращении. При каждом запросе обновляются `org_user_role`, `voice_*`, `must_change_password`.

Пользователи приложения задаются в `APP_AUTH_USERS` (`login:password`, по строке). Секреты — только в `.env`, не в репозитории.

Пользователи с ограниченным доступом — `APP_AUTH_ROADMAP_USERS`: только вкладка **Планы**, синхронизация TFS только по доске `digital_streams_b2b` (кнопка «Обновить из TFS»), **без редактирования** приоритета колбаски и ценности для бизнеса. Роль в сессии: `app_role` = `roadmap` (остальные — `full`). API ЗНИ/статуса для roadmap — 403; Планы — `require_digital_plan_access`.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | varchar(64) | Идентификатор сессии |
| `payload` | jsonb | `base_url`, `project`, `auth_mode`, `app_login`, `app_role`, `org_user_id`, `org_user_role`, `voice_only`, `voice_admin`, `must_change_password`; для `app_user` поле `pat` — sentinel, не реальный токен (не отдаётся в API) |
| `created_at` | timestamptz | Время создания сессии (от него считается TTL) |

---

## Маппинг полей TFS → task (ЗНИ)

| Поле TFS | Поле `task` | Примечание |
|----------|-------------|------------|
| `System.Id` | `external_id` | Номер ЗНИ |
| `System.Title` | `title` | Название |
| `System.State` | `source_status` | Статус workflow |
| `System.WorkItemType` | `task_type` | `Запрос на изменение` → `change_request`, `Ошибка` → `error` |
| `System.CreatedDate` | `created_at` | Дата создания |
| `Microsoft.VSTS.Scheduling.StartDate` | `start_date` | Если пусто — берётся `created_at` |
| `Microsoft.VSTS.Scheduling.TargetDate` | `release_date` | Целевая дата релиза (колонка «Скоро запуск») |
| `System.AreaPath` | `extra_json.area_path` | Область доски |
| `System.BoardColumn` | `extra_json.board_column` | Колонка Kanban |
| `System.IterationPath` | `task.iteration_path` + `extra_json.iteration_path` | Итерация (план релиза) |
| `System.Tags` | `extra_json.tags` | Теги TFS (разделитель `;`) |
| `Logrocon.FoundinRelease` | `extra_json.planned_release` | Плановый релиз (дата `2026.06.02.0-R`) |
| `Logrocon.Release` | `extra_json.planned_release` | Привязанный релиз (имя, напр. `Bercut InVoice 4.7.90.0 (1034184)`) |
| `Logrocon.PO` | `extra_json.customer_name` | Заказчик ЗНИ (ФИО из поля TFS) |
| `System.Description` | `extra_json.business_goal` | Текст секции «Цель и бизнес-смысл доработки*» (до следующего заголовка `<b>…</b>`) |
| `Microsoft.VSTS.Common.BusinessValue` | `extra_json.business_value` | Ценность для бизнеса (целое число; колонка дашборда ЗНИ и поле на колбаске **Планы**; редактирование через `PATCH /api/tasks/{id}/business-value`, только `app_role` = `full`) |
| Планы приоритет | `extra_json.roadmap_priority` | Локальное поле (не в TFS): цвет колбаски на вкладке **Планы** — `red` / `yellow` / `green`; `PATCH /api/tasks/{id}/roadmap-priority` (только `app_role` = `full`); при синхронизации TFS сохраняется в БД |
| Планы комментарий | `extra_json.roadmap_comment` | Локальное поле (не в TFS): текст внизу колбаски на вкладке **Планы**; `PATCH /api/tasks/{id}/roadmap-comment` (`require_digital_plan_access`: zni или roadmap); при синхронизации TFS сохраняется в БД |
| Use Case | `extra_json.has_uc` | Локальное поле (не в TFS): на колбаске **Планы** — `false` по умолчанию («Нет»), `true` — «Да»; `PATCH /api/tasks/{id}/digital-plan-uc` (`require_digital_plan_access`); при синхронизации TFS сохраняется в БД |
| Hierarchy-Forward → «Продукт» | `task.parent_task_id` | Родительский продукт TFS; в API дашборда — `product` (`id`, `title`, `url`); в Excel-выгрузке ЗНИ — колонка **«Продукт»** (`номер: название`, гиперссылка на TFS) |
| Related → «Бронь ресурсов» | `extra_json.ect_resource_reservation` | `true` / `false`: у ЗНИ есть Related на элемент типа «Бронь ресурсов» (колонка «Бронь ресурса ЕЦТ») |
| Related → «Приемка ЕЦТ» | `extra_json.ect_acceptance` | Значение из TFS (`true`/`false`): у ЗНИ есть Related на элемент типа «Приемка ЕЦТ» (`TFS_ECT_ACCEPTANCE_TYPE_VALUES`). Колонка **«Приемка ЕЦТ»** в дашборде ЗНИ |
| Приемка ЕЦТ (ручная) | `extra_json.ect_acceptance_manual` | Опциональный override: если ключ есть, в UI показывается он вместо `ect_acceptance`, ячейка подсвечена мятным. `PATCH /api/tasks/{id}/ect-acceptance` (`require_zni_access`): `{ ectAcceptance: true\|false }` или `{ clearManual: true }` — сброс к TFS. Синк обновляет только `ect_acceptance`, manual не затирает |
| Related → CRM / Bercut / ESB | `extra_json.linked_environments` | Массив связанных ЗНИ в окружениях **CRM** (`Tele2\Продукты`), **Bercut** (`BE-T2\BE Analytics`) и **ESB** (`BE-T2\ESB\ESB Analytics`): `key`, `label`, `zni_id`, `status`, `board_column`, `url`. Заполняется при синхронизации доски **Digital** (WIQL Related между областями). В дашборде ЗНИ — в раскрывающейся панели строки; фильтр **«Требует доп. доработок»** (`linked_environment=yes`, только доска Digital) оставляет ЗНИ с хотя бы одной такой связью |

**Планируемая дата** — из листа `System.IterationPath`: `2026.08.11.0-R` → `2026-08-11`, также `Dec.26` → `2026-12-01`; если в пути есть **TBD** — в UI выводится `TBD`; если дата из итерации не определена — подставляется **Целевая дата** (`Microsoft.VSTS.Scheduling.TargetDate`, поле `task.release_date`, напр. ЗНИ 1071033 → `03.12.2025`). **План квартала** — из даты, из квартального листа (`Q2'26`, `2026_Q3_DoC` → `Q2 2026` / `Q3 2026`) или `TBD`; фильтр `quarter` в API (`TBD`, `2026-Q3`, …). В выпадающем списке фильтра — только кварталы **текущего года** плюс отдельные пункты TBD и «Без квартала». **Плановый релиз** — из `Logrocon.FoundinRelease` или `Logrocon.Release`, если поле проставлено или релиз привязан; колонка «План. релиз» в дашборде и CSV. **Бронь ресурса ЕЦТ** — `ДА` / `НЕТ`: прямая Related-связь ЗНИ с элементом «Бронь ресурсов» (`TFS_RESOURCE_RESERVATION_TYPE_VALUES`, по умолчанию `Бронь ресурсов`). **Приемка ЕЦТ** — `Да` / `Нет` из Related на тип «Приемка ЕЦТ» (`TFS_ECT_ACCEPTANCE_TYPE_VALUES`); можно править вручную в дашборде — значение подсвечивается, до сброса к TFS синхронизация его не перезаписывает.

**Доски приложения** хранятся в таблице `zni_board` (не в коде): Digital (`Tele2\Digital\Streams\B2b`); Продукты (`Tele2\Продукты`, ЗНИ с `b2b_product`); Reports (`Tele2\Reports\Team A`, `b2b_product`); CORE / КАТС / Голосовые продукты / М2М / IoT / SMS / Solar / Umnico (area `Tele2\B2B Product…`, exclude `EFO`/`not_product`, метрики UAT/Pilot); Bercut (`BE-T2\BE Analytics`, `b2b_product`); ESB (`BE-T2\ESB\ESB Analytics`). Поля: `alias` (UI), `board_name`, `area_path`, `sync_tags`, `sync_tags_match` (`any`/`all`), `other_tags` («другие теги»), exclude/error-теги, GUID проекта/команды, статусы метрик. Seed — `db/migrations/043_zni_boards.sql`; режим мульти-тегов — `069_zni_board_sync_tags_match.sql`. Вкладка «Все доски» берёт только строки с `include_in_all_boards = true` (`085_zni_board_include_in_all.sql`). Убрать доску из общей вкладки: `UPDATE zni_board SET include_in_all_boards = false WHERE code = '…';` — если у alias несколько строк, флаг ставится на каждую. Для досок с обязательными несколькими тегами: `UPDATE zni_board SET sync_tags = 'b2b_product,УКП_приоритет', sync_tags_match = 'all' WHERE code = '…';` — остальные доски оставляют `sync_tags_match = 'any'`.

**Одинаковый alias** (2, 3 и больше строк, например CRM: `Tele2\CRM\Prometheus` и `Tele2\CRM\CRM Team DoC`) — специально для склейки стримов: в селекте одна вкладка, синк идёт по каждому `area_path`, задачи сливаются. `prune_stale` чистит только свой `extra_json.board_code`, чтобы соседние area не затирали друг друга.

**Фильтр области (дашборд):** доска **Digital** — `newlk`, `site`, `eshop_b2b`; **остальные доски** (кроме «Все доски») — `eshop`. В UI — «Область»; query-параметр `tag_group` (можно несколько). Группы в `backend/app/tag_filters.py`:

| Ключ API | Подпись в UI | Корневой тег TFS | Доски | Подразделы (префикс) |
|----------|--------------|------------------|-------|----------------------|
| `newlk` | ЛК b2b | `LK_B2B` | Digital | `lk_*` (напр. `lk_serv`) |
| `site` | Сайт | `site_b2b` | Digital | `site_*` |
| `eshop_b2b` | EShop B2B | `EShopB2B` | Digital | — |
| `eshop` | EShop | `EShop` | остальные | — |

При выборе нескольких областей ЗНИ попадает в выборку, если совпадает хотя бы одна (логика ИЛИ). Сопоставление по `extra_json.tags` (`System.Tags` при синке).

После синхронизации доски записи `task` с тем же `board_code`, не попавшие в выгрузку, удаляются (очистка устаревших ЗНИ/ошибок). Строки с другим `board_code` не трогаются — даже если `source_team` / alias совпадают.

**Фильтр синхронизации:** ЗНИ в статусе `Closed` с `ChangedDate` / `ClosedDate` старше 365 дней не загружаются (`TFS_EXCLUDE_CLOSED_OLDER_THAN_DAYS`). Тег `EFO` (и `not_product` на части досок) отсекается через `zni_board.exclude_sync_tags`. По **названию** из синка и Excel-выгрузки исключаются только ЗНИ с маркером `[EFO]` в `System.Title` (без учёта регистра). Другие префиксы в квадратных скобках (`[voice]`, `[sms]`, `[qqq]`, `[VOICE TARGET]`, …) загружаются. Фильтр по `[EFO]` применяется в Python после выборки: в WIQL `CONTAINS` нельзя передавать `[...]` — TFS воспринимает скобки как имя поля и отсекает все названия со скобками.

---

## sync_run — запуск синхронизации (ETL)

Аудит одной выгрузки из внешней системы.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `source_system_id` | smallint | Какая система загружалась |
| `started_at` | timestamptz | Старт |
| `finished_at` | timestamptz | Окончание |
| `status` | varchar(32) | `running`, `success`, `failed` |
| `records_fetched` | int | Сколько записей получено из API |
| `records_upserted` | int | Сколько записано/обновлено в БД |
| `error_message` | text | Текст ошибки при сбое |
| `parameters_json` | jsonb | Параметры запуска (проект, дата с, фильтры) |

---

## sync_run_log — лог строки синхронизации

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `sync_run_id` | bigint | Запуск |
| `level` | varchar(16) | Уровень: `info`, `warn`, `error` |
| `message` | text | Текст сообщения |
| `created_at` | timestamptz | Время записи |

---

## team_workload_snapshot — снимок загрузки команды

Агрегат на дату (и опционально на релиз): сколько задач в бэклоге, в работе, отгружено.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | Первичный ключ |
| `team_id` | bigint | Команда |
| `snapshot_date` | date | Дата снимка |
| `backlog_count` | int | Число задач в категории `backlog` |
| `active_count` | int | Число задач в категории `active` |
| `waiting_count` | int | Число задач в категории `waiting` |
| `done_count_period` | int | Закрыто за отчётный период |
| `total_open_story_points` | numeric(12,2) | Сумма story points по открытым задачам |
| `tasks_shipped_to_release` | int | Сколько задач привязано к релизу на эту дату |
| `release_id` | bigint | Релиз для среза (если снимок по релизу) |
| `calculated_at` | timestamptz | Когда рассчитан снимок |

---

## Представления (views) для отчётности

Логические «таблицы» только для чтения; удобны для FineBI.

### v_task_backlog_duration

| Поле | Описание |
|------|----------|
| `task_id` | ID задачи |
| `external_id` | Ключ в источнике |
| `title` | Заголовок |
| `project_name` | Название проекта |
| `source_system` | Код системы (`jira`, `tfs`, …) |
| `team_code` | Код канонической команды из `team.code` |
| `team_name` | Название команды |
| `backlog_seconds` | Суммарное время в бэклоге, секунды |
| `backlog_days` | То же в днях |

### v_task_status_time

| Поле | Описание |
|------|----------|
| `task_id` | ID задачи |
| `external_id` | Ключ в источнике |
| `title` | Заголовок |
| `team_code` | Код команды |
| `team_name` | Название команды |
| `status_code` | Код канонического статуса |
| `status_name` | Имя статуса |
| `category` | Категория статуса |
| `entered_at` | Вход в статус |
| `left_at` | Выход |
| `duration_seconds` | Длительность, сек |
| `duration_days` | Длительность, дни |
| `is_current` | Текущий ли интервал |

### v_team_open_tasks

| Поле | Описание |
|------|----------|
| `team_id` | ID команды |
| `team_code` | Код команды |
| `team_name` | Название |
| `status_category` | Категория статуса |
| `status_code` | Код статуса |
| `task_count` | Количество открытых задач |
| `story_points_sum` | Сумма story points |

### v_tasks_by_release

| Поле | Описание |
|------|----------|
| `release_id` | ID релиза |
| `release_name` | Название |
| `planned_release_date` | Плановая дата |
| `actual_release_date` | Фактическая дата |
| `project_name` | Проект |
| `team_code` | Код команды |
| `team_name` | Название команды |
| `task_count` | Всего задач в релизе |
| `story_points_sum` | Сумма оценок |
| `done_task_count` | Задач в терминальном статусе |

---

## Индекс полей canonical_field (для field_mapping)

Часто используемые целевые поля в `task`:

| canonical_field | Таблица | Назначение |
|-----------------|---------|------------|
| `title` | task | Заголовок |
| `description` | task | Описание |
| `task_type` | task | Тип |
| `priority` | task | Приоритет |
| `start_date` | task | Начало работ |
| `due_date` | task | Срок |
| `release_date` | task | Дата релиза |
| `story_points` | task | Оценка |
| `assignee_id` | task | Исполнитель (через `person_external`) |
| `reporter_id` | task | Автор |
| `source_status` | task | Сырой статус (до маппинга в canonical) |
| `team_id` | task | Каноническая команда (FK → `team`) |
| `source_team` | task | Сырая команда из источника |

Полный перечень колонок `task` — в разделе [task](#task--задача-единая-модель) выше. Команды — [teams.md](teams.md).

---

## Веб-приложение reporting

Дашборд-workbook: FastAPI + Vite; production — nginx + HTTPS (хосты в `.env` / `CERTBOT_DOMAINS`, см. [deploy/DEPLOY.md](../deploy/DEPLOY.md)).

**Вкладки UI:** ЗНИ · Продукты · Статус продукта B2B · Госинициативы · Симметрика · Доска · Staffing · Планирование · Voice (+ личный кабинет).

| Компонент | Путь / URL | Назначение |
|-----------|------------|------------|
| Frontend | `frontend/`, HTTPS UI | React workbook |
| Backend | `backend/`, HTTPS API | REST: TFS, org, B2B+PPTX, Voice |
| PostgreSQL | `postgres:5432`, volume `reporting_pgdata` | Доменные данные (в т.ч. B2B в БД) |
| MinIO | `:9000` API / `:9001` Console, volume `reporting_miniodata` | Фото (`MINIO_BUCKET=photos`, **без** anonymous download) |
| minio-init | one-shot `mc` | Создание buckets + `anonymous set none` |
| `ORG_UPLOADS_DIR` | `/app/uploads` | Fallback фото без MinIO |
| Auth / роли | [auth-and-roles.md](auth-and-roles.md) | Сессии, page ACL, SSO, rate limit |
| PPTX template | `backend/assets/Status.pptx` | Локальный эталон для «Скачать презентацию» B2B. Переопределение: `B2B_PRODUCT_STATUS_PRESENTATION_TEMPLATE`. Без Google. |
| nginx | `deploy/nginx/` | HTTPS, reverse proxy на :5173 и :8000 |
| certbot | `scripts/production.sh` | Let's Encrypt (`CERTBOT_DOMAINS`) |
| FineBI | JDBC → Postgres | Views `v_*` |

Аутентификация: `POST /api/auth/login` — логин и пароль (`org_user` или `APP_AUTH_USERS`), с rate limit. Три неверных пароля блокируют логин на 5 минут (`security_event`). Выгрузка из TFS идёт серверным `TFS_SYNC_PAT`, свой PAT на вход не принимается. Сессия — `auth_session`, заголовок `X-Session-Id` (TTL — `SESSION_TTL_HOURS`). Секреты TFS не отдаются клиенту. Данные API (ЗНИ, продукты, статус, …) и SSO Voice/Симметрики требуют сессию и page ACL — см. [auth-and-roles.md](auth-and-roles.md).

### Метрики дашборда

| Метрика | Условие подсчёта |
|---------|------------------|
| **Всего задач** | `task_type = change_request`, фильтр по доске (`extra_json.area_path` / `team_id`) |
| **Задачи без ошибок** | Те же ЗНИ, что в «Всего задач», но без привязанной открытой ошибки |
| **В работе** | Статус workflow / колонка доски `Development` |
| **Скоро запуск** | Digital Streams B2b и B2B Product: статус `UAT`; BE Analytics / ESB: `UAT Prod`, `Implementation Prod` или Triage `в Работе` (`extra_json.triage`) |
| **Запущено** | Digital Streams B2b и B2B Product: статус `Pilot` / `Пилот`; BE Analytics / ESB: статус `Closed` |
| **Завершенные** | ЗНИ в статусе `Closed`, переведённые в периоде «Дата начала»–«Дата конца» (по умолчанию текущий квартал, можно изменить; без дат — текущий год); учитываются только ЗНИ с заполненным `extra_json.customer_name` (`Logrocon.PO`); история переходов — `extra_json.closed_transitions` |
| **Ошибки** | ЗНИ с хотя бы одной привязанной ошибкой (`parent_task_id` у `task_type = error`), кроме ошибок в статусе Closed (`TFS_CLOSED_STATE_VALUES`); на **Bercut** (`be_t2_team`) дополнительно — отдельные ошибки из `BE-T2\Incident management` с тегом `b2b_product` без родительского ЗНИ (`extra_json.incident_error`) |

Клик по карточке метрики фильтрует таблицу (`metric=without_errors|in_progress|launching_soon|launched|completed|errors`); повторный клик снимает фильтр. Период «Дата начала»–«Дата конца» по `start_date`, при отсутствии — по `created_at`, на всех досках и для всех карточек («Всего задач», «В работе», «Скоро запуск», «Запущено», «Завершенные», «Ошибки»). Поиск, статус, заказчик, квартал, бронь ЕЦТ, теги и связанное окружение сужают и таблицу, и карточки. Сам выбор карточки таблицу фильтрует, остальные карточки при этом не пересчитывает. Отдельные incident-ошибки Bercut (`BE-T2\Incident management`) режутся теми же периодом, поиском, статусом и заказчиком. Закрытые ЗНИ в таблице видны при фильтрах **«Запущено»** (BE: `Closed`) и **«Завершенные»**. Закрытые ошибки не попадают в счётчик, фильтр и колонку «Ошибки» CSV-выгрузки.

### Синхронизация TFS (оптимизация)

| Параметр `.env` | По умолчанию | Назначение |
|-----------------|--------------|------------|
| `TFS_FETCH_ALL_FIELDS` | `false` | Не запрашивать все поля |
| `TFS_FETCH_RELATIONS` | `false` | Не использовать `$expand` Relations на ЗНИ |
| `TFS_BATCH_SIZE` | `200` | Размер batch workItems |
| `TFS_LINKED_BATCH_SIZE` | `200` | Порция ошибок (лимит TFS workItemsBatch = 200) |
| `TFS_EXCLUDE_CLOSED_OLDER_THAN_DAYS` | `365` | Пропуск Closed ЗНИ старше N дней |
| `TFS_CLOSED_STATE_VALUES` | `Closed` | Статусы для фильтра |
| `ZNI_ACTUAL_PERIOD_EDITABLE_STATES` | `UAT,Pilot,Closed` | Статусы, в которых можно править «Фактическая дата месяц/квартал» |
| `TFS_RESOURCE_RESERVATION_TYPE_VALUES` | `Бронь ресурсов` | Тип элемента TFS «Бронь ресурсов» для колонки «Бронь ресурса ЕЦТ» |
| `TFS_ECT_ACCEPTANCE_TYPE_VALUES` | `Приемка ЕЦТ` | Тип элемента TFS «Приемка ЕЦТ» для колонки «Приемка ЕЦТ» |

Алгоритм: WIQL по AreaPath → `workItemsBatch` (поля) → WIQL `WorkItemLinks` (ЗНИ→Ошибка, ЗНИ→Related «Бронь ресурсов») → batch ошибок → upsert в `task` → `prune_stale` (не попали в выгрузку) → `prune_closed_before_current_year` (Closed с `ClosedDate` / валидной `closed_transitions` до текущего календарного года).

При синхронизации Closed ЗНИ с датой закрытия в прошлом календарном году **не загружаются** (`should_skip_closed_zni`) и **удаляются из БД**, если остались от старых прогонов. Дата закрытия — `task.closed_at` (`Microsoft.VSTS.Common.ClosedDate`), при её отсутствии — первая валидная дата из `extra_json.closed_transitions` (годы 2000–2100; битые даты вроде `9999-01-01` из TFS игнорируются).

### REST API

| Endpoint | Описание |
|----------|----------|
| `POST /api/auth/login` | `{ username, password, baseUrl?, project? }` → `{ sessionId }`. Поле `pat` отклоняется |
| `GET /api/dashboard?board=` | Метрики + список ЗНИ; фильтры: `status`, `quarter`, `customer` (повтор параметра — ИЛИ по ФИО; `__none__` — без заказчика), `ect_reservation`, `linked_environment`, `metric`, `tag_group`, даты, `search` |
| `GET /api/products?hideClosed=` | Список продуктов TFS с дочерними ЗНИ (`parent_task_id`) |
| `POST /api/sync` | Синхронизация; body `{ board }` |
| `GET /api/sync/status` | Статус и прогресс |
| `GET /api/export` | Excel-выгрузка ЗНИ. Нужны ACL `zni` и разрешение `canExportZni` (или админ). `export_scope=filters` — те же фильтры, что таблица (`board`, `search`, `sort`, даты, `status`, `quarter`, `customer`, `ect_reservation`, `linked_environment`, `metric`, `tag_group`). `export_scope=overdue` — все просроченные по заявленному кварталу, без фильтров страницы. `export_scope=all` — все ЗНИ всех досок, включая закрытые. Колонки «Ссылка», «Продукт», «Факт закрытия», «Заявленный квартал» |
| `PATCH /api/tasks/{id}/external-data` | Внешние поля ЗНИ (приоритет, коммерческий эффект, даты, заявленный квартал `planQuarter`); не в TFS. Любой авторизованный пользователь; **`actualPeriod`** — только администратор и только в статусах `ZNI_ACTUAL_PERIOD_EDITABLE_STATES` (по умолчанию `UAT,Pilot,Closed`) |
| `PATCH /api/tasks/{id}/ect-acceptance` | Ручная «Приемка ЕЦТ»: `{ ectAcceptance: true\|false }` или `{ clearManual: true }`. ACL `zni`. В ответе `ectAcceptance` / `ectAcceptanceManual` / `ectAcceptanceTfs` |
| `GET/POST /api/notifications` | Inbox (по умолчанию только непрочитанные) и отправка уведомлений; получатели — все активные `org_user` при audience=`all`, независимо от ролей и доступа к вкладкам; звук при новых; тип `delivery=popup` — модальное окно по центру (опрос ~3 с). **Отправка только для администратора** |

Диаграммы: [diagrams.md](diagrams.md) · Production: [deploy/DEPLOY.md](../deploy/DEPLOY.md).

---

## app_maintenance — режим обслуживания

Singleton-таблица (`id = 1`): запрет авторизации обычным пользователям на время технических работ и текст сообщения.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | smallint | Всегда `1` |
| `enabled` | boolean | Если true — вход для не-админов запрещён (HTTP 503 с `message`); существующие не-админские сессии удаляются при обращении к API |
| `message` | text | Текст о проводимых работах (экран входа, баннер у админов). Пустое → текст по умолчанию |
| `allow_admin` | boolean | Если true — `admin` / `superadmin` / PAT могут входить и работать |
| `updated_by_org_user_id` | bigint | Кто менял режим (`org_user`), NULL для PAT |
| `updated_at` | timestamptz | Время последнего изменения |

API (только `canManageOrg`): `GET/PATCH /api/admin/maintenance`, `POST /api/admin/sessions/revoke-all` (массовый logout, опционально оставить сессию вызывающего). В `/api/auth/status` и `/api/auth/defaults` — `maintenanceEnabled`, `maintenanceMessage`. Миграция: `076_app_maintenance.sql`. UI: кнопка **Обслуживание** в шапке.

---

## org_user — учётные записи сотрудников

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `email` | varchar(255) | Email для входа (уникальный) |
| `password_hash` | text | Хеш пароля (PBKDF2-SHA256) |
| `role` | smallint | `10` — пользователь, `100` — администратор отделов, `1000` — **суперадминистратор** (только через БД) |
| `status` | smallint | `0` удалён, `9` неактивен, `10` активен |
| `voice_only` | boolean | Галочка **Voice сервисы** (только админ reporting): если true — доступна только вкладка **Voice**; если false — Voice и все остальные вкладки |
| `voice_admin` | boolean | Галочка **Администратор Voice** (только админ reporting): если true — доступны «Очистить журнал и обнулить версию» и «Очистить мастер-файл»; без флага эти действия недоступны |
| `can_export_zni` | boolean | Галочка **Выгрузка ЗНИ** в карточке сотрудника: если true — кнопка «Выгрузить» на дашборде ЗНИ и `GET /api/export`. Администраторы / суперадмины (`canManageOrg`) выгружают без флага. В `/api/auth/status` — `canExportZni`. Миграция: `100_org_user_can_export_zni.sql` |
| `must_change_password` | boolean | Если true — UI показывает блокирующее окно смены пароля **и** backend отклоняет остальные API (403, `X-Must-Change-Password`), кроме `/api/auth/status|logout|defaults` и `/api/profile` / `/api/profile/password`. При создании сотрудника пароль генерируется сам и уходит на email, флаг ставится в true. Также ставится при сбросе пароля или если пароль = `12345678`. Сбрасывается после `POST /api/profile/password`. В `/api/auth/status` — `mustChangePassword`. Миграция: `075_org_user_must_change_password.sql` |
| `created_at`, `updated_at` | timestamptz | Метки времени |

Суперадминистратор (`role = 1000`, сессия `org_user_role=superadmin`): доступ ко всем вкладкам; правки в заблокированных офисах статуса продукта (`editing_locked`); ручная блокировка и разблокировка любого офиса (`PATCH /api/product-status/b2b/offices/{gid}/editing-lock`); управление `allowedPageKeys` для любого сотрудника в Staffing. Назначение: `UPDATE org_user SET role = 1000 WHERE email = '…';` — через UI выдать/снять нельзя. В `/api/auth/status` — `isSuperAdmin`, `unlockableOfficeGids`, `pageAccessRestricted`. Администратор (`role = 100`) видит «Разблокировать офис» на каждой заблокированной вкладке офиса и может снять блокировку. Состав офиса для кнопки не нужен. После такой разблокировки суперадминистраторам (`role = 1000`) уходит письмо с именем администратора и названием офиса. Включить блокировку вручную может только суперадминистратор.

Связь: `employee.user_id` → `org_user.id`. Вход по email/паролю через `POST /api/auth/login` (режим app_user).

Самостоятельный сброс (только `org_user`, не учётки из `APP_AUTH_USERS`): `POST /api/auth/password-reset/request` **не раскрывает** наличие учётки (единый текст ответа); при существующей активной учётке шлёт шестизначный код на почту. `verify` / `confirm` — с rate limit по IP. `confirm` задаёт новый логин и пароль и снимает `must_change_password`. Коды — `org_password_reset` (хеш, 15 минут, один раз). SMTP: `SMTP_*`. Миграция: `077_org_password_reset.sql`.

## security_event — журнал безопасности

Только добавление записей. API удаления нет. Хранение не короче 12 месяцев (УЗ-4, регистрация событий). Миграция: `101_security_event.sql`.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `created_at` | timestamptz | Время события |
| `event_type` | varchar(64) | `login_success`, `login_failed`, `login_locked`, `logout`, `password_changed` |
| `outcome` | varchar(32) | `success`, `failure`, `locked` |
| `login` | varchar(255) | Логин в нижнем регистре. Пароль не пишется |
| `org_user_id` | bigint | Учётка, если это `org_user` |
| `client_ip` | varchar(64) | Адрес клиента (`X-Forwarded-For` или адрес соединения) |
| `detail` | text | Короткое описание без секретов |

Три события `login_failed` после последнего успешного входа или прошлой блокировки создают `login_locked` на 5 минут.

## org_password_reset — коды сброса пароля

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `org_user_id` | bigint | Учётка (`org_user`), каскадное удаление |
| `code_hash` | text | PBKDF2-хеш шестизначного кода |
| `expires_at` | timestamptz | Срок действия (15 минут с момента запроса) |
| `consumed_at` | timestamptz | Когда код использован или отменён новым запросом; NULL — ещё действует |
| `created_at` | timestamptz | Время запроса |

Вкладка **Voice** (`SheetId = voice`) доступна всем авторизованным пользователям (same-origin `/voice/` → frontend-nginx → `voice-web` с `basePath=/voice`, `/voice-api/` → reporting **backend** mount `/voice-api`). Проверка маршрута: `GET /voice/reporting-voice.txt` должен вернуть `voice-ok` (не HTML reporting). Пользователи с `voice_only = true` (**Voice сервисы**) видят только эту вкладку; остальные вкладки для них скрыты. Тема iframe синхронизируется с reporting (`?theme=light|dark`).

Авторизация единая: reporting выдаёт короткий SSO-токен (`POST /api/voice/sso-token` при доступе к вкладке `voice`, секрет `VOICE_SSO_SECRET`, в токене флаги `admin` и `voiceAdmin`). Токен **не** кладётся в URL iframe — только `postMessage` (`reporting-sso` / `voice-auth-required`, проверка origin). Voice обменивает его на сессию (`POST /voice-api/api/auth/reporting-sso`). Очистка журнала/мастер-файла — только при `org_user.voice_admin = true` (**Администратор Voice**).

Для сотрудников с `employee.hide_from_pyramid = true` (**Другие пользователи**) список разрешённых вкладок хранится в `org_user_page_access` (см. `app_page`). API: `GET /api/org/app-pages` (админ), поле `allowedPageKeys` в карточке сотрудника; в `/api/auth/status` — `otherUser` и `allowedPageKeys`. Те же ключи проверяются на **backend** (`require_app_page` / `ensure_page_access`) — не только скрытие вкладок в UI.

Вкладка **Планирование** (`page_key = planning`) по умолчанию скрыта. Доступ выдаётся явно: галочка **Планирование** в карточке сотрудника (пишет `org_user_page_access.planning`) или выбор вкладки в списке для «Других пользователей». Администраторы reporting (`canManageOrg`) видят Планирование без отдельного гранта. В `/api/auth/status` — флаг `planningAccess`; API `/api/planning/*` без гранта возвращает 403.

**Выгрузка ЗНИ** по умолчанию выключена для обычных пользователей. Галочка **Выгрузка ЗНИ** в карточке сотрудника пишет `org_user.can_export_zni`. Администраторы reporting выгружают без галочки. В `/api/auth/status` — `canExportZni`; `GET /api/export` без разрешения отвечает 403 (ACL вкладки `zni` + флаг).

**Мастер-файл Voice** хранится в PostgreSQL reporting (миграция `050_voice_master.sql`, hash-индексы — `053_voice_master_signature_hash.sql`, числовые PK — `056_voice_master_numeric_ids.sql`; откат числовых индексов A — `057_voice_master_rollback_numeric_a_indexes.sql`; индекс активных префиксов — `058_voice_master_prefix_index.sql`). **Uploads и jobs** — PostgreSQL (`051_voice_registry.sql`: `voice_uploads`, `voice_jobs`). **Auth Voice** — только через reporting SSO (`POST /api/voice/sso-token` → `POST /api/auth/reporting-sso`); отдельных учёток и таблиц auth в Voice нет. Bearer-сессия — подписанный stateless-токен (`VOICE_SSO_SECRET`). На диске (`CAROUSEL_DATA_DIR`) — только файлы загрузок и workspace. Legacy `registry.sqlite3` (uploads/jobs) импортируется один раз при старте.

---

## app_page — справочник вкладок reporting

Синхронизируется при старте backend из `backend/app/app_pages.py` (ключи совпадают с `SheetId` во frontend).

| Поле | Тип | Описание |
|------|-----|----------|
| `page_key` | varchar(64) | PK, стабильный ключ (`zni`, `departments`, `voice`, …) |
| `label` | varchar(255) | Подпись вкладки в UI |
| `sort_order` | int | Порядок в списке |
| `is_active` | boolean | `false` — страница удалена из кода, но ключ сохранён в БД |
| `created_at`, `updated_at` | timestamptz | Метки времени |

Миграция: `060_app_pages.sql`. Ключ `docplan` — вкладка **Доска** (DocPlan), миграция `099_docplan_boards.sql`.

## docplan_board — общая доска вкладки «Доска»

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `title` | varchar(190) | Название доски |
| `owner_id` | bigint | FK → `org_user`. Владелец |
| `state` | jsonb | Проекты, задачи и прочее состояние клиента |
| `revision` | bigint | Номер правки |
| `updated_by` | bigint | Кто последний сохранил |
| `created_at`, `updated_at` | timestamptz | Метки времени |

`docplan_board_member` — участник (`board_id`, `user_id`, `role`). `docplan_user_state` — личная доска одного `org_user`. `docplan_user_kv` — произвольные ключи того же пользователя. `docplan_document` — документ доски (`board_id`, `doc_id`, `payload`). API `/docplan/api/`, страница `page_key = docplan`. Связей с задачами ЗНИ и файлами Симметрики нет.

---

## org_user_page_access — доступ к вкладкам (в т.ч. «других пользователей»)

Список разрешённых `page_key` для учётной записи. Для **Других пользователей** (`hide_from_pyramid`) ограничивает все вкладки; для остальных сотрудников используется как минимум для явного доступа к **Планированию** (`planning`).

| Поле | Тип | Описание |
|------|-----|----------|
| `org_user_id` | bigint | FK → `org_user` |
| `page_key` | varchar(64) | FK → `app_page` |
| `created_at` | timestamptz | Когда выдан доступ |

PK: (`org_user_id`, `page_key`). Для обычных сотрудников обычно хранит только `planning` при выданном доступе; для «Других пользователей» — полный список разрешённых вкладок.

---

## master_records — записи мастер-файла Voice

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigint (identity) | PK (числовой id строки) |
| `a_number` | text | Номер A (отображение / сравнение / btree) |
| `b_numbers_json` | text | JSON-массив номеров B (АОН). Длина тела 11 → маркер `4:4`; 1–4 → `4:2`; 5–10 и >11 — ошибка. При ведущем `*` в хранилище `*661`, в выгрузке `*`→`b` (`b661`); без `*` — значение как есть (`661`) |
| `source_prefix` | text | Префикс/параметры строки (PANI, регион и т.п.) |
| `comment` | text | Комментарий (до 50000 символов, проверка в API) |
| `sort_order` | integer | Порядок в файле |
| `version` | integer | Версия записи (optimistic concurrency) |
| `created_at` / `updated_at` | timestamptz | Время создания / изменения (миграция `088`; API по-прежнему отдаёт Unix float) |
| `created_revision` / `updated_revision` | integer | Ревизии мастер-ветки |
| `deleted_at` / `deleted_revision` | timestamptz / integer | Soft-delete |

**Короткий АОН:** значимая длина тела 1–4 символа → маркер `4:2`; ровно 11 → `4:4`; 5–10 и >11 — недопустимо. Если в исходнике есть `*`, в выгрузке `*` заменяется на `b` (`*661`→`b661`, в БД `*661`); если `*` нет — перед АОН ничего не подставляется (`661`→`661`). Функции — `074` / `088` / `089` / `090`.

**Пакетное удаление** в UI мастер-файла: форма ≤ 50 номеров; для опорных — по 11 символов, для АОН — любая длина; большие списки — загрузка CSV/XLSX (`uploadId` в `POST /api/master/records/batch-delete-a|b`), шаблоны `GET /api/master/templates/batch-delete-a|b`.

Связанные таблицы: `master_state`, `master_schema_meta`, `master_a_counts`, `master_exact_counts` (PK `signature_hash` = md5 связки, без btree по длинному `b_numbers_json`), `master_changes` (`id`/`record_id` — bigint; retention: удаление записей с `created_at` старше `VOICE_MASTER_HISTORY_RETENTION_DAYS`, по умолчанию 14 суток; текущая версия мастер-файла не трогается), `master_imports` (`id` — bigint identity), `master_import_items` (`id`/`import_id`/`existing_record_id` — bigint), `master_import_number_warnings` (`import_id`/`item_id` — bigint), `master_duplicate_findings` (`import_id` — bigint), `master_edit_lock` (`owner_session_expires_at` — срок bearer-сессии SSO). Индекс `master_records_a` — по `a_number` (TEXT); `master_records_signature` — по `master_b_signature(b_numbers_json, source_prefix)`; `master_records_active_prefix` — по `source_prefix` для активных строк (фильтры parameterGroup/region, `058`). Числовые PK — миграция `056_voice_master_numeric_ids.sql` (откат `a_number_key` — `057`).

---

## voice_uploads — загрузки Voice

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | text | PK |
| `session_id` | text | Сессия обработки (X-Session-ID) |
| `name` | text | Имя файла |
| `size` | bigint | Размер в байтах |
| `format` | text | `csv`, `xlsx`, … |
| `path` | text | Путь к файлу на диске (`CAROUSEL_DATA_DIR`) |
| `created_at` | timestamptz | Время загрузки (`088`) |
| `expires_at` | double precision | TTL (Unix) |

Связанные таблицы: `voice_jobs`, `master_imports` (по `upload_id`).

---

## voice_jobs — задания Voice

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | text | PK |
| `session_id` | text | Владелец сессии |
| `kind` | text | Тип задания |
| `upload_id` | text | FK → `voice_uploads.id` |
| `status` / `stage` / `progress` | text / text / integer | Состояние выполнения |
| `workspace` | text | Каталог workspace на диске |
| `error_json` / `summary_json` | text | JSON |

---

## employee — сотрудники

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `public_id` | uuid | Публичный идентификатор для ссылок и @упоминаний (не раскрывает порядковый `id`) |
| `user_id` | bigint | FK → `org_user` (учётная запись) |
| `full_name` | varchar(255) | ФИО |
| `email` | varchar(255) | Рабочий email |
| `position_id` | bigint | FK → `job_position` |
| `position` | varchar(255) | Название должности (денормализация) |
| `manager_id` | bigint | FK → `employee` (руководитель) |
| `photo_path` | varchar(512) | Ключ объекта (`employees/<id>_<uuid>.ext`) в MinIO или `ORG_UPLOADS_DIR`; отдача только `GET /api/org/photos/…` с сессией (не публичный MinIO URL) |
| `daily_work_hours` | numeric(4,2) | Рабочих часов в день (по умолчанию 8) |
| `annual_leave_days` | int | Норма отпускных дней в календарном году (по умолчанию 28; может быть больше/меньше). Праздничные дни в период отпуска норму не расходуют. Миграция: `086_vacation_planning.sql` |
| `is_active` | boolean | Активен |
| `is_organization_head` | boolean | Директор организации (вершина пирамиды) |
| `hide_from_pyramid` | boolean | Если true — флаг **«Другие пользователи»**: не показывать в пирамиде, составе, графике отпусков, брони мест и «Сотрудники в офисе»; в списке сотрудников — только «Другие сотрудники». Для учётной записи можно ограничить вкладки через `org_user_page_access` |

---

## department — отделы

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `name` | varchar(255) | Название |
| `description` | text | Описание |
| `head_employee_id` | bigint | FK → `employee` (руководитель отдела) |
| `sort_order` | int | Порядок отображения |
| `is_active` | boolean | Активен |

---

## department_member — состав отдела

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `department_id` | bigint | FK → `department` |
| `employee_id` | bigint | FK → `employee` (уникально в паре с отделом) |
| `team_role_id` | bigint | FK → `team_role` |
| `position` | varchar(255) | Должность в контексте отдела |
| `manager_id` | bigint | FK → `employee` (руководитель в отделе) |
| `email` | varchar(255) | Email в контексте отдела |
| `sort_order` | int | Порядок в списке |

**UI:** состав редактируется и из вкладки «Состав» отдела (добавление участника), и из карточки/формы сотрудника (поле `departmentIds` → те же строки `department_member`).

---

## org_chart_layout — ручная раскладка оргсхемы

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `scope` | varchar(32) | Область схемы: `company` — вся компания, `department` — отдельный отдел |
| `department_id` | bigint | FK → `department`; заполнено только для `scope = department` |
| `layout_json` | jsonb | Сохранённые узлы (`nodes`) с координатами и линии (`edges`) между ними |
| `created_at`, `updated_at` | timestamptz | Метки времени |

Используется вкладкой «Пирамида»: администратор вручную расставляет карточки сотрудников/рамки отделов и рисует линии; сохранённая схема показывается всем пользователям.

---

## job_position, team_role, expertise_direction

Справочники должностей, ролей в отделе и направлений экспертизы. Поля: `name`, `sort_order`, `is_active`, timestamps. Таблица `employee_expertise` связывает сотрудника с направлением и уровнем (`level`).

---

## vacation_overlap_block — запрет пересечения отпусков

Пары сотрудников, которым **нельзя** планировать отпуск в одни и те же календарные дни. Настраивает администратор в карточке сотрудника (Staffing → «Не пересекать отпуск с»). Связь взаимная: A↔B хранится один раз с `employee_id_a < employee_id_b`.

| Поле | Тип | Описание |
|------|-----|----------|
| `employee_id_a` | bigint PK, FK → `employee` | Меньший id пары |
| `employee_id_b` | bigint PK, FK → `employee` | Больший id пары |
| `created_by_org_user_id` | bigint FK → `org_user` | Кто задал правило |
| `created_at` | timestamptz | Когда создано |

Проверка при `PUT /api/org/vacations/range` с `kind=vacation`: если в диапазоне есть дни отпуска у запрещённого партнёра — HTTP 400. Миграция: `094_vacation_overlap_block.sql`. В API сотрудника: `vacationOverlapEmployeeIds`.

## vacation_planning_unlock — открытие планирования отпусков

| Поле | Тип | Описание |
|------|-----|----------|
| `year` | int | PK, календарный год |
| `unlocked_by_org_user_id` | bigint | Кто открыл (`org_user`) |
| `unlocked_at` | timestamptz | Когда открыто |

Суперадмин кнопкой **Планирование отпуска** открывает/закрывает **только следующий** календарный год. Текущий год редактируется без unlock и без подсказок по норме. Без unlock следующий год — только просмотр (суперадмин может править и до unlock). API: `POST /api/org/vacations/planning-unlock`. Миграция: `086_vacation_planning.sql`.

Правила планирования (подсказки и проверка нормы) действуют, когда открыто планирование следующего года: один непрерывный отпуск ≥14 календарных дней, ещё один ≥5; норма — `employee.annual_leave_days`; праздники в период отпуска в норму не входят. В ответе `GET/PUT` — `remainingLeaveDays`, `planningWarnings`, `planningErrors`.

---

## employee_time_off_day — график отпусков

Один день — одна запись. График всей компании видят все авторизованные пользователи; редактирование — только своей строки (админы — любой строки). Следующий год — после открытия планирования суперадмином. Вкладка «График отпусков».

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `employee_id` | bigint | FK → `employee` |
| `day` | date | Календарный день |
| `kind` | varchar(32) | `vacation` — отпуск, `dayoff` — отгул, `sick_leave` — больничный, `business_trip` — командировка |

Уникальность: `(employee_id, day)`.

Права редактирования: свой график (`employee_id` = карточка пользователя); админ отделов / PAT / legacy full — любой сотрудник. Просмотр — все активные сотрудники компании.

---

## workspace_place — справочник рабочих мест

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigint | PK |
| `name` | varchar(255) | Название (`Место 23`, `Место 99`, …) |
| `sort_order` | int | Порядок в сетке; номер места |
| `is_active` | boolean | Показывать в брони |

**Начальное наполнение:** миграция `008_workspace_booking.sql` — места **23–53**. Дополнительно миграция `012_workspace_places_99_106.sql` — места **99–106** (идемпотентная вставка по `sort_order`).

См. также [database-overview.md](database-overview.md), [data-dictionary.md](data-dictionary.md).

---

## workspace_booking — бронь места на день

| Поле | Тип | Описание |
|------|-----|----------|
| `place_id` | bigint | FK → `workspace_place` |
| `employee_id` | bigint | FK → `employee` |
| `day` | date | Календарный день |

Уникальность: `(place_id, day)` и `(employee_id, day)` — одно место в день, один сотрудник — одно место в день.

Права: админ / PAT / legacy full — бронь за любого; пользователь — только за себя. Просмотр занятости — все авторизованные.

---

## employee_office_day — дни «в офисе» без места

Самоотметка сотрудника в личном кабинете на случай, когда он работает в офисе, но не бронирует конкретное место (например, сотрудник другого филиала).

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `employee_id` | bigint | FK → `employee` |
| `day` | date | Календарный день присутствия в офисе |

Уникальность: `(employee_id, day)`.

Используется вместе с `workspace_booking` во вкладке «Сотрудники в офисе»: если есть бронь — показывается место, если только самоотметка — «в офисе (без места)».

---

## b2b_product_status_office — продуктовые офисы B2B

Вкладки экрана «Статус продукта B2B» (SMS, VOICE, CORE, Аналитики, Проекты и т.д.). Данные таблицы хранятся в PostgreSQL, без Google Sheets.

Seed: миграция `013_b2b_product_status.sql` — SMS, VOICE, Перспективные продукты, M2M / IoT, Продуктовый маркетинг, CORE, CORE (операционка); `030_b2b_product_status_offices_analytics_projects.sql` — Проекты (Саша и Ваня) (`gid=projects`); `044_b2b_product_status_analytics_split.sql` — Аналитики: планирование (`gid=analytics_planning`), Аналитики: бизнес-анализа (`gid=analytics_business`); старая вкладка Аналитики (`gid=analytics`) деактивирована.

Первая вкладка UI — виртуальная **«Сводка»** (`gid=summary`, не строка в `b2b_product_status_office`): только просмотр. Сверху блок «Новости и запуски»: заголовок, затем строки из вкладок «Новости» и «Запуски» (дата в «Офис», новость или продукт в «Статус», описание в «Зачем и для чего делаем»; пустые строки не попадают). Ниже строки статуса с «Идет в презентацию» = да со всех офисов, порядок офисов как у вкладок. Колонки: «Офис», «Статус» (название из «Проект координация» сверху в ячейке, ниже описание из «Для презентации Описание проекта и статус»), «Зачем и для чего делаем», «Вложения» (файлы исходной строки офиса). Служебные поля `__summaryTitle`, `__summaryRowKind` (`news-heading` / `news-item`) и `__attachments` в строке API; в таблицу как отдельные колонки не выводятся. В PPTX не входит.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `gid` | varchar(32) | Стабильный идентификатор вкладки для API/UI |
| `name` | varchar(255) | Подпись вкладки, напр. «Офис: SMS» |
| `sort_order` | int | Порядок вкладок |
| `is_active` | boolean | Скрыть офис без удаления |
| `editing_locked` | boolean | Блокировка редактирования для всех, кроме суперадминистратора (`org_user.role = 1000`). По расписанию ставится офисам с `auto_lock_enabled` и снимается в день разблокировки. Вручную включает только суперадминистратор. Снять может он и администратор (`role = 100`) на любой заблокированной вкладке. Разблокировка администратором шлёт письмо суперадминистраторам (`role = 1000`) с именем администратора и названием офиса |
| `editing_locked_at` | timestamptz | Когда этот офис последний раз заблокировали. Своё время у каждого офиса |
| `editing_unlocked_at` | timestamptz | Когда этот офис последний раз разблокировали |
| `auto_lock_enabled` | boolean | Офис участвует в своей автоблокировке. По умолчанию `true`. `false` — расписание этого офиса не блокирует и не разблокирует его. Если выключить у уже заблокированного офиса, блокировка снимается сразу |
| `skip_lock_until` | timestamptz | До этого момента офис не блокируется по расписанию. Пусто — блокировка идёт по `b2b_product_status_office_schedule`. Задаёт суперадминистратор |
| `penalty_points` | integer | Баллы офиса, по умолчанию 0. +1, когда офис разблокирует администратор (`role = 100`). Суперадминистратор начисляет и списывает числом (`POST /api/product-status/b2b/offices/{gid}/penalty`, ниже нуля не опускается). Места в розыгрыше — от большего к меньшему (`GET /api/product-status/b2b/raffle`). Рассылка итогов всем активным пользователям и сотрудникам офисов — `POST /api/product-status/b2b/raffle/mail`. Миграция `092_b2b_product_status_office_penalty.sql` |

Напоминание общее и лежит в `b2b_product_status_schedule` (по умолчанию среда 10:00). Оно уходит лидам и администраторам и не зависит от `auto_lock_enabled`. День и время блокировки и разблокировки у каждого офиса свои: `b2b_product_status_office_schedule` (по умолчанию четверг 09:30 и 18:00). За 30 минут до блокировки этого офиса его сотрудникам уходит отдельное письмо «заблокируется через 30 минут». Если стоит `skip_lock_until`, предупреждение в этот срок не отправляется. Меняет только суперадминистратор (`org_user.role = 1000`). Письмо уходит сотрудникам этого офиса. Повтор за тот же день не выполняется: `app_scheduled_job_run`, для офиса ключ `b2b_status_lock_soon:{office_id}`, `b2b_status_lock:{office_id}` и `b2b_status_unlock:{office_id}`. Момент блокировки и разблокировки конкретного офиса пишется в `editing_locked_at` и `editing_unlocked_at`. Миграции: `078_app_scheduled_job_run.sql`, `080_b2b_product_status_office_members.sql`, `081_b2b_product_status_office_lock_times.sql`, `082_b2b_product_status_schedule.sql`, `083_b2b_product_status_office_schedule.sql`.

Сотрудники офиса, расписание автоблокировки и `skip_lock_until` задаёт суперадминистратор (`PUT /api/product-status/b2b/offices/{gid}/access`). Письмо «офис заблокирован / разблокирован» уходит только им: и по расписанию, и при ручной блокировке или снятии. Кнопки «Заблокировать без уведомления» и «Разблокировать без уведомления» (`PATCH` с `notify=false`) письмо не отправляют; так может только `org_user.role = 1000`. Миграция `084_b2b_product_status_office_skip_lock.sql`.

## b2b_product_status_schedule — расписание статуса

| Поле | Тип | Описание |
|------|-----|----------|
| `job_key` | text | PK. `b2b_status_reminder` |
| `weekday` | smallint | День недели Python: 0 понедельник … 6 воскресенье |
| `minutes` | smallint | Минуты от полуночи Europe/Moscow, 0…1439 |

Читает и меняет только суперадминистратор (`GET`/`PUT /api/product-status/b2b/schedule`). Сид: среда 10:00. Блокировка офиса сюда не входит.

## b2b_product_status_office_schedule — расписание автоблокировки офиса

| Поле | Тип | Описание |
|------|-----|----------|
| `office_id` | bigint | FK → `b2b_product_status_office`, часть PK |
| `job_key` | text | Часть PK. `b2b_status_lock` или `b2b_status_unlock` |
| `weekday` | smallint | День недели Python: 0 понедельник … 6 воскресенье |
| `minutes` | smallint | Минуты от полуночи Europe/Moscow, 0…1439 |

Две строки на офис. Меняет суперадминистратор вместе с составом офиса (`PUT /api/product-status/b2b/offices/{gid}/access`). В один день блокировка должна быть раньше разблокировки. Сид копирует прежнее общее время: четверг 09:30 и четверг 18:00.

## b2b_product_status_office_member — сотрудники офиса статуса

| Поле | Тип | Описание |
|------|-----|----------|
| `office_id` | bigint | FK → `b2b_product_status_office`, часть PK |
| `employee_id` | bigint | FK → `employee`, часть PK |
| `created_at` | timestamptz | Когда сотрудника закрепили за офисом |

## app_scheduled_job_run — отметка планового задания

| Поле | Тип | Описание |
|------|-----|----------|
| `job_key` | text | PK. `b2b_status_reminder` либо `b2b_status_lock_soon:{office_id}`, `b2b_status_lock:{office_id}` и `b2b_status_unlock:{office_id}` |
| `ran_on` | date | День Europe/Moscow, за который задание уже выполнено |
| `ran_at` | timestamptz | Момент записи |

---

## b2b_product_status_row — строка статуса продукта

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `office_id` | bigint | FK → `b2b_product_status_office` |
| `sort_order` | int | Порядок строк на вкладке |
| `cells` | jsonb | Значения колонок (rich-text разметка `product_status_rich_text`) |

Фиксированные ключи в `cells`: «Дата запуска», «Проект координация» (мультиселект из справочника офиса через `"; "`, либо свободный текст для офисов без seed), «Полное Описание проекта и статус», «Для презентации Описание проекта и статус», «Зачем и для чего делаем» (текст на слайде презентации), «ЗНИ» (несколько номеров через запятую с пробелом, напр. `123456, 789012`), «Идет в презентацию», «Обратить внимание», «Комментарий» (служебный, не в презентацию), «Вложения» (отображаемая колонка; сами файлы в `b2b_product_status_attachment`, в `cells` не хранятся), «Приоритет» (одно число из диапазона проекта в `b2b_product_status_project_priority`; без справочника — свободное число; сортировка по числу), «Неактуальное» (да/нет; голубая подсветка строки). Легаси-ключи «Зачем и для чего делаем полное описание» / «…для презентации» при чтении сливаются в «Зачем и для чего делаем» (миграция `016_b2b_product_status_merge_why_columns.sql`).

## b2b_product_status_attachment — вложения строки статуса продукта

Файлы, прикреплённые к строке офиса. Бинарные данные в приватном MinIO bucket `product-status` (`MINIO_ATTACHMENTS_BUCKET`); при недоступности MinIO — локальный каталог `PRODUCT_STATUS_UPLOADS_DIR`. Миграция `070_b2b_product_status_attachments.sql`.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `row_id` | bigint | FK → `b2b_product_status_row` (CASCADE) |
| `filename` | varchar(512) | Оригинальное имя файла |
| `storage_key` | text | Ключ объекта MinIO или относительный путь fallback |
| `content_type` | varchar(128) | MIME-тип |
| `size_bytes` | bigint | Размер |
| `uploaded_by` | varchar(255) | Логин загрузившего |
| `created_at` | timestamptz | Время загрузки |

API: `POST /api/product-status/b2b/rows/{row_id}/attachments?gid=`, `GET /api/product-status/b2b/attachments/{id}/download`, `DELETE /api/product-status/b2b/attachments/{id}` — полный доступ к приложению; запись учитывает `editing_locked` офиса.

## b2b_product_status_project — проекты координации по офисам

Справочник проектов для колонки «Проект координация». Seed: миграция `047_b2b_product_status_projects.sql` (SMS, VOICE, Перспективные продукты, M2M/IoT, Продуктовый маркетинг). Остальные офисы без записей — в UI остаётся свободный ввод. **Суперадмин** может добавлять/править/деактивировать проекты офиса и диапазоны приоритета: `GET/PUT /api/product-status/b2b/offices/{gid}/projects`, UI «Проекты офиса» на вкладке статуса.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigint | PK |
| `office_id` | bigint | FK → `b2b_product_status_office` |
| `name` | text | Имя проекта |
| `sort_order` | int | Порядок в списке |
| `is_active` | boolean | Активен ли проект |

## b2b_product_status_project_priority — диапазон приоритета проекта

У каждого проекта координации внутри офиса — **один** числовой диапазон. В ячейке «Приоритет» хранится **одно число** из этого диапазона, и строки сортируются по нему. Один номер внутри проекта нельзя занять дважды: если выбрать уже занятое число, строка его забирает, а непрерывный хвост сдвигается на +1 до первого свободного (занято 53 и свободно 54 — прежний 53 становится 54; заняты 53–55 — они становятся 54–56). Выбранное число не переписывается в `rangeFrom`, `rangeFrom+1`… при сохранении и обновлении листа. Плотная нумерация с начала диапазона выполняется только после перетаскивания строки. «Неактуальное» = да очищает приоритет этой строки. Пример диапазона: проект «SCEF и NIDD» → `1–49`. Диапазоны не пересекаются между проектами одного офиса (проверка при сохранении справочника суперадмином; seed: `1-49`, `50-70`, `71-85`, `86-95`, `96-100`, далее блоки по 20). Миграции: `071_…`, `072_…`, `073_b2b_product_status_one_range_per_project.sql`. API листа: `projectPriorityRanges: { [проект]: { rangeFrom, rangeTo } }`; админ-API: `GET/PUT …/offices/{gid}/projects`. При выборе проекта UI подставляет следующий свободный номер в диапазоне. Без справочника — свободный числовой ввод. Удаление из UI деактивирует запись (`is_active=false`), строки с прежним именем в `cells` не переписываются автоматически.

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `project_id` | bigint | FK → `b2b_product_status_project` (CASCADE) |
| `name` | text | Подпись диапазона (напр. `1-49`) |
| `range_from` | int | Начало диапазона (включительно) |
| `range_to` | int | Конец диапазона (включительно) |
| `sort_order` | int | Порядок |
| `is_active` | boolean | Активен ли запись |

---

## b2b_product_status_history — история правок статуса продукта

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `row_id` | bigint | FK → `b2b_product_status_row` (nullable после удаления строки) |
| `office_id` | bigint | FK → `b2b_product_status_office` |
| `office_name` | varchar(255) | Снимок названия офиса |
| `action` | varchar(32) | `create`, `update`, `delete`, `restore` |
| `field_name` | varchar(255) | Колонка при `update` |
| `old_value` / `new_value` | text | Значения до/после |
| `changed_by` | varchar(255) | Логин пользователя |
| `changed_at` | timestamptz | Время изменения |

API: `GET /api/product-status/b2b/history?gid=`, `GET /api/product-status/b2b/snapshots?gid=`, `POST /api/product-status/b2b/snapshots/{id}/restore?gid=` — **только админы** (PAT, legacy `app_user` без org, `org_user.role=admin`); сохранение — `POST /api/product-status/b2b/save` (все пользователи с полным доступом), удаление строки — через `deletedRows` в save или `DELETE /api/product-status/b2b/rows/{row_id}?gid=`.

---

## b2b_product_status_snapshot — снимки версий статуса продукта

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `office_id` | bigint | FK → `b2b_product_status_office` |
| `rows` | jsonb | Полный снимок строк офиса: `{"rows": [{"cells": {...}}, ...]}` |
| `changed_by` | varchar(255) | Логин пользователя при сохранении/восстановлении |
| `created_at` | timestamptz | Время снимка |

Снимок создаётся после каждого успешного «Сохранить» и после восстановления версии. В UI вкладки «История» — блок «Версии сохранений» с кнопкой «Восстановить» (кроме текущей версии).

Записи `b2b_product_status_history` и `b2b_product_status_snapshot` старше **28 дней** (настройка `B2B_AUDIT_RETENTION_DAYS`) удаляются при старте backend; строки `b2b_product_status_row` не затрагиваются.

---

## b2b_news_section — вкладки «Новости и запуски»

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `gid` | varchar(32) | Стабильный ключ вкладки (`news`, `launches`) |
| `name` | varchar(255) | Название вкладки («Новости», «Запуски») |
| `sort_order` | int | Порядок вкладок в UI |
| `is_active` | boolean | Активна ли вкладка |

Seed: `news` → «Новости», `launches` → «Запуски».

---

## b2b_news_row — строка новостей или запусков

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `section_id` | bigint | FK → `b2b_news_section` |
| `sort_order` | int | Порядок строки |
| `cells` | jsonb | Значения колонок с rich-text |

Колонки **«Новости»** (`gid=news`): «Дата», «Новость», «Описание».  
Колонки **«Запуски»** (`gid=launches`): «Дата», «Продукт», «Описание».

---

## b2b_news_history / b2b_news_snapshot

Аналогично `b2b_product_status_history` / `b2b_product_status_snapshot`, но для вкладок новостей (`section_id`, `section_name`).

API: `GET /api/b2b-news`, `POST /api/b2b-news/save`, `GET /api/b2b-news/history?gid=`, `GET /api/b2b-news/snapshots?gid=`, `POST /api/b2b-news/snapshots/{id}/restore?gid=`, удаление строки — через `deletedRows` в save.

Данные для слайда «Новости рынка» в презентации берутся из вкладки `gid=news` в БД.

История и снимки версий (`b2b_news_history`, `b2b_news_snapshot`) старше 28 дней удаляются автоматически (см. `B2B_AUDIT_RETENTION_DAYS`); строки `b2b_news_row` не удаляются.

---

## revenue_activity_section — вкладка «Активности по выручкам»

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `gid` | varchar(32) | Стабильный ключ вкладки (`base`, `revenue`; архив `main`) |
| `name` | varchar(255) | Название вкладки |
| `sort_order` | int | Порядок вкладок в UI |
| `is_active` | boolean | Активна ли вкладка |

Seed (миграция `036`): `base` → «Влияние по базе», `revenue` → «Влияние по выручке». Вкладка `main` («Активности по выручкам») деактивирована после копирования строк.

---

## gov_initiative_section — вкладка «Госинициативы»

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `gid` | varchar(32) | Стабильный ключ (`main`) |
| `name` | varchar(255) | Название вкладки |
| `sort_order` | int | Порядок |
| `is_active` | boolean | Активна ли вкладка |

Рядом с «Активности по выручкам» (`page_key = gov-initiatives`). Миграция `067_gov_initiatives.sql`.

---

## gov_initiative_row — строка госинициатив

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `section_id` | bigint | FK → `gov_initiative_section` |
| `sort_order` | int | Порядок строки |
| `cells` | jsonb | Колонки: «Закон», «Описание», «Дата запуска», «Статус», «Номер ЗнИ», «Ответственный» (порядок UI/Excel; миграции `087`, `096`) |

API: `/api/gov-initiatives` (load/save/excel/history/snapshots), по образцу revenue-activities. История/снимки: `gov_initiative_history`, `gov_initiative_snapshot`.

---

## revenue_activity_row — строка активностей по выручкам

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `section_id` | bigint | FK → `revenue_activity_section` |
| `sort_order` | int | Порядок строки |
| `cells` | jsonb | Значения колонок с rich-text |

Две независимые таблицы (строки не шарятся между вкладками):

| `gid` | Вкладка | Колонки |
|-------|---------|---------|
| `base` | Влияние по базе | «Активность», «Влияние на базу, тыс», «Влияние на gmc, млн», «Комментарий», «Статус F2 2026», «Ответственный» |
| `revenue` | Влияние по выручке | «Активность», «Влияние на выручку, млн», «Влияние на gmc, млн», «Комментарий», «Статус F2 2026», «Ответственный» |

В UI — колонка **№** (1, 2, 3…): по умолчанию сверху вниз; переключатель «Нумерация сверху/снизу» (сохраняется в localStorage). Новые строки добавляются в начало при нумерации сверху и в конец при нумерации снизу.  
Внизу таблицы — строка **Итого** (суммы по числовым колонкам вкладки). В заголовках — Excel-подобные фильтры по значениям.  
Экспорт: `GET/POST /api/revenue-activities/excel` — .xlsx (лист на вкладку), числовые колонки как числа, строка «Итого».  
Логика редактирования, цветов ячеек, сохранения и отмены — как у «Статус продукта B2B» (`ProductStatusWorkbook`), без офисов, новостей и презентации.

---

## revenue_activity_history / revenue_activity_snapshot

Аналогично `b2b_product_status_history` / `b2b_product_status_snapshot`, но для активностей по выручкам (`section_id`, `section_name`).

API: `GET /api/revenue-activities`, `POST /api/revenue-activities/save`, `GET /api/revenue-activities/history?gid=`, `GET /api/revenue-activities/snapshots?gid=`, `POST /api/revenue-activities/snapshots/{id}/restore?gid=` — история и снимки **только админы**; удаление строки — через `deletedRows` в save или `DELETE /api/revenue-activities/rows/{row_id}?gid=`.

История и снимки (`revenue_activity_history`, `revenue_activity_snapshot`) старше 28 дней удаляются автоматически (см. `B2B_AUDIT_RETENTION_DAYS`); строки `revenue_activity_row` не удаляются.

Миграции схемы учитываются в таблице `schema_migration` и не перезапускаются при каждом старте backend (это защищает данные «Активности по выручкам» от повторных data-UPDATE).

---

## Вкладка «Отделы» (UI)

| Раздел | API |
|--------|-----|
| Состав | `GET /api/org/departments/{id}/members` |
| Пирамида | `GET /api/org/org-chart?department_id=` — данные сотрудников/отделов; `GET/PUT /api/org/org-chart-layout?scope=company&department_id=` — сохранённая ручная раскладка (PUT только админ); для одного отдела — дерево по составу |
| Сотрудники | `GET/POST/PATCH /api/org/employees`; в пути и @упоминаниях — `public_id` (UUID), числовой `id` в API пока тоже принимается |
| График отпусков | `GET /api/org/vacations?year=&department_id=`, `PUT /api/org/vacations/range`, `POST /api/org/vacations/planning-unlock` (суперадмин) |
| Бронь мест | вкладка «Бронь мест»; `GET /api/org/workspace/bookings?year=&month=`, `PUT /api/org/workspace/bookings/toggle`; справочник: `GET/POST/PATCH/DELETE /api/org/workspace/places` (изменение — админ) |
| Сотрудники в офисе | `GET /api/org/workspace/presence?year=&month=`; учитывает `workspace_booking`, `employee_office_day` и `employee_time_off_day` |
| Личный кабинет | `GET/PATCH /api/profile`, `POST /api/profile/password` |
| Личный кабинет — дни в офисе | `GET /api/profile/office-days?year=&month=`, `PUT /api/profile/office-days/range` (только для привязанного сотрудника) |

---

## planning_project_complexity — сложность проекта

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `name` | varchar(255) | Название уровня сложности |
| `sort_order` | int | Порядок в справочнике |
| `is_active` | boolean | Активна ли запись |

Seed: Низкая, Средняя, Высокая, Критическая. Ведение справочника — напрямую в БД (UI-вкладка «Справочники» убрана).

---

## production_calendar_day — производственный календарь

Переопределения рабочих/нерабочих дней. Если записи нет — используются выходные (сб/вс) и праздники РФ (логика backend `planning_calendar.py` / frontend `ruPublicHolidays.ts`, как во вкладке отпусков). Для 2027 засеяны переносы ПП РФ № 1187 (`02-22`, `05-03`, `05-10`, `06-14`, `11-05`, `12-31`) — миграция `086`.

| Поле | Тип | Описание |
|------|-----|----------|
| `day` | date | PK, календарный день |
| `is_working_day` | boolean | Рабочий (`true`) или нерабочий (`false`) |
| `title` | varchar(255) | Подпись (праздник, перенос) |
| `note` | text | Комментарий |

---

## planning_project — проект планирования

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `request_number` | varchar(64) | Номер запроса |
| `request_name` | varchar(512) | Наименование запроса |
| `request_url` | varchar(1024) | Ссылка на запрос |
| `complexity_id` | bigint | FK → `planning_project_complexity` |
| `customer_employee_id` | bigint | FK → `employee` (исполнитель из справочника) |
| `customer_name` | varchar(255) | Заказчик текстом |
| `customer_department_id` | bigint | FK → `planning_customer_department` (департамент заказчика, не Staffing) |
| `planned_start_date` | date | Плановая дата старта |
| `actual_start_date` | date | Фактическая дата старта |
| `planned_end_date` | date | Плановая дата завершения |
| `actual_end_date` | date | Фактическая дата завершения |
| `status` | varchar(32) | Статус: `new` (Новый), `in_progress` (В работе), `completed` (Завершен), `cancelled` (Отменен), `frozen` (Заморожен). При заполнении `actual_end_date` автоматически `completed` (кроме явных `cancelled`/`frozen`). При «Завершен» / «Отменен» выделенные часы после cutoff-даты очищаются; при «Заморожен» — до `freeze_until_date` включительно. |
| `cancelled_at` | date | Дата отмены (`status=cancelled`); ресурсы с этой даты снимаются |
| `freeze_until_date` | date | До какой даты заморозка (`status=frozen`); ресурсы до даты включительно снимаются; если дата позже `planned_end_date`, план завершения сдвигается на неё |
| `notes` | text | Примечание |
| `created_by_org_user_id` | bigint | FK → `org_user`, кто создал запись |
| `created_by_label` | varchar(255) | Отображаемое имя создателя |

Исполнители: таблица `planning_project_executor` (M:N) + API-поля `executorIds`, `executors`; сотрудники с плановыми часами в выделениях добавляются автоматически.

---

## planning_customer_department — департамент заказчика (справочник планирования)

Отдельный справочник для поля «Департамент заказчика» на проекте планирования. **Не связан** с `department` (Staffing).

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `name` | varchar(255) | Название |
| `sort_order` | int | Порядок в списках |
| `is_active` | boolean | Активен ли для выбора в форме проекта |
| `created_at` | timestamptz | Создание |
| `updated_at` | timestamptz | Обновление |

Уникальность имени без учёта регистра. Ведение — напрямую в БД (вкладка «Справочники» в UI убрана). API чтения/записи: `GET/POST /api/planning/customer-departments`, `PATCH/DELETE /api/planning/customer-departments/{id}` (для форм проекта и админских скриптов).

---

## planning_project_executor — исполнители проекта

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `project_id` | bigint | FK → `planning_project` |
| `employee_id` | bigint | FK → `employee` |
| `created_at` | timestamptz | Когда назначен |

Уникальность: `(project_id, employee_id)`.

---

## planning_allocation — выделение ресурса

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `project_id` | bigint | FK → `planning_project` |
| `employee_id` | bigint | FK → `employee` |
| `allocation_start_date` | date | Дата начала выделения |
| `allocation_end_date` | date | Дата окончания выделения |
| `booking_mode` | varchar(16) | `period` — часы на весь период по рабочим дням; `daily` — подневная сетка |
| `planned_hours_per_day` | numeric(5,2) | Плановые часы в день (режим `period`) |
| `created_by_org_user_id` | bigint | FK → `org_user` |
| `created_by_label` | varchar(255) | Кто создал выделение |

---

## planning_allocation_day — подневная занятость

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | bigserial | PK |
| `allocation_id` | bigint | FK → `planning_allocation` |
| `day` | date | Календарный день |
| `planned_hours` | numeric(5,2) | Плановая занятость, ч (не создаётся на дни `employee_time_off_day` и нерабочие дни) |
| `actual_hours` | numeric(5,2) | Фактически затраченное время, ч |

Уникальность: `(allocation_id, day)`.

---

## Вкладка «Планирование» (UI)

| Раздел | API |
|--------|-----|
| Проекты | `GET/POST/PATCH/DELETE /api/planning/projects` |
| Сложность | `GET/POST /api/planning/complexities` |
| Ресурсы на проект | `GET/POST /api/planning/projects/{id}/allocations`, `PATCH/DELETE /api/planning/allocations/{id}` |
| Исполнители | `executorIds` / `executors` в проекте; автодобавление при выделении с плановыми часами |
| Подневные часы | `PUT /api/planning/allocations/{id}/days` (режим `daily`) |
| Загрузка сотрудников | `GET /api/planning/workload?dateFrom=&dateTo=` — ёмкость, план, факт, свободное время; учитывает `employee_time_off_day`, календарь и экспертизу |
| Календарь | `GET /api/planning/calendar?year=`, `PUT /api/planning/calendar` (админ) |

Справочник сотрудников и экспертиз — `employee`, `employee_expertise`, `expertise_direction` (см. [teams.md](teams.md)).

---

## dogtags.storage_blobs — метаданные артефактов Dogtags

БД **`dogtags`** (не `reporting`). Миграция alembic `0015_storage_blobs`, чанки — `0017_storage_blob_chunks`. Content-addressed хранилище вместо файлов в volume `dogtags-artifacts` (`/data/objects/...`). Ключ в метаданных (`source_assets.storage_key`, `artifacts.storage_key`) по-прежнему `objects/sha256/<2 hex>/<64 hex>`.

| Поле | Тип | Описание |
|------|-----|----------|
| `sha256` | char(64) | Hex SHA-256 содержимого (PK) |
| `size_bytes` | bigint | Полная длина объекта |
| `chunk_count` | int NULL | Число чанков после успешной записи (`NULL` = неполный); alembic `0018` |
| `created_at` | timestamptz | Время первой записи |

## dogtags.storage_blob_chunks — чанки байтов

| Поле | Тип | Описание |
|------|-----|----------|
| `sha256` | char(64) | FK → `storage_blobs.sha256` (CASCADE) |
| `chunk_index` | int | Порядковый номер чанка с 0 (PK вместе с `sha256`) |
| `content` | bytea | До 1 MiB (`BLOB_CHUNK_BYTES`); пустой blob чанков не имеет |

Повторная публикация того же digest — `ON CONFLICT DO NOTHING` по метаданным; чтение/запись чанков потоковые (без целикового `bytea` в RAM). Обработчики материализуют blob во `{SCRATCH_ROOT}/blob-cache/...` для Path/DuckDB. Импорт с диска: `python -m app.storage.migrate_objects_to_db`. Переключатель: `STORAGE_BACKEND=postgres\|local`.

Индексы запросов (alembic `0016_query_indexes`): lease-sweep по `processing_runs` (`state='PROCESSING'`), очередь dispatch по `QUEUED`, pending `outbox` (`published_at IS NULL`), страницы архива `intakes` (live/deleted), download evidence по `audit_events.details` (`download.attempted` / `download.response_completed`).

---

## simmetrika_kv — JSON-хранилище Симметрики

Миграция `097_simmetrika_storage.sql`. Вместо файлов `canvas-studio/data/{users,sessions,files-meta,…}/*.json`.

| Поле | Тип | Описание |
|------|-----|----------|
| `bucket` | text | Логическая папка: `users`, `sessions`, `files-meta`, `projects`, `teams`, `codes` |
| `id` | text | Идентификатор записи внутри bucket |
| `payload` | jsonb | Тело записи (как бывший `.json`) |
| `updated_at` | timestamptz | Время последней записи |

PK: `(bucket, id)`. Уникальный email: `ux_simmetrika_users_email` (`098`). Индекс сессий по `userId`: `ix_simmetrika_sessions_user`.

---

## simmetrika_blob — бинарное содержимое макетов Симметрики

| Поле | Тип | Описание |
|------|-----|----------|
| `file_id` | text | ID файла макета |
| `name` | text | Имя объекта: `snapshot.json`, `thumbnail`, `comments.json`, `i<sha>`, `v<hex>.gz`, … |
| `content` | bytea | Байты объекта |
| `updated_at` | timestamptz | Время последней записи |

PK: `(file_id, name)`. Том `canvas-studio/data` остаётся только для кэша Google Fonts.

---

## simmetrika_secret — серверный секрет Симметрики

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | text | Обычно `default` |
| `value` | bytea | HMAC/доказательства паролей ссылок (≥32 байт) |
| `updated_at` | timestamptz | Время обновления |

Контейнер `canvas-studio` читает/пишет через `CS_DATABASE_URL` (драйвер `pg`). Auth пользователей — SSO reporting (`POST /api/canvas-studio/sso-token` + page ACL `canvas-studio`, обмен через `postMessage`, без токена в URL). Подробнее: [INTEGRATION.md](../canvas-studio/INTEGRATION.md), [auth-and-roles.md](auth-and-roles.md).
