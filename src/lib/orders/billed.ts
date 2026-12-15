// What's been billed against order numbers: Xero bills (less credits) that came in on a
// logged order number (job_actual_costs.order_number, set by the bills
// sync - see supabase/order_bill_links.sql), and uploaded supplier invoices
// whose Customer PO number is the order number. Amounts are excl. GST, the
// same as job costs. Server-only (service role).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export type BilledLine = {
  id: string;
  kind: "Xero bill" | "Xero credit" | "Supplier invoice";
  label: string;
  date: string | null;
  amount: number;
  // What was on the supplier invoice (uploaded invoices only - Xero bills
  // only bring their total across).
  items?: { id: string; code: string | null; description: string; quantity: number; amount: number }[];
};

// Order numbers match ignoring case, spaces and punctuation.
export const orderKey = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export async function billedAgainstOrders(orderNumbers: (string | null | undefined)[]): Promise<Map<string, BilledLine[]>> {
  const out = new Map<string, BilledLine[]>();
  const numbers = [...new Set(orderNumbers.filter((n): n is string => !!n && orderKey(n).length > 0))];
  if (!numbers.length) return out;
  const wanted = new Set(numbers.map(orderKey));
  const add = (key: string, line: BilledLine) => out.set(key, [...(out.get(key) ?? []), line]);

  const db = createAdminClient();
  const [bills, invoices] = await Promise.all([
    // Errors (e.g. order_bill_links.sql not run yet) just mean no bills shown.
    // Resene credits (minus, excl GST) sit with the order's bills - lib/xero/creditCosts.ts.
    db.from("job_actual_costs").select("id, description, amount, incurred_at, order_number, source").in("source", ["xero_bill", "xero_credit"]).in("order_number", numbers),
    db
      .from("supplier_invoices")
      .select("id, invoice_number, invoice_date, subtotal, total, customer_po_number, supplier:suppliers(name), lines:supplier_invoice_lines(id, line_no, item_code, description, quantity, subtotal)")
      .not("customer_po_number", "is", null),
  ]);

  for (const b of bills.data ?? []) {
    add(orderKey(b.order_number as string), {
      id: b.id as string,
      kind: b.source === "xero_credit" ? "Xero credit" : "Xero bill",
      label: (b.description as string | null) ?? "Supplier bill",
      date: (b.incurred_at as string | null) ?? null,
      amount: Number(b.amount ?? 0),
    });
  }
  for (const inv of invoices.data ?? []) {
    const key = orderKey(inv.customer_po_number as string);
    if (!wanted.has(key)) continue;
    const s = inv.supplier as { name: string } | { name: string }[] | null;
    const supplier = (Array.isArray(s) ? s[0]?.name : s?.name) ?? "Supplier";
    add(key, {
      id: inv.id as string,
      kind: "Supplier invoice",
      label: `${supplier} invoice ${(inv.invoice_number as string | null) ?? ""}`.trim(),
      date: (inv.invoice_date as string | null) ?? null,
      amount: Number(inv.subtotal ?? inv.total ?? 0),
      items: ((inv.lines ?? []) as { id: string; line_no: number | null; item_code: string | null; description: string | null; quantity: number | null; subtotal: number | null }[])
        .slice()
        .sort((a, b) => (a.line_no ?? 0) - (b.line_no ?? 0))
        .map((l) => ({
          id: l.id,
          code: l.item_code,
          description: l.description ?? l.item_code ?? "Item",
          quantity: Number(l.quantity ?? 0),
          amount: Number(l.subtotal ?? 0),
        })),
    });
  }
  for (const lines of out.values()) lines.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  return out;
}

export const billedTotal = (lines: BilledLine[] | undefined) => (lines ?? []).reduce((s, l) => s + l.amount, 0);
