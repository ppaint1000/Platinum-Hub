-- Platinum Painters Hub — Timesheets → Timesheet Check: the week's emailed
-- timesheets (photo or PDF) beside the Hub's clock-in and clock-out, with a
-- tick per person once their week is right.
-- Run once in the Supabase SQL Editor. Safe to re-run.
--
-- All three tables are service-role only (no policies): the page checks the
-- person is an admin, then reads and writes them on the server.

-- Each timesheet file emailed in. The file itself is in the private
-- timesheet-photos storage bucket at `path`.
create table if not exists public.timesheet_files (
  id uuid primary key default gen_random_uuid(),
  week_ending date not null,
  -- null until the Hub knows whose it is (picked on the page)
  user_id uuid references public.profiles(id) on delete set null,
  -- who emailed it; null when the office forwarded it to itself. The next
  -- file from the same address goes to the same person.
  sender_email text,
  sender_name text,
  -- the email and attachment it came from, so it is never fetched twice
  source_key text not null,
  original_name text not null,
  mime_type text,
  path text not null,
  created_at timestamptz not null default now(),
  unique (week_ending, source_key)
);
create index if not exists timesheet_files_sender_idx on public.timesheet_files (sender_email);
alter table public.timesheet_files enable row level security;

-- What is written on each person's timesheet, a row per day.
create table if not exists public.timesheet_sheet_days (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  start_time text,
  finish_time text,
  lunch_minutes integer not null default 0,
  -- the place of work as written, and the Hub job it means (once known)
  place text,
  site_id uuid references public.sites(id) on delete set null,
  -- e.g. "Annual leave", or what couldn't be read
  note text,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
create index if not exists timesheet_sheet_days_place_idx on public.timesheet_sheet_days (lower(place));
alter table public.timesheet_sheet_days enable row level security;

-- Ticked as correct. hub_hours is the week's total at the time, so a tick
-- stops counting if the hours change afterwards.
create table if not exists public.timesheet_checks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  week_ending date not null,
  hub_hours numeric(8,2) not null,
  checked_by uuid references public.profiles(id) on delete set null,
  checked_at timestamptz not null default now(),
  primary key (user_id, week_ending)
);
alter table public.timesheet_checks enable row level security;
