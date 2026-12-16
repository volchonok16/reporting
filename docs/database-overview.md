# Обзор базы данных

> **Пробелы и устаревшие места в docs:** [documentation-gaps.md](documentation-gaps.md) reporting

Документ для просмотра **структуры без тестовых данных**. DDL: `db/schema.sql`. Диаграммы: [diagrams.md](diagrams.md).

**Глоссарий:** [glossary.md](glossary.md) · **Команды:** [teams.md](teams.md)

## Источники (source_system)

| code | name |
|------|------|
| jira | Atlassian Jira |
| tfs | Azure DevOps / TFS |
| trello | Trello |
| other | Прочая система |

## Команды (team)

Единый справочник для фильтрации. **Пустой при создании БД** — команды добавляет ETL (по доске, тегу, area path и т.д.).

| Где хранится | Поле | Назначение |
|--------------|------|------------|
| Справочник | `team` | Канонические команды |
| Задача | `task.team_id` | **Основной фильтр** в FineBI |
| Задача | `task.source_team` | Сырое значение из API |
| Проект | `project.team_id` | Команда по умолчанию для доски |
| Правила ETL | `source_team_mapping` | Доска / тег / area → команда |

Подробно: [teams.md](teams.md).

## Приложение reporting

| Сервис | Порт (dev) | Назначение |
|--------|------------|------------|
| `frontend` | 5173 | Workbook: ЗНИ, B2B статус, Госинициативы, Симметрика, Staffing, Планирование, Voice |
| `canvas-studio` | 8080 | Симметрика (редактор макетов), iframe во вкладке |
| `backend` | 8000 | FastAPI: TFS sync, org, B2B+PPTX, Voice, сессии |
| `postgres` | 5432 | PostgreSQL (`reporting_pgdata`): БД `reporting` + БД `dogtags` (`storage_blobs` + `storage_blob_chunks`, индексы `0016`) |
| `minio` | 9000 / 9001 | Фото / вложения (private buckets; `reporting_miniodata`) |
| `minio-init` | — | One-shot: buckets + `anonymous set none` |

**Тома / каталоги:** `ORG_UPLOADS_DIR` (fallback фото), `assets/Status.pptx` (шаблон презентаций).

**Auth / ACL:** сессии, page ACL, SSO iframe, rate limit — [auth-and-roles.md](auth-and-roles.md). Dev-порты на `127.0.0.1` — [docker.md](docker.md).

**Локально:** `bash scripts/dev.sh` или `docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build`

**Production:** nginx + certbot → HTTPS UI и HTTPS API (хосты из `.env`). Запуск: `sudo bash scripts/production.sh`. См. [deploy/DEPLOY.md](../deploy/DEPLOY.md) · MinIO/env: [docker.md](docker.md).

### Доски TFS

Конфиг хранится в таблице `zni_board` (миграция `043_zni_boards.sql`), не в коде. Backend читает активные строки при старте и синке.

| Код | AreaPath | Теги ЗНИ | Теги ошибок | Алиас (UI) |
|-----|----------|----------|-------------|------------|
| `digital_streams_b2b` | `Tele2\Digital\Streams\B2b` | — (без `EFO`/`not_product`) | — | Digital |
| `tele2_products` | `Tele2\Продукты` | `b2b_product` | — | Продукты |
| `reports` | `Tele2\Reports\Team A` | `b2b_product` | — | Reports |
| `b2b_product_core` | `Tele2\B2B Product` | — | — | CORE |
| `b2b_product_partners` | `Tele2\B2B Product Partners` | — | — | КАТС |
| `b2b_voice_products` | `Tele2\B2B Product\B2B Voice Products` | — | — | Голосовые продукты |
| `b2b_m2m_platform` | `Tele2\B2B Product\M2M Platform` | — | — | М2М / IoT |
| `b2b_sms_target` | `Tele2\B2B Product\SMS-Target` | — | — | SMS |
| `b2b_solar` | `Tele2\B2B Product\Solar` | — | — | Solar |
| `b2b_umnico` | `Tele2\B2B Product\Umnico` | — | — | Umnico |
| `be_t2_team` | `BE-T2\BE Analytics` | `b2b_product` | `FE B2B`, `microservice` | Bercut |
| `esb_analytics` | `BE-T2\ESB\ESB Analytics` | `b2b_product` | `FE B2B`, `microservice` | ESB |

