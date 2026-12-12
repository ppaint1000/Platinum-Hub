"use server";

// Xero credits page (Resene credits -> supplier credit notes). Admins only.
import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/supabase/profile";
import { allocateCreditByHand, dismissCredit, setCreditsMode, syncReseneCredits, type CreditsMode, type CreditsResult } from "@/lib/xero/credits";

async function admin() {
  const p = await getCurrentProfile();
  if (p.role !== "admin") throw new Error("Admins only.");
}

const refresh = () => revalidatePath("/jobs/xero-credits");

export async function checkCreditsNowAction(): Promise<CreditsResult> {
  await admin();
  const r = await syncReseneCredits();
  refresh();
  return r;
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
  refresh();
  return r;
}

export async function dismissCreditAction(rowId: string) {
  await admin();
  await dismissCredit(rowId);
  refresh();
  return {};
}
