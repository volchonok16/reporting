-- Полные права alex/ivan на БД dogtags (отдельная база на общем PostgreSQL Reporting).
-- Запускать от суперпользователя/владельца инстанса (reporting), в контексте database=dogtags:
--   bash scripts/ensure-dogtags-db.sh
--   или: psql -U reporting -d dogtags -f db/grants-dogtags-users.sql

GRANT USAGE, CREATE ON SCHEMA public TO alex, ivan, dogtags;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO alex, ivan;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO alex, ivan;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO alex, ivan;

-- Новые объекты от роли приложения dogtags (alembic / API)
ALTER DEFAULT PRIVILEGES FOR ROLE dogtags IN SCHEMA public
  GRANT ALL PRIVILEGES ON TABLES TO alex, ivan;
ALTER DEFAULT PRIVILEGES FOR ROLE dogtags IN SCHEMA public
  GRANT ALL PRIVILEGES ON SEQUENCES TO alex, ivan;
ALTER DEFAULT PRIVILEGES FOR ROLE dogtags IN SCHEMA public
  GRANT ALL PRIVILEGES ON ROUTINES TO alex, ivan;

-- На случай DDL от alex в этой БД
ALTER DEFAULT PRIVILEGES FOR ROLE alex IN SCHEMA public
  GRANT ALL PRIVILEGES ON TABLES TO alex, ivan;
ALTER DEFAULT PRIVILEGES FOR ROLE alex IN SCHEMA public
  GRANT ALL PRIVILEGES ON SEQUENCES TO alex, ivan;
ALTER DEFAULT PRIVILEGES FOR ROLE alex IN SCHEMA public
  GRANT ALL PRIVILEGES ON ROUTINES TO alex, ivan;
