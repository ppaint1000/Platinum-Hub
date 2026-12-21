-- Platinum Painters Hub — Project Manager KPIs.
--
-- 1. Daily site visits: every job In progress gets one visit a working day,
--    with progress notes and the site checklist (rubbish removed, gear
--    accounted for, spare gear back to the warehouse, orders entered).
-- 2. Weekly KPI checklist: one row per week (Monday), ticks kept as JSON
--    keyed by the item keys in src/lib/kpi/items.ts.
--
-- Anyone with Production board ticked on the Users page (and admins) can
-- record and see them. Run once in the Supabase SQL Editor. Safe to re-run.

create table if not exists public.site_visits (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  visit_date date not null,
  visited_by uuid references public.profiles(id) on delete set null,
  progress_notes text not null,
  percent_complete integer check (percent_complete between 0 and 100),
  issues text,
  rubbish_removed boolean not null default false,
  gear_accounted boolean not null default false,
  gear_returned boolean not null default false,
  orders_entered boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id, visit_date)
);

create index if not exists site_visits_date_idx on public.site_visits (visit_date);

alter table public.site_visits enable row level security;

drop policy if exists site_visits_production on public.site_visits;
create policy site_visits_production on public.site_visits
  for all using (public.hub_page_ok('production'))
  with check (public.hub_page_ok('production'));

create table if not exists public.pm_weekly_checks (
  week_start date primary key,
  ticks jsonb not null default '{}'::jsonb,
  notes text,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.pm_weekly_checks enable row level security;

drop policy if exists pm_weekly_checks_production on public.pm_weekly_checks;
create policy pm_weekly_checks_production on public.pm_weekly_checks
  for all using (public.hub_page_ok('production'))
  with check (public.hub_page_ok('production'));
