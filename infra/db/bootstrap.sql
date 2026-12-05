-- One-time setup of an RDS instance for LoveIQ's data, before Supabase's schemas are restored into it.
-- Run as the RDS master user (loveiq_admin, member of rds_superuser), once per stage:
--   psql "host=127.0.0.1 port=15432 user=loveiq_admin dbname=postgres sslmode=require" -f bootstrap.sql
-- (port-forward through the stage's host with SSM; see infra/db/README.md).
--
-- It mirrors the Supabase roles our schemas, grants, PostgREST and GoTrue rely on (read from both Supabase
-- projects on 4 Dec 2026), so pg_restore keeps every owner and grant exactly. Login passwords are NOT set
-- here: infra/db/README.md sets them from Parameter Store. Idempotent: safe to run again.

\set ON_ERROR_STOP on

do $$
declare
  r record;
begin
  -- name, attributes. Supabase's attributes for each, except that nobody logs in as postgres here:
  -- people and tools log in as loveiq_admin and SET ROLE postgres, so every object stays owned by postgres.
  for r in select * from (values
    ('postgres',            'nologin bypassrls'),
    ('anon',                'nologin noinherit'),
    ('authenticated',       'nologin noinherit'),
    ('service_role',        'nologin noinherit bypassrls'),
    ('authenticator',       'login noinherit'),           -- PostgREST connects as this, then SET ROLE per JWT
    ('supabase_auth_admin', 'login noinherit createrole'),-- GoTrue (Supabase Auth) owns the auth schema
    ('posthog_readonly',    'login bypassrls'),           -- PostHog data warehouse (prod)
    ('claude_readonly',     'login'),                     -- Claude data connector (prod), read-only sessions
    ('loveiq_backup',       'login bypassrls'),           -- weekly pg_dump
    -- Placeholders: Supabase's dump names them as owner/grantee in the auth schema. They never log in.
    ('supabase_admin',      'nologin'),
    ('dashboard_user',      'nologin')
  ) as t(name, attrs)
  loop
    if not exists (select 1 from pg_roles where rolname = r.name) then
      execute format('create role %I %s', r.name, r.attrs);
    else
      execute format('alter role %I %s', r.name, r.attrs);
    end if;
  end loop;
end $$;

-- Supabase's per-role settings (pg_roles.rolconfig, 4 Dec 2026). The safeupdate/supautils libraries
-- Supabase preloads for authenticator do not exist on RDS; the gateway refuses unfiltered PATCH/DELETE instead.
alter role anon set statement_timeout = '3s';
alter role authenticated set statement_timeout = '8s';
alter role authenticator set statement_timeout = '8s';
alter role authenticator set lock_timeout = '8s';
alter role supabase_auth_admin set search_path = auth;
alter role supabase_auth_admin set idle_in_transaction_session_timeout = 60000;
alter role claude_readonly set default_transaction_read_only = on;
alter role postgres set search_path = "$user", public, extensions;

-- Memberships as on Supabase.
grant anon, authenticated, service_role to authenticator;
grant anon, authenticated, service_role, authenticator to postgres;
grant posthog_readonly, claude_readonly, loveiq_backup to postgres;
grant pg_read_all_data to postgres, loveiq_backup;
-- The master user restores and migrates: it must be able to own objects as these roles (ALTER ... OWNER TO).
grant postgres, supabase_auth_admin, supabase_admin to loveiq_admin;

-- Extensions in Supabase's schemas: pgcrypto, uuid-ossp, pg_stat_statements in `extensions`;
-- pg_trgm and vector in `public`; pg_cron in its own `cron` schema (preloaded by the parameter group).
create schema if not exists extensions authorization postgres;
grant usage on schema extensions to anon, authenticated, service_role;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pg_stat_statements with schema extensions;
create extension if not exists pg_trgm with schema public;
create extension if not exists vector with schema public;
create extension if not exists pg_cron;

-- public: Supabase prod's ACL (pg_database_owner keeps ownership, as on RDS by default).
grant usage on schema public to postgres, anon, authenticated, service_role, claude_readonly, posthog_readonly;
-- On Supabase postgres owns the database, so it creates in public through pg_database_owner. Here the
-- master user owns it, so migrations run as postgres (README) need CREATE granted.
grant create on schema public to postgres;

-- PostgREST reloads its schema cache on a schema change (https://docs.postgrest.org/en/v14/references/schema_cache.html).
-- Supabase's own two watch functions, in `extensions` as there (PostgREST serves only `public`). They filter by
-- command: an unfiltered trigger also fires on REFRESH MATERIALIZED VIEW (pg_cron, every 5 minutes) and on temp
-- tables, and a reload that meets a migration waiting for a lock answers 503 to every request until the lock
-- clears (4 Dec 2026, 10:25-10:28 CET).
create or replace function extensions.pgrst_ddl_watch() returns event_trigger
  language plpgsql as $$
declare
  cmd record;
begin
  for cmd in select * from pg_event_trigger_ddl_commands()
  loop
    if cmd.command_tag in (
      'CREATE SCHEMA', 'ALTER SCHEMA',
      'CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO', 'ALTER TABLE',
      'CREATE FOREIGN TABLE', 'ALTER FOREIGN TABLE',
      'CREATE VIEW', 'ALTER VIEW',
      'CREATE MATERIALIZED VIEW', 'ALTER MATERIALIZED VIEW',
      'CREATE FUNCTION', 'ALTER FUNCTION',
      'CREATE TRIGGER',
      'CREATE TYPE', 'ALTER TYPE',
      'CREATE RULE',
      'COMMENT'
    )
    and cmd.schema_name is distinct from 'pg_temp'
    then
      notify pgrst, 'reload schema';
    end if;
  end loop;
end; $$;
create or replace function extensions.pgrst_drop_watch() returns event_trigger
  language plpgsql as $$
declare
  obj record;
begin
  for obj in select * from pg_event_trigger_dropped_objects()
  loop
    if obj.object_type in (
      'schema', 'table', 'foreign table', 'view', 'materialized view',
      'function', 'trigger', 'type', 'rule'
    )
    and obj.is_temporary is false
    then
      notify pgrst, 'reload schema';
    end if;
  end loop;
end; $$;
revoke all on function extensions.pgrst_ddl_watch() from public;
revoke all on function extensions.pgrst_drop_watch() from public;
comment on function extensions.pgrst_ddl_watch() is 'Tells PostgREST to reload its schema cache after a schema change, as on Supabase: not on REFRESH MATERIALIZED VIEW or temporary objects.';
-- The unfiltered trigger this file created before 4 Dec 2026.
drop event trigger if exists pgrst_watch;
drop function if exists extensions.pgrst_watch();
drop event trigger if exists pgrst_ddl_watch;
drop event trigger if exists pgrst_drop_watch;
create event trigger pgrst_ddl_watch on ddl_command_end execute procedure extensions.pgrst_ddl_watch();
create event trigger pgrst_drop_watch on sql_drop execute procedure extensions.pgrst_drop_watch();
