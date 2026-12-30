// Leave from the Hub (Timesheet Check / Absences) into Xero Payroll NZ:
// checks the balance first, never enters the same day twice. Contractors have
// no leave, so theirs is left out. Server-side only.
import 'server-only'
import { unstable_cache, revalidateTag } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { ABSENCE_LABEL, type AbsenceType } from '@/lib/absences/types'
import { publicHolidayOn } from '@/lib/absences/holidays'
import { dayOffOf } from '@/lib/timesheets/dayOff'
import { addDays, nzTodayDateString } from '@/lib/timesheets/formatNZ'
import { getXeroConnection, payrollNz } from './client'
import { LEAVE_LABEL, planLeave, type LeaveKind, type LeaveStatus, type XeroBalance, type XeroLeave, type XeroLeaveType } from './leavePlan'
import { hoursForPeriod, type SendResult } from './timesheets'

const TAG = 'xero-leave'
export const RECONNECT = 'Leave needs one more permission from Xero - press Connect again on the Xero payroll page.'

// Connected before leave was added? The token says what was allowed.
export async function canSendLeave(): Promise<boolean> {
  const conn = await getXeroConnection()
  try {
    const { scope } = JSON.parse(Buffer.from(conn!.access_token.split('.')[1], 'base64url').toString('utf8')) as { scope?: string | string[] }
    return (Array.isArray(scope) ? scope : (scope ?? '').split(' ')).includes('payroll.employees')
  } catch {
    return false
  }
}

const readTypes = async () => (await payrollNz<{ leaveTypes: XeroLeaveType[] }>('/LeaveTypes')).leaveTypes ?? []
const readPerson = async (employeeId: string) => {
  const balances = await payrollNz<{ leaveBalances: XeroBalance[] }>(`/Employees/${employeeId}/LeaveBalances`)
  const leave = await payrollNz<{ leave: XeroLeave[] }>(`/Employees/${employeeId}/Leave`)
  return { balances: balances.leaveBalances ?? [], existing: leave.leave ?? [] }
}
// Pages use a copy up to 5 minutes old, so they stay quick and inside Xero's limits.
const cachedTypes = unstable_cache(readTypes, ['xero-leave-types'], { revalidate: 300, tags: [TAG] })
const cachedPerson = unstable_cache(readPerson, ['xero-leave-person'], { revalidate: 300, tags: [TAG] })

type Pushed = { id: string; kind: string }
type Person = { statuses: LeaveStatus[]; pushed: Map<string, Pushed>; existing: XeroLeave[]; error: string | null }

// Each person's leave days in the period and whether they can go to Xero.
// Only people with leave recorded (or sent earlier) are in the answer.
export async function leaveFor(userIds: string[], start: string, end: string, fresh = false): Promise<Map<string, Person>> {
  const out = new Map<string, Person>()
  if (!userIds.length) return out
  const db = createAdminClient()
  const [{ data: absences }, { data: pushes }, { data: links }, { data: rates }, { data: closed }] = await Promise.all([
    db.from('absences').select('user_id, absence_date, absence_type, reason').in('user_id', userIds).gte('absence_date', start).lte('absence_date', end).is('dismissed_at', null).not('absence_type', 'is', null),
    db.from('xero_leave_pushes').select('user_id, day, kind, xero_leave_id').in('user_id', userIds).gte('day', start).lte('day', end),
    db.from('xero_employee_links').select('user_id, xero_employee_id').in('user_id', userIds),
    db.from('staff_hourly_rates').select('user_id, employment_type, hours_per_week').in('user_id', userIds).lte('effective_from', nzTodayDateString()).order('effective_from', { ascending: false }),
    db.from('closed_days').select('day').gte('day', start).lte('day', end),
  ])
  const shut = new Set((closed ?? []).map((c) => c.day as string))
  const rateOf = new Map<string, { employment_type: string; hours_per_week: number }>()
  for (const r of rates ?? []) if (!rateOf.has(r.user_id as string)) rateOf.set(r.user_id as string, r as never)

  await Promise.all(
    (links ?? []).map(async (link, i) => {
      const userId = link.user_id as string
      const rate = rateOf.get(userId)
      if (rate?.employment_type === 'contractor') return
      const pushed = new Map<string, Pushed>((pushes ?? []).filter((p) => p.user_id === userId).map((p) => [p.day as string, { id: p.xero_leave_id as string, kind: p.kind as string }]))
      let days = (absences ?? []).flatMap((a) => {
        if (a.user_id !== userId) return []
        const day = a.absence_date as string
        const kind = dayOffOf(a.absence_type as AbsenceType, a.reason as string | null, ABSENCE_LABEL[a.absence_type as AbsenceType])?.value
        const dow = new Date(`${day}T00:00:00Z`).getUTCDay()
        if (!kind || kind === 'other' || dow === 0 || dow === 6 || publicHolidayOn(day) || shut.has(day)) return []
        return [{ day, kind: kind as LeaveKind }]
      })
      if (!days.length && !pushed.size) return
      // Worked that day after all: the hours go, not the leave.
      const worked = (await hoursForPeriod(userId, start, end)).days
      days = days.filter((d) => !worked[d.day])
      if (!days.length && !pushed.size) return
      try {
        // A few at a time: Xero allows five requests at once.
        await new Promise((r) => setTimeout(r, Math.floor(i / 4) * 400))
        const [types, person] = await Promise.all(
          fresh ? [readTypes(), readPerson(link.xero_employee_id as string)] : [cachedTypes(), cachedPerson(link.xero_employee_id as string)]
        )
        const statuses = planLeave({ days, ...person, types, pushed, hoursPerDay: Number(rate?.hours_per_week ?? 40) / 5 || 8 })
        out.set(userId, { statuses, pushed, existing: person.existing, error: null })
      } catch (e) {
        const message = `Couldn't check leave in Xero: ${e instanceof Error ? e.message : 'no answer'}`
        out.set(userId, { statuses: days.map((d) => ({ ...d, state: 'problem', message })), pushed, existing: [], error: message })
      }
    })
  )
  return out
}

