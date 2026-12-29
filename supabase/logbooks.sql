-- Platinum Painters Hub — vehicle log books (IRD 90-day log books).
-- Three separate books: Shelley's, Nigel's and the Porsche. Each opens from
-- its own private link (/logbook/<token>) with no sign-in, and only ever
-- shows its own trips. The links are on /logbooks (admins only).
-- Run once in the Supabase SQL Editor. Safe to re-run.

create table if not exists public.logbooks (
  key text primary key,
  title text not null,
  driver text not null default '',
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  vehicle text not null default '',
  start_date date,
  start_km integer check (start_km >= 0),
  end_km integer check (end_km >= 0),
  sort integer not null default 0
);

create table if not exists public.logbook_trips (
  id uuid primary key default gen_random_uuid(),
  book text not null references public.logbooks (key),
  trip_date date not null,
  driver text not null,
  type text not null check (type in ('Business', 'Private')),
  start_km integer not null check (start_km >= 0),
  end_km integer not null,
  from_place text not null default '',
  to_place text not null default '',
  reason text not null default '',
  removed boolean not null default false,
  -- Every correction, with what the trip said before it.
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  check (end_km > start_km)
);
create index if not exists logbook_trips_book_idx on public.logbook_trips (book, start_km);

create table if not exists public.logbook_readings (
  book text not null references public.logbooks (key),
  week date not null,
  km integer not null check (km >= 0),
  primary key (book, week)
);

-- Only the Hub's server reads or writes these (after checking the link's
-- token), so there are no policies: nobody can reach them from a browser.
alter table public.logbooks enable row level security;
alter table public.logbook_trips enable row level security;
alter table public.logbook_readings enable row level security;
revoke all on public.logbooks, public.logbook_trips, public.logbook_readings from anon, authenticated;
grant select, insert, update, delete on public.logbooks, public.logbook_trips, public.logbook_readings to service_role;

insert into public.logbooks (key, title, driver, sort) values
  ('shelley', 'Shelley''s log book', 'Shelley', 1),
  ('nigel', 'Nigel''s log book', 'Nigel', 2),
  ('porsche', 'Porsche logbook', 'Nigel', 3)
on conflict (key) do nothing;

-- Check: should show the three log books.
select title, driver from public.logbooks order by sort;
