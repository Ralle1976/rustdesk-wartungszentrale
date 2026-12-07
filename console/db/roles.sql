-- Run once per cluster, as superuser, before the first migration: roles are cluster-wide,
-- so they do not belong in a migration. Both passwords are supplied where this file is
-- run and are never stored in the repository (tests/db/testdb.ts shows how).
--
-- Run this file only with both variables set: psql -v, or \set from standard input. Never pass
-- the passwords in the arguments of a process, every user of the machine can read them there.
-- An undefined variable makes psql leave its text as it is, so the statement fails and no role
-- is created with an empty password.
-- With log_statement set to ddl or all the statement with the password lands in the server log:
-- create the roles before such logging is switched on, or set the passwords with \password.
SET password_encryption = 'scram-sha-256';
CREATE ROLE wartung_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'owner_password';
CREATE ROLE wartung_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
