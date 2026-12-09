-- The connection list of one device is the read an operator makes: listConnections() filters rustdesk_id and pages.
-- The first release held one partial index in the order of the chain (seq, migration 20261125140000_verbindung), so a
-- filtered read walked every connection report of the chain and the window sorted all of them. This index stands in
-- the order of the window partition (rustdesk_id, device_uuid, conn_id, zone, seq): a read of one device touches only
-- its reports, and the window no longer needs an external sort on the way in.
--
-- Measured before the change on 50 000 reports (25 000 sessions, 500 devices, embedded PostgreSQL 17.12):
--   one device's page:     47.3 ms  -> 1.0 ms
--   all devices, page 1:  437.5 ms  -> 437.7 ms (plan unchanged; the window itself costs ~300 ms, and its sort no
--                         longer spills 13 MB to disk when the planner takes this index: 390 ms with enable_sort off)
-- A materialized view was rejected: it needs a refresh strategy and would break read-your-writes on a chain that
-- only appends. The old index stays: it holds exactly the rows the view reads, and the unfiltered page still plans on it.
-- Fixed for every statement, like the first migration.
SET LOCAL search_path = pg_catalog, public, pg_temp;

CREATE INDEX ledger_entry_connection_ordnung ON public.ledger_entry (
  ((nutzlast->'reported'->>'id')),
  ((nutzlast->'reported'->>'uuid')),
  ((nutzlast->'reported'->>'conn_id')),
  ((nutzlast->'observed'->>'zone')),
  seq
)
WHERE art = 'SESSION' AND nutzlast->>'type' = 'connection';
