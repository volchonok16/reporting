# Словарь данных (краткая выжимка)

> **Полный глоссарий:** [glossary.md](glossary.md)  
> **Команды (подробно):** [teams.md](teams.md)  
> **Аудит пробелов в документации:** [documentation-gaps.md](documentation-gaps.md)

## team — каноническая команда

| Колонка | Тип | Описание |
|---------|-----|----------|
| code | varchar | Уникальный slug (создаёт ETL) |
| name | varchar | Отображаемое имя |
| is_active | boolean | Участвует в отчётах |

## source_team_mapping — правила команды

| Колонка | Описание |
|---------|----------|
| source_system_id | Jira / TFS / Trello |
| team_id | Целевая команда |
| match_type | `board_name`, `tag`, `label`, `area_path`, `iteration_path`, `project_key`, `component` |
| match_value | Значение для сравнения |
| is_regex | Поиск по regex |
| project_external_key | Ограничение проектом |
| priority | Приоритет правила |
| notes | Комментарий |

## zni_board — конфиг досок ЗНИ

| Колонка | Тип | Описание |
|---------|-----|----------|
| code | varchar PK | Стабильный ключ (`digital_streams_b2b`, …) |
| alias | varchar | Короткое имя в UI (Digital, CORE, Bercut…). Одинаковый alias у нескольких строк — одна вкладка, синк со всех `area_path` |
| board_name | varchar | Имя доски / `task.source_team` |
| area_path | varchar | AreaPath TFS для WIQL |
| sync_tags | text | Теги синка через запятую |
| sync_tags_match | text | `any` / `all` — ИЛИ / И для sync_tags |
| other_tags | text | Другие теги (алиасы) через запятую |
| exclude_sync_tags / exclude_sync_states / error_sync_tags | text | Фильтры через запятую |
| project / project_id / team_id | varchar | TFS project и GUID команды |
| launching_soon_states / launched_states / in_progress_states | text | Статусы метрик через запятую |
| sort_order | int | Порядок в селекте |
| is_active | boolean | Участвует в синке и UI |
| include_in_all_boards | boolean | `true` — ЗНИ доски входят во вкладку «Все доски». Своя вкладка и синк не зависят от флага |

## task — основная сущность

| Колонка | Тип | Описание |
|---------|-----|----------|
| external_id | varchar | Ключ/ID в источнике |
| team_id | bigint | **Каноническая команда** — фильтр в FineBI |
| source_team | varchar | Команда из источника до маппинга |
| title | varchar | Заголовок (`System.Title`; синк и Excel не берут ЗНИ с маркером `[EFO]`) |
| description | text | Описание |
| task_type | varchar | `change_request` (ЗНИ), `product` (Продукт), `error` (Ошибка) |
| parent_task_id | bigint | Продукт → ЗНИ, ЗНИ → Ошибка |
| priority | varchar | Приоритет |
| source_status | varchar | Статус как в источнике |
| canonical_status_id | int | Единый статус |
| start_date | date | Начало работ |
| due_date | date | Срок |
| release_date | date | Дата релиза |
| created_at | timestamptz | Создана |
| resolved_at | timestamptz | Решена |
| closed_at | timestamptz | Закрыта |
| story_points | numeric | Оценка |
| sprint_name | varchar | Спринт / итерация |
| iteration_path | varchar | Путь итерации (TFS `System.IterationPath`, заполняется sync) |
| labels | text[] | Метки |
| extra_json | jsonb | `area_path`, `board_column` и др. |

## zni_external_data — внешние поля ЗНИ

| Колонка | Тип | Описание |
|---------|-----|----------|
| task_id | bigint PK | ЗНИ (`task.id`) |
| priority | varchar | Приоритет (не TFS) |
| category_id | bigint FK | Категория → `zni_category` |
| commercial_effect | text | Коммерческий эффект |
| actual_period | varchar | Фактическая дата месяц/квартал (правка при статусах `ZNI_ACTUAL_PERIOD_EDITABLE_STATES`) |
| desired_date | date | Желаемая дата |
| comment | text | Комментарий |
| plan_quarter | varchar(16) | Заявленный квартал `YYYY-Qn`, не TFS |

