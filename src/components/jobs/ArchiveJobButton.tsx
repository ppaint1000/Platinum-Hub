"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ConfirmDialog } from "@/components/orders/ConfirmDialog";
import { setJobArchivedAction } from "@/app/jobs/actions";

// Archive a finished-with job (or bring an archived one back). Archiving
// hides it from the Jobs list and Production board and closes its clock-in
// site; nothing is deleted.
export function ArchiveJobButton({ jobId, jobName, archived }: { jobId: string; jobName: string; archived: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(next: boolean) {
    setBusy(true);
    setError(null);
    const result = await setJobArchivedAction(jobId, next);
    setBusy(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setOpen(false);
    router.refresh();
  }

  if (archived) {
    return (
      <Button variant="secondary" onClick={() => run(false)} disabled={busy}>
        {busy ? "Restoring…" : "Unarchive"}
      </Button>
    );
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Archive
      </Button>
      {open && (
        <ConfirmDialog
          title="Archive this job?"
          message={`“${jobName}” will be hidden from the Jobs list and the Production board, and its clock-in site will be closed. If it's still Won, Scheduled or In progress it will be marked Complete. Nothing is deleted - its hours, costs and invoices stay, and you can unarchive it from Jobs → Show archived.`}
          confirmLabel="Archive"
          confirmingLabel="Archiving…"
          confirming={busy}
          error={error}
          onConfirm={() => run(true)}
          onCancel={() => {
            if (busy) return;
            setOpen(false);
            setError(null);
          }}
        />
      )}
    </>
  );
}
