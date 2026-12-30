-- Platinum Painters Hub — the Xero pay item public holidays go on (Timesheets
-- -> Xero payroll). Run once in the Supabase SQL Editor. Safe to re-run.
alter table public.xero_connection add column if not exists holiday_rate_id text;
