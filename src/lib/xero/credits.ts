// Resene credits -> Xero supplier credit notes. Resene emails every credit
// to the bills inbox, and Xero makes it a DRAFT bill with a minus total
// under "Resene Paints". Each morning (and from "Check now" on Jobs -> Xero
// credits) the Hub does what used to be done by hand:
//   1. finds those drafts (Resene Paints only, DRAFT, total below zero),
//   2. reads the credit number - and the invoice it reverses - from the
//      draft and its PDF,
//   3. checks Xero has no credit note for it already,
//   4. makes ONE supplier credit note (GST inclusive, 411 Purchases - Paint,
//      the draft's tax type), with the PDF attached,
//   5. deletes the draft - only once the credit note was made in this run,
//   6. allocates the credit to the bill it reverses (or the one unpaid bill
//      for exactly that amount), else leaves it on the review list.
// Every draft is logged in xero_supplier_credits.
//
// Mode (Jobs -> Xero credits, or the RESENE_CREDITS_MODE Vercel setting):
// off, dry_run (the default: shows what it would do, changes nothing in
// Xero) or live. Never voids or edits existing credit notes or approved
// bills, and never touches bank transactions.
import { extractText, getDocumentProxy } from 'unpdf'
import { createAdminClient } from '@/lib/supabase/admin'
import { accountingDownload, accountingGet, accountingPost, accountingPut, accountingUpload, getXeroConnection } from './client'

export const RESENE_CONTACT = 'Resene Paints'
const ACCOUNT_CODE = '411' // Purchases - Paint
const DEFAULT_TAX = 'INPUT2' // 15% GST on Expenses
const MATCH_DAYS = 120

export type CreditsMode = 'off' | 'dry_run' | 'live'
const MODES: CreditsMode[] = ['off', 'dry_run', 'live']

type Line = { Description?: string | null; TaxType?: string | null; AccountCode?: string | null; LineAmount?: number }
type XeroDraft = {
  InvoiceID: string
  InvoiceNumber: string | null
  Reference: string | null
  Status: string
  DateString: string
  Total: number
  TotalTax: number
  HasAttachments?: boolean
  Contact: { ContactID: string; Name: string }
  LineItems?: Line[]
}
type XeroCreditNote = {
  CreditNoteID: string
  CreditNoteNumber: string | null
  Reference: string | null
  Status: string
  DateString: string
  Total: number
}
type XeroBill = {
  InvoiceID: string
  InvoiceNumber: string | null
  Reference: string | null
  Status: string
  DateString: string
  AmountDue: number
  Contact?: { Name: string }
}
type XeroAttachment = { AttachmentID: string; FileName: string; MimeType: string }

export type BillOption = { id: string; number: string | null; date: string; amountDue: number }
export type CreditPlan = {
  creditNote: { number: string; reference: string; date: string; amount: number; tax: number; taxType: string; account: string; description: string }
  deleteDraft: boolean
  allocateTo: (BillOption & { how: string }) | null
  allocateReason: string | null
  pdf: string | null
  pdfRead?: boolean
}

export type CreditsResult = {
  mode: CreditsMode
  drafts: number
  wouldCreate: number
  created: number
  allocated: number
  review: number
  duplicates: number
  errors: number
  error?: string
}

const round2 = (n: number) => Math.round(n * 100) / 100
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const day = (s: string) => s.slice(0, 10)
const daysBetween = (a: string, b: string) => (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000
const xeroDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return `DateTime(${y},${m},${d})`
}

// Resene's numbering: credits 1406xxxx / 1407xxxx (8 digits), invoices
// 4254xxxxx-4257xxxxx (9 digits).
const CREDIT_RE = /\b14\d{6}\b/g
const INVOICE_RE = /\b42[5-7]\d{6}\b/g
const found = (re: RegExp, ...texts: (string | null | undefined)[]) => [...new Set(texts.flatMap((t) => (t ?? '').match(re) ?? []))]

