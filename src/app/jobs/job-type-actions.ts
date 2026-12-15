"use server";

// How a job is priced (lib/jobs/jobType.ts) and a charge-up job's bills.
// Admin-only, like claims and variations.
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_CHARGE_OUT_RATE, DEFAULT_MARKUP_PCT, SUBCONTRACT_CATEGORY_KEY, type JobType } from "@/lib/jobs/jobType";
import { draftChargeUpInvoice } from "@/lib/xero/chargeUpInvoice";

type Result = { error?: string; notice?: string };

export type JobTypeInput = {
  jobType: JobType;
  // Subcontracted
  subcontractorName: string;
  subcontractAmount: number | null;
  // Our own painters on a subcontracted job: their budget. null = leave as is.
  labourBudget: number | null;
  quotedHours: number | null;
  // Charge-up
  chargeOutRate: number | null;
  markupPct: number | null;
  cap: number | null;
};

const refresh = (jobId: string) => {
  revalidatePath(`/jobs/${jobId}`, "layout");
  revalidatePath("/jobs/live");
  revalidatePath("/jobs/forecast");
  revalidatePath("/jobs");
};

const num = (n: number | null) => (n != null && Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

type Db = Awaited<ReturnType<typeof requireAdmin>>;

// One budget figure per category per job (as on Budget & costs).
async function setBudget(supabase: Db, jobId: string, categoryKey: string, amount: number): Promise<string | null> {
  const { data: category } = await supabase.from("job_categories").select("id").eq("key", categoryKey).maybeSingle<{ id: string }>();
  if (!category) return `No "${categoryKey}" budget category.`;
  const { error: delError } = await supabase.from("job_budget_lines").delete().eq("job_id", jobId).eq("category_id", category.id);
  if (delError) return delError.message;
  if (amount > 0) {
    const { error } = await supabase.from("job_budget_lines").insert({ job_id: jobId, category_id: category.id, budgeted_amount: amount });
    if (error) return error.message;
  }
  return null;
}

export async function setJobTypeAction(jobId: string, input: JobTypeInput): Promise<Result> {
  const supabase = await requireAdmin();

  if (input.jobType === "subcontract") {
    const amount = num(input.subcontractAmount);
    if (!input.subcontractorName.trim()) return { error: "Who is the subcontractor?" };
    if (amount == null || amount <= 0) return { error: "Enter the lump sum agreed with the subcontractor." };
    const { error } = await supabase
      .from("jobs")
      .update({
        job_type: "subcontract",
        subcontractor_name: input.subcontractorName.trim(),
        subcontract_amount: amount,
        ...(input.quotedHours != null ? { quoted_hours: num(input.quotedHours) } : {}),
      })
      .eq("id", jobId);
    if (error) return { error: error.message };
    const budgetError = await setBudget(supabase, jobId, SUBCONTRACT_CATEGORY_KEY, amount);
    if (budgetError) return { error: budgetError };
    if (input.labourBudget != null) {
      const labourError = await setBudget(supabase, jobId, "labour", Math.max(0, num(input.labourBudget) ?? 0));
      if (labourError) return { error: labourError };
    }
  } else if (input.jobType === "charge_up") {
    // A new charge-up starts from the costing's sell rate per hour.
    let rate = num(input.chargeOutRate);
    if (rate == null) {
      const { data: settings } = await createAdminClient().from("costing_settings").select("labour_rate_sell").limit(1).maybeSingle();
      rate = settings?.labour_rate_sell != null ? Number(settings.labour_rate_sell) : DEFAULT_CHARGE_OUT_RATE;
    }
    if (rate <= 0) return { error: "Enter the charge-out rate per hour." };
    const markup = num(input.markupPct) ?? DEFAULT_MARKUP_PCT;
    if (markup < 0) return { error: "The markup can't be negative." };
    const cap = num(input.cap);
    const { error } = await supabase
      .from("jobs")
      .update({ job_type: "charge_up", charge_out_rate: rate, charge_up_markup_pct: markup, charge_up_cap: cap && cap > 0 ? cap : null })
      .eq("id", jobId);
    if (error) return { error: error.message };
  } else {
    // Back to quoted: the subcontract and charge-up figures stay on the job
    // (in case it changes back) but no longer count.
    const { error } = await supabase.from("jobs").update({ job_type: "quoted" }).eq("id", jobId);
    if (error) return { error: error.message };
  }

  refresh(jobId);
  return {};
}

export async function draftChargeUpInvoiceAction(jobId: string): Promise<Result> {
  const supabase = await requireAdmin();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const result = await draftChargeUpInvoice(jobId, user?.id ?? null);
  refresh(jobId);
  return result.ok ? { notice: result.message } : { error: result.message };
}

// Takes a bill off the list, so what it covered counts as not billed again.
// The draft (or invoice) in Xero is left alone - delete it there too.
export async function deleteChargeUpBillingAction(jobId: string, billingId: string): Promise<Result> {
  const supabase = await requireAdmin();
  const { error } = await supabase.from("job_charge_up_billings").delete().eq("id", billingId).eq("job_id", jobId);
  if (error) return { error: error.message };
  refresh(jobId);
  return {};
}
