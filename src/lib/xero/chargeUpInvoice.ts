// A charge-up job's hours and costs since its last bill become a DRAFT
// invoice in Xero for the job's client, with the job number in the
// Reference - check it, and approve and send it there. Once approved in Xero
// it comes back as a claim on the job (lib/xero/invoices.ts), like any other
// invoice. The bill is remembered in job_charge_up_billings so the next one
// only covers what's new. Never throws.
import { createAdminClient } from '@/lib/supabase/admin'
import { accountingGet, accountingPost, getXeroConnection } from './client'
import { loadChargeUpSheets } from '@/lib/jobs/chargeUp'

const money = (n: number) => '$' + n.toLocaleString('en-NZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export async function draftChargeUpInvoice(jobId: string, userId: string | null): Promise<{ ok: boolean; message: string }> {
  try {
    if (!(await getXeroConnection())) return { ok: false, message: 'Xero is not connected.' }
    const db = createAdminClient()
    const { data: job } = await db
      .from('jobs')
      .select('id, job_number, name, job_type, charge_out_rate, charge_up_markup_pct, charge_up_cap, client:clients(name)')
      .eq('id', jobId)
      .single()
    if (!job || job.job_type !== 'charge_up') return { ok: false, message: 'Not a charge-up job.' }

    const sheet = (await loadChargeUpSheets(db, [job])).get(jobId)
    if (!sheet || sheet.unbilled <= 0) return { ok: false, message: 'Nothing new to bill since the last invoice.' }

    const client = (Array.isArray(job.client) ? job.client[0] : job.client) as { name: string } | null
    if (!client?.name) return { ok: false, message: 'The job has no client - invoice it in Xero by hand.' }
    const where = encodeURIComponent(`Name=="${client.name.replace(/"/g, '\\"')}"`)
    const contacts = await accountingGet<{ Contacts: { ContactID: string }[] }>(`/Contacts?where=${where}`)
    const contactId = contacts.Contacts?.[0]?.ContactID
    if (!contactId) return { ok: false, message: `No Xero contact called "${client.name}" - add it in Xero (same name) or invoice by hand.` }

    const jobLabel = `${job.job_number ?? ''} ${job.name}`.trim()
    const lines = [
      ...(sheet.unbilledHours > 0
        ? [{ Description: `Labour - ${sheet.unbilledHours} hours at ${money(sheet.rate)}/hr (${jobLabel})`, Quantity: sheet.unbilledHours, UnitAmount: sheet.rate }]
        : []),
      ...(sheet.unbilledMaterials > 0
        ? [{ Description: `Materials, access and other costs (${jobLabel})`, Quantity: 1, UnitAmount: sheet.unbilledMaterials }]
        : []),
    ]

    const created = await accountingPost<{ Invoices: { InvoiceID: string; InvoiceNumber?: string }[] }>('/Invoices', {
      Invoices: [
        {
          Type: 'ACCREC',
          Status: 'DRAFT',
          Contact: { ContactID: contactId },
          Reference: job.job_number ?? undefined,
          LineAmountTypes: 'Exclusive',
          LineItems: lines,
        },
      ],
    })
    const invoiceId = created.Invoices?.[0]?.InvoiceID
    if (!invoiceId) return { ok: false, message: 'Xero did not return an invoice.' }

    await db.from('job_charge_up_billings').insert({
      job_id: jobId,
      hours: sheet.unbilledHours,
      charge_out_rate: sheet.rate,
      labour_amount: sheet.unbilledLabour,
      materials_cost: sheet.unbilledMaterialsCost,
      markup_pct: sheet.markupPct,
      materials_amount: sheet.unbilledMaterials,
      total: sheet.unbilled,
      xero_invoice_id: invoiceId,
      created_by: userId,
    })
    return { ok: true, message: `Draft invoice for ${money(sheet.unbilled)} + GST created in Xero for ${client.name}.` }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Could not create the Xero invoice.'
    return { ok: false, message: msg === 'MISSING_INVOICE_PERMISSION' ? 'Reconnect Xero to allow draft invoices.' : msg }
  }
}
