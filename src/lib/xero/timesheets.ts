// Hours for Xero: each person's payable hours per day in a pay period,
// worked out exactly like the Timesheet Report (half-hour payroll rounding,
// lunch breaks off - lib/timesheets/payroll.ts), and sending them to Xero
// Payroll NZ as draft timesheets. Server-side only.
import { createAdminClient } from '@/lib/supabase/admin'
import { getReportEntries } from '@/lib/timesheets/reports'
import { applyPayRounding } from '@/lib/timesheets/payroll'
import { addDays, nzDateKey, nzTodayDateString } from '@/lib/timesheets/formatNZ'
import { currentContractors } from '@/lib/absences/contractors'
import { publicHolidayOn } from '@/lib/absences/holidays'
import { canSendLeave, leaveFor, sendLeave, xeroLeaveDays } from './leave'
import { holidayRateId, payrollNz, SALARY_ROLES, salaryRateId, XERO_ADDS_HOLIDAYS, xeroEarningsRates, xeroEmployees } from './client'

export type PeriodHours = {
  days: Record<string, number>
  total: number
  // Days the payroll rounding changed (e.g. switched sites mid-day) - worth a look.
  needsCheck: string[]
  // Shifts in the period never clocked out - not counted.
  openShifts: number
  // Days worked over 5 hours with no lunch break recorded.
  noLunch: string[]
}

// Worked more than this in a day with no break recorded = flagged.
const LUNCH_FLAG_HOURS = 5

export function periodDates(start: string, end: string): string[] {
  const out: string[] = []
  for (let d = start; d <= end && out.length < 62; d = addDays(d, 1)) out.push(d)
  return out
}

// A pay period moved back (or forward) by whole periods.
export function shiftPeriod(start: string, end: string, by: number) {
  const len = periodDates(start, end).length
  return { start: addDays(start, by * len), end: addDays(end, by * len) }
}

export async function hoursForPeriod(userId: string, start: string, end: string): Promise<PeriodHours & { entryIds: string[] }> {
  const entries = await getReportEntries({ userId, from: start, to: end })
  const { dayTotals } = applyPayRounding(entries)
  const days: Record<string, number> = {}
  for (const d of dayTotals) if (d.date >= start && d.date <= end) days[d.date] = (days[d.date] ?? 0) + d.hours
  // A day's finished shifts: time on site and breaks taken.
  const byDay = new Map<string, { hours: number; breakMinutes: number }>()
  for (const e of entries) {
    if (!e.clock_out_at) continue
    const d = nzDateKey(e.clock_in_at)
    const cur = byDay.get(d) ?? { hours: 0, breakMinutes: 0 }
    cur.hours += (Date.parse(e.clock_out_at) - Date.parse(e.clock_in_at)) / 3600000
    cur.breakMinutes += e.break_minutes ?? 0
    byDay.set(d, cur)
  }
  return {
    days,
    total: Object.values(days).reduce((s, n) => s + n, 0),
    needsCheck: dayTotals.filter((d) => d.needsCheck).map((d) => d.date),
    openShifts: entries.filter((e) => !e.clock_out_at).length,
    // Finished shifts - approved onto their jobs once sent to Xero.
    entryIds: entries.filter((e) => e.clock_out_at).map((e) => e.id),
    noLunch: [...byDay]
      .filter(([d, v]) => d >= start && d <= end && v.hours > LUNCH_FLAG_HOURS && v.breakMinutes === 0)
      .map(([d]) => d)
      .sort(),
  }
}

// A public holiday not worked is paid as this many hours.
export const HOLIDAY_HOURS = 8

// Weekday public holidays in the period.
export const publicHolidaysIn = (start: string, end: string) =>
  periodDates(start, end).filter((d) => {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay()
    return dow !== 0 && dow !== 6 && !!publicHolidayOn(d)
  })

// Every employee, on wages or salary - not contractors.
export async function paidHolidays(ids: string[]): Promise<Set<string>> {
  const contractors = await currentContractors(createAdminClient(), nzTodayDateString())
  return new Set(ids.filter((id) => !contractors.has(id)))
}

// Someone on salary has no hours in the Hub, and a Xero timesheet takes the
// place of their usual pay. So in a week with a public holiday their other
// weekdays go on it as salary, with the holiday as its own line: the pay is
// the same, split up. Leave days are left out - they go as leave.
export function salaryWeek(start: string, end: string, worked: Record<string, number>, holidays: string[], leaveDays: string[], hoursPerDay: number): Record<string, number> {
  const out = { ...worked }
  for (const d of periodDates(start, end)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay()
    if (dow === 0 || dow === 6 || out[d] || holidays.includes(d) || leaveDays.includes(d)) continue
    out[d] = hoursPerDay
  }
  return out
}

const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-NZ', { weekday: 'short', timeZone: 'UTC' })

export type SendResult = { userId: string; name: string; ok: boolean; message: string; hours?: number; leave?: boolean }

