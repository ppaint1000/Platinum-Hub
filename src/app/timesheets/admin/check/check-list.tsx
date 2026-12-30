'use client'

// The Timesheet Check form: one card per person, sheet beside Hub, a tick
// when it's right, and editable times when it isn't.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { dayDifferences, isTime, sheetHours, type HubDay, type SheetDay } from '@/lib/timesheets/sheetCompare'
import type { WeekFile } from '@/lib/timesheets/timesheetPhotos'
import type { ServerState } from '@/lib/timesheets/serverLink'
import type { Change } from '@/lib/timesheets/checkChanges'
import { dayOffFromNote, type DayOff } from '@/lib/timesheets/dayOff'
import type { LeaveStatus } from '@/lib/xero/leavePlan'
import { DayOffPicker } from './day-off-picker'
import { answerServerAction, assignFileAction, dismissFileAction, editNoteAction, putBackAction, getTimesheetsAction, saveDaysAction, saveReadingsAction, setCheckedAction, setDayOffAction, tickAllAction, type DayEdit } from './actions'
import { SaveToFolder } from './save-to-folder'

export type CheckPerson = {
  id: string
  name: string
  noClock: boolean
  salary: boolean
  onPayroll: boolean
  contractor: boolean
  total: number
  ticked: boolean
  changedSinceTick: boolean
  sentHours: number | null
  files: WeekFile[]
  // removed = the office took this day's times out here
  days: { date: string; hub: HubDay | null; sheet: SheetDay | null; log: Change[]; removed: boolean; off: DayOff | null; holiday: string | null; holidayPay: boolean; leave: LeaveStatus | null }[]
}
type Site = { id: string; name: string }

const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const KIND = { added: 'Added', changed: 'Changed', removed: 'Set to 0', restored: 'Put back', comment: 'Comment' }
type Day = CheckPerson['days'][number]
const wrote = (d: Day) => !!d.sheet && isTime(d.sheet.start) && isTime(d.sheet.finish)
// A working day with no hours: nothing in the Hub, and none on the sheet
// (or the office took them out).
const isMissing = (d: Day, today: string) => {
  const dow = new Date(`${d.date}T00:00:00Z`).getUTCDay()
  return !d.hub && (d.removed || !wrote(d)) && d.date <= today && dow !== 0 && dow !== 6 && !d.holiday
}
const diffsOf = (d: Day) => (d.removed || (d.off && !d.hub && !wrote(d)) ? [] : dayDifferences(d.sheet, d.hub))
const h = (n: number) => `${Math.round(n * 100) / 100} h`
const input = 'rounded-md border border-black/25 bg-white text-black px-2 py-1.5 text-sm tabular-nums'

