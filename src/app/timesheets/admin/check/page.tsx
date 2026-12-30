// Timesheets → Timesheet Check: everyone in Xero payroll for a week, with
// their emailed timesheet beside the Hub's clock-in and clock-out. Tick a
// person when their week is right, or change the times and save. Staff who
// don't clock in get their shifts added from the sheet here. Admins only.
// ?week=YYYY-MM-DD (a Sunday), defaults to last week.
import Link from 'next/link'
import { requireAdmin } from '@/lib/timesheets/authGuards'
import { createAdminClient } from '@/lib/supabase/admin'
import { getReportEntries } from '@/lib/timesheets/reports'
import { hoursForPeriod, paidHolidays } from '@/lib/xero/timesheets'
import { addDays, nzDateKey, nzTimeString, nzTodayDateString } from '@/lib/timesheets/formatNZ'
import { recentWeekEndings, weekEndingLabel, weekFiles } from '@/lib/timesheets/timesheetPhotos'
import { isTime, type HubDay, type SheetDay } from '@/lib/timesheets/sheetCompare'
import { leaveFor } from '@/lib/xero/leave'
import { offPayrollContractors } from '@/lib/absences/contractors'
import { publicHolidayOn } from '@/lib/absences/holidays'
import { ABSENCE_LABEL, type AbsenceType } from '@/lib/absences/types'
import { dayOffOf } from '@/lib/timesheets/dayOff'
import { changesBetween } from '@/lib/timesheets/checkChanges'
import { serverState } from '@/lib/timesheets/serverLink'
import { CheckList, type CheckPerson } from './check-list'

// "Get timesheets from Gmail" can take a while.
export const maxDuration = 60

type SheetRow = {
  user_id: string
  day: string
  start_time: string | null
  finish_time: string | null
  lunch_minutes: number
  place: string | null
  site_id: string | null
  note: string | null
}

