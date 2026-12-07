#!/usr/bin/env bash
# Idempotent database role, hardening, migration, and anchor bootstrap for console-stack.
# Intended to run inside the `cli` service container (via docker compose run --rm cli bash ...).
set -euo pipefail

DB_NAME="${WARTUNG_DB:-wartung}"

if [[ ! "${DB_NAME}" =~ ^[a-z][a-z0-9_]{0,31}$ ]]; then
  echo "Invalid WARTUNG_DB name" >&2
  exit 1
fi

echo "1/4 Checking PostgreSQL roles..."
ROLE_EXISTS=$(psql -h "${PGHOST:-postgres}" -U "${PGUSER:-postgres}" -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='wartung_owner'")
if [[ "${ROLE_EXISTS}" != "1" ]]; then
  psql -h "${PGHOST:-postgres}" -U "${PGUSER:-postgres}" -d postgres \
    -v owner_password="${WARTUNG_OWNER_PASS}" \
    -v app_password="${WARTUNG_APP_PASS}" \
    -v ON_ERROR_STOP=1 \
    -f /app/db/roles.sql
fi

echo "2/4 Checking database ${DB_NAME}..."
DB_EXISTS=$(psql -h "${PGHOST:-postgres}" -U "${PGUSER:-postgres}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'")
if [[ "${DB_EXISTS}" != "1" ]]; then
  psql -h "${PGHOST:-postgres}" -U "${PGUSER:-postgres}" -d postgres \
    -v ON_ERROR_STOP=1 \
    -c "CREATE DATABASE \"${DB_NAME}\" OWNER wartung_owner;"
fi

echo "3/4 Applying db/harden.sql & Prisma migrations..."
psql -h "${PGHOST:-postgres}" -U "${PGUSER:-postgres}" -d "${DB_NAME}" \
  -v database="${DB_NAME}" \
  -v ON_ERROR_STOP=1 \
  -f /app/db/harden.sql

npm run db:migrate

echo "4/4 Ensuring ledger anchor file exists..."
mkdir -p "$(dirname "${ANCHOR_FILE}")"
chmod 755 "$(dirname "${ANCHOR_FILE}")"
if [[ ! -s "${ANCHOR_FILE}" ]]; then
  npm run cli -- anchor create
  chmod 644 "${ANCHOR_FILE}"
fi

echo "Bootstrap complete. To create initial owner passkey link (valid 15 min):"
echo "  npm run cli -- person bootstrap --name \"YourName\""
