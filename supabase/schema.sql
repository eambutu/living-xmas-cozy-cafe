-- Run this in your Supabase SQL Editor to enable durable world persistence
-- and the runtime kill-switch for community content modules.

create table if not exists public.world_state (
  namespace text not null check (namespace ~ '^[a-z0-9-]{2,48}$'),
  key text not null check (key ~ '^[a-zA-Z0-9._-]{1,64}$'),
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (namespace, key)
);

-- Guarded shared keys (guestbook pages and counters) are reserved: they can always
-- be created and never count toward a namespace budget, so junk keys cannot
-- lock them out. Must match RESERVED_STATE_KEYS in src/core/supabase-server.ts.
create or replace function public.world_state_reserved(ns text, k text) returns boolean
language sql immutable set search_path = public as $$
  select (ns, k) in (('guestbook', 'entries'), ('cafe-cat', 'stats'), ('bar-counter', 'stats'));
$$;

-- Per-namespace budget for new keys: 128 keys and 1 MiB of JSON, excluding
-- reserved keys. Must match MAX_KEYS_PER_NAMESPACE in src/core/supabase-server.ts.
-- Existing keys always remain updatable (the API caps each value at 16 KiB, so a
-- full namespace holds at most 128 x 16 KiB). The advisory lock serializes
-- concurrent creates in one namespace so the budget cannot be overrun.
create or replace function public.enforce_world_state_quota() returns trigger
language plpgsql set search_path = public as $$
declare
  key_count integer;
  namespace_bytes bigint;
begin
  if tg_op = 'UPDATE' and new.namespace = old.namespace and new.key = old.key then
    return new;
  end if;
  if public.world_state_reserved(new.namespace, new.key) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('world_state:' || new.namespace));
  -- A duplicate create must reach the primary key so the API returns 409, not 507.
  if tg_op = 'INSERT' and exists (
    select 1 from public.world_state where namespace = new.namespace and key = new.key
  ) then
    return new;
  end if;
  select count(*), coalesce(sum(octet_length(value::text)), 0)
    into key_count, namespace_bytes
    from public.world_state
    where namespace = new.namespace and key <> new.key
      and not public.world_state_reserved(namespace, key);
  if key_count >= 128 then
    raise exception 'world_state namespace % has reached its key limit', new.namespace
      using errcode = '54000';
  end if;
  if namespace_bytes + octet_length(new.value::text) > 1048576 then
    raise exception 'world_state namespace % has reached its byte limit', new.namespace
      using errcode = '54000';
  end if;
  return new;
end;
$$;

-- Reclaim space held by abandoned keys. Reserved keys are never pruned. Operators
-- can also delete a single key with DELETE /api/state/[namespace]/[key] as the
-- repository owner.
create or replace function public.prune_world_state(retention_days integer default 90)
returns integer
language plpgsql
set search_path = public
as $$
declare
  deleted_count integer;
begin
  delete from public.world_state
  where updated_at < now() - make_interval(days => greatest(1, retention_days))
    and not public.world_state_reserved(namespace, key);
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

drop trigger if exists world_state_quota on public.world_state;
create trigger world_state_quota before insert or update on public.world_state
  for each row execute function public.enforce_world_state_quota();

create table if not exists public.disabled_modules (
  slug text primary key check (slug ~ '^[a-z0-9-]{2,48}$'),
  reason text,
  disabled_at timestamptz not null default now()
);

create table if not exists public.intake_audit_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null check (source in ('intake_api', 'github_issue')),
  verdict text not null check (verdict in ('block', 'review', 'allow')),
  reason_code text not null check (char_length(reason_code) between 1 and 64),
  signals text[] not null default '{}'::text[],
  snippet text not null check (char_length(snippet) <= 500),
  ip_hash text check (ip_hash is null or ip_hash ~ '^[0-9a-f]{64}$'),
  github_user text check (github_user is null or char_length(github_user) <= 64),
  issue_number integer check (issue_number is null or issue_number > 0),
  override_verdict text check (
    override_verdict is null
    or override_verdict in ('confirm_block', 'approve_allow', 'mark_review')
  ),
  override_at timestamptz
);

create index if not exists intake_audit_events_created_at_idx
  on public.intake_audit_events (created_at desc);

create index if not exists intake_audit_events_verdict_created_at_idx
  on public.intake_audit_events (verdict, created_at desc);

create index if not exists intake_audit_events_reason_created_at_idx
  on public.intake_audit_events (reason_code, created_at desc);

create or replace function public.prune_intake_audit_events(retention_days integer default 30)
returns integer
language plpgsql
set search_path = public
as $$
declare
  deleted_count integer;
begin
  delete from public.intake_audit_events
  where created_at < now() - make_interval(days => greatest(1, retention_days));
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

-- Keep tables strictly server-side (accessed via SUPABASE_SERVICE_ROLE_KEY in Next.js API routes).
alter table public.world_state enable row level security;
alter table public.disabled_modules enable row level security;
alter table public.intake_audit_events enable row level security;