const readLeave = async (employeeId: string) => (await payrollNz<{ leave: XeroLeave[] }>(`/Employees/${employeeId}/Leave`)).leave ?? []
const cachedLeave = unstable_cache(readLeave, ['xero-leave-only'], { revalidate: 300, tags: [TAG] })

// Working days in the period each person already has any leave on in Xero -
// however it got there. Hours sent for the same day would pay it twice.
export async function xeroLeaveDays(people: { userId: string; employeeId: string }[], start: string, end: string, fresh = false): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  // Four at a time: Xero allows five requests at once.
  for (let i = 0; i < people.length; i += 4) {
    await Promise.all(
      people.slice(i, i + 4).map(async (p) => {
        const leave = await (fresh ? readLeave(p.employeeId) : cachedLeave(p.employeeId))
        const days: string[] = []
        for (let d = start; d <= end; d = addDays(d, 1)) {
          const dow = new Date(`${d}T00:00:00Z`).getUTCDay()
          if (dow === 0 || dow === 6 || publicHolidayOn(d)) continue
          if (leave.some((l) => l.startDate.slice(0, 10) <= d && d <= l.endDate.slice(0, 10))) days.push(d)
        }
        if (days.length) out.set(p.userId, days)
      })
    )
  }
  return out
}

const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-NZ', { weekday: 'short', timeZone: 'UTC' })

// One person's leave for the period into Xero. Empty when there's none.
export async function sendLeave(o: { userId: string; name: string; employeeId: string; start: string; end: string; pushedBy: string; allowed: boolean }): Promise<SendResult[]> {
  const { userId, name } = o
  const results: SendResult[] = []
  const say = (ok: boolean, message: string) => results.push({ userId, name, ok, message, leave: true })
  const db = createAdminClient()
  const person = (await leaveFor([userId], o.start, o.end, true)).get(userId)
  if (!person) return results
  if (person.error) {
    say(false, person.error)
    return results
  }
  const wanted = new Map(person.statuses.map((s) => [s.day, s.kind as string]))
  const stale = [...person.pushed].filter(([day, p]) => wanted.get(day) !== p.kind)
  const todo = person.statuses.filter((s) => s.state === 'ready')
  if (!o.allowed && (stale.length || todo.length)) {
    say(false, RECONNECT)
    return results
  }

  // The reason was changed or cleared since it was sent.
  const stuck = new Set<string>()
  for (const [day, p] of stale) {
    try {
      if (person.existing.some((l) => l.leaveID === p.id)) await payrollNz(`/Employees/${o.employeeId}/Leave/${p.id}`, { method: 'DELETE' })
      await db.from('xero_leave_pushes').delete().eq('user_id', userId).eq('day', day)
    } catch (e) {
      stuck.add(day)
      say(false, `${dayName(day)}: the earlier leave couldn't be taken out of Xero - ${e instanceof Error ? e.message : 'failed'}`)
    }
  }

  const sent = new Map<LeaveKind, string[]>()
  for (const s of todo) {
    if (stuck.has(s.day)) continue
    try {
      // Only the kind of leave goes across - the office's comment stays in the Hub.
      const made = await payrollNz<{ leave: XeroLeave }>(`/Employees/${o.employeeId}/Leave`, {
        method: 'POST',
        body: { leaveTypeID: s.leaveTypeId, description: LEAVE_LABEL[s.kind], startDate: s.day, endDate: s.day },
      })
      if (made.leave?.leaveID) {
        const { error } = await db
          .from('xero_leave_pushes')
          .upsert({ user_id: userId, day: s.day, kind: s.kind, xero_leave_id: made.leave.leaveID, pushed_by: o.pushedBy, pushed_at: new Date().toISOString() }, { onConflict: 'user_id,day' })
        if (error) console.error('xero_leave_pushes', error.message)
      }
      sent.set(s.kind, [...(sent.get(s.kind) ?? []), dayName(s.day)])
    } catch (e) {
      say(false, `${LEAVE_LABEL[s.kind]} ${dayName(s.day)} not sent - ${e instanceof Error ? e.message : 'failed'}`)
    }
  }
  for (const [kind, days] of sent) say(true, `${LEAVE_LABEL[kind]} sent for ${days.join(', ')}.`)
  for (const s of person.statuses) if (s.state === 'short' || s.state === 'problem') say(false, `${dayName(s.day)} leave not sent. ${s.message}.`)
  revalidateTag(TAG)
  return results
}