Фильтр «Все доски» — объединение активных досок из `zni_board`, у которых `include_in_all_boards = true` (миграция `085_zni_board_include_in_all.sql`). Своя вкладка доски и синк от этого флага не зависят.

Одинаковый **alias** у нескольких строк — одна вкладка в UI; синк и дашборд объединяют все `area_path` (склейка стримов, без дублирования вкладок).

### Метрики дашборда (ЗНИ)

| Карточка | Источник | Примечание |
|----------|----------|------------|
| Всего задач | `task` где `task_type = change_request` | По выбранной доске |
| Задачи без ошибок | Те же ЗНИ без открытой привязанной ошибки | Клик по карточке — фильтр таблицы |
| Скоро запуск | Digital, Продукты и B2B Product (*): `UAT`; BE Analytics / ESB: `UAT Prod`, `Implementation Prod` или Triage `в Работе` | `System.State` / `Triage` |
| Запущено | Digital, Продукты и B2B Product (*): `Pilot`; BE Analytics / ESB: `Closed` | workflow |
| Ошибки | ЗНИ с привязанными `error` (без Closed) | Клик по карточке — фильтр таблицы |

### REST API (основное)

| Метод | Путь | Назначение |
|-------|------|------------|
| POST | `/api/auth/login` | Вход email/пароль → `sessionId` (свой PAT не принимается; rate limit) |
| GET | `/api/dashboard` | Метрики и список ЗНИ (сессия + page ACL `zni`) |
| POST | `/api/sync` | Запуск синхронизации доски |
| GET | `/api/export` | Excel: ЗНИ + ошибки, колонки «Заказчик», «Продукт» |
| GET/POST | `/api/product-status/b2b/presentation` | Генерация PPTX |
| GET/POST | `/api/revenue-activities` | Активности по выручкам (вкладки «Влияние по базе» / «Влияние по выручке») |
| GET/POST | `/api/revenue-activities/excel` | Экспорт в Excel (числа как number) |
| * | `/api/org/*` | Staffing: отпуска, бронь, офис, сотрудники |
Диаграммы: [diagrams.md](diagrams.md) · глоссарий API подробнее: [glossary.md](glossary.md).

## Таблицы (42) + представления (4)

### Справочники и маппинг

