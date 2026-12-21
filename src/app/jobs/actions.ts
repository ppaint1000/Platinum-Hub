"use server";

import { revalidatePath } from "next/cache";
import { requireAppAccess } from "@/lib/auth/requireAppAccess";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { deleteSite } from "@/lib/timesheets/actions/sites";
import { createAdminClient } from "@/lib/supabase/admin";
import { salesCreditFields } from "@/lib/jobs/salesCredit";
import { notifyJobCompletedAction } from "./notify-actions";

// Lets someone add a job straight into the pipeline without it coming
// through a Measures quote — e.g. a job assessed on-site and priced by
// hand. Starts life as "quoted" (skipping "draft") since by the time
// someone's filling this in, they've already assessed it and are ready to
// treat it as a live quote; source_quote_id stays null, which is fine —
// job_number is only ever assigned when a job is marked won, regardless of
// where it came from.
export async function createJobAction(input: {
  name: string;
  description: string;
  clientId: string;
  quotedSellTotal: number | null;
  quotedHours: number | null;
  leadByUserId: string;
  leadSource: string | null;
}) {
  const supabase = await requireAppAccess("jobs");
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!input.name.trim()) return { error: "Job name is required." };
  if (!input.description.trim()) return { error: "Description is required." };
  if (!input.clientId) return { error: "Choose a client." };
  // Quoted $ on the Sales page is credited by lead_by_user_id, so a quoted
  // job needs a sales person on it to show up there at all - or "no sales
  // person" chosen on purpose (NO_SALES_PERSON), so it counts for no one.
  if (!input.leadByUserId) return { error: "Choose which sales person quoted this job." };

  const { data, error } = await supabase
    .from("jobs")
    .insert({
      name: input.name.trim(),
      description: input.description.trim(),
      client_id: input.clientId,
      status: "quoted",
      quoted_sell_total: input.quotedSellTotal,
      quoted_hours: input.quotedHours,
      ...salesCreditFields(input.leadByUserId),
      lead_source: input.leadSource || null,
      created_by: user?.id ?? null,
    })
    .select("id")
    .single();

  if (error) return { error: error.message };

  revalidatePath("/jobs");
  return { jobId: data.id as string };
}

export async function updateJobCoreDetailsAction(
  jobId: string,
  input: {
    name: string;
    description: string;
    clientId: string | null;
    quotedSellTotal: number | null;
    quotedHours: number | null;
    leadByUserId: string | null;
    leadSource: string | null;
  }
) {
  const supabase = await requireAppAccess("jobs");

  if (!input.name.trim()) return { error: "Job name is required." };

  const { error } = await supabase
    .from("jobs")
    .update({
      name: input.name.trim(),
      description: input.description.trim() || null,
      client_id: input.clientId,
      quoted_sell_total: input.quotedSellTotal,
      quoted_hours: input.quotedHours,
      ...salesCreditFields(input.leadByUserId),
      lead_source: input.leadSource || null,
    })
    .eq("id", jobId);

  if (error) return { error: error.message };

  // Keep the job's clock-in site in step with the job's name and client.
  await createAdminClient()
    .from("sites")
    .update({ name: input.name.trim(), ...(input.clientId ? { client_id: input.clientId } : {}) })
    .eq("job_id", jobId);

  revalidatePath(`/jobs/${jobId}`, "layout");
  revalidatePath("/jobs");
  revalidatePath("/sales");
  revalidatePath("/timesheets/admin/sites");
  return {};
}

// Quick-assign from the "needs a sales person" banner on a job brought
// across into the Hub - just the one field, so it doesn't have to
// round-trip every other core detail through updateJobCoreDetailsAction.
export async function assignSalesPersonAction(jobId: string, leadByUserId: string) {
  const supabase = await requireAppAccess("jobs");

  if (!leadByUserId) return { error: "Choose a sales person." };

  const { error } = await supabase.from("jobs").update(salesCreditFields(leadByUserId)).eq("id", jobId);

  if (error) return { error: error.message };

  revalidatePath(`/jobs/${jobId}`, "layout");
  revalidatePath("/jobs");
  revalidatePath("/sales");
  return {};
}

