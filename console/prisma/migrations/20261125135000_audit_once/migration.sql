-- A report that a device sends twice must not stand twice in the chain: the client repeats a report when the answer
-- to the first attempt was lost, and a retry after an unclear COMMIT would otherwise count a session twice. The
-- event key stands in the payload and is part of its hash (features/devices/endpoints.ts, eventKey): type, device,
-- connection, nonce and the action of a connection report. A report without a nonce carries the time of its receipt as
-- a last part of the key instead, so that no such report takes the key of every later one (decision 42).
-- The column is computed from the stored text, so nobody sets it by hand, and a unique index refuses a second row
-- with the same key, whatever way the row comes in. Entries without a key (the kind ADMIN, rows without an event)
-- have NULL here and are not in the index.
-- Written by hand, like every migration of this project, and applied with prisma migrate deploy only.
-- Fixed for every statement of this migration, like in the first one: unqualified names resolve the same way for
-- whoever runs it. SET LOCAL holds until the end of the transaction that prisma migrate deploy puts around a
-- migration. The table names its schema; the type jsonb and the operator come from pg_catalog.
SET LOCAL search_path = pg_catalog, public, pg_temp;

ALTER TABLE public.ledger_entry
  ADD COLUMN ereignis text GENERATED ALWAYS AS ((nutzlast_canonical::jsonb)->>'event') STORED;

CREATE UNIQUE INDEX ledger_entry_ereignis_once ON public.ledger_entry (ereignis) WHERE ereignis IS NOT NULL;
