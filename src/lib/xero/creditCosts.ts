// Resene credits come off the job's actual costs. Every credit note the Hub
// made (xero_supplier_credits with a credit note id) is added to a job as a
// minus cost, excl. GST like bills, source 'xero_credit', keyed by the
// credit note id in job_actual_costs.xero_bill_id so it's never added twice.
//
// Which job, in order:
//   1. picked by hand on Jobs -> Xero credits;
//   2. the job the bill it was allocated to is on (from the bills sync), with
//      that bill's cost category and order number;
//   3. the job of the bill it reverses / would go against, by bill number -
//      a Xero bill already on a job, or an uploaded Supplier invoice;
//   4. a job number or logged order number on the credit itself (reference,
//      lines, Customer PO number on the PDF), or a Resene order's PO number.
// No job found: it waits on the page for a person to pick one (or "Not a job
// cost"). Runs after the bills sync each morning, and from "Check now".
// Reads only the Hub's database - no Xero calls.
import { createAdminClient } from '@/lib/supabase/admin'
import { RESENE_CONTACT, type CreditPlan } from './credits'
import { withoutMissingOrderColumn } from './bills'
import { jobKey } from './invoices'

const round2 = (n: number) => Math.round(n * 100) / 100
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

export type CreditRow = {
  id: string
  contact_name: string | null
  credit_number: string | null
  original_invoice_number: string | null
  credit_date: string | null
  amount: number | null
  tax: number | null
  status: string
  xero_credit_note_id: string | null
  allocated_bill_id: string | null
  allocated_bill_number: string | null
  plan: CreditPlan | null
  match_text: string | null
  job_id: string | null
  job_cost_added: boolean
  job_overhead: boolean
}

export type CreditJob = { jobId: string; label: string; how: string; categoryId: string | null; orderNumber: string | null }

type Ctx = Awaited<ReturnType<typeof loadContext>>

