"use server";

// Xero bills page. Admins only.
import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/supabase/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import { linkUnmatchedBill, setSupplierSetting } from "@/lib/xero/bills";

async function admin() {
  const p = await getCurrentProfile();
  if (p.role !== "admin") throw new Error("Admins only.");
}

const refresh = () => revalidatePath("/jobs", "layout");

// Pick the job (null = overheads, not a job). With `rememberOrder`, the
// bill's reference is saved as one of the job's order numbers so the
// supplier's next bill with it matches by itself.
export async function linkBillAction(xeroBillId: string, jobId: string | null, rememberOrder: string | null) {
  await admin();
  await linkUnmatchedBill(xeroBillId, jobId);
  if (jobId && rememberOrder?.trim()) {
    const db = createAdminClient();
    const n = rememberOrder.trim();
    await db.from("job_order_numbers").upsert({ order_number: n, job_id: jobId }, { onConflict: "order_number", ignoreDuplicates: true });
    // Show the bill under that order (unless the number was already another job's).
    const { data: order } = await db.from("job_order_numbers").select("job_id").eq("order_number", n).maybeSingle();
    if (order?.job_id === jobId) await db.from("job_actual_costs").update({ order_number: n }).eq("xero_bill_id", xeroBillId);
  }
  refresh();
  return {};
}

// Bought for stock: on no job (paint used from stock goes on a job by hand).
export async function markBillStockAction(xeroBillId: string) {
  await admin();
  await linkUnmatchedBill(xeroBillId, null, true);
  refresh();
  return {};
}

// Back onto "Bills that need a job" (a stock or overheads bill marked by mistake).
export async function unmarkBillAction(xeroBillId: string) {
  await admin();
  await createAdminClient()
    .from("xero_unmatched_bills")
    .update({ overhead: false, stock: false, updated_at: new Date().toISOString() })
    .eq("xero_bill_id", xeroBillId)
    .is("job_id", null);
  refresh();
  return {};
}

export async function setSupplierAction(contactName: string, categoryId: string | null, excluded: boolean) {
  await admin();
  await setSupplierSetting(contactName, categoryId || null, excluded);
  refresh();
  return {};
}
