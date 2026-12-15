-- Resene credits come off job actual costs (step 2 of the Resene credits
-- brief). Each credit note the Hub makes is added to the job as a minus
-- cost (excl. GST, source 'xero_credit', keyed by the credit note id in
-- job_actual_costs.xero_bill_id) - on the same job as the bill it reverses,
-- else the job/order number on the credit, else picked by hand on
-- Jobs -> Xero credits. See src/lib/xero/creditCosts.ts.
alter table public.xero_supplier_credits add column if not exists match_text text;
alter table public.xero_supplier_credits add column if not exists job_id uuid references public.jobs(id) on delete set null;
alter table public.xero_supplier_credits add column if not exists job_cost_added boolean not null default false;
alter table public.xero_supplier_credits add column if not exists job_overhead boolean not null default false;