async function loadContext(rows: CreditRow[]) {
  const db = createAdminClient()
  const billIds = [...new Set(rows.flatMap((r) => [r.allocated_bill_id, r.plan?.allocateTo?.id]).filter((x): x is string => !!x))]
  const billNumbers = [
    ...new Set(rows.flatMap((r) => [r.allocated_bill_number, r.original_invoice_number, r.plan?.allocateTo?.number]).filter((x): x is string => !!x)),
  ]
  const [jobs, orderNos, orders, supplier, other, byId, byDesc, uploads] = await Promise.all([
    db.from('jobs').select('id, job_number, name'),
    db.from('job_order_numbers').select('job_id, order_number'),
    db.from('orders').select('project_number, job_id').ilike('supplier', '%resene%').not('job_id', 'is', null).not('project_number', 'is', null),
    db.from('xero_supplier_settings').select('category_id, excluded').eq('contact_name', RESENE_CONTACT).maybeSingle(),
    db.from('job_categories').select('id').eq('key', 'other').maybeSingle(),
    billIds.length
      ? db.from('job_actual_costs').select('job_id, category_id, order_number, xero_bill_id, description').in('xero_bill_id', billIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    billNumbers.length
      ? db
          .from('job_actual_costs')
          .select('job_id, category_id, order_number, xero_bill_id, description')
          .eq('source', 'xero_bill')
          .in('description', billNumbers.map((n) => `${RESENE_CONTACT} bill ${n}`))
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    billNumbers.length
      ? db.from('supplier_invoices').select('invoice_number, job_id').in('invoice_number', billNumbers).not('job_id', 'is', null)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ])
  const jobList = (jobs.data ?? []) as { id: string; job_number: string | null; name: string }[]
  const jobOf = new Map(jobList.map((j) => [j.id, j]))
  type Cost = { job_id: string; category_id: string | null; order_number?: string | null; xero_bill_id: string | null; description: string | null }
  const costs = [...((byId.data ?? []) as Cost[]), ...((byDesc.data ?? []) as Cost[])]
  return {
    jobOf,
    jobByKey: new Map(jobList.filter((j) => j.job_number).map((j) => [jobKey(j.job_number), j.id])),
    orderNumbers: ((orderNos.data ?? []) as { job_id: string; order_number: string }[])
      .map((o) => ({ key: norm(o.order_number), number: o.order_number, jobId: o.job_id }))
      .filter((o) => o.key.length >= 3),
    resenePos: ((orders.data ?? []) as { project_number: string; job_id: string }[])
      .map((o) => ({ key: norm(o.project_number), number: o.project_number, jobId: o.job_id }))
      .filter((o) => o.key.length >= 3),
    costByBillId: new Map(costs.filter((c) => c.xero_bill_id).map((c) => [c.xero_bill_id as string, c])),
    costByBillNumber: new Map(costs.map((c) => [norm((c.description ?? '').replace(`${RESENE_CONTACT} bill `, '')), c])),
    uploadByNumber: new Map(((uploads.data ?? []) as { invoice_number: string; job_id: string }[]).map((u) => [norm(u.invoice_number), u.job_id])),
    reseneCategory: (supplier.data?.category_id as string | null) ?? null,
    reseneExcluded: !!supplier.data?.excluded,
    otherCategory: (other.data?.id as string | null) ?? null,
  }
}

const labelOf = (ctx: Ctx, jobId: string) => {
  const j = ctx.jobOf.get(jobId)
  return j ? `${j.job_number ?? ''} ${j.name}`.trim() : 'a job'
}

function findJob(ctx: Ctx, r: CreditRow): CreditJob | null {
  const job = (jobId: string, how: string, categoryId: string | null = null, orderNumber: string | null = null): CreditJob | null =>
    ctx.jobOf.has(jobId) ? { jobId, label: labelOf(ctx, jobId), how, categoryId, orderNumber } : null

  if (r.job_id) return job(r.job_id, 'picked by hand')

  // The bill it's allocated to (or, in a dry run, would be).
  for (const id of [r.allocated_bill_id, r.plan?.allocateTo?.id]) {
    const c = id ? ctx.costByBillId.get(id) : undefined
    if (c) return job(c.job_id, 'same job as the bill it goes against', c.category_id, c.order_number ?? null)
  }
  // The bill it reverses, by number: a Xero bill on a job, or an uploaded invoice.
  for (const n of [r.allocated_bill_number, r.original_invoice_number, r.plan?.allocateTo?.number]) {
    if (!n) continue
    const c = ctx.costByBillNumber.get(norm(n))
    if (c) return job(c.job_id, `same job as invoice ${n}`, c.category_id, c.order_number ?? null)
    const up = ctx.uploadByNumber.get(norm(n))
    if (up) return job(up, `same job as invoice ${n} (Supplier invoices)`)
  }
  // A job or order number on the credit itself.
  const words = (r.match_text ?? '').split(/\s+/).filter(Boolean)
  for (const w of [r.match_text, ...words]) {
    const id = ctx.jobByKey.get(jobKey(w) ?? '')
    if (id) return job(id, `job number on the credit`)
  }
  const hay = norm(r.match_text)
  if (hay) {
    const o = ctx.orderNumbers.find((x) => hay.includes(x.key))
    if (o) return job(o.jobId, `order ${o.number} on the credit`, null, o.number)
    const p = ctx.resenePos.find((x) => hay.includes(x.key))
    if (p) return job(p.jobId, `Resene order PO ${p.number} on the credit`, null, p.number)
  }
  return null
}

// For showing on the page (dry run included): which job each credit would come off.
export async function creditJobs(rows: CreditRow[]): Promise<Map<string, CreditJob | null>> {
  if (!rows.length) return new Map()
  const ctx = await loadContext(rows)
  return new Map(rows.map((r) => [r.id, r.job_overhead ? null : findJob(ctx, r)]))
}

const costAmount = (r: CreditRow) => -round2(Number(r.amount ?? 0) - Number(r.tax ?? 0))

// Each morning after the bills sync, and from "Check now": add the credits
// that have a credit note in Xero and aren't on a job yet.
export async function applyCreditsToJobs(): Promise<{ added: number; waiting: number }> {
  const db = createAdminClient()
  const { data } = await db
    .from('xero_supplier_credits')
    .select('*')
    .not('xero_credit_note_id', 'is', null)
    .in('status', ['created', 'allocated'])
    .eq('job_cost_added', false)
    .eq('job_overhead', false)
  const rows = (data ?? []) as CreditRow[]
  const out = { added: 0, waiting: 0 }
  if (!rows.length) return out
  const ctx = await loadContext(rows)
  if (ctx.reseneExcluded) return out
  for (const r of rows) {
    const found = findJob(ctx, r)
    if (!found) {
      out.waiting++
      continue
    }
    if (await addCost(r, found, ctx)) out.added++
  }
  return out
}

async function addCost(r: CreditRow, found: CreditJob, ctx: Ctx): Promise<boolean> {
  const db = createAdminClient()
  const row = {
    job_id: found.jobId,
    category_id: found.categoryId ?? ctx.reseneCategory ?? ctx.otherCategory,
    description: `${r.contact_name ?? RESENE_CONTACT} credit ${r.credit_number ?? ''}`.trim(),
    amount: costAmount(r),
    source: 'xero_credit',
    incurred_at: r.credit_date ?? new Date().toISOString().slice(0, 10),
    xero_bill_id: r.xero_credit_note_id,
    ...(found.orderNumber ? { order_number: found.orderNumber } : {}),
  }
  if (!row.category_id || !row.xero_bill_id) return false
  const { data: existing } = await db.from('job_actual_costs').select('id').eq('xero_bill_id', row.xero_bill_id).maybeSingle()
  await withoutMissingOrderColumn(row, (x) =>
    existing ? db.from('job_actual_costs').update(x).eq('id', existing.id) : db.from('job_actual_costs').insert(x)
  )
  const { data: saved } = await db.from('job_actual_costs').select('id').eq('xero_bill_id', row.xero_bill_id).maybeSingle()
  if (!saved) return false
  await db.from('xero_supplier_credits').update({ job_cost_added: true, updated_at: new Date().toISOString() }).eq('id', r.id)
  return true
}

// "Put on job" / "Not a job cost" on the page. A credit note already made is
// moved onto (or taken off) the job straight away; a dry-run one is just
// remembered for when it's made.
export async function setCreditJob(rowId: string, jobId: string | null): Promise<{ error?: string }> {
  const db = createAdminClient()
  const { data } = await db.from('xero_supplier_credits').select('*').eq('id', rowId).single()
  const r = data as CreditRow | null
  if (!r) return { error: 'Credit not found.' }
  const now = new Date().toISOString()
  if (!jobId) {
    if (r.xero_credit_note_id) await db.from('job_actual_costs').delete().eq('xero_bill_id', r.xero_credit_note_id).eq('source', 'xero_credit')
    await db.from('xero_supplier_credits').update({ job_id: null, job_overhead: true, job_cost_added: false, updated_at: now }).eq('id', rowId)
    return {}
  }
  await db.from('xero_supplier_credits').update({ job_id: jobId, job_overhead: false, job_cost_added: false, updated_at: now }).eq('id', rowId)
  if (r.xero_credit_note_id && ['created', 'allocated'].includes(r.status)) {
    const updated = { ...r, job_id: jobId, job_overhead: false }
    const ctx = await loadContext([updated])
    if (ctx.reseneExcluded) return { error: 'Resene Paints is set to "leave out" on the Xero bills page, so its credits are not added to jobs.' }
    const found = findJob(ctx, updated)
    if (!found || !(await addCost(updated, found, ctx))) return { error: 'Could not add it to the job.' }
  }
  return {}
}
