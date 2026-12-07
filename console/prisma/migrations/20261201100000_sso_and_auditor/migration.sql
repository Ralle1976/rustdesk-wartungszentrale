-- Stage 3: Enterprise SSO identities (OIDC / Entra ID / ADFS / Keycloak) and read-only auditor role.
-- Migrations of this project are written by hand and applied with prisma migrate deploy only.
SET LOCAL search_path = pg_catalog, public, pg_temp;

-- Allow the dedicated enterprise read-only role 'auditor' alongside existing roles.
ALTER TABLE public.person DROP CONSTRAINT IF EXISTS person_role_check;
ALTER TABLE public.person
  ADD CONSTRAINT person_role_check CHECK (role IN ('owner', 'admin', 'technician', 'observer', 'auditor'));

-- External OIDC identity linked to a console person. Revocation sets revoked_at; rows are never deleted.
CREATE TABLE public.sso_identity (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id        uuid NOT NULL REFERENCES public.person (id) ON DELETE RESTRICT,
  provider         varchar(64)  NOT NULL CHECK (provider <> ''),
  issuer           varchar(512) NOT NULL CHECK (issuer ~ '^https?://[^[:space:]]+$'),
  external_subject varchar(255) NOT NULL CHECK (external_subject <> ''),
  email            varchar(320),
  mapped_groups    text         NOT NULL DEFAULT '[]',
  created_at       timestamptz(3) NOT NULL,
  last_login_at    timestamptz(3),
  revoked_at       timestamptz(3),
  CONSTRAINT sso_identity_issuer_subject_key UNIQUE (issuer, external_subject)
);

CREATE INDEX sso_identity_person_id_idx ON public.sso_identity (person_id);

-- Application role may read, create and update SSO links, never delete.
GRANT SELECT, INSERT, UPDATE ON public.sso_identity TO wartung_app;
