-- E1, option 1 of the stage-7 protocol (docs/proof/wave-6/messung-stufe-7.md): the length of the chain stands in a
-- row of its own instead of being counted. readHead() and the INSERT trigger read that row — O(1) instead of the
-- COUNT(*) that grew with every entry — and the trigger keeps it. The check itself stays the one of before: the
-- number of rows must equal the number of the last entry, otherwise nothing is appended.
--
-- The count stays as reliable as it was: a deletion behind the trigger's back lowers it as well, through the
-- triggers on DELETE and TRUNCATE. They are the counterpart of ledger_entry_immutable, which already refuses both;
-- whoever switches that refusal off to delete a row now also lowers the counter, so the gap still shows at the next
-- append ("count N does not match head M"). Switching the counter triggers off as well is a second, deliberate act
-- on the table; the complete chain stays the business of verifyLedger(), which compares the counter with its COUNT(*).
--
-- verifyLedger() keeps reading every row; it additionally checks that the counter agrees with the rows it read, so a
-- counter that drifted (a bulk load with the check trigger off, a row inserted by hand) is reported, not hidden.
--
-- The trigger runs SECURITY DEFINER with a fixed search path: the application role needs to read the counter, not to
-- write it. It cannot raise or lower the count itself.
-- Fixed for every statement of this migration, like the first one.
SET LOCAL search_path = pg_catalog, public, pg_temp;

-- One row, ever: the length of the chain as the trigger keeps it.
CREATE TABLE public.ledger_counter (
  id        smallint PRIMARY KEY CHECK (id = 1),
  row_count bigint   NOT NULL CHECK (row_count >= 0)
);

-- The same count the rollout would have measured with COUNT(*) at the moment of the migration.
INSERT INTO public.ledger_counter (id, row_count)
SELECT 1, count(*) FROM public.ledger_entry;

-- The action types of the chain, for the filter bar of the audit log (queryAuditLedger). The trigger adds a type the
-- first time it appears; nothing ever removes one, because the chain only appends. Without the table every audit page
-- read SELECT DISTINCT nutzlast->>'type' over the whole chain — O(chain) for a list that shows a handful of words.
CREATE TABLE public.ledger_action_type (
  type text PRIMARY KEY
);

INSERT INTO public.ledger_action_type (type)
SELECT DISTINCT nutzlast->>'type' FROM public.ledger_entry WHERE nutzlast->>'type' IS NOT NULL;

CREATE OR REPLACE FUNCTION public.ledger_entry_check() RETURNS trigger
LANGUAGE plpgsql
-- The counter and the list of action types are written with the rights of their owner: the application may append
-- and read, it may not move the count. The search path stays fixed, as for the insert-only version of this function.
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  last_seq    bigint;
  last_hash   text;
  rows_before bigint;
  expected    text;
BEGIN
  -- The same lock as in appendLedger(): a direct INSERT waits for an append in flight and vice versa.
  PERFORM pg_advisory_xact_lock(20261125, 1);
  SELECT seq, hash INTO last_seq, last_hash FROM public.ledger_entry ORDER BY seq DESC LIMIT 1;
  -- The counter takes the place of COUNT(*): the UPDATE holds the row, so the count a concurrent statement reads is
  -- the one before this statement. A failed row rolls the increment back with the rest of its statement.
  UPDATE public.ledger_counter SET row_count = row_count + 1 WHERE id = 1
    RETURNING row_count - 1 INTO rows_before;
  -- The same test as before: gapless numbering from 1 means the rows already counted equal the head. A statement with
  -- several rows that continue one another passes; a deleted row leaves the counter below the head.
  IF rows_before IS DISTINCT FROM COALESCE(last_seq, 0) THEN
    RAISE EXCEPTION 'ledger_entry: chain is damaged, count % does not match head %', rows_before, COALESCE(last_seq, 0)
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
  -- The type of the payload for the filter bar. The text is read, not the generated column: a BEFORE trigger runs
  -- before the generated column is computed. A payload without a type stays out of the list, as it did before.
  -- The existence test comes first: a speculative insertion of a word that is already there writes a dead tuple and
  -- a WAL record on every append, and the list holds a handful of words after the first minutes of the chain.
  INSERT INTO public.ledger_action_type (type)
  SELECT t.type FROM (SELECT NEW.nutzlast_canonical::jsonb->>'type' AS type) AS t
  WHERE t.type IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.ledger_action_type WHERE type = t.type)
  ON CONFLICT (type) DO NOTHING;
  RETURN NEW;
END;
$$;

-- The counterpart for the ways around ledger_entry_immutable: a row that leaves the table lowers the count, so the
-- next append sees the same gap the old COUNT(*) saw. A statement that fails rolls the change back with the delete.
CREATE FUNCTION public.ledger_counter_after_delete() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.ledger_counter SET row_count = row_count - 1 WHERE id = 1;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.ledger_counter_after_truncate() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.ledger_counter SET row_count = 0 WHERE id = 1;
  RETURN NULL;
END;
$$;

CREATE TRIGGER ledger_entry_counter_delete AFTER DELETE ON public.ledger_entry
  FOR EACH ROW EXECUTE FUNCTION public.ledger_counter_after_delete();

CREATE TRIGGER ledger_entry_counter_truncate AFTER TRUNCATE ON public.ledger_entry
  FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_counter_after_truncate();

-- The administrative entries of the chain are the few rows the effect line of an assignment reads (attachAssignEffects
-- in console/src/features/audit/service.ts): its page of 25 entries cost a scan over every entry of the chain. The
-- index holds only art = 'ADMIN' rows (about a thousand per million), so a SESSION append touches no byte of it.
CREATE INDEX ledger_entry_admin_assign ON public.ledger_entry (
  ((nutzlast->>'type')),
  ((nutzlast->'device'->>'id')),
  ((nutzlast->'tenant'->>'id'))
)
WHERE art = 'ADMIN';

-- Reading only: the trigger writes the counter and the list with the rights of their owner (SECURITY DEFINER).
GRANT SELECT ON public.ledger_counter TO wartung_app;
GRANT SELECT ON public.ledger_action_type TO wartung_app;
