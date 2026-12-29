-- Platinum Painters Hub — orders taken from our own stock
-- Run once in the Supabase SQL Editor. Safe to re-run.
--
-- A normal order is only a request: its cost reaches the job when the
-- supplier's bill arrives. Paint taken from stock never gets a bill, so an
-- order ticked "From stock" puts its line items straight onto the job's
-- costs (paint lines under Paint, anything else under Sundries), and keeps
-- them in step when the order is edited or deleted. Amounts are excl GST.
-- Done in a trigger, like waterblaster fuel, because supervisors can save
-- orders but can't write job costs themselves.

alter table public.orders add column if not exists from_stock boolean not null default false;

alter table public.job_actual_costs
  add column if not exists stock_order_item_id uuid references public.order_items(id) on delete cascade;
alter table public.job_actual_costs
  add column if not exists stock_order_id uuid references public.orders(id) on delete cascade;
create unique index if not exists job_actual_costs_stock_order_item_idx
  on public.job_actual_costs (stock_order_item_id) where stock_order_item_id is not null;
create index if not exists job_actual_costs_stock_order_idx
  on public.job_actual_costs (stock_order_id) where stock_order_id is not null;

create or replace function public.sync_stock_order_item(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_description text;
  v_category uuid;
begin
  select i.order_id, i.is_paint, i.description, i.colour, i.size, i.quantity, i.line_total,
         o.from_stock, o.job_id, o.order_date
    into r
    from public.order_items i
    join public.orders o on o.id = i.order_id
   where i.id = p_item_id;

  if not found or not r.from_stock or r.job_id is null then
    delete from public.job_actual_costs where stock_order_item_id = p_item_id;
    return;
  end if;

  v_description := 'From stock: ' || trim_scale(r.quantity)::text || ' x '
    || concat_ws(', ', r.description, nullif(r.colour, ''), nullif(r.size, ''));
  select id into v_category from public.job_categories
   where key = case when r.is_paint then 'paint' else 'sundries' end;

  update public.job_actual_costs
     set job_id = r.job_id, category_id = v_category, description = v_description,
         amount = r.line_total, incurred_at = r.order_date, stock_order_id = r.order_id
   where stock_order_item_id = p_item_id;

  if not found then
    insert into public.job_actual_costs
      (job_id, category_id, description, amount, source, incurred_at, stock_order_item_id, stock_order_id)
    values
      (r.job_id, v_category, v_description, r.line_total, 'stock', r.order_date, p_item_id, r.order_id);
  end if;
end;
$$;

-- Only the triggers below use it - not callable from the app.
revoke all on function public.sync_stock_order_item(uuid) from public, anon, authenticated;

create or replace function public.stock_order_item_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.sync_stock_order_item(new.id);
  return new;
end;
$$;

create or replace function public.stock_order_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.from_stock or old.from_stock then
    perform public.sync_stock_order_item(i.id) from public.order_items i where i.order_id = new.id;
  end if;
  return new;
end;
$$;

-- Deleting a line or the whole order takes its cost with it (on delete cascade).
drop trigger if exists order_items_stock_cost on public.order_items;
create trigger order_items_stock_cost
  after insert or update on public.order_items
  for each row execute function public.stock_order_item_changed();

drop trigger if exists orders_stock_cost on public.orders;
create trigger orders_stock_cost
  after update on public.orders
  for each row execute function public.stock_order_changed();