export async function getCreditsMode(): Promise<CreditsMode> {
  const { data } = await createAdminClient().from('xero_connection').select('resene_credits_mode').eq('id', 1).maybeSingle()
  const fromDb = data?.resene_credits_mode as CreditsMode | null | undefined
  const fromEnv = process.env.RESENE_CREDITS_MODE as CreditsMode | undefined
  if (fromDb && MODES.includes(fromDb)) return fromDb
  if (fromEnv && MODES.includes(fromEnv)) return fromEnv
  return 'dry_run'
}

export async function setCreditsMode(mode: CreditsMode) {
  if (!MODES.includes(mode)) throw new Error('Unknown mode.')
  await createAdminClient().from('xero_connection').update({ resene_credits_mode: mode }).eq('id', 1)
}

async function allPages<T>(path: string, key: string): Promise<T[]> {
  const out: T[] = []
  for (let page = 1; page < 20; page++) {
    const r = await accountingGet<Record<string, T[]>>(`${path}&page=${page}`)
    const items = r[key] ?? []
    out.push(...items)
    if (items.length < 100) break
  }
  return out
}

// The bill a credit should go against. First the invoice printed on the
// credit's PDF; then the one unpaid bill for exactly the credit's amount,
// dated on or before the credit (closest date, within ~120 days).
export function pickBill(
  bills: BillOption[],
  amount: number,
  creditDate: string,
  originalInvoice: string | null
): { bill: BillOption; how: string } | { reason: string } {
  if (originalInvoice) {
    const orig = bills.find((b) => norm(b.number) === norm(originalInvoice))
    if (orig && round2(orig.amountDue) >= amount) return { bill: orig, how: `invoice ${originalInvoice} printed on the credit` }
  }
  const exact = bills
    .filter((b) => round2(b.amountDue) === amount && b.date <= creditDate && daysBetween(creditDate, b.date) <= MATCH_DAYS)
    .sort((a, b) => b.date.localeCompare(a.date))
  const why = originalInvoice ? `Invoice ${originalInvoice} (printed on the credit) isn't unpaid in Xero with enough owing, and ` : ''
  if (!exact.length) return { reason: `${why}no unpaid Resene bill for exactly $${amount.toFixed(2)} in the ${MATCH_DAYS} days before the credit.` }
  if (exact.length > 1 && exact[0].date === exact[1].date) {
    return { reason: `${why}${exact.length} unpaid Resene bills for $${amount.toFixed(2)} on the same date - pick one.` }
  }
  return { bill: exact[0], how: exact.length > 1 ? `closest of ${exact.length} unpaid bills for the same amount` : 'the one unpaid bill for the same amount' }
}

type Pdf = { fileName: string; mimeType: string; bytes: Uint8Array; text: string }

// The PDF attached to a bill (or draft) in Xero, with its text. Also used
// to read Resene's Customer PO number off waiting bills (billPos.ts).
export async function readPdf(draftId: string): Promise<Pdf | null> {
  const list = await accountingGet<{ Attachments?: XeroAttachment[] }>(`/Invoices/${draftId}/Attachments`)
  const att = (list.Attachments ?? []).find((a) => /pdf/i.test(a.MimeType) || /\.pdf$/i.test(a.FileName))
  if (!att) return null
  const bytes = await accountingDownload(`/Invoices/${draftId}/Attachments/${att.AttachmentID}`)
  let text = ''
  try {
    const doc = await getDocumentProxy(new Uint8Array(bytes))
    ;({ text } = await extractText(doc, { mergePages: true }))
  } catch {
    text = ''
  }
  return { fileName: att.FileName, mimeType: att.MimeType || 'application/pdf', bytes, text }
}