## zni_category — справочник категорий ЗНИ

| Колонка | Тип | Описание |
|---------|-----|----------|
| id | bigserial | PK |
| name | varchar | Название |
| sort_order | int | Порядок |
| is_active | boolean | Активна |

## app_notification — уведомления

| Колонка | Тип | Описание |
|---------|-----|----------|
| id | bigserial | PK |
| title | varchar | Заголовок |
| body | text | Текст |
| audience | varchar | `all` / `users` / `departments` |
| created_by_org_user_id | bigint | Автор |

## app_notification_recipient — получатели

| Колонка | Тип | Описание |
|---------|-----|----------|
| notification_id | bigint | Уведомление |
| org_user_id | bigint | Получатель |
| read_at | timestamptz | Прочитано |
| popup_shown_at | timestamptz | Popup показан |

## master_records — мастер-файл Voice

| Колонка | Тип | Описание |
|---------|-----|----------|
| id | bigint | PK (IDENTITY) |
| a_number | text | Номер A |
| b_numbers_json | text | JSON B-номеров |
| source_prefix | text | Префикс строки |
| comment | text | Комментарий |
| sort_order / version | integer | Порядок / версия |
| deleted_at | double precision | Soft-delete |

`master_changes.actor` — email пользователя Voice, выполнившего изменение (добавление / правка / удаление / слияние). Записи `master_changes` старше `VOICE_MASTER_HISTORY_RETENTION_DAYS` (по умолчанию 14) удаляются автоматически; `master_records` / текущая ревизия не трогаются. Поля `created_at` / `updated_at` / `merged_at` / `deleted_at` в `master_*` и `voice_*` — `timestamptz` (`088`). Короткий АОН — только с ведущим `*` (`088`). PK/`record_id`/`import_id`/`item_id`/`existing_record_id` в master_* — `bigint` (`056_voice_master_numeric_ids.sql`). Индексы по A — TEXT (`057` откатил `a_number_key` из `055`). Индекс `master_records_active_prefix` — `source_prefix` для активных строк (`058_voice_master_prefix_index.sql`).

См. также `master_state`, `master_changes`, `master_imports`, `master_edit_lock` (миграция `050_voice_master.sql`).

## voice_uploads / voice_jobs — registry Voice

| Таблица | Назначение |
|---------|------------|
| `voice_uploads` | Метаданные загруженных файлов (путь на диске в `path`) |
| `voice_jobs` | Задания обработки (статус, прогресс, workspace) |

Миграция `051_voice_registry.sql`. Auth — только SSO reporting (без таблиц в БД). Legacy SQLite `registry.sqlite3` (uploads/jobs) импортируется один раз при старте API.

### extra_json (TFS ЗНИ)

