// Timesheets → Supervisor Visits: hours the supervisor's vehicle spent at
// each job, per day and for the week, from the AVS tracker's daily report
// (src/lib/fleet/avsVisits.ts), plus travel time. Information only - these
// hours don't go on timesheets, payroll or job budgets. Admins only.
// ?week=YYYY-MM-DD (a Sunday), defaults to this week.
import Link from 'next/link'
import { requireAdmin } from '@/lib/timesheets/authGuards'
import { createAdminClient } from '@/lib/supabase/admin'
import { addDays, nzTimeString, nzTodayDateString } from '@/lib/timesheets/formatNZ'
import { recentWeekEndings, weekEndingLabel } from '@/lib/timesheets/timesheetPhotos'
import { loadSites, weekSummary } from '@/lib/fleet/avsVisits'
import { reimportWeek, setVisitSite } from './actions'

// Reading a week of AVS emails can take a while.
export const maxDuration = 60

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MATCH_LABEL: Record<string, string> = {
  auto: 'Matched by address',
  office: 'Office',
  remembered: 'Picked before for this address',
  manual: 'Picked',
  several: 'Several jobs at this address - check',
  none: 'No job at this address',
  ignored: 'Not a job',
}
const h = (n: number) => (n > 0.004 ? n.toFixed(2) : '-')

