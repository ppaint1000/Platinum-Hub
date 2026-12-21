// Daily site visits (supabase/pm_kpis.sql). A supervisor leaving a job's
// site - switching site or clocking off - is asked for a site visit report:
// progress notes plus the site checklist. It's saved here against the job
// for that NZ day; a second visit the same day adds to the notes.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { nzTodayDateString } from "@/lib/timesheets/formatNZ";

export type VisitReport = {
  notes: string;
  percentComplete?: number | null;
  issues?: string;
  rubbishRemoved: boolean;
  gearAccounted: boolean;
  gearReturned: boolean;
  ordersEntered: boolean;
};

export const VISIT_CHECKS: { key: keyof Omit<VisitReport, "notes" | "percentComplete" | "issues">; label: string }[] = [
  { key: "rubbishRemoved", label: "Rubbish removed from site" },
  { key: "gearAccounted", label: "All gear on site accounted for" },
  { key: "gearReturned", label: "Gear not needed returned to the warehouse" },
  { key: "ordersEntered", label: "Orders for this job entered in the Hub" },
];

// Who has to give a report: supervisors and admins (the ones who switch sites).
export function asksForVisitReport(role: string | null | undefined) {
  return role === "supervisor" || role === "admin";
}

// The job behind a shift's site, if it's a job site (not the office or travel).
export async function jobForEntry(entryId: string, userId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("timesheet_entries")
    .select("user_id, sites(job_id, is_office, is_travel)")
    .eq("id", entryId)
    .maybeSingle<{ user_id: string; sites: { job_id: string | null; is_office: boolean | null; is_travel: boolean | null } | null }>();
  if (!data || data.user_id !== userId) return null;
  const site = Array.isArray(data.sites) ? data.sites[0] : data.sites;
  if (!site || site.is_office || site.is_travel) return null;
  return site.job_id ?? null;
}

export function visitReportError(report: VisitReport | undefined): string | null {
  if (!report || !report.notes?.trim()) return "Add your progress notes for this site visit before you leave the site.";
  if (report.percentComplete != null && (report.percentComplete < 0 || report.percentComplete > 100)) {
    return "% complete must be between 0 and 100.";
  }
  return null;
}

// Saves (or adds to) today's visit for the job. Only called after the
// caller has checked the shift is the user's own.
export async function saveVisitReport(jobId: string, userId: string, report: VisitReport, day = nzTodayDateString()) {
  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("site_visits")
    .select("id, progress_notes, percent_complete, issues, rubbish_removed, gear_accounted, gear_returned, orders_entered")
    .eq("job_id", jobId)
    .eq("visit_date", day)
    .maybeSingle();

  const notes = report.notes.trim();
  const issues = report.issues?.trim() || null;
  const row = {
    job_id: jobId,
    visit_date: day,
    visited_by: userId,
    progress_notes: existing ? `${existing.progress_notes}\n\n${notes}` : notes,
    percent_complete: report.percentComplete ?? existing?.percent_complete ?? null,
    issues: existing?.issues && issues ? `${existing.issues}\n\n${issues}` : (issues ?? existing?.issues ?? null),
    // A tick from any visit that day counts.
    rubbish_removed: report.rubbishRemoved || !!existing?.rubbish_removed,
    gear_accounted: report.gearAccounted || !!existing?.gear_accounted,
    gear_returned: report.gearReturned || !!existing?.gear_returned,
    orders_entered: report.ordersEntered || !!existing?.orders_entered,
    updated_at: new Date().toISOString(),
  };
  const { error } = await admin.from("site_visits").upsert(row, { onConflict: "job_id,visit_date" });
  return error?.message ?? null;
}