| Ключ | Источник TFS | Описание |
|------|--------------|----------|
| area_path | System.AreaPath | Область доски |
| board_column | System.BoardColumn | Колонка Kanban (статус на доске) |
| tags | System.Tags | Теги TFS (массив строк; ЗНИ — `b2b_product`, ошибки — `FE B2B` / `microservice`) |
| iteration_path | System.IterationPath | Итерация TFS (также колонка `task.iteration_path`) |
| planned_date | из листа итерации или `release_date` | Планируемая дата (`2026.08.11.0-R` → `2026-08-11`; иначе Целевая дата TFS) |
| planned_status | `tbd` / `date` | `tbd` — дата в плане неизвестна |
| plan_quarter | из planned_date или `TBD` | Ключ квартала (`2026-Q3` или `TBD`) |
| planned_release | Logrocon.FoundinRelease / Logrocon.Release | Плановый релиз (`2026.06.02.0-R` или имя релиза) |
| customer_name | Logrocon.PO | Заказчик ЗНИ (ФИО) |
| business_goal | System.Description | Текст секции «Цель и бизнес-смысл доработки*» |
| business_value | Microsoft.VSTS.Common.BusinessValue | Ценность для бизнеса (целое число) |
| triage | Microsoft.VSTS.Common.Triage | Triage ЗНИ (для метрики «Скоро запуск» на BE Analytics) |
| pilot_transitions | TFS updates | Переходы в «Пилот»: `[{at, status}]` |
| ect_resource_reservation | WIQL WorkItemLinks (Related) | `true` / `false`: у ЗНИ есть Related на элемент «Бронь ресурсов» (колонка «Бронь ресурса ЕЦТ», `ДА` / `НЕТ`) |
| ect_acceptance | WIQL WorkItemLinks (Related) | `true` / `false` из TFS: Related на тип «Приемка ЕЦТ» |
| ect_acceptance_manual | UI / PATCH ect-acceptance | Ручной override; если ключ есть — в колонке «Приемка ЕЦТ» показывается он и подсвечивается |

## app_maintenance — режим обслуживания

| Поле | Тип | Описание |
|------|-----|----------|
| enabled | boolean | Запрет входа не-админам |
| message | text | Сообщение о работах |
| allow_admin | boolean | Админы/PAT могут входить |
| updated_by_org_user_id | bigint | Кто включил |

Миграция `076`. Массовый logout — `DELETE` из `auth_session`.

## employee — отпуск

| Поле | Тип | Описание |
|------|-----|----------|
| annual_leave_days | int | Норма дней отпуска в год (28) |

`vacation_planning_unlock` — годы с открытым планированием (`086`).
`vacation_overlap_block` — пары сотрудников с запретом пересечения отпусков (`094`).

## org_user — учётные записи

| Поле | Тип | Описание |
|------|-----|----------|
| email | varchar | Логин |
| password_hash | text | PBKDF2-SHA256 |
| role | smallint | 10 user / 100 admin / 1000 superadmin |
| voice_only | boolean | Только вкладка Voice |
| voice_admin | boolean | Админ Voice (очистка) |
| can_export_zni | boolean | Выгрузка ЗНИ (Excel); админы — всегда |
| must_change_password | boolean | Блокирующая смена пароля: UI + отказ API (кроме profile/auth status); `075` |

### org_password_reset

| Поле | Тип | Описание |
|------|-----|----------|
| org_user_id | bigint | Учётка |
| code_hash | text | Хеш шестизначного кода |
| expires_at | timestamptz | Срок действия |
| consumed_at | timestamptz | Использование или отмена (`077`) |

## security_event — журнал безопасности

Миграция `101`. Пароль в журнал не пишется. Удаления через API нет.

| Поле | Тип | Описание |
|------|-----|----------|
| event_type | varchar(64) | `login_success`, `login_failed`, `login_locked`, `logout`, `password_changed` |
| outcome | varchar(32) | `success`, `failure`, `locked` |
| login | varchar(255) | Логин |
| org_user_id | bigint | Учётка, если есть |
| client_ip | varchar(64) | IP клиента |
| detail | text | Описание без секретов |
| created_at | timestamptz | Время |

Три `login_failed` блокируют логин на 5 минут.

## auth_session — сессия веб-приложения

| Колонка | Тип | Описание |
|---------|-----|----------|
| id | varchar(64) | sessionId для `X-Session-Id` / query `sid` (фото) |
| payload | jsonb | `auth_mode`, `app_login`, `app_role`, `org_user_*`, `voice_*`, `must_change_password`; для `app_user` PAT не хранится (sentinel → `TFS_SYNC_PAT` при sync) |
| created_at | timestamptz | Последняя активность сессии (сдвигается не чаще раза в час); TTL = `SESSION_TTL_HOURS` (default 720) |

