-- A job can be marked "no sales person" on purpose (e.g. a maintenance
-- contract renewal), so its quoted/won $ isn't credited to anyone on the
-- Sales page and it isn't flagged as "needs a sales person" either.
alter table public.jobs add column if not exists no_sales_credit boolean not null default false;