export async function syncReseneCredits(): Promise<CreditsResult> {
  const mode = await getCreditsMode()
  const result: CreditsResult = { mode, drafts: 0, wouldCreate: 0, created: 0, allocated: 0, review: 0, duplicates: 0, errors: 0 }
  if (mode === 'off') return result
  if (!(await getXeroConnection())) return { ...result, error: 'Xero is not connected.' }
  const db = createAdminClient()
  const live = mode === 'live'
  const contact = `Contact.Name=="${RESENE_CONTACT}"`

  // 1. The minus drafts (one query).
  let drafts: XeroDraft[]
  try {
    drafts = (await allPages<XeroDraft>(`/Invoices?where=${encodeURIComponent(`Type=="ACCPAY" AND Status=="DRAFT" AND ${contact}`)}`, 'Invoices')).filter(
      (d) => d.Contact?.Name === RESENE_CONTACT && d.Status === 'DRAFT' && d.Total < 0
    )
  } catch (e) {
    return { ...result, error: problem(e) }
  }
  result.drafts = drafts.length
  const now = new Date().toISOString()

  // Drafts no longer in Xero (deleted by hand, or approved): off the review list.
  const { data: open } = await db.from('xero_supplier_credits').select('id, xero_draft_id, xero_credit_note_id').is('resolved_at', null).eq('draft_deleted', false)
  const draftIds = new Set(drafts.map((d) => d.InvoiceID))
  const gone = (open ?? []).filter((r) => !draftIds.has(r.xero_draft_id as string))
  for (const r of gone) {
    await db
      .from('xero_supplier_credits')
      .update({ resolved_at: now, updated_at: now, ...(r.xero_credit_note_id ? { draft_deleted: true } : { reason: 'The draft bill is no longer in Xero.' }) })
      .eq('id', r.id)
  }
  await db.from('xero_connection').update({ resene_credits_checked_at: now }).eq('id', 1)
  if (!drafts.length) return result

  // 2. Resene credit notes already in Xero, and unpaid Resene bills (one query each).
  const earliest = drafts.map((d) => day(d.DateString)).sort()[0]
  const since = new Date(Date.parse(`${earliest}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10)
  let creditNotes: XeroCreditNote[]
  let bills: BillOption[]
  try {
    creditNotes = (
      await allPages<XeroCreditNote>(`/CreditNotes?where=${encodeURIComponent(`Type=="ACCPAYCREDIT" AND ${contact} AND Date>=${xeroDate(since)}`)}`, 'CreditNotes')
    ).filter((c) => c.Status !== 'VOIDED' && c.Status !== 'DELETED')
    bills = (await allPages<XeroBill>(`/Invoices?where=${encodeURIComponent(`Type=="ACCPAY" AND Status=="AUTHORISED" AND ${contact} AND AmountDue>0`)}`, 'Invoices'))
      .filter((b) => b.Status === 'AUTHORISED' && b.AmountDue > 0)
      .map((b) => ({ id: b.InvoiceID, number: b.InvoiceNumber, date: day(b.DateString), amountDue: round2(b.AmountDue) }))
  } catch (e) {
    return { ...result, error: problem(e) }
  }

  const { data: logged } = await db.from('xero_supplier_credits').select('*').in('xero_draft_id', [...draftIds])
  const logOf = new Map((logged ?? []).map((r) => [r.xero_draft_id as string, r]))

  // Oldest first, so the earlier credit gets the earlier bill.
  drafts.sort((a, b) => a.DateString.localeCompare(b.DateString))
  for (const d of drafts) {
    const prior = logOf.get(d.InvoiceID)
    const save = async (row: Record<string, unknown>) => {
      const { error } = await db
        .from('xero_supplier_credits')
        .upsert({ xero_draft_id: d.InvoiceID, contact_name: RESENE_CONTACT, updated_at: new Date().toISOString(), ...row }, { onConflict: 'xero_draft_id' })
      return error
    }

    // Dismissed from the review list: leave it be.
    if (prior?.resolved_at && ['needs_review', 'skipped_duplicate', 'error'].includes(prior.status as string)) continue

    // A credit note was already made from this draft, but the draft is still
    // here (the delete failed). Never make another - flag it.
    if (prior?.xero_credit_note_id) {
      await save({ reason: 'A credit note was made from this draft, but the draft bill is still in Xero - delete it there by hand.', draft_deleted: false })
      result.review++
      continue
    }

    let madeId: string | null = null
    try {
      const amount = round2(Math.abs(d.Total))
      const tax = round2(Math.abs(d.TotalTax ?? 0))
      const date = day(d.DateString)
      const taxTypes = [...new Set((d.LineItems ?? []).map((l) => l.TaxType).filter((t): t is string => !!t))]
      const taxType = taxTypes[0] ?? DEFAULT_TAX

      // The PDF: read once (dry run keeps what it found); in live it's also attached.
      const cachedPlan = prior?.plan as CreditPlan | null | undefined
      let pdf: Pdf | null = null
      let pdfNote: string | null = null
      if (d.HasAttachments !== false && (live || !cachedPlan?.pdfRead)) {
        try {
          pdf = await readPdf(d.InvoiceID)
        } catch (e) {
          // No attachments permission yet: live stops (the PDF must go on the
          // credit note); a dry run carries on with what's on the draft.
          if (problem(e).includes('Reconnect') && live) throw e
          pdfNote = problem(e).includes('Reconnect')
            ? "Couldn't read the PDF yet - reconnect Xero (Timesheets -> Admin -> Xero) so the Hub can read and attach Resene's PDFs."
            : `Couldn't read the PDF: ${problem(e)}`
        }
      }
      const pdfText = pdf?.text ?? ''
      // What the job is found by when the credit has no bill on a job
      // (creditCosts.ts): the draft's reference and lines, and the Customer
      // PO number on Resene's PDF. Not the whole PDF - its dates would read
      // as job numbers.
      const po = pdfText.match(/Customer PO Number\s*\n?(?:\d{2}\/\d{2}\/\d{4}\s+)?(\S+)/i)?.[1] ?? null
      const matchText =
        [d.Reference, d.InvoiceNumber, ...(d.LineItems ?? []).map((l) => l.Description), po].filter(Boolean).join(' ') ||
        ((prior?.match_text as string | null) ?? null)
      const base = { credit_date: date, amount, tax, tax_type: taxType, match_text: matchText }
      const fromDraft = found(CREDIT_RE, d.InvoiceNumber, d.Reference)
      const credits = fromDraft.length ? fromDraft : found(CREDIT_RE, pdfText)
      const creditNumber = credits.length === 1 ? credits[0] : ((prior?.credit_number as string | null) ?? null)
      const originals = found(INVOICE_RE, d.Reference, pdfText)
      const original = originals.length === 1 ? originals[0] : ((prior?.original_invoice_number as string | null) ?? null)

      const options = bills.filter((b) => b.amountDue >= amount).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20)
      const review = async (reason: string, status: 'needs_review' | 'skipped_duplicate' = 'needs_review', plan: Record<string, unknown> | null = null) => {
        await save({ ...base, credit_number: creditNumber, original_invoice_number: original, status, reason, plan, bill_options: options })
        if (status === 'skipped_duplicate') result.duplicates++
        else result.review++
      }

      // Checks before anything is made.
      if (!creditNumber) {
        await review(`Couldn't find Resene's credit number on the draft or its PDF${credits.length > 1 ? ` (found ${credits.join(', ')})` : ''}.${pdfNote ? ` ${pdfNote}` : ''}`)
        continue
      }
      if (taxTypes.length > 1) {
        await review(`The draft's lines have different tax types (${taxTypes.join(', ')}) - make this one by hand.`)
        continue
      }
      if (taxType === DEFAULT_TAX && Math.abs(round2((amount * 3) / 23) - tax) > 0.02) {
        await review(`The draft's GST ($${tax.toFixed(2)}) isn't 15% of $${amount.toFixed(2)} - check the draft.`)
        continue
      }
      const dupe =
        creditNotes.find((c) => norm(c.CreditNoteNumber) === norm(creditNumber) || norm(c.Reference) === norm(creditNumber)) ??
        creditNotes.find((c) => round2(c.Total) === amount && day(c.DateString) === date)
      if (dupe) {
        const same = norm(dupe.CreditNoteNumber) === norm(creditNumber) || norm(dupe.Reference) === norm(creditNumber)
        await review(
          `Xero already has credit note ${dupe.CreditNoteNumber ?? dupe.Reference ?? ''} ${same ? 'for this credit number' : `for the same amount and date`} - none made. Check it, then delete the draft in Xero.`,
          'skipped_duplicate',
          { duplicateOf: dupe.CreditNoteID }
        )
        continue
      }

      const pick = pickBill(bills, amount, date, original)
      const description = `Resene credit ${creditNumber}${original ? ` (reverses invoice ${original})` : ''}`
      const plan: CreditPlan = {
        creditNote: { number: creditNumber, reference: creditNumber, date, amount, tax, taxType, account: ACCOUNT_CODE, description },
        deleteDraft: true,
        allocateTo: 'bill' in pick ? { ...pick.bill, how: pick.how } : null,
        allocateReason: 'reason' in pick ? pick.reason : null,
        pdf: pdf?.fileName ?? cachedPlan?.pdf ?? null,
        pdfRead: !!pdf || !!cachedPlan?.pdfRead,
      }
      // Count this bill's credit against it, so two credits don't both pick it.
      if ('bill' in pick) pick.bill.amountDue = round2(pick.bill.amountDue - amount)

      if (!live) {
        await save({ ...base, credit_number: creditNumber, original_invoice_number: original, status: 'dry_run', reason: pdfNote, plan, bill_options: options })
        result.wouldCreate++
        continue
      }

      // 3. Claim it - the unique index stops a second credit note for this credit number.
      const claimErr = await save({ ...base, credit_number: creditNumber, original_invoice_number: original, status: 'creating', reason: null, plan, bill_options: options })
      if (claimErr) {
        if (claimErr.code === '23505') {
          await review(`The Hub has already made (or is making) a credit note for credit ${creditNumber} from another draft - check for a duplicate draft.`, 'skipped_duplicate')
        } else throw new Error(claimErr.message)
        continue
      }

      // 4. The credit note: one line, GST inclusive, authorised.
      const made = await accountingPut<{ CreditNotes: (XeroCreditNote & { HasErrors?: boolean })[] }>('/CreditNotes', {
        CreditNotes: [
          {
            Type: 'ACCPAYCREDIT',
            Contact: { ContactID: d.Contact.ContactID },
            Date: date,
            CreditNoteNumber: creditNumber,
            Reference: creditNumber,
            LineAmountTypes: 'Inclusive',
            Status: 'AUTHORISED',
            LineItems: [{ Description: description, Quantity: 1, UnitAmount: amount, AccountCode: ACCOUNT_CODE, TaxType: taxType }],
          },
        ],
      })
      const cn = made.CreditNotes?.[0]
      if (!cn?.CreditNoteID) throw new Error('Xero did not return the new credit note - check Xero before running again.')
      madeId = cn.CreditNoteID
      await save({ status: 'created', xero_credit_note_id: cn.CreditNoteID })
      result.created++
      const notes: string[] = []

      // Amount check, to the cent: if it's off, keep the draft and stop.
      if (round2(cn.Total) !== amount) {
        await save({ status: 'needs_review', reason: `Credit note ${creditNumber} came out at $${round2(cn.Total).toFixed(2)}, not $${amount.toFixed(2)} - check it in Xero. The draft was kept.` })
        result.review++
        continue
      }

      // The PDF onto the credit note.
      if (pdf) {
        try {
          await accountingUpload(`/CreditNotes/${cn.CreditNoteID}/Attachments/${encodeURIComponent(pdf.fileName)}`, pdf.bytes, pdf.mimeType)
          await save({ pdf_attached: true })
        } catch (e) {
          notes.push(`PDF not attached: ${problem(e)}`)
        }
      } else notes.push(pdfNote ?? 'No PDF on the draft to attach.')

      // 5. Delete the draft - the credit note was made just now.
      try {
        await accountingPost(`/Invoices/${d.InvoiceID}`, { Invoices: [{ InvoiceID: d.InvoiceID, Status: 'DELETED' }] })
        await save({ draft_deleted: true })
      } catch (e) {
        notes.push(`The draft bill couldn't be deleted (${problem(e)}) - delete it in Xero by hand.`)
      }

      // 6. Allocate.
      if ('bill' in pick) {
        try {
          await allocate(cn.CreditNoteID, pick.bill.id, amount, date > pick.bill.date ? date : pick.bill.date)
          await save({ status: 'allocated', allocated_bill_id: pick.bill.id, allocated_bill_number: pick.bill.number, reason: notes.join(' ') || null })
          result.allocated++
        } catch (e) {
          await save({ status: 'created', reason: [`Not allocated: ${problem(e)}`, ...notes].join(' ') })
          result.review++
        }
      } else {
        await save({ status: 'created', reason: [`Not allocated: ${pick.reason}`, ...notes].join(' ') })
        result.review++
      }
    } catch (e) {
      const msg = problem(e)
      await save(madeId ? { status: 'created', xero_credit_note_id: madeId, reason: msg } : { status: 'error', reason: msg })
      result.errors++
      if (msg.includes('Reconnect')) return { ...result, error: msg }
    }
  }
  return result
}

