'use client'

// The Timesheet Check form: one card per person, sheet beside Hub, a tick
// when it's right, and editable times when it isn't.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { dayDifferences, isTime, sheetHours, type HubDay, type SheetDay } from '@/lib/timesheets/sheetCompare'
import type { WeekFile } from '@/lib/timesheets/timesheetPhotos'
import type { ServerState } from '@/lib/timesheets/serverLink'
import { answerServerAction, assignFileAction, dismissFileAction, getTimesheetsAction, saveDaysAction, saveReadingsAction, setCheckedAction, tickAllAction, type DayEdit } from './actions'
import { SaveToFolder } from './save-to-folder'

export type CheckPerson = {
  id: string
  name: string
  noClock: boolean
  onPayroll: boolean
  total: number
  ticked: boolean
  changedSinceTick: boolean
  sentHours: number | null
  files: WeekFile[]
  days: { date: string; hub: HubDay | null; sheet: SheetDay | null }[]
}
type Site = { id: string; name: string }

const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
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
  const ready = p.people.filter((x) => !x.ticked && agrees(x))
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
const agrees = (x: CheckPerson) => x.days.some((d) => d.sheet) && x.days.every((d) => dayDifferences(d.sheet, d.hub).length === 0)

function PersonCard({ person, week, today, sites }: { person: CheckPerson; week: string; today: string; sites: Site[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [edits, setEdits] = useState<Record<string, DayEdit>>({})

  const rows = person.days.map((d) => ({ ...d, diffs: dayDifferences(d.sheet, d.hub) }))
  const hasSheet = rows.some((r) => r.sheet)
  // Without a reading there's nothing to compare, only the Hub to look at.
  const issues = rows.filter((r) => (hasSheet || r.hub?.open ? r.diffs.length > 0 : false))
  const sheetTotal = rows.reduce((s, r) => s + (r.sheet ? sheetHours(r.sheet) : 0), 0)
  // Days on the sheet that aren't in the Hub at all (staff who don't clock).
  const toAdd = rows.filter((r) => !r.hub && r.sheet && isTime(r.sheet.start) && isTime(r.sheet.finish))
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
    }
  }
  const open = editing || mustAdd
  const valueOf = (r: (typeof rows)[number]) => edits[r.date] ?? startEdit(r)
  const isChanged = (r: (typeof rows)[number]) => {
    const v = valueOf(r)
    if (!v.start && !v.finish) return false
    return !r.hub || v.start !== r.hub.start || v.finish !== r.hub.finish || v.lunch !== r.hub.lunch
  }
  const changed = open ? rows.filter((r) => r.date <= today && isChanged(r)) : []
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
      }
      router.refresh()
    })
  }

  // Only the days that need a look, unless they're all asked for.
  const listed = rows.filter((r) => {
    if (editing) return r.hub || r.sheet || r.date <= today
    if (showAll) return r.hub || r.sheet
    return !person.ticked && (issues.includes(r) || (mustAdd && toAdd.includes(r)))
  })

  const status = person.ticked
    ? { text: 'Checked', cls: 'bg-green-100 text-green-900' }
    : mustAdd
      ? { text: `${toAdd.length} day${toAdd.length === 1 ? '' : 's'} to add to the Hub`, cls: 'bg-amber-100 text-amber-900' }
      : issues.length
        ? { text: `${issues.length} day${issues.length === 1 ? '' : 's'} to look at`, cls: 'bg-red-100 text-red-900' }
        : hasSheet
          ? { text: 'Sheet and Hub agree', cls: 'bg-green-50 text-green-900' }
          : person.files.length
            ? { text: 'Sheet not read yet', cls: 'bg-black/5 text-black/70' }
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
        {person.noClock && <span className="text-xs text-black/60">Doesn&apos;t clock in</span>}
        <span className="text-sm tabular-nums text-black/70">
          {hasSheet && <>Sheet {h(sheetTotal)} · </>}Hub {h(person.total)}
        </span>
        <span className="ml-auto flex flex-wrap gap-3 text-sm">
          {person.files.map((f, i) => (
            <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="underline">
              Timesheet{person.files.length > 1 ? ` ${i + 1}` : ''}
            </a>
          ))}
          {!editing && rows.some((r) => r.hub || r.sheet) && (
            <button onClick={() => setShowAll(!showAll)} className="underline">
              {showAll ? 'Hide days' : 'Show all days'}
            </button>
          )}
          {!mustAdd && (
            <button
              onClick={() => {
                setEditing(!editing)
                setEdits({})
                setError('')
              }}
              className="underline"
            >
              {editing ? 'Cancel' : 'Edit times'}
            </button>
          )}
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
                <th className="py-1 pl-3 font-medium">{open ? 'Change the Hub to' : 'What\u2019s different'}</th>
              </tr>
            </thead>
            <tbody>
              {listed.map((r) => {
                const i = rows.indexOf(r)
                const flag = !person.ticked && issues.includes(r)
                const v = valueOf(r)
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
                    </td>
                    <td className="py-1.5 pr-3 text-right">{r.hub ? r.hub.hours : '-'}</td>
                    <td className="py-1.5 pl-3">
                      {open && r.date <= today ? (
                        <div className="flex flex-wrap items-center gap-1.5">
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
                        </div>
                      ) : (
                        flag && <span className="font-semibold text-red-800">{r.diffs.join(', ')}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            onClick={() => run(() => saveDaysAction(person.id, week, changed.map(valueOf)))}
            disabled={pending || !changed.length || changed.some((r) => !r.hub && !valueOf(r).siteId)}
            className="rounded-md bg-black px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending ? 'Saving…' : `${changed.every((r) => !r.hub) && changed.length ? 'Add' : 'Save'} ${changed.length} day${changed.length === 1 ? '' : 's'} to the Hub and tick`}
          </button>
          {changed.some((r) => !r.hub && !valueOf(r).siteId) && <span className="text-sm text-amber-800">Choose the job for each new day.</span>}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{error}</p>}
    </section>
  )
}
