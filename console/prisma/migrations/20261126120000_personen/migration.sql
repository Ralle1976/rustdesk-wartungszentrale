-- Persons, their passkeys, the sessions of the console, the words of the setup and of invitations, and the recovery
-- codes (stage 2C). Migrations of this project are written by hand and applied with prisma migrate deploy only.
-- Fixed for every statement: unqualified names resolve the same way for whoever runs it (see the first migration).
SET LOCAL search_path = pg_catalog, public, pg_temp;

CREATE TABLE public.person (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       varchar(100) NOT NULL UNIQUE CHECK (name <> ''),
  role       varchar(16)  NOT NULL CHECK (role IN ('owner', 'admin', 'technician', 'observer')),
  -- invited: made, no key yet. active: may sign in. disabled: switched off.
  state      varchar(16)  NOT NULL CHECK (state IN ('invited', 'active', 'disabled')),
  created_at timestamptz(3) NOT NULL
);
-- There is one owner: the recovery codes are the owner's.
CREATE UNIQUE INDEX person_owner_once ON public.person (role) WHERE role = 'owner';

CREATE TABLE public.passkey (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id     uuid NOT NULL REFERENCES public.person (id) ON DELETE RESTRICT,
  -- Base64url text of the credential ID and of the COSE public key.
  credential_id text NOT NULL UNIQUE,
  public_key    text NOT NULL,
  -- The signature counter of the authenticator; it only grows.
  counter       bigint NOT NULL CHECK (counter >= 0),
  transports    varchar(100),
  aaguid        varchar(36),
  -- The signed flags of the registration: singleDevice or multiDevice, and whether the key is backed up.
  device_type   varchar(16) NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
  backed_up     boolean NOT NULL,
  created_at    timestamptz(3) NOT NULL,
  last_used_at  timestamptz(3),
  -- A reset withdraws the key; the row stays.
  revoked_at    timestamptz(3)
);
-- The names Prisma gives the objects it knows, so that schema and database read the same.
CREATE INDEX passkey_person_id_idx ON public.passkey (person_id);

CREATE TABLE public.console_session (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id    uuid NOT NULL REFERENCES public.person (id) ON DELETE RESTRICT,
  -- SHA-256 of the opaque token in the cookie; the token itself is stored nowhere.
  token_hash   char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_agent   varchar(120),
  created_at   timestamptz(3) NOT NULL,
  last_seen_at timestamptz(3) NOT NULL,
  -- The time of the last WebAuthn assertion; a critical action needs one within five minutes.
  verified_at  timestamptz(3),
  ended_at     timestamptz(3)
);
CREATE INDEX console_session_person_id_idx ON public.console_session (person_id);

-- The word of the setup (bootstrap) or of an invitation (invite). Only the hash is stored.
CREATE TABLE public.invitation (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       varchar(16) NOT NULL CHECK (kind IN ('bootstrap', 'invite')),
  person_id  uuid NOT NULL REFERENCES public.person (id) ON DELETE RESTRICT,
  word_hash  char(64) NOT NULL UNIQUE CHECK (word_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz(3) NOT NULL,
  expires_at timestamptz(3) NOT NULL,
  used_at    timestamptz(3)
);

CREATE TABLE public.recovery_code (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id  uuid NOT NULL REFERENCES public.person (id) ON DELETE RESTRICT,
  code_hash  char(64) NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz(3) NOT NULL,
  used_at    timestamptz(3)
);
CREATE INDEX recovery_code_person_id_idx ON public.recovery_code (person_id);

-- The application registers, changes and withdraws. Nothing in stage 2C deletes, so it may not.
GRANT SELECT, INSERT, UPDATE ON public.person, public.passkey, public.console_session, public.invitation, public.recovery_code TO wartung_app;

-- A device with a session entry that came from another address than the one before it is marked on the device page
-- (observed.address_changed, stage 2B). The partial index holds exactly those entries, so that the page does not
-- walk through the whole chain.
CREATE INDEX ledger_entry_address_changed ON public.ledger_entry (seq)
  WHERE art = 'SESSION' AND nutzlast->'observed'->>'address_changed' = 'true';