function slugify(label: string) {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export async function addJobCategoryAction(jobId: string, label: string) {
  const supabase = await requireAppAccess("jobs");

  const trimmed = label.trim();
  if (!trimmed) return { error: "Category name is required." };

  const key = slugify(trimmed);
  if (!key) return { error: "Category name must include letters or numbers." };

  const { data: existing } = await supabase
    .from("job_categories")
    .select("id")
    .eq("key", key)
    .maybeSingle();
  if (existing) return { error: "A category with that name already exists." };

  const { data: maxRow } = await supabase
    .from("job_categories")
    .select("sort_order")
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextSortOrder = (maxRow?.sort_order ?? -1) + 1;

  const { error } = await supabase
    .from("job_categories")
    .insert({ key, label: trimmed, sort_order: nextSortOrder });

  if (error) return { error: error.message };

  revalidatePath(`/jobs/${jobId}`, "layout");
  return {};
}

export async function renameJobCategoryAction(jobId: string, categoryId: string, label: string) {
  const supabase = await requireAppAccess("jobs");

  const trimmed = label.trim();
  if (!trimmed) return { error: "Category name is required." };

  const { error } = await supabase
    .from("job_categories")
    .update({ label: trimmed })
    .eq("id", categoryId);

  if (error) return { error: error.message };

  revalidatePath(`/jobs/${jobId}`, "layout");
  return {};
}

// Removes a job entered by mistake (e.g. a double-up), at any status. Its
// budget and cost lines go with it (cascade), and orders / client contacts
// just lose their link. Its timesheet sites go too, as long as nobody has
// clocked into them - the site made automatically when the job was won is
// usually still empty. Supplier invoices, and a site with clock-ins, block
// the delete with a pointer to sort them out first rather than silently
// dropping that history.
export async function deleteJobAction(jobId: string) {
  const supabase = await requireAdmin();

  const [{ data: invoices, error: invoiceError }, { data: splitLines, error: splitError }, { data: jobSites, error: siteError }] =
    await Promise.all([
      supabase
        .from("supplier_invoices")
        .select("invoice_number")
        .eq("job_id", jobId)
        .returns<{ invoice_number: string | null }[]>(),
      // A split invoice has no job_id of its own - some of its individual
      // lines can still point at this job even though the invoice row
      // wouldn't show up in the query above.
      supabase
        .from("supplier_invoice_lines")
        .select("invoice:supplier_invoices(invoice_number)")
        .eq("job_id", jobId)
        .returns<{ invoice: { invoice_number: string | null } | null }[]>(),
      supabase.from("sites").select("id, name").eq("job_id", jobId).returns<{ id: string; name: string }[]>(),
    ]);
  if (invoiceError) return { error: invoiceError.message };
  if (splitError) return { error: splitError.message };
  if (siteError) return { error: siteError.message };

  const numbers = new Set([
    ...(invoices ?? []).map((i) => i.invoice_number ?? "no number"),
    ...(splitLines ?? []).map((l) => l.invoice?.invoice_number ?? "no number"),
  ]);
  if (numbers.size > 0) {
    const invoiceCount = numbers.size;
    return {
      error: `${invoiceCount} supplier invoice${invoiceCount === 1 ? " is" : "s are"} assigned to this job (${[...numbers].join(", ")}) — move, unlink or re-split ${invoiceCount === 1 ? "it" : "them"} on the Supplier invoices page first.`,
    };
  }
  const siteIds = (jobSites ?? []).map((site) => site.id);
  if (siteIds.length > 0) {
    const { data: entries, error: entryError } = await supabase
      .from("timesheet_entries")
      .select("site_id")
      .in("site_id", siteIds)
      .returns<{ site_id: string }[]>();
    if (entryError) return { error: entryError.message };
    const usedIds = new Set((entries ?? []).map((e) => e.site_id));
    if (usedIds.size > 0) {
      const usedNames = (jobSites ?? []).filter((site) => usedIds.has(site.id)).map((site) => site.name);
      return {
        error: `Painters have clocked hours against this job's timesheet site (${usedNames.join(", ")}) — move those hours to the right job, or unlink the site on its page, first.`,
      };
    }
    for (const siteId of siteIds) {
      const result = await deleteSite(siteId);
      if (result.error) return { error: `Couldn't remove this job's timesheet site: ${result.error}` };
    }
  }

  // .select() so a delete that matched nothing (e.g. blocked by RLS) is
  // reported instead of looking like success.
  const { data: deleted, error } = await supabase
    .from("jobs")
    .delete()
    .eq("id", jobId)
    .select("id");

  if (error) return { error: error.message };
  if (!deleted || deleted.length === 0) return { error: "Job could not be deleted." };

  revalidatePath("/jobs");
  revalidatePath("/sales");
  return {};
}

// The Lead sources page: set where one or more jobs' enquiries came from
// ("" clears it). Admin-only, like the job's own Edit details.
export async function setLeadSourceAction(jobIds: string[], leadSource: string) {
  const supabase = await requireAdmin();
  if (jobIds.length === 0) return { error: "No jobs chosen." };
  const { error } = await supabase
    .from("jobs")
    .update({ lead_source: leadSource.trim() || null })
    .in("id", jobIds);
  if (error) return { error: error.message };
  revalidatePath("/jobs/lead-sources");
  revalidatePath("/reports/marketing");
  return {};
}

// Archive a job (or bring it back). Archived jobs drop off the Jobs list,
// the Production board, the dashboard and the daily alerts, and their
// clock-in sites are closed. Hours, costs and claims are kept. Admin-only.
// The jobs_complete_archive trigger (supabase/jobs_complete_archive.sql)
// marks a Won / Scheduled / In progress job Complete when it's archived,
// and archives any job that becomes Complete.
export async function setJobArchivedAction(jobId: string, archived: boolean) {
  const supabase = await requireAdmin();
  const { data: before } = await supabase.from("jobs").select("status").eq("id", jobId).single<{ status: string }>();
  const { data: updated, error } = await supabase
    .from("jobs")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", jobId)
    .select("id, status");
  if (error) return { error: error.message };
  if (!updated?.length) return { error: "Job could not be updated." };
  // Archiving moved it to Complete - send the same "Ready to invoice"
  // notice and client reminders as Mark as complete does.
  if (archived && before?.status !== "complete" && updated[0].status === "complete") {
    await notifyJobCompletedAction(jobId);
  }
  if (archived) {
    const { error: siteError } = await createAdminClient().from("sites").update({ is_active: false }).eq("job_id", jobId);
    if (siteError) return { error: `Archived, but its clock-in site couldn't be closed: ${siteError.message}` };
  }
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/production");
  revalidatePath("/timesheets/admin/sites");
  return {};
}
