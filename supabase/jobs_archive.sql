-- Platinum Painters Hub — archive a job. An archived job is hidden from the
-- Jobs list (Show archived brings it back), the Production board, the
-- dashboard and the daily alerts, and its clock-in site is closed and never
-- re-opened. Its hours, costs and claims stay; Sales and reports still count
-- it. Run once in the Supabase SQL Editor. Safe to re-run.

alter table public.jobs add column if not exists archived_at timestamptz;
create index if not exists jobs_archived_at_idx on public.jobs (archived_at) where archived_at is not null;

-- The Production board, for admins and supervisors (supervisors get no $),
-- now without archived jobs.
create or replace function public.production_jobs()
returns table(
  id uuid,
  job_number text,
  name text,
  client_name text,
  status text,
  value numeric,
  won_at timestamptz,
  scheduled_at timestamptz,
  completed_at date,
  invoiced_at timestamptz,
  paid_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  my_role text;
begin
  select p.role::text into my_role from public.profiles p where p.id = auth.uid();
  if my_role is null or my_role not in ('admin', 'supervisor') then
    raise exception 'Admins and supervisors only';
  end if;
  return query
  select
    j.id,
    j.job_number::text,
    j.name::text,
    c.name::text,
    j.status::text,
    case when my_role = 'admin' then j.quoted_sell_total else null end,
    j.won_at,
    j.scheduled_at,
    j.completed_at,
    j.invoiced_at,
    j.paid_at,
    j.updated_at
  from public.jobs j
  left join public.clients c on c.id = j.client_id
  where j.status::text in ('won', 'scheduled', 'in_progress', 'complete', 'invoiced', 'paid')
    and j.archived_at is null
  order by j.updated_at desc;
end;
$$;