// Send (or re-send) one person's timesheet. A draft already sent for the
// same period is replaced; one already approved in Xero is left alone.
export async function sendTimesheet(opts: {
  userId: string
  name: string
  employeeId: string
  calendarId: string
  earningsRateId: string
  start: string
  end: string
  pushedBy: string
  // Public holidays to pay, and the pay item they go on.
  holidays: string[]
  holidayRateId: string | null
  // On salary: their leave days and usual hours a day (see salaryWeek).
  salary: { leaveDays: string[]; hoursPerDay: number } | null
  // Days Xero already has leave on.
  inXero: string[]
}): Promise<SendResult> {
  const { userId, name } = opts
  try {
    const hours = await hoursForPeriod(userId, opts.start, opts.end)
    // Leave in Xero and hours in the Hub on one day would be paid twice.
    const clash = opts.inXero.filter((d) => hours.days[d])
    if (clash.length)
      return { userId, name, ok: false, message: `Nothing sent - Xero already has leave on ${clash.map(shortDay).join(', ')}, but the Hub has hours that day. Take out whichever is wrong, then send again.` }
    const holidays = opts.holidays.filter((d) => !hours.days[d])
    const workedHoliday = opts.holidays.filter((d) => hours.days[d])
    if (holidays.length && !opts.holidayRateId) return { userId, name, ok: false, message: 'Choose the pay item for public holidays first - nothing sent.' }

    const db = createAdminClient()
    const { data: previous } = await db
      .from('xero_timesheet_pushes')
      .select('xero_timesheet_id')
      .eq('user_id', userId)
      .eq('period_start', opts.start)
      .maybeSingle()
    if (previous?.xero_timesheet_id) {
      try {
        const existing = await payrollNz<{ timesheet: { status: string } }>(`/Timesheets/${previous.xero_timesheet_id}`)
        if (existing.timesheet?.status && existing.timesheet.status !== 'Draft') {
          return { userId, name, ok: false, message: `Already ${existing.timesheet.status.toLowerCase()} in Xero - not replaced.` }
        }
        await payrollNz(`/Timesheets/${previous.xero_timesheet_id}`, { method: 'DELETE' })
      } catch {
        // Deleted in Xero already - just send a new one.
      }
    }
    if (hours.total <= 0 && !holidays.length) {
      if (!previous) return { userId, name, ok: false, message: 'No hours in this pay period - nothing sent.' }
      // The earlier draft (just a public holiday, say) has been taken out.
      await db.from('xero_timesheet_pushes').delete().eq('user_id', userId).eq('period_start', opts.start)
      return { userId, name, ok: true, hours: 0, message: 'Earlier draft timesheet taken out of Xero - no hours to send.' }
    }

    const days = opts.salary && opts.holidays.length ? salaryWeek(opts.start, opts.end, hours.days, opts.holidays, opts.salary.leaveDays, opts.salary.hoursPerDay) : hours.days
    const paidHours = Math.round(Object.values(days).reduce((s, h) => s + h, 0) * 100) / 100
    const lines = Object.entries(days)
      .filter(([, h]) => h > 0)
      .map(([date, h]) => ({ date, earningsRateID: opts.earningsRateId, numberOfUnits: h }))
      .concat(holidays.map((date) => ({ date, earningsRateID: opts.holidayRateId!, numberOfUnits: HOLIDAY_HOURS })))
      .sort((a, b) => a.date.localeCompare(b.date))
    const created = await payrollNz<{ timesheet: { timesheetID: string; totalHours: number } }>('/Timesheets', {
      method: 'POST',
      body: {
        payrollCalendarID: opts.calendarId,
        employeeID: opts.employeeId,
        startDate: opts.start,
        endDate: opts.end,
        timesheetLines: lines,
      },
    })

    // Sent to Xero = checked: approve these shifts onto their jobs (Labour
    // and Hours), the same as Jobs -> Hours to approve. Changing a shift
    // later takes the approval away again, as it always has.
    let approved = 0
    if (hours.entryIds.length) {
      const { data: done } = await db.from('job_hours_approvals').select('entry_id').in('entry_id', hours.entryIds)
      const already = new Set((done ?? []).map((d) => d.entry_id as string))
      const fresh = hours.entryIds.filter((id) => !already.has(id))
      if (fresh.length) {
        const { error } = await db
          .from('job_hours_approvals')
          .upsert(fresh.map((id) => ({ entry_id: id, approved_by: opts.pushedBy })), { onConflict: 'entry_id', ignoreDuplicates: true })
        if (!error) approved = fresh.length
      }
    }

    await db.from('xero_timesheet_pushes').upsert(
      {
        user_id: userId,
        period_start: opts.start,
        period_end: opts.end,
        xero_timesheet_id: created.timesheet?.timesheetID ?? null,
        hours: hours.total,
        pushed_by: opts.pushedBy,
        pushed_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,period_start' }
    )
    return {
      userId,
      name,
      ok: true,
      hours: hours.total,
      message: `${paidHours} h${opts.salary && holidays.length ? ' salary' : ''}${holidays.length ? ` + ${holidays.length * HOLIDAY_HOURS} h public holiday` : ''} sent as a draft${workedHoliday.length ? ' - WORKED ON A PUBLIC HOLIDAY, check the rate and day in lieu in Xero' : ''}${previous ? ' (replaced the earlier one)' : ''}${approved ? ` · ${approved} shift${approved === 1 ? '' : 's'} approved onto jobs` : ''}.`,
    }
  } catch (e) {
    return { userId, name, ok: false, message: e instanceof Error ? e.message : 'Failed to send.' }
  }
}

// Send a pay period for these people (the Send button, and the Monday
// automatic send). Pay item: their own, else Salary for supervisors and
// sales, else the usual one. With skipSent, anyone already sent for this
// period is left alone.
export async function sendPeriod(input: {
  calendarId: string
  start: string
  end: string
  userIds: string[]
  pushedBy: string
  skipSent?: boolean
}): Promise<{ error?: string; results?: SendResult[] }> {
  const db = createAdminClient()
  const [{ data: conn }, { data: links }, { data: people }, employees, rates, { data: sent }] = await Promise.all([
    db.from('xero_connection').select('*').eq('id', 1).maybeSingle(),
    db.from('xero_employee_links').select('user_id, xero_employee_id, earnings_rate_id').in('user_id', input.userIds),
    db.from('profiles').select('id, full_name, role').in('id', input.userIds),
    xeroEmployees(),
    xeroEarningsRates(),
    db.from('xero_timesheet_pushes').select('user_id').eq('period_start', input.start),
  ])
  if (!conn?.earnings_rate_id) return { error: 'Choose the pay item for hours first.' }
  const salaryId = salaryRateId(rates)
  const roleOf = new Map((people ?? []).map((p) => [p.id as string, p.role as string]))
  const nameOf = new Map((people ?? []).map((p) => [p.id as string, p.full_name as string]))
  const calendarOf = new Map(employees.map((e) => [e.employeeID, e.payrollCalendarID]))
  const alreadySent = new Set((sent ?? []).map((s) => s.user_id as string))

  const allowed = await canSendLeave()
  const holidayRate = holidayRateId(rates, conn.holiday_rate_id as string | null)
  const holidays = holidayRate === XERO_ADDS_HOLIDAYS ? [] : publicHolidaysIn(input.start, input.end)
  const paid = holidays.length ? await paidHolidays((people ?? []).map((p) => p.id as string)) : new Set<string>()
  const results: SendResult[] = []
  for (const link of links ?? []) {
    const userId = link.user_id as string
    const name = nameOf.get(userId) ?? 'Someone'
    if (calendarOf.get(link.xero_employee_id as string) !== input.calendarId) {
      results.push({ userId, name, ok: false, message: 'Not on this pay calendar in Xero - skipped.' })
      continue
    }
    // Leave goes as well as the hours - or on its own, for a week off.
    const leave = await sendLeave({ userId, name, employeeId: link.xero_employee_id as string, start: input.start, end: input.end, pushedBy: input.pushedBy, allowed })
    if (input.skipSent && alreadySent.has(userId)) {
      results.push(...leave)
      continue
    }
    // Read after the leave has gone, so it's what Xero has now.
    let inXero: string[]
    try {
      inXero = (await xeroLeaveDays([{ userId, employeeId: link.xero_employee_id as string }], input.start, input.end, true)).get(userId) ?? []
    } catch (e) {
      results.push({ userId, name, ok: false, message: `Hours not sent - couldn't check Xero for leave first (${e instanceof Error ? e.message : 'no answer'}). Try again.` }, ...leave)
      continue
    }
    let salary: { leaveDays: string[]; hoursPerDay: number } | null = null
    if (paid.has(userId) && SALARY_ROLES.includes(roleOf.get(userId) ?? '')) {
      const { data: rate } = await db
        .from('staff_hourly_rates')
        .select('hours_per_week')
        .eq('user_id', userId)
        .lte('effective_from', nzTodayDateString())
        .order('effective_from', { ascending: false })
        .limit(1)
        .maybeSingle()
      const off = (await leaveFor([userId], input.start, input.end)).get(userId)?.statuses.map((s) => s.day) ?? []
      salary = { leaveDays: [...off, ...inXero], hoursPerDay: Number(rate?.hours_per_week ?? 40) / 5 || 8 }
    }
    const hours = await sendTimesheet({
        userId,
        name,
        employeeId: link.xero_employee_id as string,
        calendarId: input.calendarId,
        earningsRateId:
          (link.earnings_rate_id as string | null) ||
          (SALARY_ROLES.includes(roleOf.get(userId) ?? '') ? salaryId : null) ||
          (conn.earnings_rate_id as string),
        start: input.start,
        end: input.end,
        pushedBy: input.pushedBy,
        holidays: paid.has(userId) ? holidays : [],
        holidayRateId: holidayRate,
        salary,
        inXero,
      })
    if (!(leave.length && /^No hours/.test(hours.message))) results.push(hours)
    results.push(...leave)
  }
  return { results }
}
