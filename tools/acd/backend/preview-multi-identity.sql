-- Apply as one transaction on the existing isolated PostgreSQL 17 preview database.
-- Runtime login remains disabled until the reviewed, protected Preview configuration is ready.
DO $acd_multi_preview$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int / 10000 <> 17
    OR to_regnamespace('acd_preview_identity') IS NULL
    OR to_regnamespace('acd_preview_multi_identity') IS NOT NULL THEN
    RAISE EXCEPTION 'Expected the dedicated ACD preview with no multi-account identity schema';
  END IF;
END
$acd_multi_preview$;

SET LOCAL createrole_self_grant = 'set, inherit';
CREATE ROLE acd_preview_multi_identity_runtime NOLOGIN;
CREATE ROLE acd_preview_multi_identity_login NOLOGIN IN ROLE acd_preview_multi_identity_runtime;
CREATE SCHEMA acd_preview_multi_identity;
REVOKE ALL ON SCHEMA acd_preview_multi_identity FROM PUBLIC;
GRANT USAGE ON SCHEMA acd_preview_multi_identity TO acd_preview_multi_identity_runtime;
ALTER ROLE acd_preview_multi_identity_login IN DATABASE acd_preview SET search_path TO acd_preview_multi_identity, pg_catalog;

SET LOCAL search_path = acd_preview_multi_identity, pg_catalog;

-- Better Auth 1.7.29 PostgreSQL schema generated from previewCandidateAuth.
create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null, "image" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "session" ("id" text not null primary key, "expiresAt" timestamptz not null, "token" text not null unique, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, "scope" text, "password" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "rateLimit" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);

create index "session_userId_idx" on "session" ("userId");

create index "account_userId_idx" on "account" ("userId");

create index "verification_identifier_idx" on "verification" ("identifier");

CREATE TABLE multi_account_budget (
  bucket_key text NOT NULL,
  window_start timestamptz NOT NULL,
  use_count integer NOT NULL CHECK (use_count > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (bucket_key, window_start)
);
CREATE INDEX multi_account_budget_expiry ON multi_account_budget (expires_at);

CREATE TABLE multi_account_mail (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('verification', 'reset')),
  payload bytea,
  verification_digest text UNIQUE,
  expires_at timestamptz NOT NULL,
  available_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 2),
  sent_at timestamptz,
  consumed_at timestamptz,
  CHECK ((kind = 'verification') = (verification_digest IS NOT NULL))
);
CREATE INDEX multi_account_mail_subject ON multi_account_mail (subject, kind, expires_at DESC);
CREATE INDEX multi_account_mail_expiry ON multi_account_mail (expires_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA acd_preview_multi_identity
  TO acd_preview_multi_identity_runtime;
