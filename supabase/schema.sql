-- Run this in your Supabase SQL Editor to enable durable world persistence
-- and the runtime kill-switch for community content modules.

create table if not exists public.world_state (
  namespace text not null check (namespace ~ '^[a-z0-9-]{2,48}$'),
  key text not null check (key ~ '^[a-zA-Z0-9._-]{1,64}$'),
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (namespace, key)
);

-- Per-namespace budget: 128 keys and 1 MiB of JSON. Must match
-- MAX_KEYS_PER_NAMESPACE in src/core/supabase-server.ts. The advisory lock
-- serializes concurrent writes to one namespace so the budget cannot be overrun.
create or replace function public.enforce_world_state_quota() returns trigger
language plpgsql set search_path = public as $$
declare
  key_count integer;
  namespace_bytes bigint;
begin
  -- Never block an update that keeps or shrinks a value, even over budget.
  if tg_op = 'UPDATE' and octet_length(new.value::text) <= octet_length(old.value::text) then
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
    where namespace = new.namespace and key <> new.key;
  if tg_op = 'INSERT' and key_count >= 128 then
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

drop trigger if exists world_state_quota on public.world_state;
create trigger world_state_quota before insert or update on public.world_state
  for each row execute function public.enforce_world_state_quota();

create table if not exists public.disabled_modules (
  slug text primary key check (slug ~ '^[a-z0-9-]{2,48}$'),
  reason text,
  disabled_at timestamptz not null default now()
);

-- Keep tables strictly server-side (accessed via SUPABASE_SERVICE_ROLE_KEY in Next.js API routes).
alter table public.world_state enable row level security;
alter table public.disabled_modules enable row level security;
