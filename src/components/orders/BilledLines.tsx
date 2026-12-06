// The bills/invoices that have come in against one order, or "No bill yet".
import type { BilledLine } from "@/lib/orders/billed";
import { fmtDate, fmtMoney } from "@/lib/orders/format";

export function BilledLines({ lines, emptyText = "No bill yet" }: { lines: BilledLine[] | undefined; emptyText?: string }) {
  if (!lines?.length) return <p className="text-xs text-amber-700">{emptyText}</p>;
  return (
    <ul className="space-y-0.5 text-xs text-ink-soft">
      {lines.map((l) => (
        <li key={`${l.kind}-${l.id}`} className="flex flex-wrap justify-between gap-x-3">
          <span>
            {l.label}
            {l.date && <span className="text-ink-faint"> · {fmtDate(l.date)}</span>}
          </span>
          <span className="tabular-nums text-ink">{fmtMoney(l.amount)}</span>
        </li>
      ))}
      {lines.length > 1 && (
        <li className="flex justify-between gap-x-3 border-t border-line pt-0.5 font-semibold text-ink">
          <span>Total billed</span>
          <span className="tabular-nums">{fmtMoney(lines.reduce((s, l) => s + l.amount, 0))}</span>
        </li>
      )}
    </ul>
  );
}
