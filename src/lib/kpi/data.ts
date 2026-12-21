// Project Manager KPIs page: today's site visits for every job In progress,
// the last 10 working days' visit record, and this week's KPI checklist.
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadProductionJobs } from "@/lib/jobs/production";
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

  const running = (await loadProductionJobs(supabase)).filter((j) => j.status === "in_progress");
  const ids = running.map((j) => j.id);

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
    .map((j) => {
      const mine = visits.filter((v) => v.job_id === j.id);
      const started = j.scheduled_at ? nzDayOf(j.scheduled_at) : j.won_at ? nzDayOf(j.won_at) : from;
      const due = past.filter((d) => d >= started);
      const visitedDays = new Set(mine.map((v) => v.visit_date));
      return {
        id: j.id,
        job_number: j.job_number,
        name: j.name,
        client_name: j.client_name,
        today: mine.find((v) => v.visit_date === todayKey) ?? null,
        daysDue: due.length,
        daysVisited: due.filter((d) => visitedDays.has(d)).length,
        missed: due.filter((d) => !visitedDays.has(d)),
        recent: mine.filter((v) => v.visit_date !== todayKey).slice(0, 5),
      };
    })
    // Not visited yet today first, then by name.
    .sort((a, b) => Number(!!a.today) - Number(!!b.today) || a.name.localeCompare(b.name));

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
  };
}
