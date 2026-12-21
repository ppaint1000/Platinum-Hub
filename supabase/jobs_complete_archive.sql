-- Platinum Painters Hub — Complete and Archived go together.
--   * A job that becomes Complete is archived automatically (and its
--     clock-in site closed), however it got there: Mark as complete, the
--     status menu, or the Production board.
--   * Archiving a job that is still Won, Scheduled or In progress marks it
--     Complete as well. Jobs at Invoiced or Paid keep their status, and
--     quotes / lost jobs are never turned into Complete (that would count
--     them as wins in Sales).
-- Unarchiving a job leaves its status alone.
-- Run once in the Supabase SQL Editor. Safe to re-run.

create or replace function public.jobs_complete_archive()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Archived while the work was still live -> it's finished.
  if new.archived_at is not null
     and old.archived_at is null
     and new.status::text in ('won', 'scheduled', 'in_progress') then
    new.status := 'complete';
  end if;

  -- Just became Complete -> archive it.
  if new.status::text = 'complete'
     and old.status is distinct from new.status
     and new.archived_at is null then
    new.archived_at := now();
  end if;

  -- Newly archived -> close its clock-in site.
  if new.archived_at is not null and old.archived_at is null then
    update public.sites set is_active = false where job_id = new.id;
  end if;

  return new;
end;
$$;

-- Named so it runs before jobs_assign_job_number (triggers run in name
-- order), which then stamps completed_at for jobs moved to Complete here.
drop trigger if exists jobs_complete_archive on public.jobs;
create trigger jobs_complete_archive
  before update on public.jobs
  for each row execute function public.jobs_complete_archive();

-- One-off: archive the jobs already sitting at Complete.
update public.jobs set archived_at = now()
where status::text = 'complete' and archived_at is null;

update public.sites s set is_active = false
from public.jobs j
where s.job_id = j.id and j.archived_at is not null and s.is_active;
