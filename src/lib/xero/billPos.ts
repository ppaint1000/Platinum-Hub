// Resene and Aalto bills that are waiting for a job (Jobs -> Xero bills)
// matched by the order number printed on the supplier's PDF. Xero's copy of
// their bills has no reference, so the order number logged under "Log an
// order" never matched; it's only on the PDF. Resene: the Customer PO Number
// (fixed layout). Aalto: "Order No." is a column heading; its value comes out
// of the PDF just before the invoice number (seen on invoice 562664).
//
//   readWaitingBillPos(): reads the PDF of waiting bills from those suppliers not read yet
//     (two Xero calls each, at most PER_RUN a run - Xero's free plan allows
//     1,000 calls a day) and saves the PO on the bill. Each bill is read once.
//   rematchWaitingBills(): no Xero calls - any waiting bill whose PO is a
//     logged order number (or a job number) goes onto that job, with the
//     order number, like a bill that matched by itself.
//
// Runs each morning and from "Check Xero now" (after the bills sync), and
// the re-match runs straight away when an order number is logged.
import { createAdminClient } from '@/lib/supabase/admin'
import { parseReseneInvoice } from '@/lib/resene/parseInvoice'
import { linkUnmatchedBill } from './bills'
import { RESENE_CONTACT, readPdf } from './credits'
import { jobKey } from './invoices'

const PER_RUN = 40
// Supplier (Xero contact name) -> how its order number is read off the PDF.
const READERS: Record<string, (text: string) => string | null> = {
  [RESENE_CONTACT]: (t) => poFromText(t),
  Aalto: (t) => aaltoOrder(t) ?? (labelledRefs(t).join(' ') || null),
}
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

// Aalto's PDF text runs "... Order No. Invoice Number: 9259 562664 Code ...":
// the order number, then the invoice number. With no order number there's
// only the invoice number before "Code".
export function aaltoOrder(text: string): string | null {
  const m = text.match(/Invoice Number:\s*([\s\S]*?)\s*(\d{5,})\s+Code\b/)
  const order = m?.[1]?.replace(/\s+/g, ' ').trim()
  return order && order.length <= 30 ? order.split(' ')[0] : null
}

// Numbers/codes right after an order-type label, e.g. "Order No: 4512",
// "Your Ref 26-112", "PO# ABC12". Several may come back; each is tried.
export function labelledRefs(text: string): string[] {
  const out = new Set<string>()
  const re = /\b(?:purchase\s+order|order\s*(?:no\.?|number|#)?|p\.?\s*o\.?\s*(?:no\.?|number|#)?|your\s+ref(?:erence)?|cust(?:omer)?\s+ref(?:erence)?|reference|ref)\s*[:#.-]?\s*([A-Za-z0-9][A-Za-z0-9/-]{1,24})/gi
  for (const m of text.matchAll(re)) {
    const v = m[1]
    // A word (e.g. "Date") isn't an order number - it needs a digit.
    if (/\d/.test(v)) out.add(v)
  }
  return [...out].slice(0, 6)
}

// Resene's layout first (verified on a real invoice), then a looser read.
export function poFromText(text: string): string | null {
  const exact = parseReseneInvoice(text).customerPoNumber
  if (exact) return exact
  return text.match(/Customer PO Number[\s\S]{0,60}?\d{2}\/\d{2}\/\d{4}\s+(\S+)/i)?.[1] ?? null
}

export async function readWaitingBillPos(): Promise<{ read: number; found: number; error?: string }> {
  const db = createAdminClient()
  const { data } = await db
    .from('xero_unmatched_bills')
    .select('xero_bill_id, contact_name')
    .is('job_id', null)
    .eq('overhead', false)
    .eq('po_checked', false)
    .in('contact_name', Object.keys(READERS))
    .order('bill_date', { ascending: false })
    .limit(PER_RUN)
  const out = { read: 0, found: 0 } as { read: number; found: number; error?: string }
  for (const b of data ?? []) {
    const id = b.xero_bill_id as string
    let po: string | null = null
    try {
      const pdf = await readPdf(id)
      po = pdf ? (READERS[b.contact_name as string]?.(pdf.text) ?? null) : null
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'failed'
      // No attachments permission (Xero needs reconnecting) or Xero busy: stop, try next run.
      out.error = msg === 'MISSING_ATTACHMENT_PERMISSION' || msg === 'MISSING_INVOICE_PERMISSION' ? 'Reconnect Xero to let the Hub read bill PDFs.' : msg
      break
    }
    await db.from('xero_unmatched_bills').update({ po_number: po, po_checked: true }).eq('xero_bill_id', id)
    out.read++
    if (po) out.found++
  }
  return out
}

export async function rematchWaitingBills(): Promise<{ matched: number }> {
  const db = createAdminClient()
  const [{ data: waiting }, { data: orders }, { data: jobs }] = await Promise.all([
    db.from('xero_unmatched_bills').select('xero_bill_id, po_number').is('job_id', null).eq('overhead', false).not('po_number', 'is', null),
    db.from('job_order_numbers').select('job_id, order_number'),
    db.from('jobs').select('id, job_number').not('job_number', 'is', null),
  ])
  const out = { matched: 0 }
  if (!waiting?.length) return out
  const orderOf = new Map((orders ?? []).map((o) => [norm(o.order_number as string), o]).filter(([k]) => (k as string).length >= 3) as [string, { job_id: string; order_number: string }][])
  const jobOf = new Map((jobs ?? []).map((j) => [jobKey(j.job_number as string), j.id as string]))

  for (const b of waiting) {
    // One PO (Resene) or a few labelled references (Aalto): first that's a
    // logged order number, else a job number.
    const refs = (b.po_number as string).split(/\s+/).filter(Boolean)
    const order = refs.map((r) => orderOf.get(norm(r))).find(Boolean)
    const jobId = order?.job_id ?? refs.map((r) => jobOf.get(jobKey(r) ?? '')).find(Boolean)
    if (!jobId) continue
    await linkUnmatchedBill(b.xero_bill_id as string, jobId)
    // Show the bill under its order on the job, like a bill that matched by itself.
    if (order) await db.from('job_actual_costs').update({ order_number: order.order_number }).eq('xero_bill_id', b.xero_bill_id as string)
    out.matched++
  }
  return out
}

// Both, for the morning run and "Check Xero now".
export async function matchBillsByPo() {
  const read = await readWaitingBillPos()
  const { matched } = await rematchWaitingBills()
  return { ...read, matched }
}