Переменные: `APP_AUTH_USERS`, `APP_AUTH_ROADMAP_USERS`, `TFS_SYNC_PAT`, `SESSION_TTL_HOURS`, `APP_ENV`. Матрица ACL: [auth-and-roles.md](auth-and-roles.md).

## project — команда по умолчанию

| Колонка | Описание |
|---------|----------|
| team_id | Команда для всех задач проекта, если `task.team_id` не задан |

## Справочники маппинга

| Таблица | Назначение |
|---------|------------|
| field_mapping | Поле API → колонка `task` |
| source_status_mapping | Статус источника → `canonical_status` |
| source_team_mapping | Доска/тег/area → `team` |

### field_mapping — частые целевые поля

| canonical_field | Смысл |
|-----------------|--------|
| title | Название |
| team_id | Команда (через `source_team_mapping` или прямое правило) |
| source_team | Сырое значение команды |
| start_date | Дата начала |
| release_date | Дата релиза |
| story_points | Оценка |
| assignee_id | Исполнитель |

## Представления для FineBI

| View | Назначение | Поля команды |
|------|------------|--------------|
| v_task_backlog_duration | Время в бэклоге | team_code, team_name |
| v_task_status_time | Время в статусе | team_code, team_name |
| v_team_open_tasks | Открытые задачи по команде | team_id, team_code, team_name |
| v_tasks_by_release | Отгрузка в релиз | team_code, team_name |

## Метрики веб-дашборда (ЗНИ)

| Метрика | Таблица / поле |
|---------|----------------|
| Всего ЗНИ | `task` · `task_type = change_request` |
| В работе | `source_status` / `extra_json.board_column` = `Development` |
| Скоро запуск | Digital и B2B Product: `UAT`; BE Analytics / ESB: `UAT Prod` / `Implementation Prod` / Triage `в Работе` |
| Запущено | Digital и B2B Product: `Pilot`; BE Analytics / ESB: `Closed` |
| Ошибок | `task` · `task_type = error` · `parent_task_id` |

## sync_run — аудит синхронизации

| Колонка | Описание |
|---------|----------|
| source_system_id | `tfs` |
| status | `running`, `success`, `failed` |
| records_fetched | Получено из API |
| records_upserted | Записано в `task` |
| parameters_json | `board`, фильтры |

## workspace_place — рабочие места (бронь)

| Колонка | Тип | Описание |
|---------|-----|----------|
| name | varchar | Отображаемое имя (`Место 23`, …) |
| sort_order | int | Номер места и порядок строк в сетке «Бронь мест» |
| is_active | boolean | Скрыть место из брони без удаления |

