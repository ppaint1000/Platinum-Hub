"use client";

// How the job is priced (quoted, charge-up or subcontracted), with a form to
// change it, and what that means for the job:
// - subcontracted: the subcontractor's lump sum, paid so far and left to
//   pay, beside our own painters' hours and wages on the same job;
// - charge-up: hours x rate plus costs + markup, what's billed and what's
//   not yet, and a button for a draft Xero invoice of what's new.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Panel } from "@/components/ui";
import { overBudgetColor } from "@/design/tailwind.tokens";
import { JOB_TYPES, jobTypeLabel, type ChargeUpSheet, type JobType } from "@/lib/jobs/jobType";
import { deleteChargeUpBillingAction, draftChargeUpInvoiceAction, setJobTypeAction } from "@/app/jobs/job-type-actions";

const RED = "#B91C1C";
const GREEN = "#15803D";

const money = (n: number, cents = false) =>
  new Intl.NumberFormat("en-NZ", { style: "currency", currency: "NZD", maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 }).format(n);
const hrs = (n: number) => `${n.toFixed(1).replace(/\.0$/, "")} h`;

export type SubcontractFigures = {
  name: string | null;
  amount: number;
  paid: number;
  ownHours: number;
  ownHoursBudget: number;
  ownWages: number;
  ownWagesBudget: number;
};

export type ChargeUpBillingRow = { id: string; billedOn: string; hours: number; materialsCost: number; total: number; inXero: boolean };

export type JobTypePanelProps = {
  jobId: string;
  jobType: JobType;
  canEdit: boolean;
  initial: {
    subcontractorName: string | null;
    subcontractAmount: number | null;
    labourBudget: number;
    quotedHours: number | null;
    chargeOutRate: number | null;
    markupPct: number | null;
    cap: number | null;
  };
  subcontract: SubcontractFigures | null;
  chargeUp: ChargeUpSheet | null;
  billings: ChargeUpBillingRow[];
};

function Stat({ label, value, sub, colour }: { label: string; value: string; sub?: string; colour?: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-ink-faint">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink" style={colour ? { color: colour } : undefined}>
        {value}
      </dd>
      {sub && <dd className="text-xs text-ink-soft">{sub}</dd>}
    </div>
  );
}

export function JobTypePanel(props: JobTypePanelProps) {
  const [editing, setEditing] = useState(false);
  const hint = JOB_TYPES.find((t) => t.value === props.jobType)?.hint;

  return (
    <Panel className="p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-faint">Pricing · {jobTypeLabel(props.jobType)}</h2>
          {!editing && hint && <p className="text-xs text-ink-soft">{hint}</p>}
        </div>
        {props.canEdit && !editing && (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Change
          </Button>
        )}
      </div>
      {editing ? (
        <JobTypeForm {...props} onDone={() => setEditing(false)} />
      ) : props.jobType === "subcontract" && props.subcontract ? (
        <SubcontractView s={props.subcontract} />
      ) : props.jobType === "charge_up" && props.chargeUp ? (
        <ChargeUpView jobId={props.jobId} sheet={props.chargeUp} billings={props.billings} canEdit={props.canEdit} />
      ) : (
        <p className="text-sm text-ink-soft">
          Priced from the quote. If the labour is let to a subcontractor for a lump sum, or the job is charge-up (time and materials), change it here.
        </p>
      )}
    </Panel>
  );
}

function SubcontractView({ s }: { s: SubcontractFigures }) {
  const left = s.amount - s.paid;
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-semibold text-ink">Subcontractor{s.name ? ` - ${s.name}` : ""}</p>
        <dl className="grid grid-cols-3 gap-4">
          <Stat label="Lump sum" value={money(s.amount)} />
          <Stat label="Paid so far" value={money(s.paid)} sub={s.amount > 0 ? `${Math.round((s.paid / s.amount) * 100)}%` : undefined} />
          <Stat label={left < 0 ? "Paid over" : "Left to pay"} value={money(Math.abs(left))} colour={left < 0 ? RED : undefined} />
        </dl>
      </div>
      <div className="border-t border-line pt-3">
        <p className="mb-2 text-sm font-semibold text-ink">Our own painters</p>
        {s.ownHours > 0 || s.ownHoursBudget > 0 || s.ownWagesBudget > 0 ? (
          <dl className="grid grid-cols-3 gap-4">
            <Stat
              label="Hours"
              value={hrs(s.ownHours)}
              sub={s.ownHoursBudget ? `of ${hrs(s.ownHoursBudget)}` : "No hours budget"}
              colour={s.ownHoursBudget && s.ownHours > s.ownHoursBudget ? RED : undefined}
            />
            <Stat
              label="Wages"
              value={money(s.ownWages)}
              sub={s.ownWagesBudget ? `of ${money(s.ownWagesBudget)}` : "No labour budget"}
              colour={s.ownWagesBudget && s.ownWages > s.ownWagesBudget ? RED : undefined}
            />
            <Stat label="Labour all up" value={money(s.paid + s.ownWages)} sub={`of ${money(s.amount + s.ownWagesBudget)}`} />
          </dl>
        ) : (
          <p className="text-sm text-ink-soft">No hours from our own painters. If they work on it too, their timesheet hours show here and in Labour.</p>
        )}
      </div>
      <p className="text-xs text-ink-faint">
        Paid so far = costs under Subcontractors: their Xero bills (set the supplier&apos;s category to Subcontractors on the Xero bills page) or lines added on Budget &amp; costs.
      </p>
    </div>
  );
}

