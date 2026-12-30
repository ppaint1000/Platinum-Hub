-- Platinum Painters Hub — leave sent to Xero Payroll from the Hub (one row
-- per person per day), so it's never sent twice and can be replaced if the
-- reason changes. Service-role only (no policies), like the other Xero tables.
-- Run once in the Supabase SQL Editor. Safe to re-run.
create table if not exists public.xero_leave_pushes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('sick', 'annual', 'unpaid')),
  xero_leave_id text not null,
  pushed_by uuid references public.profiles(id) on delete set null,
  pushed_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.xero_leave_pushes enable row level security;
