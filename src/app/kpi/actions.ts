"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/pageAccess";
import { WEEKLY_KEYS } from "@/lib/kpi/items";
import { mondayOf, nzTodayDateString } from "@/lib/timesheets/formatNZ";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function back(error?: string, anchor = ""): never {
  redirect(error ? `/kpi?error=${encodeURIComponent(error)}${anchor}` : `/kpi?saved=1${anchor}`);
}

// Save this week's (or last week's) KPI checklist ticks and notes.
export async function saveWeeklyCheckAction(formData: FormData) {
  const supabase = await requirePage("production");
  const week = String(formData.get("week_start") ?? "");
  if (!DATE.test(week) || mondayOf(week) !== week) back("That week isn't right - reload the page.");
  if (week > mondayOf(nzTodayDateString())) back("You can't tick off a week that hasn't started.");

  const ticks = Object.fromEntries(WEEKLY_KEYS.map((k) => [k, formData.get(k) === "on"]));
  const notes = String(formData.get("notes") ?? "").trim() || null;
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error } = await supabase
    .from("pm_weekly_checks")
    .upsert({ week_start: week, ticks, notes, updated_by: user?.id ?? null, updated_at: new Date().toISOString() }, { onConflict: "week_start" });
  if (error) back(error.message, "#weekly");

  revalidatePath("/kpi");
  back(undefined, "#weekly");
}

// Record a site visit by hand (e.g. visited without clocking on there).
export async function recordVisitAction(formData: FormData) {
  const supabase = await requirePage("production");
  const jobId = String(formData.get("job_id") ?? "");
  const notes = String(formData.get("notes") ?? "").trim();
  const issues = String(formData.get("issues") ?? "").trim() || null;
  const pctRaw = String(formData.get("percent_complete") ?? "").trim();
  const pct = pctRaw === "" ? null : Math.round(Number(pctRaw));
  const anchor = `#job-${jobId}`;

  if (!jobId) back("Pick a job.");
  if (!notes) back("Add progress notes for the visit.", anchor);
  if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) back("% complete must be between 0 and 100.", anchor);

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const day = nzTodayDateString();
  const { data: existing } = await supabase
    .from("site_visits")
    .select("id")
    .eq("job_id", jobId)
    .eq("visit_date", day)
    .maybeSingle();

  // From this page the form shows today's report in full, so it replaces it.
  const row = {
    job_id: jobId,
    visit_date: day,
    visited_by: user?.id ?? null,
    progress_notes: notes,
    percent_complete: pct,
    issues,
    rubbish_removed: formData.get("rubbish_removed") === "on",
    gear_accounted: formData.get("gear_accounted") === "on",
    gear_returned: formData.get("gear_returned") === "on",
    orders_entered: formData.get("orders_entered") === "on",
    updated_at: new Date().toISOString(),
  };
  const { error } = existing
    ? await supabase.from("site_visits").update(row).eq("id", existing.id)
    : await supabase.from("site_visits").insert(row);
  if (error) back(error.message, anchor);

  revalidatePath("/kpi");
  back(undefined, anchor);
}

// Practice mode (admins only): the forms work but nothing is saved.
export async function practiceSaveAction(formData: FormData) {
  const supabase = await requirePage("production");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle<{ role: string }>();
  if (profile?.role !== "admin") redirect("/kpi");
  const jobId = String(formData.get("job_id") ?? "");
  redirect(`/kpi?practice=1&saved=practice${jobId ? `#job-${jobId}` : "#weekly"}`);
}
