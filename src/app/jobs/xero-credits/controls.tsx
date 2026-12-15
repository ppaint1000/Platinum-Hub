"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { allocateCreditAction, checkCreditsNowAction, dismissCreditAction, setCreditJobAction, setCreditsModeAction } from "./actions";

type Mode = "off" | "dry_run" | "live";
const LABEL: Record<Mode, string> = { off: "Off", dry_run: "Dry run", live: "Live" };

export function ModeAndCheck({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  const choose = (m: Mode) => {
    if (m === mode) return;
    if (m === "live" && !confirm("Go live? The Hub will make credit notes, delete the minus drafts and allocate credits in Xero.")) return;
    startTransition(async () => {
      await setCreditsModeAction(m);
      router.refresh();
    });
  };

  const check = () => {
    setMessage(null);
    startTransition(async () => {
      const r = await checkCreditsNowAction();
      if (r.error) setMessage({ text: r.error, bad: true });
      else if (r.mode === "off") setMessage({ text: "Off - switch to Dry run or Live to check." });
      else {
        const parts = [
          `${r.drafts} Resene minus draft${r.drafts === 1 ? "" : "s"} in Xero`,
          r.wouldCreate && `${r.wouldCreate} would become credit notes`,
          r.created && `${r.created} credit note${r.created === 1 ? "" : "s"} made`,
          r.allocated && `${r.allocated} allocated`,
          r.review && `${r.review} to review`,
          r.duplicates && `${r.duplicates} already in Xero`,
          r.errors && `${r.errors} failed`,
          r.onJobs && `${r.onJobs} taken off job costs`,
        ].filter(Boolean);
        setMessage({ text: parts.join(", ") + ".", bad: r.errors > 0 });
      }
      router.refresh();
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="inline-flex overflow-hidden rounded-md border border-line" role="group" aria-label="Mode">
        {(["off", "dry_run", "live"] as Mode[]).map((m) => (
          <button
            key={m}
            disabled={pending}
            onClick={() => choose(m)}
            className={`px-3 py-1.5 text-sm font-semibold ${
              m === mode ? (m === "live" ? "bg-emerald-600 text-white" : m === "dry_run" ? "bg-amber-500 text-white" : "bg-ink text-white") : "bg-white text-ink-soft hover:bg-black/5"
            }`}
          >
            {LABEL[m]}
          </button>
        ))}
      </div>
      <button
        disabled={pending || mode === "off"}
        onClick={check}
        className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
      >
        <RefreshCw className={`h-4 w-4 ${pending ? "animate-spin" : ""}`} />
        Check now
      </button>
      {message && <span className={`text-sm ${message.bad ? "text-red-700" : "text-ink-soft"}`}>{message.text}</span>}
    </div>
  );
}

export function ReviewActions({
  rowId,
  canAllocate,
  live,
  bills,
}: {
  rowId: string;
  canAllocate: boolean;
  live: boolean;
  bills: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [billId, setBillId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<{ error?: string }>) =>
    startTransition(async () => {
      setError(null);
      const r = await fn();
      if (r.error) setError(r.error);
      router.refresh();
    });

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        {canAllocate && (
          <>
            <select value={billId} onChange={(e) => setBillId(e.target.value)} className="min-w-48 flex-1 rounded border border-line bg-white px-2 py-1.5 text-sm">
              <option value="">Allocate to bill…</option>
              {bills.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
            <button
              disabled={pending || !billId || !live}
              title={live ? undefined : "Switch to Live to allocate"}
              onClick={() => run(() => allocateCreditAction(rowId, billId))}
              className="rounded-md bg-ink px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              Allocate
            </button>
          </>
        )}
        <button
          disabled={pending}
          onClick={() => run(() => dismissCreditAction(rowId))}
          className="rounded-md px-2 py-1.5 text-sm text-ink-soft hover:bg-black/5"
          title="Dealt with in Xero - take it off this list"
        >
          Dismiss
        </button>
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}

// Which job a credit comes off: shown with the job it found (or none), and a
// picker to put it on another job or mark it "Not a job cost".
export function CreditJobPicker({
  rowId,
  current,
  jobOptions,
}: {
  rowId: string;
  current: { label: string; how: string } | null;
  jobOptions: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(!current);
  const [jobId, setJobId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (id: string | null) =>
    startTransition(async () => {
      setError(null);
      const r = await setCreditJobAction(rowId, id);
      if (r.error) setError(r.error);
      else setOpen(false);
      router.refresh();
    });

  return (
    <div className="space-y-1 text-xs">
      {current ? (
        <p>
          <span className="font-semibold text-ink">{current.label}</span> <span className="text-ink-soft">- {current.how}</span>{" "}
          {!open && (
            <button onClick={() => setOpen(true)} className="text-accent hover:underline">
              Change
            </button>
          )}
        </p>
      ) : (
        <p className="text-amber-700">No job found - pick the job, or mark it not a job cost.</p>
      )}
      {open && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={jobId} onChange={(e) => setJobId(e.target.value)} className="min-w-48 flex-1 rounded border border-line bg-white px-2 py-1 text-sm">
            <option value="">Choose the job…</option>
            {jobOptions.map((j) => (
              <option key={j.id} value={j.id}>
                {j.label}
              </option>
            ))}
          </select>
          <button
            disabled={pending || !jobId}
            onClick={() => run(jobId)}
            className="rounded-md bg-ink px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
          >
            Put on job
          </button>
          <button disabled={pending} onClick={() => run(null)} className="rounded-md px-2 py-1 text-xs text-ink-soft hover:bg-black/5" title="Overheads - not on any job">
            Not a job cost
          </button>
        </div>
      )}
      {error && <p className="text-red-700">{error}</p>}
    </div>
  );
}
