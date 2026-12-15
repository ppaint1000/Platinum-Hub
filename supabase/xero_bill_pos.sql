-- Resene/Aalto bills waiting for a job: the order number read off the
-- supplier's PDF (src/lib/xero/billPos.ts). po_checked = PDF read once.
alter table public.xero_unmatched_bills add column if not exists po_number text;
alter table public.xero_unmatched_bills add column if not exists po_checked boolean not null default false;
