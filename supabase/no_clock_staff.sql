-- Platinum Painters Hub — staff who don't clock in or out. Their shifts are
-- added by an admin (Timesheet Report -> Add shift) from the timesheet they
-- send in, so they count on jobs and go to Xero like everyone else's.
-- Ticked: no clock-in/out reminder emails, never flagged absent.
-- Run once in the Supabase SQL Editor. Safe to re-run.
alter table public.profiles add column if not exists no_clock boolean not null default false;
