-- Разрешение «Выгрузка ЗНИ»: Excel-экспорт на дашборде ЗНИ.
-- Назначает администратор reporting в карточке сотрудника.
-- Администраторы / суперадмины выгружают без отдельного флага.

ALTER TABLE org_user
    ADD COLUMN IF NOT EXISTS can_export_zni BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN org_user.can_export_zni IS
    'Выгрузка ЗНИ: кнопка «Выгрузить» на дашборде и GET /api/export; админы — всегда';
