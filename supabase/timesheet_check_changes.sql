-- Platinum Painters Hub — Timesheet Check: every change made there to
-- someone's hours, with the office's comment. Removed shifts are kept whole
-- in `before`, so they can be put back.
-- Run once in the Supabase SQL Editor. Safe to re-run.
--
-- Office-only (staff can see shift notes, so comments aren't put there): no
-- policies, the server reads and writes it after checking for an admin.
create table if not exists public.timesheet_check_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('added', 'changed', 'removed', 'restored', 'comment')),
  -- the shifts that day before the change
  before jsonb not null default '[]'::jsonb,
  -- e.g. "07:22-08:16, 0 min → removed"
  summary text not null,
  comment text,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists timesheet_check_changes_day_idx on public.timesheet_check_changes (day, user_id);
alter table public.timesheet_check_changes enable row level security;
