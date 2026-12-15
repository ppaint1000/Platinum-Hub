// Xero credits - Resene credits that Xero made into minus draft bills,
// turned into proper supplier credit notes and allocated (see
// src/lib/xero/credits.ts). Shows what it would do (dry run), what still
// needs a person, and what it's done. Admins only.
import Link from "next/link";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { Panel } from "@/components/ui";
import { money } from "@/lib/jobs/jobFinance";
import { getCreditsMode, type BillOption, type CreditPlan } from "@/lib/xero/credits";
import { creditJobs, type CreditRow } from "@/lib/xero/creditCosts";
import { CreditJobPicker, ModeAndCheck, ReviewActions } from "./controls";

type Row = {
  id: string;
  xero_draft_id: string;
  credit_number: string | null;
  original_invoice_number: string | null;
  credit_date: string | null;
  amount: number | null;
  tax: number | null;
  xero_credit_note_id: string | null;
  allocated_bill_id: string | null;
  allocated_bill_number: string | null;
  status: string;
  reason: string | null;
  plan: (CreditPlan & { duplicateOf?: string }) | null;
  bill_options: BillOption[] | null;
  draft_deleted: boolean;
  pdf_attached: boolean;
  resolved_at: string | null;
  updated_at: string;
  contact_name: string | null;
  match_text: string | null;
  job_id: string | null;
  job_cost_added: boolean | null;
  job_overhead: boolean | null;
};

const draftUrl = (id: string) => `https://go.xero.com/AccountsPayable/Edit.aspx?InvoiceID=${id}`;
const billUrl = (id: string) => `https://go.xero.com/AccountsPayable/View.aspx?InvoiceID=${id}`;
const creditUrl = (id: string) => `https://go.xero.com/AccountsPayable/ViewCreditNote.aspx?creditNoteID=${id}`;
const nzDate = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-NZ") : "—");
const amt = (n: number | null) => money(Number(n ?? 0), true);

const STATUS: Record<string, string> = {
  dry_run: "Would create",
  creating: "Being made",
  created: "Made, not allocated",
  allocated: "Allocated",
  needs_review: "Needs review",
  skipped_duplicate: "Already in Xero",
  error: "Failed",
};

function XeroLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="font-semibold text-accent hover:underline">
      {children}
    </a>
  );
}

