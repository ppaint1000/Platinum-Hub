import type { SupabaseClient } from "@supabase/supabase-js";

// Everyone whose current pay rate says Contractor.
export async function currentContractors(admin: SupabaseClient, today: string): Promise<Set<string>> {
  const { data, error } = await admin
    .from("staff_hourly_rates")
    .select("user_id, employment_type")
    .lte("effective_from", today)
    .order("effective_from", { ascending: false })
    .returns<{ user_id: string; employment_type: string }[]>();
  if (error) throw new Error(error.message);
  const current = new Map<string, string>();
  for (const r of data ?? []) if (!current.has(r.user_id)) current.set(r.user_id, r.employment_type);
  return new Set([...current].filter(([, type]) => type === "contractor").map(([id]) => id));
}

// Contractors who pick their own days: Type is Contractor on their current pay
// rate (Users -> Pay rate) and they aren't on Xero payroll. Never flagged
// absent. A contractor who is on the payroll is still checked like anyone else.
// On a read error it's empty, so people are checked rather than missed.
export async function offPayrollContractors(admin: SupabaseClient, today: string): Promise<Set<string>> {
  const [{ data: rates }, { data: links, error }] = await Promise.all([
    admin
      .from("staff_hourly_rates")
      .select("user_id, employment_type")
      .lte("effective_from", today)
      .order("effective_from", { ascending: false })
      .returns<{ user_id: string; employment_type: string }[]>(),
    admin.from("xero_employee_links").select("user_id"),
  ]);
  if (error) return new Set();
  const current = new Map<string, string>();
  for (const r of rates ?? []) if (!current.has(r.user_id)) current.set(r.user_id, r.employment_type);
  const onPayroll = new Set((links ?? []).map((l) => l.user_id as string));
  return new Set([...current].filter(([id, type]) => type === "contractor" && !onPayroll.has(id)).map(([id]) => id));
}