function ChargeUpView({ jobId, sheet, billings, canEdit }: { jobId: string; sheet: ChargeUpSheet; billings: ChargeUpBillingRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const capShare = sheet.cap ? sheet.earned / sheet.cap : null;

  async function draft() {
    setBusy(true);
    setMessage(null);
    const r = await draftChargeUpInvoiceAction(jobId);
    setBusy(false);
    setMessage(r.error ? { text: r.error, error: true } : { text: r.notice ?? "Done.", error: false });
    router.refresh();
  }

  async function remove(id: string) {
    if (!confirm("Take this bill off? What it covered counts as not billed again. Delete the invoice in Xero too if it's still a draft.")) return;
    const r = await deleteChargeUpBillingAction(jobId, id);
    if (r.error) setMessage({ text: r.error, error: true });
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
            <th className="py-1.5 font-semibold"></th>
            <th className="py-1.5 text-right font-semibold">To date</th>
            <th className="py-1.5 text-right font-semibold">Not billed yet</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-line/60">
            <td className="py-1.5 text-ink">
              Labour <span className="text-xs text-ink-soft">at {money(sheet.rate, true)}/h</span>
            </td>
            <td className="py-1.5 text-right">
              {money(sheet.labour)} <span className="text-xs text-ink-soft">· {hrs(sheet.hours)}</span>
            </td>
            <td className="py-1.5 text-right">
              {money(sheet.unbilledLabour)} <span className="text-xs text-ink-soft">· {hrs(sheet.unbilledHours)}</span>
            </td>
          </tr>
          <tr className="border-b border-line/60">
            <td className="py-1.5 text-ink">
              Materials &amp; costs <span className="text-xs text-ink-soft">+{sheet.markupPct}%</span>
            </td>
            <td className="py-1.5 text-right">
              {money(sheet.materials)} <span className="text-xs text-ink-soft">· cost {money(sheet.materialsCost)}</span>
            </td>
            <td className="py-1.5 text-right">
              {money(sheet.unbilledMaterials)} <span className="text-xs text-ink-soft">· cost {money(sheet.unbilledMaterialsCost)}</span>
            </td>
          </tr>
          <tr className="font-semibold">
            <td className="py-1.5">Total (excl GST)</td>
            <td className="py-1.5 text-right">{money(sheet.earned)}</td>
            <td className="py-1.5 text-right" style={{ color: sheet.unbilled > 0 ? "#B45309" : undefined }}>
              {money(sheet.unbilled)}
            </td>
          </tr>
        </tbody>
      </table>

      {capShare != null && (
        <div>
          <div className="mb-1 flex justify-between text-xs">
            <span className="font-medium text-ink">Not to exceed {money(sheet.cap!)}</span>
            <span style={{ color: capShare > 1 ? RED : capShare >= 0.9 ? "#B45309" : GREEN }}>
              {Math.round(capShare * 100)}% used{capShare >= 0.9 && capShare <= 1 ? " - nearly there" : capShare > 1 ? " - over" : ""}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-[#ECEAE3]">
            <div
              className="h-full rounded-full"
              style={{ width: `${Math.min(100, capShare * 100)}%`, background: capShare > 1 ? RED : capShare >= 0.9 ? "#B45309" : GREEN }}
            />
          </div>
        </div>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={draft} disabled={busy || sheet.unbilled <= 0}>
            {busy ? "Creating…" : `Draft Xero invoice for ${money(sheet.unbilled)}`}
          </Button>
          {message && (
            <span className="text-sm" style={{ color: message.error ? overBudgetColor : GREEN }}>
              {message.text}
            </span>
          )}
        </div>
      )}

      {billings.length > 0 && (
        <div className="border-t border-line pt-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">Billed</p>
          <ul className="divide-y divide-line text-sm">
            {billings.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="text-ink">
                  {new Date(`${b.billedOn}T00:00:00`).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" })}
                  <span className="text-xs text-ink-soft">
                    {" "}
                    · {hrs(b.hours)} · costs {money(b.materialsCost)}
                    {b.inXero ? " · draft made in Xero" : ""}
                  </span>
                </span>
                <span className="flex items-center gap-3 tabular-nums">
                  {money(b.total)}
                  {canEdit && (
                    <button onClick={() => remove(b.id)} className="text-xs text-ink-faint hover:text-[#B91C1C]">
                      Remove
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-ink-faint">
        Hours are approved timesheet hours. Costs are everything on Budget &amp; costs except Labour. Once the invoice is approved in Xero it shows as a claim on Invoicing.
      </p>
    </div>
  );
}

function JobTypeForm(props: JobTypePanelProps & { onDone: () => void }) {
  const router = useRouter();
  const { initial } = props;
  const [jobType, setJobType] = useState<JobType>(props.jobType);
  const [subName, setSubName] = useState(initial.subcontractorName ?? "");
  const [subAmount, setSubAmount] = useState(initial.subcontractAmount != null ? String(initial.subcontractAmount) : "");
  const [labourBudget, setLabourBudget] = useState(String(initial.labourBudget || 0));
  const [quotedHours, setQuotedHours] = useState(initial.quotedHours != null ? String(initial.quotedHours) : "");
  const [rate, setRate] = useState(initial.chargeOutRate != null ? String(initial.chargeOutRate) : "");
  const [markup, setMarkup] = useState(initial.markupPct != null ? String(initial.markupPct) : "");
  const [cap, setCap] = useState(initial.cap != null ? String(initial.cap) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const n = (s: string) => (s.trim() === "" ? null : Number(s));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const r = await setJobTypeAction(props.jobId, {
      jobType,
      subcontractorName: subName,
      subcontractAmount: n(subAmount),
      labourBudget: n(labourBudget),
      quotedHours: n(quotedHours),
      chargeOutRate: n(rate),
      markupPct: n(markup),
      cap: n(cap),
    });
    setSaving(false);
    if (r.error) return setError(r.error);
    props.onDone();
    router.refresh();
  }

  const input = "no-spinner rounded border border-line px-2 py-1.5";

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-3">
        {JOB_TYPES.map((t) => (
          <label
            key={t.value}
            className={`cursor-pointer rounded-md border px-3 py-2 text-sm ${jobType === t.value ? "border-ink bg-black/[0.03]" : "border-line"}`}
          >
            <input type="radio" name="jobType" value={t.value} checked={jobType === t.value} onChange={() => setJobType(t.value)} className="mr-2" />
            <span className="font-semibold text-ink">{t.label}</span>
            <span className="block text-xs text-ink-soft">{t.hint}</span>
          </label>
        ))}
      </div>

      {jobType === "subcontract" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-soft">Subcontractor</span>
            <input required value={subName} onChange={(e) => setSubName(e.target.value)} className={input} placeholder="Who's doing the labour" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-soft">Lump sum agreed (excl GST)</span>
            <input required type="number" step="0.01" min="0" value={subAmount} onChange={(e) => setSubAmount(e.target.value)} className={input} />
          </label>
          <p className="text-xs text-ink-soft sm:col-span-2">
            Our paint, materials and access stay in their own budgets. If our own painters work on the job too, set what&apos;s left for them below - otherwise put 0.
          </p>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-soft">Labour budget for our own painters ($)</span>
            <input type="number" step="0.01" min="0" value={labourBudget} onChange={(e) => setLabourBudget(e.target.value)} className={input} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-soft">Hours for our own painters</span>
            <input type="number" step="0.5" min="0" value={quotedHours} onChange={(e) => setQuotedHours(e.target.value)} className={input} />
          </label>
        </div>
      )}

      {jobType === "charge_up" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-soft">Charge-out rate ($/hour)</span>
            <input type="number" step="0.01" min="0" value={rate} onChange={(e) => setRate(e.target.value)} className={input} placeholder="Costing sell rate" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-soft">Markup on materials &amp; costs (%)</span>
            <input type="number" step="0.1" min="0" value={markup} onChange={(e) => setMarkup(e.target.value)} className={input} placeholder="15" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-soft">Not to exceed ($, optional)</span>
            <input type="number" step="0.01" min="0" value={cap} onChange={(e) => setCap(e.target.value)} className={input} />
          </label>
        </div>
      )}

      {error && (
        <p className="text-sm" style={{ color: overBudgetColor }}>
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button variant="secondary" onClick={props.onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
