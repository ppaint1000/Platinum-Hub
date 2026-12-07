// The bills/invoices that have come in against one order, or "No bill yet".
// An uploaded supplier invoice (e.g. Resene) opens to show what was on it.
import type { BilledLine } from "@/lib/orders/billed";
import { fmtDate, fmtMoney } from "@/lib/orders/format";

function Heading({ l }: { l: BilledLine }) {
  return (
    <>
      <span>
        {l.label}
        {l.date && <span className="text-ink-faint"> · {fmtDate(l.date)}</span>}
      </span>
      <span className="tabular-nums text-ink">{fmtMoney(l.amount)}</span>
    </>
  );
}

export function BilledLines({ lines, emptyText = "No bill yet" }: { lines: BilledLine[] | undefined; emptyText?: string }) {
  if (!lines?.length) return <p className="text-xs text-amber-700">{emptyText}</p>;
  return (
    <ul className="space-y-0.5 text-xs text-ink-soft">
      {lines.map((l) =>
        l.items?.length ? (
          <li key={`${l.kind}-${l.id}`}>
            <details className="group">
              <summary className="flex cursor-pointer list-none flex-wrap justify-between gap-x-3 hover:text-ink">
                <span>
                  <span className="mr-1 inline-block text-ink-faint transition group-open:rotate-90">▸</span>
                  {l.label}
                  {l.date && <span className="text-ink-faint"> · {fmtDate(l.date)}</span>}
                  <span className="text-accent"> · {l.items.length} item{l.items.length === 1 ? "" : "s"}</span>
                </span>
                <span className="tabular-nums text-ink">{fmtMoney(l.amount)}</span>
              </summary>
              <table className="mb-1 ml-4 mt-1 w-[calc(100%-1rem)] text-xs">
                <tbody>
                  {l.items.map((it) => (
                    <tr key={it.id} className="border-t border-line/60 align-top">
                      <td className="py-0.5 pr-2 text-right tabular-nums text-ink-faint">{it.quantity ? `${it.quantity}×` : ""}</td>
                      <td className="py-0.5 pr-2 text-ink">
                        {it.description}
                        {it.code && it.code !== it.description && <span className="text-ink-faint"> ({it.code})</span>}
                      </td>
                      <td className="py-0.5 text-right tabular-nums">{fmtMoney(it.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </li>
        ) : (
          <li key={`${l.kind}-${l.id}`} className="flex flex-wrap justify-between gap-x-3">
            <Heading l={l} />
          </li>
        )
      )}
      {lines.length > 1 && (
        <li className="flex justify-between gap-x-3 border-t border-line pt-0.5 font-semibold text-ink">
          <span>Total billed</span>
          <span className="tabular-nums">{fmtMoney(lines.reduce((s, l) => s + l.amount, 0))}</span>
        </li>
      )}
    </ul>
  );
}
