// How a job is priced (supabase/job_types.sql):
// - quoted: a fixed price - quote plus approved variations (the default);
// - charge_up: time and materials - approved hours x the job's charge-out
//   rate, plus every non-labour cost x (1 + markup). What it has earned so
//   far is its contract value; what hasn't been billed yet is left to claim;
// - subcontract: a fixed price to the client, with a subcontractor doing
//   (some of) the labour for an agreed lump sum. The lump sum is the job's
//   Subcontractors budget; our own painters' hours still count in Labour.

export type JobType = "quoted" | "charge_up" | "subcontract";

export const JOB_TYPES: { value: JobType; label: string; hint: string }[] = [
  { value: "quoted", label: "Quoted", hint: "Fixed price - quote plus approved variations" },
  { value: "charge_up", label: "Charge-up", hint: "Time and materials - billed on hours and costs" },
  { value: "subcontract", label: "Subcontracted", hint: "Labour let to a subcontractor for a lump sum" },
];

export const jobTypeLabel = (t: string | null | undefined) => JOB_TYPES.find((x) => x.value === t)?.label ?? "Quoted";

// The category the subcontract lump sum is budgeted under.
export const SUBCONTRACT_CATEGORY_KEY = "subbies";

// Used when a job is first made a charge-up and nothing is set on it yet.
export const DEFAULT_CHARGE_OUT_RATE = 65;
export const DEFAULT_MARKUP_PCT = 15;

export type ChargeUpTerms = { rate: number; markupPct: number; cap: number | null };

export type ChargeUpSheet = {
  hours: number;
  rate: number;
  labour: number;
  materialsCost: number;
  markupPct: number;
  materials: number;
  earned: number;
  // What earlier bills already covered.
  billedHours: number;
  billedMaterialsCost: number;
  billedTotal: number;
  // Not billed yet: hours and costs since the last bill.
  unbilledHours: number;
  unbilledMaterialsCost: number;
  unbilledLabour: number;
  unbilledMaterials: number;
  unbilled: number;
  cap: number | null;
};

export type ChargeUpBilling = { hours: number; materials_cost: number; total: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

// hours: approved hours on the job; materialsCost: every actual cost that
// isn't Labour (paint, sundries, access, subcontractors, other).
export function chargeUpSheet(
  terms: ChargeUpTerms,
  hours: number,
  materialsCost: number,
  billings: ChargeUpBilling[]
): ChargeUpSheet {
  const rate = terms.rate;
  const markupPct = terms.markupPct;
  const labour = round2(hours * rate);
  const materials = round2(materialsCost * (1 + markupPct / 100));
  const billedHours = billings.reduce((s, b) => s + Number(b.hours), 0);
  const billedMaterialsCost = billings.reduce((s, b) => s + Number(b.materials_cost), 0);
  const billedTotal = billings.reduce((s, b) => s + Number(b.total), 0);
  const unbilledHours = Math.max(0, round2(hours - billedHours));
  const unbilledMaterialsCost = Math.max(0, round2(materialsCost - billedMaterialsCost));
  const unbilledLabour = round2(unbilledHours * rate);
  const unbilledMaterials = round2(unbilledMaterialsCost * (1 + markupPct / 100));
  return {
    hours,
    rate,
    labour,
    materialsCost,
    markupPct,
    materials,
    earned: round2(labour + materials),
    billedHours,
    billedMaterialsCost,
    billedTotal,
    unbilledHours,
    unbilledMaterialsCost,
    unbilledLabour,
    unbilledMaterials,
    unbilled: round2(unbilledLabour + unbilledMaterials),
    cap: terms.cap,
  };
}

export function chargeUpTerms(job: { charge_out_rate: number | null; charge_up_markup_pct: number | null; charge_up_cap: number | null }): ChargeUpTerms {
  return {
    rate: job.charge_out_rate != null ? Number(job.charge_out_rate) : DEFAULT_CHARGE_OUT_RATE,
    markupPct: job.charge_up_markup_pct != null ? Number(job.charge_up_markup_pct) : DEFAULT_MARKUP_PCT,
    cap: job.charge_up_cap != null && Number(job.charge_up_cap) > 0 ? Number(job.charge_up_cap) : null,
  };
}

// The job's contract value: a charge-up job's is what it has earned so far
// (or what's been claimed, if more); otherwise quote + approved variations.
export function contractValueFor(
  jobType: string | null | undefined,
  quotePlusVariations: number,
  chargeUp: { earned: number } | null,
  claimed: number
): number {
  if (jobType === "charge_up") return Math.max(chargeUp?.earned ?? 0, claimed);
  return quotePlusVariations;
}
