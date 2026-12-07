-- Run on every installation, as superuser, right after the database exists and before the
-- application starts. psql connects to the database and hands its name to the file:
--   psql -d <database> -v database=<database> -f db/harden.sql
-- Stage 2B runs it in the init script of the database.
--
-- PostgreSQL gives PUBLIC the right to connect to a database and to create temporary tables in it.
-- A temporary table named ledger_entry let the application role shadow the ledger for the trigger:
-- the temporary schema must not be usable for that. The application role gets nothing beyond
-- CONNECT, and PUBLIC may create nothing in the public schema, where the ledger lives.
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT, TEMP ON DATABASE :"database" TO wartung_owner;
GRANT CONNECT ON DATABASE :"database" TO wartung_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
