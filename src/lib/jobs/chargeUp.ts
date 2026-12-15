// Loads the charge-up sheet (lib/jobs/jobType.ts) for every charge-up job
// in a list, in three queries however many jobs there are.
import type { SupabaseClient } from "@supabase/supabase-js";
import { chargeUpSheet, chargeUpTerms, type ChargeUpSheet } from "./jobType";

export type ChargeUpJob = {
  id: string;
  job_type: string | null;
  charge_out_rate: number | null;
  charge_up_markup_pct: number | null;
  charge_up_cap: number | null;
};

export async function loadChargeUpSheets(supabase: SupabaseClient, jobs: ChargeUpJob[]): Promise<Map<string, ChargeUpSheet>> {
  const chargeUps = jobs.filter((j) => j.job_type === "charge_up");
  const sheets = new Map<string, ChargeUpSheet>();
  if (chargeUps.length === 0) return sheets;
  const ids = chargeUps.map((j) => j.id);

  const [{ data: totals }, { data: budget }, { data: billings }] = await Promise.all([
    supabase.from("job_totals").select("job_id, hours_actual").in("job_id", ids),
    supabase.from("job_budget_vs_actual").select("job_id, category_key, actual_amount").in("job_id", ids),
    supabase.from("job_charge_up_billings").select("job_id, hours, materials_cost, total").in("job_id", ids),
  ]);

  for (const j of chargeUps) {
    const hours = Number((totals ?? []).find((t) => t.job_id === j.id)?.hours_actual ?? 0);
    const materialsCost = (budget ?? [])
      .filter((b) => b.job_id === j.id && b.category_key !== "labour")
      .reduce((s, b) => s + Number(b.actual_amount), 0);
    const jobBillings = (billings ?? [])
      .filter((b) => b.job_id === j.id)
      .map((b) => ({ hours: Number(b.hours), materials_cost: Number(b.materials_cost), total: Number(b.total) }));
    sheets.set(j.id, chargeUpSheet(chargeUpTerms(j), hours, materialsCost, jobBillings));
  }
  return sheets;
}
