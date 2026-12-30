// Who hasn't clocked in. Runs whenever an admin opens a page with the top
// bar (see TopBar): from 9am NZ on a working day, anyone active with
// Timesheets ticked (not admins or supervisors - admins record supervisors'
// absences by hand) who hasn't clocked in gets an absences row
// with no type, and the Absences tab lights up until an admin records why.
//
// It also catches up on earlier working days nobody opened the Hub on, back
// to when this started (ABSENCES_START) or two weeks, whichever is later.
// Safe to run on every page load: a person/day already flagged or already
// recorded is left alone.

import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, nzDateKey, nzDayStartUtcIso, nzTodayDateString } from "@/lib/timesheets/formatNZ";
import { DAY_OFF, FROM_SHEET, dayOffFromNote } from "@/lib/timesheets/dayOff";
import { isTime } from "@/lib/timesheets/sheetCompare";
import { offPayrollContractors } from "./contractors";
import { publicHolidayOn } from "./holidays";

const CHECK_HOUR = 9;
const ABSENCES_START = "2026-09-29";
const CATCH_UP_DAYS = 14;

function nzHour(now: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-NZ", { timeZone: "Pacific/Auckland", hour: "numeric", hourCycle: "h23" }).format(now)
  );
}

const isWeekday = (dateKey: string) => {
  const dow = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6;
};

async function flagMissingClockIns() {
  const admin = createAdminClient();
  const today = nzTodayDateString();

  // Working days to check: today once it's 9am, plus any earlier ones.
  const earliest = [ABSENCES_START, addDays(today, -CATCH_UP_DAYS)].sort().at(-1) as string;
  const candidates: string[] = [];
  for (let d = earliest; d <= today; d = addDays(d, 1)) {
    if (d === today && nzHour(new Date()) < CHECK_HOUR) continue;
    if (isWeekday(d) && !publicHolidayOn(d)) candidates.push(d);
  }
  if (candidates.length === 0) return;

  const [{ data: closed }, { data: access }, { data: entries }, { data: existing }] = await Promise.all([
    admin.from("closed_days").select("day").in("day", candidates),
    admin.from("user_app_access").select("user_id").eq("timesheets", true),
    admin.from("timesheet_entries").select("user_id, clock_in_at").gte("clock_in_at", nzDayStartUtcIso(candidates[0])),
    // Includes deleted (dismissed) ones, so a deleted absence is never re-flagged.
    admin.from("absences").select("user_id, absence_date").gte("absence_date", candidates[0]),
  ]);

  const closedDays = new Set((closed ?? []).map((c) => c.day as string));
  const days = candidates.filter((d) => !closedDays.has(d));
  const ids = (access ?? []).map((a) => a.user_id as string);
  if (days.length === 0 || ids.length === 0) return;

  const { data: staff } = await admin
    .from("profiles")
    .select("id")
    .in("id", ids)
    .eq("is_active", true)
    // Supervisors' absences are recorded by hand, so they're never flagged.
    .not("role", "in", "(admin,supervisor)")
    // Don't clock in (shifts added from their timesheet) - not flagged either.
    .eq("no_clock", false)
    .returns<{ id: string }[]>();

  const contractors = await offPayrollContractors(admin, today);
  const present = new Set((entries ?? []).map((e) => `${e.user_id}|${nzDateKey(e.clock_in_at as string)}`));
  const done = new Set((existing ?? []).map((a) => `${a.user_id}|${a.absence_date}`));

  const rows = days.flatMap((day) =>
    (staff ?? [])
      .filter((s) => !contractors.has(s.id) && !present.has(`${s.id}|${day}`) && !done.has(`${s.id}|${day}`))
      .map((s) => ({ user_id: s.id, absence_date: day, flagged_by_check: true }))
  );
  if (rows.length === 0) return;

  // ignoreDuplicates: two admins loading pages at once can't double up.
  await admin.from("absences").upsert(rows, { onConflict: "user_id,absence_date", ignoreDuplicates: true });
}

// Clears what the Hub can work out for itself, so only real unknowns wait for
// the office. Waiting absences only - anything already recorded is left alone:
//  - hours in the Hub that day (clocked in late, or added afterwards): not away
//  - the emailed timesheet has times: they worked; Timesheet Check adds them
//  - the emailed timesheet says sick / annual / unpaid leave: recorded as that
async function settleFromTimesheets() {
  const admin = createAdminClient();
  const { data: waiting } = await admin
    .from("absences")
    .select("id, user_id, absence_date")
    .is("absence_type", null)
    .is("dismissed_at", null)
    .order("absence_date")
    .returns<{ id: string; user_id: string; absence_date: string }[]>();
  if (!waiting?.length) return;
  const from = waiting[0].absence_date;
  const to = waiting[waiting.length - 1].absence_date;
  const ids = [...new Set(waiting.map((w) => w.user_id))];

  const worked = new Set<string>();
  const PAGE = 1000;
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await admin
      .from("timesheet_entries")
      .select("user_id, clock_in_at")
      .in("user_id", ids)
      .gte("clock_in_at", nzDayStartUtcIso(from))
      .lt("clock_in_at", nzDayStartUtcIso(addDays(to, 1)))
      .order("clock_in_at")
      .range(start, start + PAGE - 1);
    if (error) return;
    for (const e of data ?? []) worked.add(`${e.user_id}|${nzDateKey(e.clock_in_at as string)}`);
    if ((data ?? []).length < PAGE) break;
  }

  const { data: sheets } = await admin
    .from("timesheet_sheet_days")
    .select("user_id, day, start_time, finish_time, note")
    .in("user_id", ids)
    .gte("day", from)
    .lte("day", to)
    .returns<{ user_id: string; day: string; start_time: string | null; finish_time: string | null; note: string | null }[]>();
  const leave = new Map<string, ReturnType<typeof dayOffFromNote>>();
  for (const s of sheets ?? []) {
    const key = `${s.user_id}|${s.day}`;
    if (isTime(s.start_time) && isTime(s.finish_time)) worked.add(key);
    else leave.set(key, dayOffFromNote(s.note));
  }

  const now = new Date().toISOString();
  const present = waiting.filter((w) => worked.has(`${w.user_id}|${w.absence_date}`)).map((w) => w.id);
  // The null checks again: never overwrite a reason someone has just saved.
  if (present.length)
    await admin.from("absences").update({ dismissed_at: now }).in("id", present).is("absence_type", null);
  for (const d of DAY_OFF) {
    const matching = waiting
      .filter((w) => !present.includes(w.id) && leave.get(`${w.user_id}|${w.absence_date}`) === d.value)
      .map((w) => w.id);
    if (matching.length)
      await admin
        .from("absences")
        .update({ absence_type: d.type, reason: d.label + FROM_SHEET, recorded_at: now })
        .in("id", matching)
        .is("absence_type", null);
  }
}

// For the top bar: runs the check, then how many absences need a reason.
// Never throws - a failed check just means no highlight this time.
// Once per page load, however many places ask.
export const pendingAbsenceCount = cache(async (): Promise<number> => {
  try {
    await flagMissingClockIns();
    await settleFromTimesheets();
    const { count } = await createAdminClient()
      .from("absences")
      .select("id", { count: "exact", head: true })
      .is("absence_type", null)
      .is("dismissed_at", null);
    return count ?? 0;
  } catch {
    return 0;
  }
});
