// Timesheets → Timesheet Photos → Fix a day. The weekly "Timesheet check"
// email links here for each day where a painter's emailed timesheet
// (JPG/PDF) doesn't match what they clocked. It shows both side by side and
// puts the sheet's times into the Hub in one click - or leave it as it is.
// Admins only.
//
// ?person=<full name, email or id>&date=YYYY-MM-DD&start=HH:MM&finish=HH:MM&break=30
import Link from 'next/link'
import { requireAdmin } from '@/lib/timesheets/authGuards'
import { createAdminClient } from '@/lib/supabase/admin'
import { addDays, nzTimeString, nzDayStartUtcIso, nzDayEndUtcIso, formatNZDay } from '@/lib/timesheets/formatNZ'
import { applyTimesheetTimes } from './actions'

type Params = { person?: string; user?: string; date?: string; start?: string; finish?: string; break?: string; done?: string; error?: string }

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const isTime = (t?: string) => !!t && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
// "7:30" -> "07:30", "1530" -> "15:30".
function normTime(t?: string) {
  if (!t) return undefined
  const m = t.trim().match(/^(\d{1,2})[:.]?(\d{2})$/)
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : t
}
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const hrs = (n: number) => `${(Math.round(n * 100) / 100).toFixed(2)} h`

export default async function FixDayPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdmin()
  const q = await searchParams
  const date = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : ''
  const start = normTime(q.start)
  const finish = normTime(q.finish)
  const lunch = Math.max(0, parseInt(q.break ?? '', 10) || 0)
  const who = (q.person ?? q.user ?? '').trim()

  const db = createAdminClient()
  const { data: people } = await db
    .from('profiles')
    .select('id, full_name, email')
    .is('deleted_at', null)
    .returns<{ id: string; full_name: string | null; email: string | null }[]>()
  const lc = who.toLowerCase()
  const person =
    (people ?? []).find((p) => p.id === who) ??
    (people ?? []).find((p) => (p.email ?? '').toLowerCase() === lc) ??
    (people ?? []).find((p) => (p.full_name ?? '').toLowerCase() === lc)

  if (!person || !date || !isTime(start) || !isTime(finish)) {
    return (
      <div className="max-w-xl space-y-3">
        <h1 className="text-2xl font-semibold">Fix a day</h1>
        <p className="text-sm text-red-700">
          {!person ? `Couldn't find "${who || 'nobody given'}" in the Hub.` : 'The date or the timesheet times in this link are missing or not valid.'}
        </p>
        <Link href="/timesheets/admin/timesheet-photos/hours" className="text-sm underline">
          Go to Hub hours
        </Link>
      </div>
    )
  }

  const [{ data: entries }, { data: sites }] = await Promise.all([
    db
      .from('timesheet_entries')
      .select('id, clock_in_at, clock_out_at, break_minutes, notes, site_id, sites(name)')
      .eq('user_id', person.id)
      .gte('clock_in_at', nzDayStartUtcIso(date))
      .lte('clock_in_at', nzDayEndUtcIso(date))
      .order('clock_in_at'),
    db.from('sites').select('id, name').eq('is_active', true).order('name'),
  ])
  const shifts = (entries ?? []).map((e) => {
    const site = Array.isArray(e.sites) ? e.sites[0] : e.sites
    const out = e.clock_out_at as string | null
    const h = out ? (Date.parse(out) - Date.parse(e.clock_in_at as string)) / 3600000 - (e.break_minutes ?? 0) / 60 : null
    return {
      id: e.id as string,
      site: (site as { name: string } | null)?.name ?? 'Unknown site',
      siteId: e.site_id as string,
      start: nzTimeString(e.clock_in_at as string),
      finish: out ? nzTimeString(out) : 'still clocked in',
      lunch: (e.break_minutes ?? 0) as number,
      hours: h,
    }
  })
  const hubHours = shifts.reduce((s, x) => s + (x.hours ?? 0), 0)
  const sheetHours = (mins(finish!) - mins(start!) - lunch) / 60
  const same =
    shifts.length > 0 &&
    shifts[0].start === start &&
    shifts[shifts.length - 1].finish === finish &&
    shifts.reduce((s, x) => s + x.lunch, 0) === lunch

  const weekEnd = addDays(date, (7 - new Date(`${date}T00:00:00Z`).getUTCDay()) % 7)
  const self = `/timesheets/admin/timesheet-photos/fix?person=${encodeURIComponent(person.full_name ?? person.id)}&date=${date}&start=${start}&finish=${finish}&break=${lunch}`
  const dayLabel = `${DAY[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${formatNZDay(date)}`

  const hidden = (
    <>
      <input type="hidden" name="user_id" value={person.id} />
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="start" value={start} />
      <input type="hidden" name="finish" value={finish} />
      <input type="hidden" name="break_minutes" value={lunch} />
      <input type="hidden" name="back" value={self} />
    </>
  )

  return (
    <div className="max-w-2xl space-y-4">
      <Link href={`/timesheets/admin/timesheet-photos/hours?week=${weekEnd}`} className="text-sm underline">
        ← Hub hours for the week
      </Link>
      <h1 className="text-2xl font-semibold">
        {person.full_name} - {dayLabel}
      </h1>

      {q.done && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Done - the Hub now has the timesheet&apos;s times.</p>}
      {q.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{q.error}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        <section className="rounded-lg border border-black/10 bg-white p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-black/50">Emailed timesheet</h2>
          <p className="mt-1 text-lg tabular-nums">
            {start} - {finish}
          </p>
          <p className="text-sm text-black/60">Lunch {lunch} min</p>
          <p className="mt-1 font-semibold tabular-nums">{hrs(sheetHours)}</p>
        </section>
        <section className={`rounded-lg border p-4 ${same ? 'border-black/10 bg-white' : 'border-amber-300 bg-amber-50'}`}>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-black/50">In the Hub (clocked)</h2>
          {shifts.length === 0 ? (
            <p className="mt-1 text-sm">No shift this day.</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm tabular-nums">
              {shifts.map((s) => (
                <li key={s.id}>
                  {s.start} - {s.finish}, lunch {s.lunch} min · {s.site}{' '}
                  <Link href={`/timesheets/admin/reports/${s.id}/edit?returnTo=${encodeURIComponent(self)}`} className="underline">
                    Edit
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 font-semibold tabular-nums">{hrs(hubHours)}</p>
        </section>
      </div>

      {same ? (
        <p className="text-sm text-black/60">These match - nothing to change.</p>
      ) : shifts.length === 1 ? (
        <form action={applyTimesheetTimes} className="space-y-2">
          {hidden}
          <input type="hidden" name="mode" value="one" />
          <input type="hidden" name="first_id" value={shifts[0].id} />
          <button className="rounded-md bg-black px-4 py-2 text-sm font-medium text-white">
            Change the Hub to {start} - {finish}, lunch {lunch} min
          </button>
          <p className="text-xs text-black/50">Keeps the site ({shifts[0].site}). Adds a note to the shift that it was changed to match the timesheet.</p>
        </form>
      ) : shifts.length > 1 ? (
        <form action={applyTimesheetTimes} className="space-y-2">
          {hidden}
          <input type="hidden" name="mode" value="span" />
          <input type="hidden" name="first_id" value={shifts[0].id} />
          <input type="hidden" name="last_id" value={shifts[shifts.length - 1].id} />
          <button className="rounded-md bg-black px-4 py-2 text-sm font-medium text-white">
            Start the first shift at {start} and finish the last at {finish}
          </button>
          <p className="text-xs text-black/50">
            They moved between sites, so only the first start, the last finish and the lunch (on the first shift) change. Use Edit above for anything in between.
          </p>
        </form>
      ) : (
        <form action={applyTimesheetTimes} className="space-y-2">
          {hidden}
          <input type="hidden" name="mode" value="add" />
          <label className="block text-sm font-medium" htmlFor="site_id">
            Site / job
          </label>
          <select id="site_id" name="site_id" required className="w-full rounded-md border border-black/20 px-3 py-2">
            <option value="">Choose…</option>
            {(sites ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button className="rounded-md bg-black px-4 py-2 text-sm font-medium text-white">
            Add shift {start} - {finish}, lunch {lunch} min
          </button>
        </form>
      )}
      <p className="text-sm">
        <Link href={`/timesheets/admin/timesheet-photos/hours?week=${weekEnd}`} className="underline">
          Leave the Hub as it is
        </Link>
      </p>
    </div>
  )
}
