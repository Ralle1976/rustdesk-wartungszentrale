-- V2.1: Firmen- & Geräte-Gruppen, Alias, Notizen, Management-Modus.
-- Migrations werden von Hand geschrieben und mit prisma migrate deploy applied. Kein prisma migrate dev, kein prisma db push.

SET LOCAL search_path = pg_catalog, public, pg_temp;

-- Eine Gruppe gehört zu einem Mandanten und darf unter einer anderen Gruppe stehen (SET NULL beim Löschen der Eltern-Gruppe).
CREATE TABLE public.device_group (
  id           uuid    PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid    NOT NULL REFERENCES tenant (id) ON DELETE CASCADE,
  parent_id    uuid         REFERENCES device_group (id) ON DELETE SET NULL,
  name         varchar(120) NOT NULL CHECK (name <> ''),
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT device_group_tenant_id_name_key UNIQUE (tenant_id, name)
);

-- Ein Gerät gehört zu einer Gruppe (SET NULL beim Löschen der Gruppe, das Gerät bleibt).
ALTER TABLE public.device
  ADD COLUMN alias         varchar(120),
  ADD COLUMN notes         text,
  ADD COLUMN group_id      uuid REFERENCES device_group (id) ON DELETE SET NULL,
  ADD COLUMN management_mode varchar(24) NOT NULL DEFAULT 'oss_only' CHECK (management_mode IN ('oss_only', 'agent', 'managed_fork'));

-- Indizes für die Gruppen-Zuordnung und den Gruppenbaum pro Mandanten.
CREATE INDEX device_group_id_idx ON public.device (group_id);
CREATE INDEX device_group_tenant_id_idx ON public.device_group (tenant_id);

-- Die Anwendung liest und schreibt die Gruppen und die neuen Geräte-Spalten.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.device_group TO wartung_app;
GRANT SELECT (alias, notes, group_id, management_mode), UPDATE (alias, notes, group_id, management_mode) ON public.device TO wartung_app;
