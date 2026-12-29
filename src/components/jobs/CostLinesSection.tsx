"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Panel, Money, Button } from "@/components/ui";
import { overBudgetColor } from "@/design/tailwind.tokens";
import {
  updateActualCostAction,
  deleteActualCostAction,
  moveActualCostToJobAction,
} from "@/app/jobs/costs/actions";
import { AddCostLineButton } from "./AddCostLineButton";

export type CategoryOption = { id: string; label: string };
export type JobOption = { id: string; name: string; job_number: string | null };

export type CostLineRow = {
  id: string;
  categoryId: string;
  categoryLabel: string;
  description: string;
  amount: number;
  incurredAt: string;
  invoiceNumber: string | null;
  // Came from an approved Resene invoice line - moves with its invoice, not on its own.
  fromInvoice: boolean;
  // Came from a "From stock" order - changed on that order, which keeps this in step.
  stockOrderId: string | null;
};

export function CostLinesSection({
  jobId,
  lines,
  categories,
  jobOptions,
}: {
  jobId: string;
  lines: CostLineRow[];
  categories: CategoryOption[];
  jobOptions: JobOption[];
}) {
  return (
    <Panel className="mb-8 p-4">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-faint">
        Actual cost lines ({lines.length})
      </h2>
      {lines.length === 0 ? (
        <p className="mb-3 text-sm text-ink-soft">No actual costs recorded yet.</p>
      ) : (
        <div className="mb-3 space-y-1">
          {lines.map((line) => (
            <CostLineItem
              key={line.id}
              jobId={jobId}
              line={line}
              categories={categories}
              jobOptions={jobOptions}
            />
          ))}
        </div>
      )}
      <AddCostLineButton jobId={jobId} categories={categories} />
    </Panel>
  );
}

export function CostLineItem({
  jobId,
  line,
  categories,
  jobOptions,
}: {
  jobId: string;
  line: CostLineRow;
  categories: CategoryOption[];
  jobOptions: JobOption[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveToJobId, setMoveToJobId] = useState("");
  const [categoryId, setCategoryId] = useState(line.categoryId);
  const [description, setDescription] = useState(line.description);
  const [amount, setAmount] = useState(String(line.amount));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const result = await updateActualCostAction(line.id, jobId, {
      categoryId,
      description,
      amount: Number(amount) || 0,
    });

    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setEditing(false);
    router.refresh();
  }

  async function move() {
    setSaving(true);
    setError(null);

    const result = await moveActualCostToJobAction(line.id, jobId, moveToJobId);
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setMoving(false);
    router.refresh();
  }

  async function remove() {
    setSaving(true);
    setError(null);

    const result = await deleteActualCostAction(line.id, jobId);
    setSaving(false);
    setConfirmingDelete(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  if (editing) {
    return (
      <form
        onSubmit={save}
        className="grid grid-cols-1 gap-2 rounded border border-line p-3 sm:grid-cols-[1fr_2fr_120px_auto_auto]"
      >
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="rounded border border-line px-2 py-1.5 text-sm"
        >
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <input
          required
          autoFocus
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="rounded border border-line px-2 py-1.5 text-sm"
        />
        <input
          type="number"
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="no-spinner rounded border border-line px-2 py-1.5 text-sm"
        />
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setEditing(false);
            setError(null);
          }}
        >
          Cancel
        </Button>
        {error && (
          <p className="text-sm sm:col-span-5" style={{ color: overBudgetColor }}>
            {error}
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="py-1.5">
      <div className="flex items-center justify-between gap-4 text-sm">
      <div className="min-w-0">
        <span className="text-ink-soft">{line.description}</span>
        <span className="text-ink-faint">
          {" "}
          — {line.categoryLabel}
          {line.invoiceNumber && ` — invoice ${line.invoiceNumber}`}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <Money value={line.amount} />
        {line.stockOrderId ? (
          <Link href={`/orders/${line.stockOrderId}`} className="text-ink-faint underline hover:text-ink">
            Edit order
          </Link>
        ) : moving ? (
          <>
            <select
              autoFocus
              value={moveToJobId}
              onChange={(e) => setMoveToJobId(e.target.value)}
              className="max-w-[16rem] rounded border border-line px-2 py-1 text-sm"
            >
              <option value="">Move to job…</option>
              {jobOptions.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.job_number ? `${j.job_number} — ${j.name}` : j.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={move}
              disabled={saving || !moveToJobId}
              className="font-medium underline disabled:opacity-50"
            >
              {saving ? "Moving…" : "Move"}
            </button>
            <button
              type="button"
              onClick={() => {
                setMoving(false);
                setError(null);
              }}
              disabled={saving}
              className="text-ink-faint underline hover:text-ink disabled:opacity-50"
            >
              Cancel
            </button>
          </>
        ) : confirmingDelete ? (
          <>
            <span className="text-ink-faint">Delete this line?</span>
            <button
              type="button"
              onClick={remove}
              disabled={saving}
              className="font-medium underline disabled:opacity-50"
              style={{ color: overBudgetColor }}
            >
              {saving ? "Deleting…" : "Confirm"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              disabled={saving}
              className="text-ink-faint underline hover:text-ink disabled:opacity-50"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="text-ink-faint underline hover:text-ink"
            >
              Edit
            </button>
            {!line.fromInvoice && (
              <button
                type="button"
                onClick={() => {
                  setMoveToJobId("");
                  setError(null);
                  setMoving(true);
                }}
                className="text-ink-faint underline hover:text-ink"
              >
                Move
              </button>
            )}
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="underline"
              style={{ color: overBudgetColor }}
            >
              Delete
            </button>
          </>
        )}
      </div>
      </div>
      {error && (
        <p className="mt-1 text-sm" style={{ color: overBudgetColor }}>
          {error}
        </p>
      )}
    </div>
  );
}
