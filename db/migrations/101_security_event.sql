-- Журнал событий безопасности (УЗ-4, регистрация входа и блокировки).
-- Записи не удаляются приложением. Срок хранения — не меньше 12 месяцев.

CREATE TABLE IF NOT EXISTS security_event (
    id           BIGSERIAL PRIMARY KEY,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    event_type   VARCHAR(64) NOT NULL,
    outcome      VARCHAR(32) NOT NULL,
    login        VARCHAR(255),
    org_user_id  BIGINT,
    client_ip    VARCHAR(64),
    detail       TEXT
);

CREATE INDEX IF NOT EXISTS security_event_login_created_idx
    ON security_event (login, created_at DESC);

COMMENT ON TABLE security_event IS
    'Журнал безопасности: вход, неудачный вход, блокировка на 5 минут, выход, смена пароля. Без API удаления.';