export default async function TimesheetCheckPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  await requireAdmin()
  const { week: asked } = await searchParams
  const weeks = recentWeekEndings(8)
  const week = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && new Date(`${asked}T00:00:00Z`).getUTCDay() === 0 ? asked : weeks[0]
  const monday = addDays(week, -6)
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  const db = createAdminClient()

  const [{ data: people }, { data: links }, { data: sites }, sheets, checks, { data: pushes }, { data: placed }] = await Promise.all([
    db
      .from('profiles')
      .select('id, full_name, role, no_clock, user_app_access!inner(timesheets)')
      .eq('user_app_access.timesheets', true)
      .eq('is_active', true)
      .is('deleted_at', null)
      .order('full_name')
      .returns<{ id: string; full_name: string; role: string; no_clock: boolean }[]>(),
    db.from('xero_employee_links').select('user_id'),
    db.from('sites').select('id, name').eq('is_active', true).order('name').returns<{ id: string; name: string }[]>(),
    db
      .from('timesheet_sheet_days')
      .select('user_id, day, start_time, finish_time, lunch_minutes, place, site_id, note')
      .gte('day', monday)
      .lte('day', week)
      .returns<SheetRow[]>(),
    db.from('timesheet_checks').select('user_id, hub_hours').eq('week_ending', week),
    db.from('xero_timesheet_pushes').select('user_id, hours').eq('period_start', monday).eq('period_end', week),
    // Places already matched to a job, newest first, so the same words pick
    // the same job next week.
    db
      .from('timesheet_sheet_days')
      .select('place, site_id')
      .not('site_id', 'is', null)
      .not('place', 'is', null)
      .order('updated_at', { ascending: false })
      .limit(500)
      .returns<{ place: string; site_id: string }[]>(),
  ])

  const nameOf = new Map((people ?? []).map((p) => [p.id, p.full_name]))
  const [{ files, error: filesError }, server, changes, { data: absences }, { data: closed }] = await Promise.all([
    weekFiles(week, nameOf),
    serverState(),
    changesBetween(monday, week),
    db
      .from('absences')
      .select('user_id, absence_date, absence_type, reason')
      .gte('absence_date', monday)
      .lte('absence_date', week)
      .is('dismissed_at', null)
      .returns<{ user_id: string; absence_date: string; absence_type: AbsenceType | null; reason: string | null }[]>(),
    db.from('closed_days').select('day, note').gte('day', monday).lte('day', week).returns<{ day: string; note: string | null }[]>(),
  ])
  // Days nobody was expected in.
  const holidayOn = (d: string) => {
    const c = (closed ?? []).find((x) => x.day === d)
    return publicHolidayOn(d)?.name ?? (c ? c.note || 'Closed' : null)
  }
  // The tables come from supabase/timesheet_check.sql.
  const setupError = sheets.error ?? checks.error ?? (filesError ? { message: filesError } : null)

  const contractors = await offPayrollContractors(db, nzTodayDateString())
  const holidayPay = await paidHolidays((people ?? []).map((p) => p.id)).catch(() => new Set<string>())
  const onPayroll = new Set((links ?? []).map((l) => l.user_id as string))
  // Never stops the page: without Xero the days just show no balance.
  const leave = await leaveFor((people ?? []).map((p) => p.id).filter((id) => onPayroll.has(id)), monday, week).catch(() => new Map() as Awaited<ReturnType<typeof leaveFor>>)
  const activeSites = new Set((sites ?? []).map((s) => s.id))
  const jobForPlace = new Map<string, string>()
  for (const p of placed ?? []) {
    const k = p.place.trim().toLowerCase()
    if (!jobForPlace.has(k) && activeSites.has(p.site_id)) jobForPlace.set(k, p.site_id)
  }
  const tickOf = new Map((checks.data ?? []).map((c) => [c.user_id as string, Number(c.hub_hours)]))
  const sentOf = new Map((pushes ?? []).map((p) => [p.user_id as string, Number(p.hours)]))

  const rows: CheckPerson[] = await Promise.all(
    (people ?? []).map(async (p) => {
      const [entries, xero] = await Promise.all([getReportEntries({ userId: p.id, from: monday, to: week }, db), hoursForPeriod(p.id, monday, week)])
      const mine = (sheets.data ?? []).filter((s) => s.user_id === p.id)
      const total = Math.round(xero.total * 100) / 100
      const tick = tickOf.get(p.id)
      return {
        id: p.id,
        name: p.full_name,
        noClock: p.no_clock,
        // Supervisors are on salary: a day with no hours is a normal day.
        salary: p.role === 'supervisor',
        onPayroll: onPayroll.has(p.id),
        contractor: contractors.has(p.id),
        total,
        ticked: tick !== undefined && Math.abs(tick - total) < 0.01,
        changedSinceTick: tick !== undefined && Math.abs(tick - total) >= 0.01,
        sentHours: sentOf.get(p.id) ?? null,
        files: files.filter((f) => f.userId === p.id),
        days: days.map((d) => {
          const shifts = entries.filter((e) => nzDateKey(e.clock_in_at) === d).sort((a, b) => a.clock_in_at.localeCompare(b.clock_in_at))
          const last = shifts[shifts.length - 1]
          const hub: HubDay | null = last
            ? {
                start: nzTimeString(shifts[0].clock_in_at),
                finish: last.clock_out_at ? nzTimeString(last.clock_out_at) : '',
                lunch: shifts.reduce((s, e) => s + (e.break_minutes ?? 0), 0),
                hours: xero.days[d] ?? 0,
                sites: [...new Set(shifts.map((e) => e.site_name))].join(', '),
                shifts: shifts.length,
                open: shifts.some((e) => !e.clock_out_at),
              }
            : null
          const s = mine.find((x) => x.day === d)
          const known = s?.site_id && activeSites.has(s.site_id) ? s.site_id : null
          const sheet: SheetDay | null = s
            ? {
                start: isTime(s.start_time) ? s.start_time : null,
                finish: isTime(s.finish_time) ? s.finish_time : null,
                lunch: s.lunch_minutes,
                place: s.place,
                siteId: known ?? (s.place ? jobForPlace.get(s.place.trim().toLowerCase()) ?? null : null),
                note: s.note,
              }
            : null
          const log = changes.filter((c) => c.userId === p.id && c.day === d)
          const away = (absences ?? []).find((a) => a.user_id === p.id && a.absence_date === d)
          const off = away?.absence_type ? dayOffOf(away.absence_type, away.reason, ABSENCE_LABEL[away.absence_type]) : null
          return { date: d, hub, sheet, off, holiday: holidayOn(d), holidayPay: !!publicHolidayOn(d) && new Date(`${d}T00:00:00Z`).getUTCDay() % 6 !== 0 && onPayroll.has(p.id) && holidayPay.has(p.id), leave: leave.get(p.id)?.statuses.find((l) => l.day === d) ?? null, log, removed: !hub && log.filter((c) => c.kind !== 'comment').at(-1)?.kind === 'removed' }
        }),
      }
    })
  )

  // Everyone on Xero payroll, then anyone else with hours or a timesheet
  // this week (contractors, or someone not matched to Xero yet).
  const shown = rows.filter((r) => r.onPayroll || r.files.length > 0 || r.days.some((d) => d.hub || d.sheet))

  return (
    <div className="max-w-5xl space-y-4">
      <h1 className="text-2xl font-semibold">Timesheet check - week ending {weekEndingLabel(week)}</h1>
      <div className="flex flex-wrap gap-2 text-sm">
        {weeks.map((w) => (
          <Link
            key={w}
            href={`/timesheets/admin/check?week=${w}`}
            className={`rounded-full border px-3 py-1 ${w === week ? 'border-black bg-black text-white' : 'border-black/20'}`}
          >
            {weekEndingLabel(w)}
          </Link>
        ))}
      </div>
      {setupError ? (
        <p className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
          Timesheet Check needs its one-off database setup: run supabase/timesheet_check.sql in the Supabase SQL Editor. ({setupError.message})
        </p>
      ) : (
        <CheckList
          key={week}
          week={week}
          today={nzTodayDateString()}
          folder={`Week ending ${weekEndingLabel(week)}`}
          people={shown}
          everyone={(people ?? []).map((p) => ({ id: p.id, name: p.full_name }))}
          files={files}
          server={server}
          sites={sites ?? []}
        />
      )}
    </div>
  )
}
