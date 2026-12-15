// A job's Invoicing: the contract value (quote plus approved variations),
// what's been claimed from the customer and what's left to claim.
import { requireAppAccess } from "@/lib/auth/requireAppAccess";
import { SummaryStat } from "@/components/ui";
import { ClaimsManager } from "@/components/jobs/ClaimsManager";
import { CheckXeroButton } from "@/components/jobs/CheckXeroButton";
import { fetchClaims, fetchVariations, money, variationTotals } from "@/lib/jobs/jobFinance";
import { contractValueFor } from "@/lib/jobs/jobType";
import { loadChargeUpSheets, type ChargeUpJob } from "@/lib/jobs/chargeUp";
import { createAdminClient } from "@/lib/supabase/admin";

type JobRow = ChargeUpJob & { quoted_sell_total: number | null; job_number: string | null };

export default async function JobInvoicingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await requireAppAccess("jobs");

  const [{ data: job }, variations, claims] = await Promise.all([
    supabase
      .from("jobs")
      .select("id, quoted_sell_total, job_number, job_type, charge_out_rate, charge_up_markup_pct, charge_up_cap")
      .eq("id", id)
      .single<JobRow>(),
    fetchVariations(supabase, [id]),
    fetchClaims(supabase, [id]),
  ]);

  const claimed = claims.reduce((s, c) => s + c.amount, 0);
  // Charge-up: earned so far (bills are admin-only by RLS - service role).
  const isChargeUp = job?.job_type === "charge_up";
  const chargeUp = job && isChargeUp ? (await loadChargeUpSheets(createAdminClient(), [job])).get(job.id) ?? null : null;
  const contractValue = contractValueFor(job?.job_type, Number(job?.quoted_sell_total ?? 0) + variationTotals(variations).approvedAmount, chargeUp, claimed);
  const pct = contractValue > 0 ? Math.round((claimed / contractValue) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-y-4 border-b border-line pb-6">
        <SummaryStat label={isChargeUp ? "Earned to date" : "Contract value"} value={money(contractValue)} />
        <SummaryStat label={`Claimed (${pct}%)`} value={money(claimed)} />
        <SummaryStat label={isChargeUp ? "Not invoiced yet" : "Left to claim"} value={money(contractValue - claimed)} />
      </div>
      {isChargeUp && (
        <p className="text-sm text-ink-soft">
          Charge-up job: make the next invoice from the hours and costs since the last one with <b>Draft Xero invoice</b> under Pricing on the Overview.
        </p>
      )}
      <div className="h-3 overflow-hidden rounded-full bg-[#ECEAE3]">
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.min(100, pct)}%`, background: claimed > contractValue ? "#B91C1C" : "#15803D" }}
        />
      </div>
      <div className="rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-sm">
        <p className="text-ink">
          <b>Invoicing in Xero?</b> Put <b className="font-mono">{job?.job_number ?? "the job number"}</b> in the invoice&apos;s <b>Reference</b> and it appears
          here once approved in Xero - checked every morning, or now:
        </p>
        <div className="mt-2">
          <CheckXeroButton />
        </div>
      </div>
      <ClaimsManager jobId={id} claims={claims} contractValue={contractValue} />
      <p className="text-xs text-ink-soft">
        Claims from Xero are marked Xero and change when the invoice changes in Xero. Anything not invoiced through Xero can be added here by hand (excl GST).
        Claims drive Claimed to date and Left to claim on Live jobs, and the Forecast.
      </p>
    </div>
  );
}