export function CheckList(p: {
  week: string
  today: string
  folder: string
  people: CheckPerson[]
  everyone: { id: string; name: string }[]
  files: WeekFile[]
  server: ServerState
  sites: Site[]
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [readings, setReadings] = useState('')
  const run = (fn: () => Promise<{ error?: string; message?: string }>) => {
    setMessage(null)
    start(async () => {
      const r = await fn()
      setMessage(r.error ? { ok: false, text: r.error } : r.message ? { ok: true, text: r.message } : null)
      router.refresh()
    })
  }
  // A big week takes more than one go - carry on until it's all in.
  const fetchAll = async () => {
    let added = 0
    for (let go = 0; go < 8; go++) {
      const r = await getTimesheetsAction(p.week)
      if (r.error) return r
      added += r.added ?? 0
      if (!r.more) return { message: added ? `${added} new timesheet file${added === 1 ? '' : 's'}.` : 'No new timesheets in Gmail.' }
    }
    return { error: 'There are still more to get - press Get timesheets again.' }
  }
  const payroll = p.people.filter((x) => x.onPayroll)
  const others = p.people.filter((x) => !x.onPayroll)
  const unknown = p.files.filter((f) => !f.userId && !f.other)
  const extras = p.files.filter((f) => f.other)
  const done = payroll.filter((x) => x.ticked).length
  const ready = p.people.filter((x) => !x.ticked && agrees(x, p.today))
  const anySent = p.people.some((x) => x.sentHours !== null)
  const resend = p.people.some((x) => x.sentHours !== null && Math.abs(x.sentHours - x.total) >= 0.01)
  const card = (x: CheckPerson) => <PersonCard key={x.id} person={x} week={p.week} today={p.today} sites={p.sites} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-black/10 bg-white p-4">
        <button onClick={() => run(fetchAll)} disabled={pending} className="rounded-md bg-black px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {pending ? 'Working…' : 'Get timesheets from Gmail'}
        </button>
        {!p.server.name && <SaveToFolder folder={p.folder} files={p.files} />}
        {ready.length > 0 && (
          <button onClick={() => run(() => tickAllAction(ready.map((x) => x.id), p.week))} disabled={pending} className="rounded-md bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            Tick the {ready.length} that agree
          </button>
        )}
        <span className="ml-auto text-sm font-semibold" data-progress>
          {done} of {payroll.length} ticked
        </span>
        {message && <p role="status" className={`w-full text-sm font-semibold ${message.ok ? 'text-green-800' : 'text-red-700'}`}>{message.text}</p>}
      </div>

      {p.server.pending && (
        <section className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
          <p className="basis-full sm:basis-auto">
            <strong>{p.server.pending.name}</strong> wants to collect the timesheet files. Only allow it if it shows the code <strong className="tabular-nums">{p.server.pending.code}</strong>.
          </p>
          <button onClick={() => run(() => answerServerAction(p.server.pending!.code, true))} disabled={pending} className="rounded-md bg-black px-4 py-2 font-semibold text-white disabled:opacity-50">
            Allow
          </button>
          <button onClick={() => run(() => answerServerAction(p.server.pending!.code, false))} disabled={pending} className="rounded-md border border-black/20 bg-white px-4 py-2 disabled:opacity-50">
            No
          </button>
        </section>
      )}
      {(p.server.name || extras.length > 0) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-black/60">
          {p.server.name && (
            <span>
              Files save themselves to the server ({p.server.name})
              {p.server.seen && `, last checked ${new Date(p.server.seen).toLocaleString('en-NZ', { timeZone: 'Pacific/Auckland', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`}.
            </span>
          )}
          {extras.map((f) => (
            <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="underline">
              {f.name}
            </a>
          ))}
        </p>
      )}

      {unknown.length > 0 && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
          <h2 className="font-semibold">Whose timesheet is this?</h2>
          <p className="text-black/60">Pick once - the next one from the same email address goes to the same person.</p>
          <ul className="mt-2 space-y-2">
            {unknown.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3">
                <a href={f.url} target="_blank" rel="noreferrer" className="underline">
                  From {f.from || 'no name'}
                </a>
                <select defaultValue="" disabled={pending} onChange={(e) => e.target.value && run(() => (e.target.value === 'none' ? dismissFileAction(f.id) : assignFileAction(f.id, e.target.value)))} className={input} aria-label={`Whose timesheet, from ${f.from}`}>
                  <option value="">Choose…</option>
                  {p.everyone.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                  <option value="none">Not a timesheet - remove it</option>
                </select>
              </li>
            ))}
          </ul>
        </section>
      )}

      {payroll.length === 0 && <p className="text-sm text-black/60">Nobody is matched to a Xero employee yet - do that on Xero Payroll first.</p>}
      {payroll.map(card)}
      {others.length > 0 && (
        <>
          <h2 className="pt-2 font-semibold">Not on Xero payroll</h2>
          {others.map(card)}
        </>
      )}

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-black/10 bg-white p-4 text-sm">
        <Link href="/timesheets/admin/xero" className="rounded-md bg-[#13B5EA] px-4 py-2 font-semibold text-white">
          Xero Payroll →
        </Link>
        <span className={resend ? 'font-semibold text-red-700' : 'text-black/60'}>
          {resend ? 'Some hours changed after they went to Xero - send those people again.' : anySent ? 'Hours in Xero match the Hub for everyone already sent.' : 'Nothing sent to Xero for this week yet.'}
        </span>
      </div>

      <details className="text-sm text-black/60">
        <summary className="cursor-pointer">Timesheet readings (filled in by Claude)</summary>
        <textarea value={readings} onChange={(e) => setReadings(e.target.value)} rows={4} aria-label="Timesheet readings" className="mt-2 w-full rounded-md border border-black/20 p-2 font-mono text-xs" />
        <button onClick={() => run(() => saveReadingsAction(p.week, readings))} disabled={pending || !readings.trim()} className="mt-1 rounded-md border border-black/20 bg-white px-3 py-1.5 disabled:opacity-50">
          Save readings
        </button>
      </details>
    </div>
  )
}