async function allocate(creditNoteId: string, billId: string, amount: number, date: string) {
  await accountingPut(`/CreditNotes/${creditNoteId}/Allocations`, { Allocations: [{ Amount: amount, Date: date, Invoice: { InvoiceID: billId } }] })
}

// "Allocate to bill…" on the review list: the credit note must exist (made
// by the Hub) and the bill must still be an approved Resene bill with
// enough owing. Live mode only.
export async function allocateCreditByHand(rowId: string, billId: string): Promise<{ error?: string }> {
  if ((await getCreditsMode()) !== 'live') return { error: 'Switch to Live to allocate in Xero.' }
  const db = createAdminClient()
  const { data: row } = await db.from('xero_supplier_credits').select('*').eq('id', rowId).single()
  if (!row?.xero_credit_note_id) return { error: 'There is no credit note for this yet.' }
  if (row.status === 'allocated') return { error: 'Already allocated.' }
  const amount = round2(Number(row.amount))
  try {
    const r = await accountingGet<{ Invoices: XeroBill[] }>(`/Invoices/${billId}`)
    const bill = r.Invoices?.[0]
    if (!bill || bill.Contact?.Name !== RESENE_CONTACT || bill.Status !== 'AUTHORISED') return { error: 'That bill is not an approved Resene Paints bill.' }
    if (round2(bill.AmountDue) < amount) return { error: `Only $${bill.AmountDue.toFixed(2)} is owing on that bill.` }
    const date = (row.credit_date as string) > day(bill.DateString) ? (row.credit_date as string) : day(bill.DateString)
    await allocate(row.xero_credit_note_id as string, billId, amount, date)
    await db
      .from('xero_supplier_credits')
      .update({ status: 'allocated', allocated_bill_id: billId, allocated_bill_number: bill.InvoiceNumber, reason: null, updated_at: new Date().toISOString() })
      .eq('id', rowId)
    return {}
  } catch (e) {
    return { error: problem(e) }
  }
}

export async function dismissCredit(rowId: string) {
  const now = new Date().toISOString()
  await createAdminClient().from('xero_supplier_credits').update({ resolved_at: now, updated_at: now }).eq('id', rowId)
}

function problem(e: unknown): string {
  const msg = e instanceof Error ? e.message : 'failed'
  if (msg === 'MISSING_INVOICE_PERMISSION' || msg === 'MISSING_ATTACHMENT_PERMISSION') return 'Reconnect Xero to allow the Hub to work with credit notes and attachments.'
  return msg
}
