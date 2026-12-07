-- Ledger: an append-only chain. The application can read and append, one row per statement;
-- changes and deletions are refused by the database.
-- Detected: changes and deletions inside the chain, and a rewind up to the last external anchor.
-- Not detected: a newly computed tail after the last anchor. Not protected: the chain against
-- access to the server itself. An anchor is a copy, not a signature; whether one is signed daily
-- is decided in stage 2D.
--
-- The application inserts one row per statement. The trigger checks every row of a statement
-- against the head it sees, the earlier rows of the same statement included: rows that continue
-- one another pass together, and a row that does not continue makes the whole statement fail.

-- Fixed for every statement of this migration: unqualified names resolve the same way for whoever
-- runs it. SET LOCAL holds until the end of the transaction that prisma migrate deploy puts around
-- a migration and leaves the session of the tool as it was. With pg_catalog first, an object
-- without a schema would be created there and refused, so the functions name their schema too.
SET LOCAL search_path = pg_catalog, public;

CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA public;

CREATE TABLE public.ledger_entry (
  seq                bigint PRIMARY KEY,
  hash               text NOT NULL UNIQUE,
  hash_vorgaenger    text NOT NULL UNIQUE,
  art                text NOT NULL CHECK (art IN ('SESSION', 'ADMIN')),
  nutzlast_canonical text NOT NULL,
  nutzlast           jsonb GENERATED ALWAYS AS (nutzlast_canonical::jsonb) STORED,
  -- Not part of the hash, unverified metadata; the time that counts as evidence comes from the
  -- payload, from stage 2B on.
  erstellt_am        timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION public.ledger_entry_check() RETURNS trigger
LANGUAGE plpgsql
-- A fixed search path: nobody can slip in a different digest() through a session setting. pg_temp
-- comes last, and the table is named with its schema: a temporary table named ledger_entry must
-- not stand in for the real one when the head is read.
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  last_seq  bigint;
  last_hash text;
  row_count bigint;
  expected  text;
BEGIN
  -- The same lock as in appendLedger(): a direct INSERT waits for an append in flight and vice versa.
  PERFORM pg_advisory_xact_lock(20261125, 1);
  SELECT seq, hash INTO last_seq, last_hash FROM public.ledger_entry ORDER BY seq DESC LIMIT 1;
  -- The rows are counted as in readHead(): after a deletion behind the trigger's back the count is
  -- smaller than the last number, and no row continues such a chain. A statement with several rows
  -- that continue one another passes: the trigger sees the rows of its own statement, so the count
  -- grows with the head. What cannot live here is the comparison with an external anchor: the
  -- trigger knows nothing outside the database. appendLedger() and createAnchor() make it.
  SELECT count(*) INTO row_count FROM public.ledger_entry;
  IF row_count IS DISTINCT FROM COALESCE(last_seq, 0) THEN
    RAISE EXCEPTION 'ledger_entry: chain is damaged, count % does not match head %', row_count, COALESCE(last_seq, 0)
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.seq IS DISTINCT FROM COALESCE(last_seq, 0) + 1 THEN
    RAISE EXCEPTION 'ledger_entry: seq % does not follow the head %', NEW.seq, COALESCE(last_seq, 0)
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.hash_vorgaenger IS DISTINCT FROM COALESCE(last_hash, repeat('0', 64)) THEN
    RAISE EXCEPTION 'ledger_entry: predecessor hash does not match the head'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  expected := encode(digest(convert_to(NEW.seq::text || E'\n' || NEW.hash_vorgaenger || E'\n' || NEW.art || E'\n' || NEW.nutzlast_canonical, 'UTF8'), 'sha256'), 'hex');
  IF NEW.hash IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'ledger_entry: hash does not match seq, predecessor, kind and payload'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.ledger_entry_immutable() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entry is append-only, % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER ledger_entry_check BEFORE INSERT ON public.ledger_entry
  FOR EACH ROW EXECUTE FUNCTION public.ledger_entry_check();

CREATE TRIGGER ledger_entry_immutable BEFORE UPDATE OR DELETE ON public.ledger_entry
  FOR EACH ROW EXECUTE FUNCTION public.ledger_entry_immutable();

-- TRUNCATE can only be a statement-level trigger, so it needs a trigger of its own.
CREATE TRIGGER ledger_entry_immutable_truncate BEFORE TRUNCATE ON public.ledger_entry
  FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_entry_immutable();

GRANT SELECT, INSERT ON public.ledger_entry TO wartung_app;
