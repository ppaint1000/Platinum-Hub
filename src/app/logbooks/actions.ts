"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { createAdminClient } from "@/lib/supabase/admin";

/** Turns off a log book's old link and makes a new one. The trips stay. */
export async function newLinkAction(form: FormData) {
  await requireAdmin();
  const token = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  const { error } = await createAdminClient().from("logbooks").update({ token }).eq("key", String(form.get("key") ?? ""));
  if (error) throw error;
  revalidatePath("/logbooks");
}
