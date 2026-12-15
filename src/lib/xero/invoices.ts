// Customer invoices raised in Xero become claims on the job they're for -
// the job number goes in the invoice's Reference (e.g. "26-056" or
// "PP-26-056"). With no job number, the Reference is matched to a job's
// name and client instead ("Fairview Hospital Room 221" -> the Fairview
// Care job "Hospital Room 221"), but only when exactly one job fits.
// Approved and paid invoices are claims; drafts are ignored until
// approved; voided or deleted ones are taken off. Invoices that still don't
// match wait on the Unmatched Xero invoices page. A sent invoice moves its
// job along: Job completed -> Invoiced straight away, an earlier stage only
// once the job is fully claimed (so a progress claim doesn't close a job
// that's still running), and Invoiced -> Paid once fully claimed and paid.
// Runs each morning (/api/cron/daily) and from "Check Xero now".
import { createAdminClient } from '@/lib/supabase/admin'
import { accountingGet, getXeroConnection } from './client'
import { fetchVariations, groupBy, variationTotals } from '@/lib/jobs/jobFinance'
import { nzTodayDateString } from '@/lib/timesheets/formatNZ'

type XeroInvoice = {
  InvoiceID: string
  InvoiceNumber: string | null
  Reference: string | null
  Type: string
  Status: string
  DateString: string
  SubTotal: number
  AmountDue: number
  Contact: { Name: string } | null
}

export type SyncResult = { added: number; updated: number; removed: number; unmatched: number; paidJobs: number; error?: string }

// "PP-26-056", "26-056", "Job 26 056" -> "26-056".
export function jobKey(text: string | null | undefined): string | null {
  const m = (text ?? '').match(/(\d{2})\s*[-–/ ]\s*(\d{3})/)
  return m ? `${m[1]}-${m[2]}` : null
}

const COUNTS = new Set(['AUTHORISED', 'PAID'])

// --- Matching an invoice to a job by name, when it has no job number ---

export type NameMatchJob = { id: string; name: string; status: string; client: string | null; hasXeroClaim: boolean }