| Таблица | Назначение |
|---------|------------|
| `source_system` | Jira, TFS, Trello, other |
| `canonical_status` | Единые статусы |
| `source_status_mapping` | Статус источника → канонический статус |
| `source_team_mapping` | Признак источника → команда (`team_id`) |
| `field_mapping` | Поле источника → поле `task` |
| `team` | Канонические команды (коды досок из `zni_board`, напр. `digital_streams_b2b`, `b2b_product_core`, `be_t2_team`) |
| `zni_board` | Конфиг досок ЗНИ: alias, board_name, area_path, теги, TFS project/team, метрики |
| `auth_session` | Сессии веб-приложения (`sessionId`, TTL; PAT пользователя не хранится) |
| `app_maintenance` | Singleton: режим обслуживания (`enabled`, `message`, `allow_admin`) + массовый logout через очистку `auth_session` |
| `org_user` | Учётные записи сотрудников (email/пароль; `voice_only` — только вкладка Voice; `must_change_password` — обязательная смена пароля при входе) |
| `org_password_reset` | Одноразовые коды самостоятельного сброса пароля (хеш, 15 минут) |
| `security_event` | Журнал входа, блокировки на 5 минут, выхода и смены пароля. Записи не удаляются через API |
| `app_page` | Справочник вкладок reporting (`page_key` = `SheetId`, в том числе `docplan` — «Доска») |
| `docplan_board` | Общая доска вкладки «Доска»; `owner_id` → `org_user` |
| `docplan_board_member` | Участник доски (`editor` / другая роль) |
| `docplan_user_state` | Личная доска пользователя |
| `docplan_user_kv` | Ключи личного состояния доски |
| `docplan_document` | Документ внутри доски |
| `org_user_page_access` | Разрешённые вкладки для «других пользователей» (`employee.hide_from_pyramid`) |
| `job_position` | Справочник должностей |
| `team_role` | Роли в составе отдела |
| `expertise_direction` | Направления экспертизы |
| `employee` | Сотрудники организации (`public_id` — UUID; `annual_leave_days` — норма отпуска) |
| `employee_expertise` | Экспертиза сотрудника |
| `employee_time_off_day` | График отпусков (день + тип) |
| `vacation_planning_unlock` | Годы с открытым планированием отпусков (суперадмин) |
| `vacation_overlap_block` | Пары сотрудников с запретом пересечения отпусков |
| `workspace_place` | Справочник рабочих мест (номера 23–53 и 99–106; см. миграции `008`, `012`) |
| `workspace_booking` | Бронь места на календарный день |
| `employee_office_day` | Дни присутствия сотрудника в офисе без привязки к месту |
| `department` | Отделы |
| `department_member` | Состав отдела |
| `app_notification` | Уведомления приложения (всем / пользователям / отделам) |
| `app_notification_recipient` | Получатели уведомлений (`org_user`, прочитано / popup) |
| `master_state` | Voice: текущая ревизия мастер-файла |
| `master_records` | Voice: записи мастер-файла (A/B, числовой PK, префикс, комментарий; index `master_records_active_prefix` — `058`) |
| `master_a_counts` / `master_exact_counts` | Voice: счётчики дублей A и точных дублей (`master_exact_counts.signature_hash`) |
| `master_changes` | Voice: журнал изменений по ревизиям |
| `master_imports` / `master_import_items` / … | Voice: импорт и анализ загрузок |
| `master_edit_lock` | Voice: эксклюзивная блокировка редактирования |
| `voice_uploads` | Voice: метаданные загруженных файлов |
| `voice_jobs` | Voice: задания обработки |
| `simmetrika_kv` | Симметрика: JSON (users, sessions, files-meta, projects, teams, codes) |
| `simmetrika_blob` | Симметрика: снапшоты/картинки/версии макетов (bytea) |
| `simmetrika_secret` | Симметрика: серверный секрет (бывший файл `data/secret`) |
| `org_chart_layout` | Сохранённая ручная раскладка оргсхемы (координаты карточек и линии) |
| `b2b_product_status_office` | Продуктовые офисы B2B; `editing_locked_at` и `editing_unlocked_at` — время блокировки и разблокировки; `penalty_points` — баллы офиса |
| `app_scheduled_job_run` | День последнего запуска напоминания и блокировки статуса продукта |
| `b2b_product_status_schedule` | Общее напоминание о статусе (`weekday`, `minutes`) |
| `b2b_product_status_office_schedule` | День и время автоблокировки каждого офиса |
| `b2b_product_status_office_member` | Сотрудники, закреплённые за офисом статуса (`office_id`, `employee_id`) |
| `b2b_product_status_row` | Строки таблицы «Статус продукта B2B» (`cells` jsonb) |
| `b2b_product_status_attachment` | Файлы строк статуса продукта (MinIO / локальный fallback) |
| `b2b_product_status_project` | Справочник проектов координации по офисам |
| `b2b_product_status_project_priority` | Фиксированные приоритеты проекта координации |
| `b2b_product_status_history` | История изменений строк статуса продукта B2B |
| `b2b_product_status_snapshot` | Снимки версий офиса для отката к сохранённому состоянию |
| `b2b_news_section` | Вкладки «Новости» и «Запуски» |
| `b2b_news_row` | Строки таблицы новостей/запусков (`cells` jsonb) |
| `b2b_news_history` | История изменений новостей и запусков |
| `b2b_news_snapshot` | Снимки версий вкладки для отката |
| `revenue_activity_section` | Вкладки «Влияние по базе» (`base`) и «Влияние по выручке» (`revenue`) |
| `revenue_activity_row` | Строки таблицы активностей (`cells` по вкладке: база или выручка + gmc, Комментарий) |
| `revenue_activity_history` | История изменений активностей по выручкам |
| `revenue_activity_snapshot` | Снимки версий для отката |
| `gov_initiative_section` | Вкладка «Госинициативы» (`main`) |
| `gov_initiative_row` | Строки: Закон / Описание / Дата запуска / Статус / Номер ЗнИ / Ответственный |
| `gov_initiative_history` | История изменений госинициатив |
| `gov_initiative_snapshot` | Снимки версий госинициатив |
| `schema_migration` | Журнал применённых SQL-миграций (`ensure_startup_schema`) |
| `planning_project_complexity` | Справочник сложности проектов планирования |
| `production_calendar_day` | Производственный календарь (переопределения рабочих дней) |
| `planning_project` | Проекты/запросы планирования ресурсов (`status`: new/in_progress/completed/cancelled/frozen; `cancelled_at`, `freeze_until_date`) |
| `planning_customer_department` | Справочник департаментов заказчика (планирование) |
| `planning_allocation` | Выделение сотрудника на проект |
| `planning_allocation_day` | Подневная занятость и факт по выделению |
| `planning_project_executor` | Исполнители проекта (M:N project ↔ employee) |
| `person` | Человек |
| `person_external` | ID пользователя в Jira/TFS/Trello |