Наполнение: `008_workspace_booking.sql` (23–53), `012_workspace_places_99_106.sql` (99–106). Подробнее — [glossary.md](glossary.md#workspace_place--справочник-рабочих-мест).

## workspace_booking — бронь на день

| Колонка | Тип | Описание |
|---------|-----|----------|
| place_id | bigint | FK → `workspace_place` |
| employee_id | bigint | FK → `employee` |
| day | date | Календарный день |

Уникальность: одно место в день, один сотрудник — одно место в день.

## employee_office_day — присутствие в офисе без места

| Колонка | Тип | Описание |
|---------|-----|----------|
| employee_id | bigint | FK на сотрудника (`employee.id`) |
| day | date | День, когда сотрудник отметил «в офисе» |

Применение: вкладка «Сотрудники в офисе» учитывает `workspace_booking` (с местом) и `employee_office_day` (без места), а также исключения по `employee_time_off_day` (отпуск, отгул, больничный, командировка).

## org_chart_layout — ручная оргсхема

| Колонка | Тип | Описание |
|---------|-----|----------|
| scope | varchar | `company` или `department` |
| department_id | bigint | FK на отдел, только для схемы отдела |
| layout_json | jsonb | `nodes` с координатами карточек и `edges` с нарисованными линиями |

Применение: вкладка «Пирамида» показывает всем пользователям сохранённую администратором ручную раскладку оргструктуры.

## b2b_product_status_* — статус продукта B2B

| Таблица | Ключевые поля | Назначение |
|---------|---------------|------------|
| `b2b_product_status_office` | `gid`, `name`, `sort_order`, `editing_locked`, `editing_locked_at`, `editing_unlocked_at`, `auto_lock_enabled`, `penalty_points` | Вкладки офисов. Время блокировки и разблокировки хранится отдельно по каждому офису. `penalty_points` — баллы офиса |
| `b2b_product_status_office_member` | `office_id`, `employee_id` | Сотрудники офиса: им уходит письмо о блокировке и разблокировке |
| `app_scheduled_job_run` | `job_key`, `ran_on`, `ran_at` | Один запуск напоминания, предупреждения за 30 минут, блокировки или разблокировки статуса за календарный день |
| `b2b_product_status_schedule` | `job_key`, `weekday`, `minutes` | Общее напоминание о статусе, Europe/Moscow |
| `b2b_product_status_office_schedule` | `office_id`, `job_key`, `weekday`, `minutes` | День и время блокировки и разблокировки одного офиса |
| `b2b_product_status_office.skip_lock_until` | timestamptz | До этого момента офис не блокируется по расписанию |
| `b2b_product_status_row` | `office_id`, `sort_order`, `cells` | Строки таблицы; `cells` — jsonb с колонками и rich-text |
| `b2b_product_status_attachment` | `row_id`, `filename`, `storage_key`, `size_bytes` | Вложения строки; файлы в MinIO bucket `product-status` |
| `b2b_product_status_project` | `office_id`, `name`, `sort_order` | Справочник проектов координации (мультиселект); CRUD суперадмин `…/offices/{gid}/projects` |
| `b2b_product_status_project_priority` | `project_id`, `name`, `range_from`, `range_to` | Один диапазон на проект офиса; правка вместе со справочником проектов |
| `b2b_product_status_history` | `office_id`, `row_id`, `action`, `field_name` | Журнал create/update/delete/restore |
| `b2b_product_status_snapshot` | `office_id`, `rows`, `changed_by` | Снимок всех строк офиса после сохранения |

## b2b_news_* — новости и запуски B2B

| Таблица | Ключевые поля | Назначение |
|---------|---------------|------------|
| `b2b_news_section` | `gid`, `name`, `sort_order` | Вкладки «Новости», «Запуски» |
| `b2b_news_row` | `section_id`, `sort_order`, `cells` | Строки; колонки зависят от вкладки |
| `b2b_news_history` | `section_id`, `row_id`, `action` | Журнал create/update/delete/restore |
| `b2b_news_snapshot` | `section_id`, `rows`, `changed_by` | Снимок для отката версии |

Колонка «Проект координация» в `cells`: для офисов со справочником `b2b_product_status_project` — мультиселект; иначе свободный текст. «Приоритет» и «Неактуальное» — дополнительные ключи в `cells`.

Вкладка «Сводка» (`gid=summary`) не хранится в БД: API собирает строки с «Идет в презентацию» со всех офисов. Колонки: «Офис», «Статус» (в ячейке сверху название проекта), «Зачем и для чего делаем».

## revenue_activity_* — активности по выручкам

| Таблица | Ключевые поля | Назначение |
|---------|---------------|------------|
| `revenue_activity_section` | `gid`, `name`, `sort_order` | Вкладки `base` / `revenue` («Влияние по базе» / «Влияние по выручке») |
| `revenue_activity_row` | `section_id`, `sort_order`, `cells` | Строки; «Активность», влияния (база/выручка/gmc), «Комментарий», «Статус F2 2026», «Ответственный» |
| `revenue_activity_history` | `section_id`, `row_id`, `action` | Журнал create/update/delete/restore |
| `revenue_activity_snapshot` | `section_id`, `rows`, `changed_by` | Снимок для отката версии |

## gov_initiative_* — госинициативы

| Таблица | Ключевые поля | Назначение |
|--------|---------------|------------|
| `gov_initiative_section` | `gid`, `name`, `sort_order` | Вкладка `main` («Госинициативы») |
| `gov_initiative_row` | `section_id`, `sort_order`, `cells` | Закон / Описание / Дата запуска / Статус / Номер ЗнИ / Ответственный |
| `gov_initiative_history` | `section_id`, `row_id`, `action` | Журнал изменений |
| `gov_initiative_snapshot` | `section_id`, `rows`, `changed_by` | Снимок для отката |

## docplan_* — вкладка «Доска»

| Таблица | Ключевые поля | Назначение |
|--------|---------------|------------|
| `docplan_board` | `owner_id`, `title`, `state` | Общая доска, состояние в JSON |
| `docplan_board_member` | `board_id`, `user_id`, `role` | Кто видит доску |
| `docplan_user_state` | `user_id`, `state` | Личная доска |
| `docplan_user_kv` | `user_id`, `data_key` | Прочие ключи клиента |
| `docplan_document` | `board_id`, `doc_id`, `payload` | Документ доски |

Миграция `099_docplan_boards.sql`. API: `/docplan/api/`. Внешних ключей на ЗНИ и Симметрику нет.

## simmetrika_* — хранилище Симметрики (canvas-studio)

| Таблица | Ключевые поля | Назначение |
|--------|---------------|------------|
| `simmetrika_kv` | `bucket`, `id`, `payload` | JSON-записи (users, sessions, files-meta, …) |
| `simmetrika_blob` | `file_id`, `name`, `content` | Снапшоты, картинки, версии макетов |
| `simmetrika_secret` | `id`, `value` | Серверный секрет (бывший `data/secret`) |

Миграции `097` / `098` (unique email, sessions by userId). Env: `CS_DATABASE_URL`.

## schema_migration — журнал SQL-миграций

| Таблица | Ключевые поля | Назначение |
|---------|---------------|------------|
| `schema_migration` | `name`, `applied_at` | Какие файлы `db/migrations/*` уже применил `ensure_startup_schema` |

## dogtags (отдельная БД) — артефакты

| Таблица | Ключевые поля | Назначение |
|---------|---------------|------------|
| `storage_blobs` | `sha256`, `size_bytes`, `chunk_count`, `created_at` | Метаданные content-addressed объектов Dogtags |
| `storage_blob_chunks` | `sha256`, `chunk_index`, `content` | Чанки до 1 MiB; ключи в `source_assets` / `artifacts` — `objects/sha256/...` |
| индексы `0016` | lease/outbox/archive/download evidence | Частичные индексы под recovery, dispatch, архив и audit download |

## planning_* — планирование ресурсов

| Таблица | Ключевые поля | Назначение |
|---------|---------------|------------|
| `planning_project_complexity` | `name`, `sort_order` | Справочник сложности |
| `production_calendar_day` | `day`, `is_working_day` | Переопределения производственного календаря |
| `planning_project` | `request_number`, `request_name`, `status` (`new`/`in_progress`/`completed`/`cancelled`/`frozen`), `cancelled_at`, `freeze_until_date`, даты план/факт, заказчик | Проект/запрос; номер связан с `task.external_id` (ЗНИ) |
| `planning_customer_department` | `name`, `sort_order`, `is_active` | Справочник «Департамент заказчика» (не Staffing) |
| `planning_allocation` | `project_id`, `employee_id`, `booking_mode`, период | Выделение сотрудника |
| `planning_allocation_day` | `allocation_id`, `day`, `planned_hours`, `actual_hours` | Подневная занятость и факт |
| `planning_project_executor` | `project_id`, `employee_id` | Исполнители проекта |

Загрузка сотрудника (вкладка «Нагрузка»): `employee.daily_work_hours` минус `employee_time_off_day` минус сумма `planned_hours` по проектам; API `GET /api/planning/workload`.
