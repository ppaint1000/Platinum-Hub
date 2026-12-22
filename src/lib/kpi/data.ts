// Project Manager KPIs page: today's site visits for every job In progress,
// the last 10 working days' visit record, and this week's KPI checklist.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureClockSitesForInProgressJobs, inProgressJobSitesQuery } from "@/lib/timesheets/ensureClockSites";
import { publicHolidayOn } from "@/lib/absences/holidays";
import { addDays, mondayOf, nzDayOf, nzTodayDateString } from "@/lib/timesheets/formatNZ";

export type SiteVisit = {
  id: string;
  job_id: string;
  visit_date: string;
  progress_notes: string;
  percent_complete: number | null;
  issues: string | null;
  rubbish_removed: boolean;
  gear_accounted: boolean;
  gear_returned: boolean;
  orders_entered: boolean;
  visited_by_name: string | null;
};

export type KpiJob = {
  id: string;
  job_number: string | null;
  name: string;
  client_name: string | null;
  // The timesheet site(s) for this job - what painters clock in to.
  site_names: string[];
  today: SiteVisit | null;
  // Past working days (not today) the job was running, and how many had a visit.
  daysDue: number;
  daysVisited: number;
  missed: string[];
  recent: SiteVisit[];
};

export type WeeklyCheck = { week_start: string; ticks: Record<string, boolean>; notes: string | null; updated_by_name: string | null; updated_at: string | null };

export type KpiData = {
  todayKey: string;
  isWorkingDay: boolean;
  weekStart: string;
  jobs: KpiJob[];
  visitedToday: number;
  daysDue: number;
  daysVisited: number;
  thisWeek: WeeklyCheck;
  lastWeek: WeeklyCheck;
  // Today and the last 10 working days, newest first: which running jobs were visited.
  byDay: { day: string; visited: string[]; missed: string[] }[];
};

const LOOKBACK = 10;

function isWorkingDay(day: string) {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6 && !publicHolidayOn(day);
}

// The last `n` working days before today, newest first.
function pastWorkingDays(today: string, n: number): string[] {
  const out: string[] = [];
  for (let d = addDays(today, -1); out.length < n; d = addDays(d, -1)) if (isWorkingDay(d)) out.push(d);
  return out;
}

type VisitRow = Omit<SiteVisit, "visited_by_name"> & { visited_by: { full_name: string } | { full_name: string }[] | null };

function toVisit(r: VisitRow): SiteVisit {
  const by = Array.isArray(r.visited_by) ? r.visited_by[0] : r.visited_by;
  const { visited_by: _ignored, ...rest } = r;
  void _ignored;
  return { ...rest, visited_by_name: by?.full_name ?? null };
}

function toWeekly(week: string, row: { ticks: Record<string, boolean> | null; notes: string | null; updated_at: string; updated_by: { full_name: string } | { full_name: string }[] | null } | undefined): WeeklyCheck {
  const by = row ? (Array.isArray(row.updated_by) ? row.updated_by[0] : row.updated_by) : null;
  return { week_start: week, ticks: row?.ticks ?? {}, notes: row?.notes ?? null, updated_by_name: by?.full_name ?? null, updated_at: row?.updated_at ?? null };
}