export default async function SupervisorVisitsPage({ searchParams }: { searchParams: Promise<{ week?: string; plate?: string; msg?: string }> }) {
  await requireAdmin()
  const { week: asked, plate: askedPlate, msg } = await searchParams
  const today = nzTodayDateString()
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay()
  const thisSunday = addDays(today, dow === 0 ? 0 : 7 - dow)
  const weeks = [thisSunday, ...recentWeekEndings(7)]
  const week = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && new Date(`${asked}T00:00:00Z`).getUTCDay() === 0 ? asked : thisSunday
  const monday = addDays(week, -6)

  const db = createAdminClient()
  const { data: vehicles, error } = await db
    .from('avs_vehicles')
    .select('plate, label, driver:profiles(full_name)')
    .eq('is_active', true)
    .order('plate')
    .returns<{ plate: string; label: string | null; driver: { full_name: string } | null }[]>()
  if (error) {
    return (
      <div className="max-w-3xl space-y-2">
        <h1 className="text-2xl font-semibold">Supervisor visits</h1>
        <p className="text-sm text-red-700">Run supabase/avs_vehicle_visits.sql in the Supabase SQL Editor first.</p>
      </div>
    )
  }
  const vehicle = (vehicles ?? []).find((v) => v.plate === askedPlate) ?? vehicles?.[0]
  if (!vehicle) return <p className="text-sm">No tracked vehicles set up.</p>

  const [summary, sites] = await Promise.all([weekSummary(vehicle.plate, monday, db), loadSites(db)])
  const siteById = new Map(sites.map((s) => [s.id, s]))
  const siteName = (id: string | null) => (id ? (siteById.get(id)?.name ?? 'Unknown site') : '')
  const choosable = sites.filter((s) => s.is_active || s.is_office).sort((a, b) => Number(!!b.is_office) - Number(!!a.is_office) || a.name.localeCompare(b.name))

  const jobRows = summary.sites.filter((r) => !siteById.get(r.siteId)?.is_office)
  const officeRows = summary.sites.filter((r) => siteById.get(r.siteId)?.is_office)
  const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0)
  const jobsByDay = summary.days.map((_, i) => sum(jobRows.map((r) => r.byDay[i])))
  const toCheck = summary.visits.filter((v) => v.match === 'none' || v.match === 'several')
  const qs = (w: string) => `?week=${w}&plate=${encodeURIComponent(vehicle.plate)}`

  return (
    <div className="max-w-6xl space-y-4">
      <h1 className="text-2xl font-semibold">
        Supervisor visits - {vehicle.plate}
        {vehicle.driver ? ` (${vehicle.driver.full_name})` : ''}
      </h1>
      <p className="text-sm text-black/60">
        Hours the vehicle was parked at each job, from the AVS daily report (read each morning for the day before). Stops under 5 minutes are left out.
        Travel between jobs = driving from the first work stop of the day to the last; the drive from and to home is shown separately. These hours
        are for information only - they don&apos;t go on timesheets, payroll or job budgets.
      </p>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {weeks.map((w) => (
          <Link
            key={w}
            href={qs(w)}
            className={`rounded-full border px-3 py-1 ${w === week ? 'border-black bg-black text-white' : 'border-black/20'}`}
          >
            w/e {weekEndingLabel(w)}
          </Link>
        ))}
        {(vehicles ?? []).length > 1 &&
          vehicles!.map((v) => (
            <Link key={v.plate} href={`?week=${week}&plate=${v.plate}`} className="rounded-full border border-black/20 px-3 py-1">
              {v.plate}
            </Link>
          ))}
        <form action={reimportWeek}>
          <input type="hidden" name="monday" value={monday} />
          <button className="rounded-full border border-black/20 px-3 py-1 hover:bg-black/5">Read this week&apos;s AVS reports again</button>
        </form>
      </div>

      {msg && <p className="rounded-lg bg-black/5 p-3 text-sm">AVS reports read - {msg}</p>}

      <section className="overflow-x-auto rounded-lg border border-black/10 bg-white p-4">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-black/50">
              <th className="py-1 pr-2">Job</th>
              {summary.days.map((d, i) => (
                <th key={d} className="py-1 pr-2 text-right">
                  {DAY_NAMES[i]} {d.slice(8, 10)}/{d.slice(5, 7)}
                </th>
              ))}
              <th className="py-1 text-right">Week</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {jobRows.length === 0 && (
              <tr>
                <td colSpan={9} className="py-2 text-black/60">
                  No job visits this week{toCheck.length ? ' - pick the jobs for the stops below' : ''}.
                </td>
              </tr>
            )}
            {jobRows.map((r) => (
              <tr key={r.siteId} className="border-t border-black/5">
                <td className="py-1 pr-2">{siteName(r.siteId)}</td>
                {r.byDay.map((n, i) => (
                  <td key={i} className="py-1 pr-2 text-right">{h(n)}</td>
                ))}
                <td className="py-1 text-right font-semibold">{h(r.total)}</td>
              </tr>
            ))}
            <tr className="border-t border-black/20 font-semibold">
              <td className="py-1 pr-2">All jobs</td>
              {jobsByDay.map((n, i) => (
                <td key={i} className="py-1 pr-2 text-right">{h(n)}</td>
              ))}
              <td className="py-1 text-right">{h(sum(jobsByDay))}</td>
            </tr>
            <tr className="border-t border-black/5">
              <td className="py-1 pr-2">Travel between jobs</td>
              {summary.travelBetween.map((n, i) => (
                <td key={i} className="py-1 pr-2 text-right">{h(n)}</td>
              ))}
              <td className="py-1 text-right font-semibold">{h(sum(summary.travelBetween))}</td>
            </tr>
            {officeRows.map((r) => (
              <tr key={r.siteId} className="border-t border-black/5 text-black/70">
                <td className="py-1 pr-2">{siteName(r.siteId)} (vehicle parked)</td>
                {r.byDay.map((n, i) => (
                  <td key={i} className="py-1 pr-2 text-right">{h(n)}</td>
                ))}
                <td className="py-1 text-right">{h(r.total)}</td>
              </tr>
            ))}
            <tr className="border-t border-black/5 text-black/70">
              <td className="py-1 pr-2">Driving from/to home</td>
              {summary.travelHome.map((n, i) => (
                <td key={i} className="py-1 pr-2 text-right">{h(n)}</td>
              ))}
              <td className="py-1 text-right">{h(sum(summary.travelHome))}</td>
            </tr>
          </tbody>
        </table>
      </section>

      {toCheck.length > 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {toCheck.length} stop{toCheck.length === 1 ? '' : 's'} need a job picked (marked below). Pick &quot;Every stop here&quot; and the Hub
          remembers it for that address.
        </p>
      )}

      <section className="overflow-x-auto rounded-lg border border-black/10 bg-white p-4">
        <h2 className="mb-2 font-semibold">Every stop this week</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-black/50">
              <th className="py-1 pr-2">Day</th>
              <th className="py-1 pr-2">Arrived</th>
              <th className="py-1 pr-2">Left</th>
              <th className="py-1 pr-2 text-right">Hours</th>
              <th className="py-1 pr-2">Address (AVS)</th>
              <th className="py-1 pr-2">Job</th>
              <th className="py-1">Change</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {summary.visits.length === 0 && (
              <tr>
                <td colSpan={7} className="py-2 text-black/60">
                  No stops yet for this week.
                </td>
              </tr>
            )}
            {summary.visits.map((v) => {
              const flag = v.match === 'none' || v.match === 'several'
              const hrs = (Date.parse(v.left_at) - Date.parse(v.arrived_at)) / 3600000
              return (
                <tr key={v.id} className={`border-t border-black/5 align-top ${flag ? 'bg-amber-50' : ''}`}>
                  <td className="py-1 pr-2">
                    {DAY_NAMES[summary.days.indexOf(v.day)]} {v.day.slice(8, 10)}/{v.day.slice(5, 7)}
                  </td>
                  <td className="py-1 pr-2">{nzTimeString(v.arrived_at)}</td>
                  <td className="py-1 pr-2">{nzTimeString(v.left_at)}</td>
                  <td className="py-1 pr-2 text-right">{hrs.toFixed(2)}</td>
                  <td className="py-1 pr-2">{v.address}</td>
                  <td className="py-1 pr-2">
                    {siteName(v.site_id) || '-'}
                    <div className="text-xs text-black/50">{MATCH_LABEL[v.match] ?? v.match}</div>
                  </td>
                  <td className="py-1">
                    <form action={setVisitSite} className="flex flex-wrap items-center gap-1">
                      <input type="hidden" name="visit_id" value={v.id} />
                      <select name="choice" defaultValue={v.match === 'ignored' ? 'ignore' : (v.site_id ?? '')} className="max-w-56 rounded border border-black/20 px-1 py-0.5 text-xs">
                        <option value="" disabled>
                          Pick a job…
                        </option>
                        <option value="ignore">Not a job (shop, home…)</option>
                        {choosable.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <button name="scope" value="one" className="rounded border border-black/20 px-2 py-0.5 text-xs hover:bg-black/5">
                        This stop
                      </button>
                      <button name="scope" value="address" className="rounded border border-black/20 px-2 py-0.5 text-xs hover:bg-black/5">
                        Every stop here
                      </button>
                    </form>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
    </div>
  )
}
