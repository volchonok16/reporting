#!/bin/sh
# Создаёт роль/БД dogtags на общем PostgreSQL Reporting и выдаёт полные права alex/ivan.
# Идемпотентно. Пароль роли dogtags берётся из DOGTAGS_PASSWORD_FILE (secret volume).
set -eu

PGHOST="${PGHOST:-postgres}"
PGPORT="${PGPORT:-5432}"
REPORTING_POSTGRES_USER="${REPORTING_POSTGRES_USER:-${POSTGRES_USER:-reporting}}"
REPORTING_POSTGRES_PASSWORD="${REPORTING_POSTGRES_PASSWORD:-${POSTGRES_PASSWORD:-reporting}}"
DOGTAGS_USER="${DOGTAGS_USER:-dogtags}"
DOGTAGS_DB="${DOGTAGS_DB:-dogtags}"
DOGTAGS_PASSWORD_FILE="${DOGTAGS_PASSWORD_FILE:-/run/dogtags-postgres/password}"
GRANTS_FILE="${GRANTS_FILE:-/grants-dogtags-users.sql}"

case "$DOGTAGS_USER" in
  *[!a-zA-Z0-9_]*|"") echo "ensure-dogtags-db: invalid DOGTAGS_USER" >&2; exit 1 ;;
esac
case "$DOGTAGS_DB" in
  *[!a-zA-Z0-9_]*|"") echo "ensure-dogtags-db: invalid DOGTAGS_DB" >&2; exit 1 ;;
esac

if [ ! -f "$DOGTAGS_PASSWORD_FILE" ]; then
  echo "ensure-dogtags-db: missing password file: $DOGTAGS_PASSWORD_FILE" >&2
  exit 1
fi

DOGTAGS_PASSWORD=$(cat "$DOGTAGS_PASSWORD_FILE")
if [ -z "$DOGTAGS_PASSWORD" ]; then
  echo "ensure-dogtags-db: empty dogtags password" >&2
  exit 1
fi
# Пароль генерируется token_urlsafe; запрещаем dollar-quote delimiter в значении.
case "$DOGTAGS_PASSWORD" in
  *\$dogtags\$*) echo "ensure-dogtags-db: unsupported password content" >&2; exit 1 ;;
esac

export PGPASSWORD="$REPORTING_POSTGRES_PASSWORD"

psql_admin() {
  psql -h "$PGHOST" -p "$PGPORT" -U "$REPORTING_POSTGRES_USER" -v ON_ERROR_STOP=1 "$@"
}

echo "ensure-dogtags-db: role/database on ${PGHOST}:${PGPORT}"

psql_admin -d postgres <<SQL
DO \$\$
DECLARE
  pass text := \$dogtags\$${DOGTAGS_PASSWORD}\$dogtags\$;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DOGTAGS_USER}') THEN
    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', '${DOGTAGS_USER}', pass);
  ELSE
    EXECUTE format('ALTER ROLE %I WITH LOGIN PASSWORD %L', '${DOGTAGS_USER}', pass);
  END IF;
END
\$\$;
SQL

EXISTS=$(psql_admin -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '${DOGTAGS_DB}'")
if [ "$EXISTS" != "1" ]; then
  psql_admin -d postgres -c "CREATE DATABASE ${DOGTAGS_DB} OWNER ${DOGTAGS_USER} ENCODING 'UTF8'"
fi

psql_admin -d postgres <<SQL
ALTER DATABASE ${DOGTAGS_DB} OWNER TO ${DOGTAGS_USER};
GRANT CONNECT, TEMPORARY ON DATABASE ${DOGTAGS_DB} TO alex, ivan;
GRANT ${DOGTAGS_USER} TO alex, ivan;
SQL

if [ -f "$GRANTS_FILE" ]; then
  psql_admin -d "$DOGTAGS_DB" -f "$GRANTS_FILE"
else
  echo "ensure-dogtags-db: warning: ${GRANTS_FILE} not found, applying inline grants" >&2
  psql_admin -d "$DOGTAGS_DB" <<SQL
GRANT USAGE, CREATE ON SCHEMA public TO alex, ivan, ${DOGTAGS_USER};
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO alex, ivan;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO alex, ivan;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO alex, ivan;
ALTER DEFAULT PRIVILEGES FOR ROLE ${DOGTAGS_USER} IN SCHEMA public
  GRANT ALL PRIVILEGES ON TABLES TO alex, ivan;
ALTER DEFAULT PRIVILEGES FOR ROLE ${DOGTAGS_USER} IN SCHEMA public
  GRANT ALL PRIVILEGES ON SEQUENCES TO alex, ivan;
ALTER DEFAULT PRIVILEGES FOR ROLE ${DOGTAGS_USER} IN SCHEMA public
  GRANT ALL PRIVILEGES ON ROUTINES TO alex, ivan;
SQL
fi

echo "ensure-dogtags-db: ready (database=${DOGTAGS_DB}, owner=${DOGTAGS_USER}, grants=alex/ivan)"
