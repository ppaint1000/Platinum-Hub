-- Platinum Painters Hub — supervisor time on each job from the AVS tracker.
-- Every morning the Hub reads AVS GPS Tracking's "Daily Activity Report"
-- email for yesterday, takes the stops the tracked vehicles made (parked 5
-- minutes or more between trips) and matches each stop's address to a job
-- site's address. Timesheets → Supervisor Visits shows the hours at each job
-- per day and per week. These hours are for information only: they don't go
-- on anyone's timesheet, payroll or the job's budget.
-- Run once in the Supabase SQL Editor. Safe to re-run.
-- Only the Hub's server (service role) reads and writes these tables.

-- The vehicles to follow (by rego, as AVS shows it) and who drives them.
create table if not exists public.avs_vehicles (
  plate text primary key,
  label text,
  driver_id uuid references public.profiles(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Each stop: the vehicle parked at an address from arriving to leaving.
create table if not exists public.avs_visits (
  id uuid primary key default gen_random_uuid(),
  plate text not null,
  day date not null,
  arrived_at timestamptz not null,
  left_at timestamptz not null,
  address text not null,
  address_key text not null,
  site_id uuid references public.sites(id) on delete set null,
  -- How the site was chosen: auto (one site at that address), office,
  -- remembered (picked before for this address), manual (picked for this
  -- visit), several (more than one site there - best guess, check it),
  -- none (no site at that address), ignored (not a job: shop, home...).
  match text not null default 'none',
  created_at timestamptz not null default now(),
  unique (plate, arrived_at)
);
create index if not exists avs_visits_day_idx on public.avs_visits (day);

-- Choices remembered per address: this address is that site, or not a job.
create table if not exists public.avs_address_sites (
  address_key text primary key,
  site_id uuid references public.sites(id) on delete cascade,
  is_ignored boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.avs_vehicles enable row level security;
alter table public.avs_visits enable row level security;
alter table public.avs_address_sites enable row level security;

-- The supervisor's vehicle, PGA466, with whoever it's assigned to in Fleet.
insert into public.avs_vehicles (plate, label, driver_id)
select 'PGA466', 'Supervisor',
  (select assigned_driver_id from public.vehicles where upper(replace(plate, ' ', '')) = 'PGA466' limit 1)
where not exists (select 1 from public.avs_vehicles where plate = 'PGA466');


-- Every trip in the report too, for travel time: driving between the first
-- and last work stop of the day is "travel between jobs"; before the first
-- and after the last is the drive from and to home.
create table if not exists public.avs_trips (
  id uuid primary key default gen_random_uuid(),
  plate text not null,
  day date not null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  from_address text not null,
  to_address text not null,
  created_at timestamptz not null default now(),
  unique (plate, started_at)
);
create index if not exists avs_trips_day_idx on public.avs_trips (day);
alter table public.avs_trips enable row level security;

-- Check: should show PGA466.
select * from public.avs_vehicles;