### Проект и релиз

| Таблица | Назначение | Trello |
|---------|------------|--------|
| `project` | Проект (+ `team_id` по умолчанию) | Board |
| `release` | Версия / релиз | — |

### Задача

| Таблица | Назначение | Trello |
|---------|------------|--------|
| `task` | Задача (+ `team_id`, `source_team`) | Card |
| `zni_external_data` | Внешние поля ЗНИ (не TFS): приоритет, категория, коммерческий эффект, даты, заявленный квартал, комментарий | — |
| `zni_category` | Справочник категорий ЗНИ (допполе «Категория») | — |
| `task_release` | Несколько релизов на задачу | — |
| `task_comment` | Комментарии | Comment |
| `task_assignee_history` | Смена исполнителя | Member |

### Время и статусы

| Таблица | Назначение |
|---------|------------|
| `task_status_history` | Событие смены статуса |
| `task_status_duration` | Интервал в статусе |
| `task_status_duration_agg` | Сумма по статусу |

### Синхронизация и загрузка

| Таблица | Назначение |
|---------|------------|
| `sync_run` | Запуск выгрузки |
| `sync_run_log` | Лог |
| `team_workload_snapshot` | Снимок загрузки **по команде** |

### Представления (FineBI)

| View | Назначение | Команда |
|------|------------|---------|
| `v_task_backlog_duration` | Время в бэклоге | `team_code`, `team_name` |
| `v_task_status_time` | Время в статусе | `team_code`, `team_name` |
| `v_team_open_tasks` | Открытые задачи | `team_id`, `team_code`, `team_name` |
| `v_tasks_by_release` | Задачи по релизу | `team_code`, `team_name` |

## Ключевые поля `task`

| Поле | Смысл |
|------|--------|
| `source_system_id` + `external_id` | Уникальность в источниках |
| `task_type` | `change_request` (ЗНИ), `product` (Продукт), `error` (Ошибка) |
| `parent_task_id` | Продукт → ЗНИ, Ошибка → родительская ЗНИ |
| `team_id` | Каноническая команда (фильтр отчётов) |
| `source_team` | Команда из API до маппинга |
| `title`, `description` | Текст |
| `canonical_status_id`, `source_status` | Статус |
| `start_date`, `due_date`, `release_date` | Даты; `start_date` пусто → `created_at` |
| `story_points`, `*_hours` | Оценки |
| `assignee_id`, `reporter_id` | Люди |
| `extra_json` | `area_path`, `board_column` и др. |

## Связи

```
team ← task.team_id
team ← project.team_id
team ← source_team_mapping.team_id
source_system → source_team_mapping
source_system → project → task
task → task_comment, task_status_*, team (через team_id)
```

## Развёртывание

```bash
bash scripts/dev.sh           # локально: postgres + backend + frontend
# миграции для существующей БД:
# bash scripts/migrate.sh
```

См. [docker.md](docker.md), [deploy/DEPLOY.md](../deploy/DEPLOY.md).
