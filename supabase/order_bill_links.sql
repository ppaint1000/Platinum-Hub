-- Platinum Painters Hub — which order each Xero bill came in on, so Log an
-- order and the job card can show what's been billed against every order.
-- Run once in the Supabase SQL Editor. Safe to re-run.

-- The logged order number (job_order_numbers) a Xero bill matched on.
alter table public.job_actual_costs add column if not exists order_number text;
create index if not exists job_actual_costs_order_number_idx on public.job_actual_costs (order_number);

-- Makes the next Xero bills check read every bill again (not just the ones
-- changed since the last check), so bills already on jobs get their order
-- number filled in. Nothing is duplicated - bills are matched by their Xero id.
update public.xero_connection set bills_synced_at = null where id = 1;