// The timesheet has been read and every day matches the Hub.
const agrees = (x: CheckPerson, today: string) =>
  x.days.some((d) => d.sheet) && x.days.every((d) => d.leave?.state !== 'short' && diffsOf(d).length === 0 && !(x.onPayroll && !x.salary && isMissing(d, today) && !d.off))

function NoteBox(p: { note: string; disabled: boolean; label: string; onSave: (note: string) => void }) {
  const [note, setNote] = useState(p.note)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        p.onSave(note)
      }}
      className="mb-1.5 flex items-start gap-1.5"
    >
      <textarea value={note} rows={2} maxLength={500} onChange={(e) => setNote(e.target.value)} aria-label={p.label} className={`${input} min-w-56 flex-1`} />
      {note.trim() !== p.note && (
        <button type="submit" disabled={p.disabled} className="rounded-md bg-black px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
          Save note
        </button>
      )}
    </form>
  )
}

function PersonCard({ person, week, today, sites }: { person: CheckPerson; week: string; today: string; sites: Site[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  // auto = only the days that need a look. none = Hide days: nothing stays open.
  const [view, setView] = useState<'auto' | 'all' | 'none'>('auto')
  // One day opened from its own Change button.
  const [changing, setChanging] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<string, DayEdit>>({})

  const rows = person.days.map((d) => ({ ...d, diffs: diffsOf(d), missing: isMissing(d, today) }))
  const hasSheet = rows.some((r) => r.sheet)
  // Without a reading there's nothing to compare, only the Hub to look at.
  const issues = rows.filter((r) => (hasSheet || r.hub?.open ? r.diffs.length > 0 : false))
  const sheetTotal = rows.reduce((s, r) => s + (r.sheet ? sheetHours(r.sheet) : 0), 0)
  // Days on the sheet that aren't in the Hub at all (staff who don't clock).
  const toAdd = rows.filter((r) => !r.hub && !r.removed && r.sheet && isTime(r.sheet.start) && isTime(r.sheet.finish))
  // Days off with no reason recorded. Contractors and salaried staff don't need one.
  const noReason = rows.filter((r) => r.missing && !r.off && person.onPayroll && !person.salary)
  const offDays = rows.filter((r) => r.off && !r.hub)
  // Xero hasn't got the sick or annual leave to cover it.
  const short = rows.filter((r) => r.leave?.state === 'short')
  const mustAdd = person.noClock && toAdd.length > 0

  // Start from what's on the timesheet where it differs, else from the Hub.
  const startEdit = (r: (typeof rows)[number]): DayEdit => {
    const s = r.sheet && isTime(r.sheet.start) && isTime(r.sheet.finish) && r.diffs.length ? r.sheet : null
    return {
      date: r.date,
      start: s?.start ?? r.hub?.start ?? '',
      finish: s?.finish ?? r.hub?.finish ?? '',
      lunch: s?.lunch ?? r.hub?.lunch ?? 30,
      siteId: r.hub ? null : r.sheet?.siteId ?? null,
      comment: '',
      remove: false,
      keep: false,
    }
  }
  const open = editing || mustAdd || !!changing
  const valueOf = (r: (typeof rows)[number]) => edits[r.date] ?? startEdit(r)
  const isChanged = (r: (typeof rows)[number]) => {
    const v = valueOf(r)
    if (v.remove) return true
    if (!v.start && !v.finish) return false
    return !r.hub || v.start !== r.hub.start || v.finish !== r.hub.finish || v.lunch !== r.hub.lunch
  }
  // Only days whose boxes are on screen can be saved.
  const canEdit = (r: (typeof rows)[number]) => r.date <= today && (editing || changing === r.date || (mustAdd && toAdd.includes(r)))
  const changed = open ? rows.filter((r) => canEdit(r) && (isChanged(r) || valueOf(r).comment.trim())) : []
  const needsJob = changed.some((r) => !r.hub && isChanged(r) && !valueOf(r).siteId)
  const set = (r: (typeof rows)[number], patch: Partial<DayEdit>) => setEdits({ ...edits, [r.date]: { ...valueOf(r), ...patch } })

  // Picking a job also fills the other new days at the same place of work.
  const pickJob = (r: (typeof rows)[number], siteId: string | null) => {
    const place = r.sheet?.place?.trim().toLowerCase()
    const next = { ...edits, [r.date]: { ...valueOf(r), siteId } }
    for (const o of rows) {
      if (o === r || o.hub || !place || o.sheet?.place?.trim().toLowerCase() !== place) continue
      const v = next[o.date] ?? valueOf(o)
      if (!v.siteId) next[o.date] = { ...v, siteId }
    }
    setEdits(next)
  }

  const run = (fn: () => Promise<{ error?: string }>) => {
    setError('')
    start(async () => {
      const r = await fn()
      if (r.error) setError(r.error)
      else {
        setEditing(false)
        setEdits({})
        setChanging(null)
      }
      router.refresh()
    })
  }

  // Saves one thing on its own, without closing or clearing the times being edited.
  const save = (fn: () => Promise<{ error?: string }>) => {
    setError('')
    start(async () => {
      const r = await fn()
      if (r.error) setError(r.error)
      router.refresh()
    })
  }

  // Only the days that need a look, unless they're all asked for.
  const listed = rows.filter((r) => {
    if (editing) return r.hub || r.sheet || r.date <= today
    if (changing === r.date) return true
    if (view === 'none') return false
    if (view === 'all') return r.hub || r.sheet || r.log.length > 0 || r.holidayPay || r.off || r.missing
    return !person.ticked && (r.log.length > 0 || noReason.includes(r) || offDays.includes(r) || (person.salary && r.missing) || issues.includes(r) || (mustAdd && toAdd.includes(r)))
  })

  const status = person.ticked
    ? short.length
      ? { text: `Checked - not enough ${short[0].leave!.kind} leave`, cls: 'bg-red-100 text-red-900' }
      : { text: 'Checked', cls: 'bg-green-100 text-green-900' }
    : mustAdd
      ? { text: `${toAdd.length} day${toAdd.length === 1 ? '' : 's'} to add to the Hub`, cls: 'bg-amber-100 text-amber-900' }
      : issues.length
        ? { text: `${issues.length} day${issues.length === 1 ? '' : 's'} to look at`, cls: 'bg-red-100 text-red-900' }
        : short.length
          ? { text: `Not enough ${short[0].leave!.kind} leave`, cls: 'bg-red-100 text-red-900' }
        : noReason.length
          ? { text: `${noReason.length} day${noReason.length === 1 ? '' : 's'} with no reason`, cls: 'bg-amber-100 text-amber-900' }
          : person.salary && !person.total
            ? { text: 'Salary', cls: 'bg-black/5 text-black/70' }
            : hasSheet
              ? { text: 'Sheet and Hub agree', cls: 'bg-green-50 text-green-900' }
              : person.files.length
                ? { text: 'Sheet not read yet', cls: 'bg-black/5 text-black/70' }
                : !person.total && offDays.length
                  ? { text: 'Off', cls: 'bg-green-50 text-green-900' }
                  : { text: person.total || person.noClock ? 'No timesheet emailed' : 'No timesheet, no hours', cls: 'bg-black/5 text-black/70' }

  return (
    <section data-person={person.name} className={`rounded-lg border bg-white p-4 ${person.ticked ? 'border-green-300' : 'border-black/10'}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 font-semibold">
          <input
            type="checkbox"
            className="h-5 w-5 accent-green-700"
            checked={person.ticked}
            disabled={pending || (!person.ticked && (mustAdd || changed.length > 0))}
            onChange={(e) => run(() => setCheckedAction(person.id, week, e.target.checked))}
            aria-label={`${person.name} is correct`}
          />
          {person.name}
        </label>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${status.cls}`}>{status.text}</span>
        {person.contractor && <span className="text-xs text-black/60">Contractor</span>}
        {person.noClock && <span className="text-xs text-black/60">Doesn&apos;t clock in</span>}
        <span className="text-sm tabular-nums text-black/70">
          {hasSheet && <>Sheet {h(sheetTotal)} · </>}Hub {h(person.total)}
          {rows.some((r) => r.holidayPay && !r.hub) && <> · Public holiday {h(rows.filter((r) => r.holidayPay && !r.hub).length * 8)}</>}
          {rows.some((r) => r.removed) && <> · Set to 0: {rows.flatMap((r, i) => (r.removed ? [DAY[i]] : [])).join(', ')}</>}
          {offDays.length > 0 && <> · {[...new Set(offDays.map((r) => r.off!.label))].map((l) => `${l}: ${offDays.filter((r) => r.off!.label === l).map((r) => DAY[rows.indexOf(r)]).join(', ')}`).join(' · ')}</>}
        </span>
        <span className="ml-auto flex flex-wrap gap-3 text-sm">
          {person.files.map((f, i) => (
            <span key={f.id} className="whitespace-nowrap">
              <a href={f.url} target="_blank" rel="noreferrer" className="underline">
                Timesheet{person.files.length > 1 ? ` ${i + 1}` : ''}
              </a>
              {person.files.length > 1 && (
                <button
                  disabled={pending}
                  onClick={() => confirm(`Remove timesheet ${i + 1} from ${person.name}'s card? The email stays in Gmail.`) && save(() => dismissFileAction(f.id))}
                  aria-label={`Remove timesheet ${i + 1} for ${person.name}`}
                  title="Remove this copy"
                  className="ml-1 px-1 text-red-700"
                >
                  ✕
                </button>
              )}
            </span>
          ))}
          {!editing && view !== 'all' && rows.some((r) => r.hub || r.sheet || r.log.length > 0 || r.holidayPay || r.off || r.missing) && (
            <button onClick={() => setView('all')} className="underline">
              Show all days
            </button>
          )}
          {!editing && listed.length > 0 && (
            <button
              onClick={() => {
                setView('none')
                setChanging(null)
                setEdits({})
              }}
              className="underline"
            >
              Hide days
            </button>
          )}
          <button
            onClick={() => {
              setEditing(!editing)
              setChanging(null)
              setEdits({})
              setError('')
            }}
            className="underline"
          >
            {editing ? 'Cancel' : 'Edit times'}
          </button>
        </span>
      </div>
      {person.changedSinceTick && <p className="mt-1 text-xs font-semibold text-amber-800">The hours changed after this was ticked - check it again.</p>}
      {person.sentHours !== null && Math.abs(person.sentHours - person.total) >= 0.01 && (
        <p className="mt-1 text-xs font-semibold text-red-700">
          Xero has {h(person.sentHours)}, the Hub has {h(person.total)} - send to Xero again.
        </p>
      )}

      {listed.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm tabular-nums">
            <thead>
              <tr className="text-left text-xs text-black/60">
                <th className="py-1 pr-3 font-medium">Day</th>
                <th className="py-1 pr-3 font-medium">Timesheet</th>
                <th className="py-1 pr-3 font-medium">Hub clock in - out</th>
                <th className="py-1 pr-3 text-right font-medium">Xero hours</th>
                <th className="py-1 pl-3 font-medium">{open ? 'Change the Hub to' : 'What\u2019s different / reason'}</th>
              </tr>
            </thead>
            <tbody>
              {listed.map((r) => {
                const i = rows.indexOf(r)
                const flag = !person.ticked && issues.includes(r)
                const v = valueOf(r)
                // Set to 0: its note can still be added to.
                const zeroed = r.removed ? r.log.findLast((c) => c.kind === 'removed') : undefined
                const day = `${DAY[i]} ${Number(r.date.slice(8))}/${Number(r.date.slice(5, 7))}`
                return (
                  <tr key={r.date} className={`border-t border-black/5 align-top ${flag ? 'bg-red-50' : ''}`}>
                    <td className="py-1.5 pr-3 font-medium whitespace-nowrap">{day}</td>
                    <td className="py-1.5 pr-3">
                      {r.sheet && isTime(r.sheet.start) && isTime(r.sheet.finish) ? `${r.sheet.start}-${r.sheet.finish}, ${r.sheet.lunch} min` : r.sheet?.note ?? '-'}
                      {r.sheet?.note && isTime(r.sheet.start) && <span className="block text-xs text-amber-800">{r.sheet.note}</span>}
                      {r.sheet?.place && <span className="block text-xs text-black/60">{r.sheet.place}</span>}
                    </td>
                    <td className="py-1.5 pr-3">
                      {r.hub ? `${r.hub.start}-${r.hub.finish || 'still on'}, ${r.hub.lunch} min` : '-'}
                      {r.hub && <span className="block text-xs text-black/60">{r.hub.sites}</span>}
                      {r.hub && !editing && changing !== r.date && (
                        <span className="mt-1 flex gap-2">
                          <button
                            onClick={() => {
                              const written = dayOffFromNote(r.sheet?.note)
                              run(async () => {
                                const saved = await saveDaysAction(person.id, week, [{ ...startEdit(r), comment: written ? r.sheet!.note! : '', remove: true }], person.ticked)
                                // Their timesheet already says why they were off.
                                return saved.error || !written || r.off ? saved : setDayOffAction(person.id, week, r.date, written, 'From their timesheet')
                              })
                            }}
                            disabled={pending}
                            aria-label={`${person.name} ${day} set to 0`}
                            className="rounded-md border border-red-700/40 bg-white px-2.5 py-1 text-xs font-semibold text-red-700"
                          >
                            {pending ? 'Saving…' : 'Set to 0'}
                          </button>
                          <button
                            onClick={() => {
                              setChanging(r.date)
                              setEdits({ ...edits, [r.date]: startEdit(r) })
                              setError('')
                            }}
                            disabled={pending}
                            aria-label={`${person.name} ${day} change times`}
                            className="rounded-md border border-black/25 bg-white px-2.5 py-1 text-xs font-semibold"
                          >
                            Change
                          </button>
                        </span>
                      )}
                      {r.log.map((c, k) => (
                        <span key={c.id} className="mt-1 block max-w-72 text-xs text-sky-900">
                          {KIND[c.kind]} by {c.by.split(' ')[0]}
                          {c.kind === 'removed' && !c.comment?.startsWith('Was ') && <> ({c.summary.replace(' → removed', '')})</>}
                          {c.comment && <strong>: {c.comment}</strong>}
                          {r.removed && c.kind === 'removed' && !r.log.slice(k + 1).some((l) => l.kind === 'removed') && (
                            <button onClick={() => run(() => putBackAction(c.id))} disabled={pending} className="ml-1 underline">
                              Put back
                            </button>
                          )}
                        </span>
                      ))}
                    </td>
                    <td className="py-1.5 pr-3 text-right">{r.hub ? r.hub.hours : r.removed ? 0 : '-'}</td>
                    <td className="py-1.5 pl-3">
                      {canEdit(r) ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {v.remove ? (
                            <span className="font-semibold text-red-800">
                              Will be set to 0{' '}
                              <button onClick={() => set(r, { remove: false })} className="ml-1 text-xs font-normal text-black underline">
                                Undo
                              </button>
                            </span>
                          ) : (
                            <>
                          <input type="time" value={v.start} onChange={(e) => set(r, { start: e.target.value })} className={input} aria-label={`${person.name} ${day} start`} />
                          <input type="time" value={v.finish} onChange={(e) => set(r, { finish: e.target.value })} className={input} aria-label={`${person.name} ${day} finish`} />
                          <label className="flex items-center gap-1 text-xs text-black/60">
                            <input type="number" min={0} step={5} value={v.lunch} onChange={(e) => set(r, { lunch: Number(e.target.value) || 0 })} className={`${input} w-16`} aria-label={`${person.name} ${day} lunch minutes`} />
                            min lunch
                          </label>
                          {r.hub && !r.hub.open && isChanged(r) && (
                            <button onClick={() => set(r, { start: r.hub!.start, finish: r.hub!.finish, lunch: r.hub!.lunch })} className="text-xs underline">
                              Keep the Hub&apos;s times
                            </button>
                          )}
                          {!r.hub && (v.start || v.finish) && (
                            <select value={v.siteId ?? ''} onChange={(e) => pickJob(r, e.target.value || null)} className={`${input} max-w-56 ${v.siteId ? '' : 'border-amber-500 bg-amber-50'}`} aria-label={`${person.name} ${day} job`}>
                              <option value="">Which job?</option>
                              {sites.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          )}
                          {r.hub && (
                            <button onClick={() => set(r, { remove: true })} className="text-xs font-semibold text-red-700 underline">
                              Set to 0
                            </button>
                          )}
                            </>
                          )}
                          {(r.hub || r.sheet || v.start) && (
                            <input
                              type="text"
                              value={v.comment}
                              maxLength={500}
                              onChange={(e) => set(r, { comment: e.target.value })}
                              placeholder={v.remove ? 'Why? e.g. Went home sick' : 'Comment (office only)'}
                              className={`${input} w-full`}
                              aria-label={`${person.name} ${day} comment`}
                            />
                          )}
                        </div>
                      ) : (
                        flag && !r.missing && <span className="font-semibold text-red-800">{r.diffs.join(', ')}</span>
                      )}
                      {zeroed && (
                        <NoteBox key={zeroed.comment ?? ''} note={zeroed.comment ?? ''} disabled={pending} label={`${person.name} ${day} note`} onSave={(note) => save(() => editNoteAction(zeroed.id, note))} />
                      )}
                      {!r.hub && r.holiday && (
                        <span className="text-black/60">
                          {r.holiday}
                          {r.holidayPay && <strong className="text-sky-900"> - public holiday, 8 h</strong>}
                        </span>
                      )}
                      {!r.hub && !r.holiday && (r.missing || r.off || editing) && r.date <= today && (
                        <div className={open ? 'mt-1.5' : ''}>
                          <DayOffPicker
                            key={r.off ? `${r.off.label}|${r.off.comment}` : 'none'}
                            off={r.off}
                            note={r.sheet?.note ?? null}
                            salary={person.salary}
                            disabled={pending}
                            label={`${person.name} ${day} reason for no hours`}
                            onSave={(value, text) => save(() => setDayOffAction(person.id, week, r.date, value, text))}
                          />
                          {r.leave && r.off && (
                            <span className={`mt-1 block text-xs ${r.leave.state === 'short' ? 'font-semibold text-red-700' : r.leave.state === 'problem' ? 'text-amber-800' : 'text-black/60'}`}>
                              {r.leave.message}
                              {r.leave.state === 'short' && ' - change it to Unpaid leave, or sort it in Xero first'}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {open && listed.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            onClick={() => run(() => saveDaysAction(person.id, week, changed.map((r) => ({ ...valueOf(r), keep: !isChanged(r) })), editing || mustAdd || person.ticked))}
            disabled={pending || !changed.length || needsJob}
            className="rounded-md bg-black px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending ? 'Saving…' : `${changed.length && changed.every((r) => valueOf(r).remove) ? 'Set to 0:' : changed.length && changed.every((r) => !r.hub) ? 'Add' : 'Save'} ${changed.length} day${changed.length === 1 ? '' : 's'}${editing || mustAdd ? ' and tick' : ''}`}
          </button>
          {changing && (
            <button onClick={() => { setChanging(null); setEdits({}) }} className="text-sm underline">
              Cancel
            </button>
          )}
          {needsJob && <span className="text-sm text-amber-800">Choose the job for each new day.</span>}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{error}</p>}
    </section>
  )
}
