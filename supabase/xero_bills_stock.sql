-- Xero bills bought for stock (Jobs -> Xero bills -> "Stock"): not on any
-- job, like overheads, but listed as stock so they're easy to find. Paint
-- used from stock goes on a job by hand (Budget & costs, Paint).
alter table public.xero_unmatched_bills add column if not exists stock boolean not null default false;