// Words that say nothing about which job it is.
const FILLER = new Set(
  'invoice invoices painting paint painted repaint repainting full part the and for job internal interior exterior areas area works work with from'.split(' ')
)
const tokens = (text: string | null | undefined) => (text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
const numbersIn = (text: string | null | undefined) => [...new Set(tokens(text).filter((t) => /^\d+$/.test(t)))].sort().join(',')
const wordsIn = (text: string | null | undefined) => new Set(tokens(text).filter((t) => /[a-z]/.test(t) && t.length >= 3 && !FILLER.has(t)))
const shares = (a: Set<string>, b: Set<string>) => [...a].some((w) => b.has(w))

const NAME_MATCH_STATUSES = new Set(['won', 'scheduled', 'in_progress', 'complete', 'invoiced'])

// The one job this invoice's Reference describes, or null. The numbers must
// be exactly the same (Room 221 is never Room 22 or Room 221A's neighbour),
// a real word must be shared ("Hospital", "Villa", "Apartment"), and the
// Xero contact or the Reference must name the job's client. If more than one
// job fits, the one not invoiced yet wins; still more than one -> null.
export function matchJobByName(reference: string | null, contactName: string | null, jobs: NameMatchJob[]): string | null {
  const refNumbers = numbersIn(reference)
  if (!refNumbers) return null
  const refWords = wordsIn(reference)
  const contactWords = wordsIn(contactName)
  const fits = jobs.filter((j) => {
    if (!NAME_MATCH_STATUSES.has(j.status)) return false
    if (numbersIn(j.name) !== refNumbers) return false
    if (!shares(wordsIn(j.name), refWords)) return false
    const clientWords = new Set([...wordsIn(j.client)].filter((w) => w.length >= 3))
    if (!clientWords.size) return false
    return shares(clientWords, contactWords) || shares(clientWords, refWords)
  })
  if (fits.length === 1) return fits[0].id
  const fresh = fits.filter((j) => !j.hasXeroClaim)
  return fresh.length === 1 ? fresh[0].id : null
}

async function loadNameMatchJobs(db: ReturnType<typeof createAdminClient>): Promise<NameMatchJob[]> {
  const [{ data: jobs }, { data: claimed }] = await Promise.all([
    db
      .from('jobs')
      .select('id, name, status, client:clients(name)')
      .in('status', [...NAME_MATCH_STATUSES])
      .returns<{ id: string; name: string; status: string; client: { name: string } | { name: string }[] | null }[]>(),
    db.from('job_claims').select('job_id').not('xero_invoice_id', 'is', null),
  ])
  const withClaim = new Set((claimed ?? []).map((c) => c.job_id as string))
  return (jobs ?? []).map((j) => {
    const client = Array.isArray(j.client) ? j.client[0] : j.client
    return { id: j.id, name: j.name, status: j.status, client: client?.name ?? null, hasXeroClaim: withClaim.has(j.id) }
  })
}

export async function syncXeroInvoices(): Promise<SyncResult> {
  const result: SyncResult = { added: 0, updated: 0, removed: 0, unmatched: 0, paidJobs: 0 }
  const conn = await getXeroConnection()
  if (!conn) return { ...result, error: 'Xero is not connected.' }
  const db = createAdminClient()
  const { data: settings } = await db.from('xero_connection').select('invoices_since, invoices_synced_at').eq('id', 1).single()
  const since = (settings?.invoices_since as string | null) ?? nzTodayDateString()
  const [y, m, d] = since.split('-').map(Number)

  // Everything changed since the last check (the first time: all from `since`).
  const invoices: XeroInvoice[] = []
  try {
    const where = encodeURIComponent(`Type=="ACCREC" AND Date>=DateTime(${y},${m},${d})`)
    const modified: Record<string, string> = settings?.invoices_synced_at
      ? { 'If-Modified-Since': new Date(Date.parse(settings.invoices_synced_at as string) - 5 * 60_000).toUTCString() }
      : {}
    for (let page = 1; page < 50; page++) {
      const r = await accountingGet<{ Invoices: XeroInvoice[] }>(`/Invoices?where=${where}&page=${page}&summaryOnly=true`, modified)
      invoices.push(...(r.Invoices ?? []))
      if ((r.Invoices ?? []).length < 100) break
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Could not read Xero invoices.'
    return { ...result, error: msg === 'MISSING_INVOICE_PERMISSION' ? 'Reconnect Xero to allow the Hub to read invoices.' : msg }
  }
  const startedAt = new Date().toISOString()

  const [{ data: jobs }, { data: links }] = await Promise.all([
    db.from('jobs').select('id, job_number').not('job_number', 'is', null),
    db.from('xero_unmatched_invoices').select('xero_invoice_id, job_id, dismissed'),
  ])
  const jobByKey = new Map((jobs ?? []).map((j) => [jobKey(j.job_number as string), j.id as string]))
  const linked = new Map((links ?? []).map((l) => [l.xero_invoice_id as string, l]))
  const touchedJobs = new Set<string>()
  const nameJobs = await loadNameMatchJobs(db)

  for (const inv of invoices) {
    const link = linked.get(inv.InvoiceID)
    const byNumber = jobByKey.get(jobKey(inv.Reference) ?? '') ?? jobByKey.get(jobKey(inv.InvoiceNumber) ?? '')
    // Job number in the invoice, else picked by hand on the Unmatched page,
    // else the job its Reference describes by name.
    const byName = byNumber || link?.job_id || link?.dismissed ? null : matchJobByName(inv.Reference, inv.Contact?.Name ?? null, nameJobs)
    const byReference = byNumber ?? byName ?? undefined
    const jobId = byNumber ?? (link?.job_id as string | undefined) ?? byName ?? undefined
    const { data: existing } = await db.from('job_claims').select('id, job_id').eq('xero_invoice_id', inv.InvoiceID).maybeSingle()

    if (!COUNTS.has(inv.Status)) {
      // Draft, voided or deleted: not (or no longer) a claim.
      if (existing) {
        await db.from('job_claims').delete().eq('id', existing.id)
        touchedJobs.add(existing.job_id as string)
        result.removed++
      }
      if (inv.Status === 'VOIDED' || inv.Status === 'DELETED') await db.from('xero_unmatched_invoices').delete().eq('xero_invoice_id', inv.InvoiceID)
      continue
    }

    if (!jobId) {
      if (!link?.dismissed) {
        await db.from('xero_unmatched_invoices').upsert({
          xero_invoice_id: inv.InvoiceID,
          invoice_number: inv.InvoiceNumber,
          reference: inv.Reference,
          contact_name: inv.Contact?.Name ?? null,
          invoice_date: inv.DateString.slice(0, 10),
          subtotal: inv.SubTotal,
          status: inv.Status,
          updated_at: new Date().toISOString(),
        })
        result.unmatched++
      }
      continue
    }

    const row = {
      job_id: jobId,
      claim_date: inv.DateString.slice(0, 10),
      reference: inv.InvoiceNumber,
      amount: inv.SubTotal,
      notes: `From Xero${inv.Reference ? ` · ${inv.Reference}` : ''}`,
      xero_invoice_id: inv.InvoiceID,
      xero_status: inv.AmountDue <= 0 ? 'PAID' : inv.Status,
    }
    if (existing) {
      await db.from('job_claims').update(row).eq('id', existing.id)
      if (existing.job_id !== jobId) touchedJobs.add(existing.job_id as string)
      result.updated++
    } else {
      await db.from('job_claims').insert(row)
      result.added++
    }
    touchedJobs.add(jobId)
    if (byName) {
      const j = nameJobs.find((x) => x.id === byName)
      if (j) j.hasXeroClaim = true
    }
    // Now named in the invoice itself - the hand-picked link isn't needed.
    if (link && byReference) await db.from('xero_unmatched_invoices').delete().eq('xero_invoice_id', inv.InvoiceID)
  }

  // Invoices already waiting on the Unmatched page get another go, in case
  // their job has been added since.
  const { data: waiting } = await db
    .from('xero_unmatched_invoices')
    .select('xero_invoice_id, reference, contact_name, status')
    .is('job_id', null)
    .eq('dismissed', false)
  for (const u of waiting ?? []) {
    if (!COUNTS.has(u.status as string)) continue
    const jobId = matchJobByName(u.reference as string | null, u.contact_name as string | null, nameJobs)
    if (!jobId) continue
    await linkUnmatchedInvoice(u.xero_invoice_id as string, jobId)
    const j = nameJobs.find((x) => x.id === jobId)
    if (j) j.hasXeroClaim = true
    result.added++
  }

  result.paidJobs = await markPaidJobs([...touchedJobs])
  await db.from('xero_connection').update({ invoices_synced_at: startedAt }).eq('id', 1)
  return result
}

// Jobs move along by themselves once invoiced through Xero:
// - Job completed -> Invoiced as soon as any Xero invoice for it is sent;
// - Won / Scheduled / In progress -> Invoiced only once fully claimed
//   (quote + approved variations), so a progress claim on a running job
//   doesn't close it or its clock-in site;
// - Invoiced -> Paid once it's fully claimed and every one of its Xero
//   invoices is paid.
// A charge-up job has no fixed price, so it is never "fully claimed" while
// running: it goes to Invoiced once completed and invoiced, and to Paid once
// Invoiced and every one of its Xero invoices is paid.
async function markPaidJobs(jobIds: string[]): Promise<number> {
  if (jobIds.length === 0) return 0
  const db = createAdminClient()
  const { data: jobs } = await db
    .from('jobs')
    .select('id, status, quoted_sell_total, job_type')
    .in('id', jobIds)
    .in('status', ['won', 'scheduled', 'in_progress', 'complete', 'invoiced'])
  if (!jobs?.length) return 0
  const ids = jobs.map((j) => j.id as string)
  const [{ data: claims }, variations] = await Promise.all([
    db.from('job_claims').select('job_id, amount, xero_invoice_id, xero_status').in('job_id', ids),
    fetchVariations(db, ids),
  ])
  const claimsBy = groupBy(claims ?? [], (c) => c.job_id as string)
  const varsBy = groupBy(variations, (v) => v.job_id)
  let n = 0
  for (const j of jobs) {
    const cs = claimsBy.get(j.id as string) ?? []
    const fromXero = cs.filter((c) => c.xero_invoice_id)
    const contract = Number(j.quoted_sell_total ?? 0) + variationTotals(varsBy.get(j.id as string) ?? []).approvedAmount
    const claimed = cs.reduce((s, c) => s + Number(c.amount), 0)
    if (!fromXero.length) continue
    const fullyClaimed = j.job_type === 'charge_up' ? j.status === 'invoiced' : contract > 0 && claimed >= contract - 1
    const allPaid = fromXero.every((c) => c.xero_status === 'PAID')
    let next: string | null = null
    if (fullyClaimed && allPaid) next = 'paid'
    else if (j.status === 'complete' || (fullyClaimed && j.status !== 'invoiced')) next = 'invoiced'
    if (next) {
      await db.from('jobs').update({ status: next }).eq('id', j.id)
      if (next === 'paid') n++
    }
  }
  return n
}

// Link an unmatched Xero invoice to a job (then sync it in).
export async function linkUnmatchedInvoice(xeroInvoiceId: string, jobId: string) {
  const db = createAdminClient()
  const { data: u } = await db.from('xero_unmatched_invoices').select('*').eq('xero_invoice_id', xeroInvoiceId).single()
  if (!u) return
  await db.from('job_claims').upsert(
    {
      job_id: jobId,
      claim_date: u.invoice_date,
      reference: u.invoice_number,
      amount: u.subtotal,
      notes: `From Xero${u.reference ? ` · ${u.reference}` : ''}`,
      xero_invoice_id: xeroInvoiceId,
      xero_status: u.status,
    },
    { onConflict: 'xero_invoice_id' }
  )
  // Kept (with its job) so later changes in Xero follow it.
  await db.from('xero_unmatched_invoices').update({ job_id: jobId, updated_at: new Date().toISOString() }).eq('xero_invoice_id', xeroInvoiceId)
  await markPaidJobs([jobId])
}
