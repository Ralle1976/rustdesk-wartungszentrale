-- Tenants and devices. The ledger stays outside the models (see the first migration).
-- Migrations of this project are written by hand and applied with prisma migrate deploy only. Neither prisma migrate
-- dev nor prisma db push ever runs against a database of this project: both would want to drop what Prisma cannot
-- express, the partial unique index below, the CHECK rules and ledger_entry.

CREATE TABLE tenant (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            varchar(16)  NOT NULL CHECK (kind IN ('customer', 'internal')),
  name            varchar(200) NOT NULL CHECK (name <> ''),
  contract_status text         NOT NULL
);

-- The owner's own devices have exactly one tenant. The migration creates it; tenant add refuses a second one.
CREATE UNIQUE INDEX tenant_internal_once ON tenant (kind) WHERE kind = 'internal';
INSERT INTO tenant (kind, name, contract_status) VALUES ('internal', 'Intern', 'active');

CREATE TABLE device (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The form of the identity: the RustDesk ID is digits only, the UUID is Base64 text. The same rules stand in the
  -- zod schemas (src/features/devices/messages.ts) and in parseMessage (src/features/devices/request.ts).
  rustdesk_id    varchar(20)  NOT NULL CHECK (rustdesk_id ~ '^[0-9]{1,20}$'),
  device_uuid    varchar(200) NOT NULL CHECK (device_uuid ~ '^[A-Za-z0-9+/=]{1,200}$'),
  zone           varchar(16)  NOT NULL CHECK (zone IN ('kunden', 'intern')),
  state          varchar(16)  NOT NULL CHECK (state IN ('pending', 'active', 'disabled')),
  tenant_id      uuid REFERENCES tenant (id) ON DELETE RESTRICT,
  device_type    varchar(32),
  consent_mode   varchar(32),
  client_version varchar(32),
  hostname       varchar(255),
  os             text,
  cpu            text,
  memory         varchar(100),
  username       varchar(255),
  first_seen_at  timestamptz(3) NOT NULL,
  last_seen_at   timestamptz(3),
  -- The tag of the client address of the last message (src/lib/addressTag.ts): 16 hex characters, never the address.
  address_tag_last varchar(16),
  CONSTRAINT device_rustdesk_id_device_uuid_zone_key UNIQUE (rustdesk_id, device_uuid, zone)
);

-- The names Prisma gives the objects it knows, so that schema and database read the same. They are written by hand
-- all the same: see the first lines of this file.
CREATE INDEX device_tenant_id_idx ON device (tenant_id);

-- The application registers and updates devices. Nothing in stage 2B deletes, so it may not.
GRANT SELECT, INSERT, UPDATE ON tenant, device TO wartung_app;