export default async function XeroCreditsPage() {
  await requireAdmin();
  const db = createAdminClient();
  const mode = await getCreditsMode();
  const [{ data: rows }, { data: conn }, { data: jobs }] = await Promise.all([
    db.from("xero_supplier_credits").select("*").order("credit_date", { ascending: false }).limit(300).returns<Row[]>(),
    db.from("xero_connection").select("resene_credits_checked_at").eq("id", 1).maybeSingle(),
    db
      .from("jobs")
      .select("id, job_number, name, client:clients(name)")
      .in("status", ["won", "scheduled", "in_progress", "complete", "invoiced", "paid"])
      .order("job_number", { ascending: false })
      .returns<{ id: string; job_number: string | null; name: string; client: { name: string } | null }[]>(),
  ]);
  const jobOptions = (jobs ?? []).map((j) => ({ id: j.id, label: `${j.job_number ?? ""} ${j.name}${j.client?.name ? ` (${j.client.name})` : ""}`.trim() }));
  const all = rows ?? [];
  const wouldDo = all.filter((r) => r.status === "dry_run" && !r.resolved_at);
  const review = all.filter(
    (r) => !r.resolved_at && (["needs_review", "skipped_duplicate", "error", "created", "creating"].includes(r.status) || (r.xero_credit_note_id && !r.draft_deleted))
  );
  const done = all.filter((r) => r.status === "allocated" || (r.status === "created" && r.resolved_at)).slice(0, 40);
  const checkedAt = conn?.resene_credits_checked_at as string | null | undefined;
  // Job costs: credit notes made (any age, newest first), and dry-run rows.
  const onJobs = all.filter((r) => r.xero_credit_note_id && ["created", "allocated"].includes(r.status)).slice(0, 60);
  const jobOf = await creditJobs([...wouldDo, ...onJobs].map(asCreditRow));
  const exGst = (r: Row) => money(Number(r.amount ?? 0) - Number(r.tax ?? 0), true);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 p-4 sm:p-8">
      <div>
        <Link href="/jobs/xero-bills" className="text-sm font-medium text-ink-soft hover:text-ink">
          ← Xero bills
        </Link>
        <h1 className="mt-2 text-3xl font-bold text-ink">Xero credits</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">
          Resene&apos;s emailed credits land in Xero as draft bills with a minus total. Each morning the Hub makes each one a single supplier credit note (GST
          included, 411 Purchases – Paint, Resene&apos;s PDF attached), deletes the draft, and allocates the credit to the bill it reverses, and takes it off that job&apos;s actual costs. Only Resene Paints,
          only minus drafts.
        </p>
        <p className="mt-2 text-sm">
          {mode === "dry_run" && <span className="font-semibold text-amber-700">Dry run: nothing is changed in Xero - check the list below, then switch to Live.</span>}
          {mode === "live" && <span className="font-semibold text-emerald-700">Live: credit notes are made in Xero.</span>}
          {mode === "off" && <span className="font-semibold text-ink-soft">Off: Resene credits are left for doing by hand.</span>}
          {checkedAt && <span className="text-ink-faint"> Last checked {new Date(checkedAt).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland" })}.</span>}
        </p>
        <div className="mt-3">
          <ModeAndCheck mode={mode} />
        </div>
      </div>

      {mode !== "live" && (
        <section>
          <h2 className="mb-2 text-lg font-semibold text-ink">What it would do ({wouldDo.length})</h2>
          {wouldDo.length === 0 ? (
            <Panel className="p-5 text-sm text-ink-soft">No Resene minus drafts waiting{mode === "dry_run" ? " (or press Check now)" : ""}.</Panel>
          ) : (
            <Panel className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                    <th className="px-3 py-2 font-semibold">Draft bill</th>
                    <th className="px-3 py-2 font-semibold">Credit note it would make</th>
                    <th className="px-3 py-2 text-right font-semibold">Incl GST</th>
                    <th className="px-3 py-2 font-semibold">Then</th>
                  </tr>
                </thead>
                <tbody>
                  {wouldDo.map((r) => (
                    <tr key={r.id} className="border-b border-line/60 align-top">
                      <td className="px-3 py-2">
                        <XeroLink href={draftUrl(r.xero_draft_id)}>Open draft</XeroLink>
                        <span className="block text-xs text-ink-soft">{nzDate(r.credit_date)}</span>
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-mono">{r.plan?.creditNote.number}</span>
                        <span className="block text-xs text-ink-soft">
                          {r.plan?.creditNote.description} · account {r.plan?.creditNote.account} · {r.plan?.creditNote.taxType} · GST {amt(r.plan?.creditNote.tax ?? 0)}
                        </span>
                        <span className="block text-xs text-ink-soft">{r.plan?.pdf ? `Attach ${r.plan.pdf}` : "No PDF to attach"}</span>
                        {r.reason && <span className="block text-xs text-amber-700">{r.reason}</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{amt(r.amount)}</td>
                      <td className="px-3 py-2 text-xs">
                        <span className="block">Delete the draft</span>
                        {r.plan?.allocateTo ? (
                          <span className="block">
                            Allocate to <XeroLink href={billUrl(r.plan.allocateTo.id)}>{r.plan.allocateTo.number ?? "bill"}</XeroLink> ({nzDate(r.plan.allocateTo.date)},{" "}
                            {amt(r.plan.allocateTo.amountDue)} owing) - {r.plan.allocateTo.how}
                          </span>
                        ) : (
                          <span className="block text-amber-700">Leave unallocated: {r.plan?.allocateReason}</span>
                        )}
                        <span className="mt-1 block">Take {exGst(r)} excl GST off the job&apos;s costs:</span>
                        <CreditJobPicker rowId={r.id} current={r.job_overhead ? { label: "Not a job cost", how: "marked by hand" } : (jobOf.get(r.id) ?? null)} jobOptions={jobOptions} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-2 text-lg font-semibold text-ink">To review ({review.length})</h2>
        {review.length === 0 ? (
          <Panel className="p-5 text-sm text-ink-soft">Nothing needs a person.</Panel>
        ) : (
          <Panel className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-3 py-2 font-semibold">Credit</th>
                  <th className="px-3 py-2 text-right font-semibold">Incl GST</th>
                  <th className="px-3 py-2 font-semibold">Why</th>
                  <th className="px-3 py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody>
                {review.map((r) => (
                  <tr key={r.id} className="border-b border-line/60 align-top">
                    <td className="px-3 py-2">
                      <span className="font-mono">{r.credit_number ?? "—"}</span>
                      <span className="block text-xs text-ink-soft">
                        {nzDate(r.credit_date)} · {STATUS[r.status] ?? r.status}
                      </span>
                      <span className="block space-x-2 text-xs">
                        {!r.draft_deleted && <XeroLink href={draftUrl(r.xero_draft_id)}>Draft</XeroLink>}
                        {r.xero_credit_note_id && <XeroLink href={creditUrl(r.xero_credit_note_id)}>Credit note</XeroLink>}
                        {r.plan?.duplicateOf && <XeroLink href={creditUrl(r.plan.duplicateOf)}>Existing credit note</XeroLink>}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{amt(r.amount)}</td>
                    <td className="px-3 py-2 text-xs text-ink-soft">{r.reason ?? "—"}</td>
                    <td className="px-3 py-2">
                      <ReviewActions
                        rowId={r.id}
                        live={mode === "live"}
                        canAllocate={!!r.xero_credit_note_id && r.status !== "allocated"}
                        bills={(r.bill_options ?? []).map((b) => ({
                          id: b.id,
                          label: `${b.number ?? "Bill"} · ${nzDate(b.date)} · ${money(b.amountDue, true)} owing`,
                        }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold text-ink">Job costs</h2>
        <p className="mb-2 max-w-3xl text-sm text-ink-soft">
          Each credit note comes off a job&apos;s actual costs (excl GST): the job of the bill it goes against, else the job or order number on the credit. One
          with no job waits here for you to pick.
        </p>
        {onJobs.length === 0 ? (
          <Panel className="p-5 text-sm text-ink-soft">No credit notes made yet.</Panel>
        ) : (
          <Panel className="divide-y divide-line">
            {onJobs.map((r) => {
              const job = r.job_overhead ? { label: "Not a job cost", how: "marked by hand" } : (jobOf.get(r.id) ?? null);
              return (
                <div key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                  <span className="w-24 text-ink-soft">{nzDate(r.credit_date)}</span>
                  <span className="w-28 font-mono">{r.credit_number}</span>
                  <span className="w-28 text-right tabular-nums">-{exGst(r)}</span>
                  <div className="min-w-64 flex-1">
                    <CreditJobPicker rowId={r.id} current={job} jobOptions={jobOptions} />
                    {job && !r.job_overhead && !r.job_cost_added && <p className="text-xs text-ink-faint">Goes on the job at the next check.</p>}
                  </div>
                </div>
              );
            })}
          </Panel>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold text-ink">Done recently</h2>
        {done.length === 0 ? (
          <Panel className="p-5 text-sm text-ink-soft">None yet.</Panel>
        ) : (
          <Panel className="divide-y divide-line">
            {done.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                <span className="w-24 text-ink-soft">{nzDate(r.credit_date)}</span>
                <span className="w-28 font-mono">{r.credit_number}</span>
                <span className="w-28 text-right tabular-nums">{amt(r.amount)}</span>
                <span className="flex-1 text-ink-soft">
                  {r.xero_credit_note_id && <XeroLink href={creditUrl(r.xero_credit_note_id)}>Credit note</XeroLink>}
                  {r.allocated_bill_id ? (
                    <>
                      {" "}
                      → <XeroLink href={billUrl(r.allocated_bill_id)}>{r.allocated_bill_number ?? "bill"}</XeroLink>
                    </>
                  ) : (
                    " (allocated by hand / dismissed)"
                  )}
                  {!r.pdf_attached && <span className="text-amber-700"> · no PDF</span>}
                </span>
              </div>
            ))}
          </Panel>
        )}
      </section>
    </div>
  );
}

function asCreditRow(r: Row): CreditRow {
  return {
    id: r.id,
    contact_name: r.contact_name,
    credit_number: r.credit_number,
    original_invoice_number: r.original_invoice_number,
    credit_date: r.credit_date,
    amount: r.amount,
    tax: r.tax,
    status: r.status,
    xero_credit_note_id: r.xero_credit_note_id,
    allocated_bill_id: r.allocated_bill_id,
    allocated_bill_number: r.allocated_bill_number,
    plan: r.plan,
    match_text: r.match_text,
    job_id: r.job_id,
    job_cost_added: !!r.job_cost_added,
    job_overhead: !!r.job_overhead,
  };
}
