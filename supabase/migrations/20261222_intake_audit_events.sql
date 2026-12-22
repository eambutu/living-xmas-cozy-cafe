-- Factory Abuse Evals Phase 2 (#517): structured telemetry for every intake
-- submission across all 3 tiers (block, review, allow) plus maintainer overrides.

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

-- Retention hygiene: prune audit events older than 30 days.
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

-- Keep strictly server-side (accessed via SUPABASE_SERVICE_ROLE_KEY in Next.js API routes).
alter table public.intake_audit_events enable row level security;
