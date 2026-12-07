-- Connections are a view over the ledger, not a table: the ledger stays the only source (design, section 8).
-- The view reads connection reports only. This partial index holds exactly those rows, so that the view does not
-- walk through file and alarm reports as well. Written by hand, like every migration of this project.
-- Fixed for every statement: unqualified names resolve the same way for whoever runs it (see the first migration).
SET LOCAL search_path = pg_catalog, public, pg_temp;

CREATE INDEX ledger_entry_connection ON public.ledger_entry (seq)
  WHERE art = 'SESSION' AND nutzlast->>'type' = 'connection';

-- The time of a report is the clock of the server at receipt, which the endpoint writes as ISO text. A row can hold
-- another text there when no endpoint wrote it (inserted by hand, or assembled elsewhere), and one such row must not
-- take the view down: connection list reads the whole chain. So the cast stands in a function, and a text that is no
-- timestamp gives NULL (decision 44). Every refusal of the cast means the same here; a cancelled statement is not
-- caught by OTHERS. STABLE and not IMMUTABLE: like the cast itself, the result depends on the date and time zone
-- settings of the session.
CREATE FUNCTION public.ledger_time(text) RETURNS timestamptz
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog
AS $$
BEGIN
  RETURN $1::timestamptz;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- Every report is one entry: the database refuses a second entry with the event key of an earlier one (migration
-- 20261125135000_audit_once). sitzung_nr counts the "new" reports of a device, connection and zone in the order of
-- the chain. A "close" therefore belongs to the latest "new" before it, even when an earlier connection never
-- reported its end. The times are the clock of the server at receipt, from the hashed payload
-- (observed.received_at), read through ledger_time; erstellt_am is part of no hash and is not read here.
CREATE VIEW public.verbindung AS
WITH sitzung AS (
  SELECT rustdesk_id, device_uuid, conn_id, zone, seq, action, empfangen_am,
         count(*) FILTER (WHERE action = 'new') OVER (
           PARTITION BY rustdesk_id, device_uuid, conn_id, zone
           ORDER BY seq
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS sitzung_nr
  FROM (
    SELECT nutzlast->'reported'->>'id'                    AS rustdesk_id,
           nutzlast->'reported'->>'uuid'                  AS device_uuid,
           nutzlast->'reported'->>'conn_id'               AS conn_id,
           nutzlast->'observed'->>'zone'                  AS zone,
           nutzlast->'reported'->>'action'                AS action,
           public.ledger_time(nutzlast->'observed'->>'received_at') AS empfangen_am,
           seq
    FROM public.ledger_entry
    WHERE art = 'SESSION' AND nutzlast->>'type' = 'connection'
  ) AS quelle
  WHERE action IN ('new', 'close') AND conn_id IS NOT NULL
), paare AS (
  SELECT rustdesk_id, device_uuid, conn_id, zone, sitzung_nr,
         min(empfangen_am) FILTER (WHERE action = 'new')   AS begonnen_am,
         min(empfangen_am) FILTER (WHERE action = 'close') AS beendet_am
  FROM sitzung
  GROUP BY rustdesk_id, device_uuid, conn_id, zone, sitzung_nr
)
SELECT rustdesk_id, device_uuid, conn_id, zone, sitzung_nr,
       begonnen_am,
       beendet_am,
       extract(epoch FROM beendet_am - begonnen_am)::bigint AS dauer_sekunden,
       -- true with an end; false without an end after 24 hours or without a beginning; NULL while still open.
       CASE
         WHEN begonnen_am IS NULL THEN false
         WHEN beendet_am IS NOT NULL THEN true
         WHEN now() - begonnen_am > interval '24 hours' THEN false
         ELSE NULL
       END AS vollstaendig
FROM paare;

-- The application reads connections through the view, as it reads the ledger itself.
GRANT SELECT ON public.verbindung TO wartung_app;