export async function loadKpi(supabase: SupabaseClient): Promise<KpiData> {
  const todayKey = nzTodayDateString();
  const weekStart = mondayOf(todayKey);
  const lastWeekStart = addDays(weekStart, -7);
  const past = pastWorkingDays(todayKey, LOOKBACK);
  const from = past[past.length - 1];

  // Exactly the jobs on the timesheets: active sites whose job is In progress
  // (the same list painters clock in to).
  await ensureClockSitesForInProgressJobs();
  type SiteJob = { id: string; name: string; job_number: string | null; status: string; in_progress_at: string | null; won_at: string | null };
  type SiteRow = { name: string; customers: { name: string } | { name: string }[] | null; jobs: SiteJob | SiteJob[] | null };
  const { data: siteRows, error: siteError } = await inProgressJobSitesQuery<SiteRow>(
    "name, customers:clients(name), jobs!inner(id, name, job_number, status, in_progress_at, won_at)"
  );
  if (siteError) throw new Error(siteError.message);
  const byJob = new Map<string, { job: SiteJob; client: string | null; sites: string[] }>();
  for (const r of siteRows ?? []) {
    const job = Array.isArray(r.jobs) ? r.jobs[0] : r.jobs;
    if (!job) continue;
    const client = (Array.isArray(r.customers) ? r.customers[0]?.name : r.customers?.name) ?? null;
    const entry = byJob.get(job.id) ?? { job, client, sites: [] };
    entry.sites.push(r.name);
    byJob.set(job.id, entry);
  }
  const running = [...byJob.values()];
  const ids = running.map((r) => r.job.id);

  const [{ data: visitRows, error: visitError }, { data: weekRows }] = await Promise.all([
    ids.length
      ? supabase
          .from("site_visits")
          .select("id, job_id, visit_date, progress_notes, percent_complete, issues, rubbish_removed, gear_accounted, gear_returned, orders_entered, visited_by:profiles(full_name)")
          .in("job_id", ids)
          .gte("visit_date", from)
          .order("visit_date", { ascending: false })
          .returns<VisitRow[]>()
      : Promise.resolve({ data: [] as VisitRow[], error: null }),
    supabase
      .from("pm_weekly_checks")
      .select("week_start, ticks, notes, updated_at, updated_by:profiles(full_name)")
      .in("week_start", [weekStart, lastWeekStart]),
  ]);
  if (visitError) throw new Error(visitError.message);

  const visits = (visitRows ?? []).map(toVisit);
  const jobs: KpiJob[] = running
    .map(({ job: j, client, sites }) => {
      const mine = visits.filter((v) => v.job_id === j.id);
      // Visits are due from the day the job went In progress.
      const started = j.in_progress_at ? nzDayOf(j.in_progress_at) : j.won_at ? nzDayOf(j.won_at) : from;
      const due = past.filter((d) => d >= started);
      const visitedDays = new Set(mine.map((v) => v.visit_date));
      return {
        id: j.id,
        job_number: j.job_number,
        name: j.name,
        client_name: client,
        site_names: sites,
        today: mine.find((v) => v.visit_date === todayKey) ?? null,
        daysDue: due.length,
        daysVisited: due.filter((d) => visitedDays.has(d)).length,
        missed: due.filter((d) => !visitedDays.has(d)),
        recent: mine.filter((v) => v.visit_date !== todayKey).slice(0, 5),
      };
    })
    // Not visited yet today first, then by name.
    .sort((a, b) => Number(!!a.today) - Number(!!b.today) || a.name.localeCompare(b.name));

  const jobLabel = (j: KpiJob) => (j.job_number ? `${j.job_number} ${j.name}` : j.name);
  const startedBy = new Map(running.map(({ job }) => [job.id, job.in_progress_at ? nzDayOf(job.in_progress_at) : job.won_at ? nzDayOf(job.won_at) : from]));
  const days = [...(isWorkingDay(todayKey) ? [todayKey] : []), ...past];
  const byDay = days.map((day) => {
    const due = jobs.filter((j) => (startedBy.get(j.id) ?? from) <= day);
    const seen = new Set(visits.filter((v) => v.visit_date === day).map((v) => v.job_id));
    return {
      day,
      visited: due.filter((j) => seen.has(j.id)).map(jobLabel),
      missed: due.filter((j) => !seen.has(j.id)).map(jobLabel),
    };
  });

  type WeekRow = Parameters<typeof toWeekly>[1] & { week_start: string };
  const weeks = (weekRows ?? []) as WeekRow[];

  return {
    todayKey,
    isWorkingDay: isWorkingDay(todayKey),
    weekStart,
    jobs,
    visitedToday: jobs.filter((j) => j.today).length,
    daysDue: jobs.reduce((n, j) => n + j.daysDue, 0),
    daysVisited: jobs.reduce((n, j) => n + j.daysVisited, 0),
    thisWeek: toWeekly(weekStart, weeks.find((w) => w.week_start === weekStart)),
    lastWeek: toWeekly(lastWeekStart, weeks.find((w) => w.week_start === lastWeekStart)),
    byDay,
  };
}
