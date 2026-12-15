"use server";

// Xero credits page (Resene credits -> supplier credit notes). Admins only.
import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/supabase/profile";
import { allocateCreditByHand, dismissCredit, setCreditsMode, syncReseneCredits, type CreditsMode, type CreditsResult } from "@/lib/xero/credits";
import { applyCreditsToJobs, setCreditJob } from "@/lib/xero/creditCosts";

async function admin() {
  const p = await getCurrentProfile();
  if (p.role !== "admin") throw new Error("Admins only.");
}

const refresh = () => revalidatePath("/jobs/xero-credits");

export async function checkCreditsNowAction(): Promise<CreditsResult & { onJobs?: number }> {
  await admin();
  const r = await syncReseneCredits();
  const jobs = await applyCreditsToJobs();
  refresh();
  return { ...r, onJobs: jobs.added };
}

export async function setCreditsModeAction(mode: CreditsMode) {
  await admin();
  await setCreditsMode(mode);
  refresh();
  return {};
}

export async function allocateCreditAction(rowId: string, billId: string) {
  await admin();
  if (!billId) return { error: "Choose the bill." };
  const r = await allocateCreditByHand(rowId, billId);
  // Allocated to a bill that's on a job: the credit follows it there.
  if (!r.error) await applyCreditsToJobs();
  refresh();
  return r;
}

export async function dismissCreditAction(rowId: string) {
  await admin();
  await dismissCredit(rowId);
  refresh();
  return {};
}

// jobId null = not a job cost (overheads).
export async function setCreditJobAction(rowId: string, jobId: string | null) {
  await admin();
  const r = await setCreditJob(rowId, jobId);
  refresh();
  return r;
}
