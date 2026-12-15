-- Platinum Painters Hub — how a job is priced: quoted (the default),
-- charge-up (time and materials) or subcontracted (a lump sum to a
-- subcontractor for their labour). Run once in the Supabase SQL Editor.
-- Safe to re-run.
--
-- Subcontracted: the lump sum is kept on the job and also written as the
-- job's "Subcontractors" budget line, so it flows through budget vs actual,
-- Live jobs and the margin like any other budget. Our own painters can
-- still work the same job - their hours stay in Labour and Hours.
--
-- Charge-up: what the job has earned is approved hours x the job's
-- charge-out rate, plus every non-labour cost x (1 + markup). Each time it
-- is billed, a row in job_charge_up_billings remembers the hours and
-- materials cost that bill covered, so the next bill is only what's new.

alter table public.jobs add column if not exists job_type text not null default 'quoted';
do $$ begin
  alter table public.jobs add constraint jobs_job_type_check check (job_type in ('quoted', 'charge_up', 'subcontract'));
exception when duplicate_object then null;
end $$;

alter table public.jobs add column if not exists subcontractor_name text;
alter table public.jobs add column if not exists subcontract_amount numeric(12,2);
alter table public.jobs add column if not exists charge_out_rate numeric(10,2);
alter table public.jobs add column if not exists charge_up_markup_pct numeric(6,2);
alter table public.jobs add column if not exists charge_up_cap numeric(12,2);

create table if not exists public.job_charge_up_billings (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  billed_on date not null default current_date,
  hours numeric(10,2) not null default 0,
  charge_out_rate numeric(10,2) not null default 0,
  labour_amount numeric(12,2) not null default 0,
  materials_cost numeric(12,2) not null default 0,
  markup_pct numeric(6,2) not null default 0,
  materials_amount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  xero_invoice_id text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists job_charge_up_billings_job_idx on public.job_charge_up_billings (job_id);

alter table public.job_charge_up_billings enable row level security;
drop policy if exists job_charge_up_billings_admin_all on public.job_charge_up_billings;
create policy job_charge_up_billings_admin_all on public.job_charge_up_billings
  for all using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));
