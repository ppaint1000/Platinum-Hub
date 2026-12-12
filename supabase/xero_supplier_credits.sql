-- Platinum Hub — Resene credits: Xero turns each emailed Resene credit into
-- a draft bill with a minus total. The Hub (src/lib/xero/credits.ts) turns
-- each one into a proper supplier credit note, deletes the draft and
-- allocates the credit to the bill it reverses. Every draft it looks at is
-- logged here. Run once in the Supabase SQL Editor. Safe to re-run.

create table if not exists public.xero_supplier_credits (
  id uuid primary key default gen_random_uuid(),
  -- One row per Xero draft bill (the idempotency key, with the credit number).
  xero_draft_id text not null unique,
  contact_name text not null default 'Resene Paints',
  credit_number text,                -- Resene's credit number, e.g. 14061234
  original_invoice_number text,      -- the Resene invoice it reverses, if printed on the PDF
  credit_date date,
  amount numeric(12,2),              -- GST inclusive, positive
  tax numeric(12,2),
  tax_type text,
  xero_credit_note_id text,          -- set once created in Xero
  allocated_bill_id text,
  allocated_bill_number text,
  -- dry_run: what would happen (see plan); creating: claimed, about to create;
  -- created; allocated; needs_review; skipped_duplicate; error
  status text not null check (status in ('dry_run', 'creating', 'created', 'allocated', 'needs_review', 'skipped_duplicate', 'error')),
  reason text,
  plan jsonb,                        -- the credit note / delete / allocation it would make (dry run)
  bill_options jsonb,                -- unpaid Resene bills it could be allocated to (review list)
  draft_deleted boolean not null default false,
  pdf_attached boolean not null default false,
  -- Off the review list: the draft went from Xero some other way, or dismissed.
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Never two credit notes for the same Resene credit, even if two runs overlap.
create unique index if not exists xero_supplier_credits_one_per_credit
  on public.xero_supplier_credits (contact_name, credit_number)
  where status in ('creating', 'created', 'allocated');

create index if not exists xero_supplier_credits_updated_idx on public.xero_supplier_credits (updated_at desc);

-- Service role only (the Hub's server code); no policies for signed-in users.
alter table public.xero_supplier_credits enable row level security;

-- off | dry_run | live, set on Jobs -> Xero credits. Null = the
-- RESENE_CREDITS_MODE Vercel setting, or dry_run if that isn't set.
alter table public.xero_connection add column if not exists resene_credits_mode text
  check (resene_credits_mode in ('off', 'dry_run', 'live'));
alter table public.xero_connection add column if not exists resene_credits_checked_at timestamptz;
