// Approving the draft timesheets the Hub sent, from the Hub, so Xero is only
// needed for the pay run. Only timesheets the Hub sent are ever touched, and
// only when Xero's hours still match the Hub's. Server-side only.
import 'server-only'
import { revalidateTag, unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { xeroLeaveDays } from './leave'
import { payrollNz, SALARY_ROLES } from './client'
import { hoursForPeriod, publicHolidaysIn, salaryInfo, salaryWeek, type SendResult } from './timesheets'

const TAG = 'xero-timesheet-status'
type XeroTimesheet = { status?: string; totalHours?: number }

const read = async (id: string) => (await payrollNz<{ timesheet: XeroTimesheet }>(`/Timesheets/${id}`)).timesheet ?? {}
// Pages may be up to two minutes behind; approving always reads it fresh.
const cachedStatus = unstable_cache(async (id: string) => (await read(id)).status ?? null, ['xero-timesheet-status'], { revalidate: 120, tags: [TAG] })
export const forgetTimesheetStatus = () => revalidateTag(TAG)

// Draft / Approved / Completed (paid) for timesheets the Hub sent. Any it
// can't read are left out.
export async function timesheetStatuses(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  // Four at a time: Xero allows five requests at once.
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(
      ids.slice(i, i + 4).map(async (id) => {
        const status = await cachedStatus(id).catch(() => null)
        if (status) out.set(id, status)
      })
    )
  }
  return out
}

const sum = (days: Record<string, number>) => Math.round(Object.values(days).reduce((s, h) => s + h, 0) * 100) / 100

async function load(userIds: string[], start: string) {
  const db = createAdminClient()
  const [{ data: pushes }, { data: people }, { data: links }] = await Promise.all([
    db.from('xero_timesheet_pushes').select('user_id, period_end, xero_timesheet_id').in('user_id', userIds).eq('period_start', start),
    db.from('profiles').select('id, full_name, role').in('id', userIds).order('full_name'),
    db.from('xero_employee_links').select('user_id, xero_employee_id').in('user_id', userIds),
  ])
  return {
    people: (people ?? []) as { id: string; full_name: string; role: string }[],
    pushOf: new Map((pushes ?? []).map((p) => [p.user_id as string, { end: p.period_end as string, id: p.xero_timesheet_id as string | null }])),
    employeeOf: new Map((links ?? []).map((l) => [l.user_id as string, l.xero_employee_id as string])),
  }
}

export async function approveTimesheets(userIds: string[], start: string): Promise<SendResult[]> {
  const { people, pushOf, employeeOf } = await load(userIds, start)
  const results: SendResult[] = []
  for (const p of people) {
    const say = (ok: boolean, message: string) => results.push({ userId: p.id, name: p.full_name, ok, message })
    const push = pushOf.get(p.id)
    const employeeId = employeeOf.get(p.id)
    if (!push?.id || !employeeId) {
      say(false, 'Not sent to Xero yet - send it first.')
      continue
    }
    try {
      const sheet = await read(push.id)
      if (sheet.status === 'Approved' || sheet.status === 'Completed') {
        say(true, sheet.status === 'Completed' ? 'Already paid.' : 'Already approved.')
        continue
      }
      if (sheet.status !== 'Draft') {
        say(false, `Not approved - it's "${sheet.status ?? 'unknown'}" in Xero.`)
        continue
      }
      const hours = await hoursForPeriod(p.id, start, push.end)
      if (hours.openShifts) {
        say(false, 'Not approved - a shift is still clocked on.')
        continue
      }
      const inXero = (await xeroLeaveDays([{ userId: p.id, employeeId }], start, push.end, true)).get(p.id) ?? []
      if (inXero.some((d) => hours.days[d])) {
        say(false, 'Not approved - Xero has leave on a day with hours in the Hub, so it would be paid twice.')
        continue
      }
      const salary = SALARY_ROLES.includes(p.role) ? await salaryInfo(p.id, start, push.end, inXero) : null
      const expected = sum(salary ? salaryWeek(start, push.end, hours.days, publicHolidaysIn(start, push.end), salary.leaveDays, salary.hoursPerDay) : hours.days)
      const there = Number(sheet.totalHours ?? 0)
      if (Math.abs(there - expected) > 0.01) {
        say(false, `Not approved - Xero has ${there} h but the Hub has ${expected} h. Send it again, then approve.`)
        continue
      }
      await payrollNz(`/Timesheets/${push.id}/Approve`, { method: 'POST' })
      say(true, `${there} h approved.`)
    } catch (e) {
      say(false, `Not approved - ${e instanceof Error ? e.message : 'no answer from Xero'}`)
    }
  }
  forgetTimesheetStatus()
  return results
}

// Undo: back to a draft, so it can be changed and sent again. Xero refuses
// once it's been paid.
export async function unapproveTimesheet(userId: string, start: string): Promise<SendResult[]> {
  const { people, pushOf } = await load([userId], start)
  const push = pushOf.get(userId)
  const name = people[0]?.full_name ?? 'Someone'
  try {
    if (!push?.id) return [{ userId, name, ok: false, message: "The Hub hasn't sent a timesheet for this period." }]
    await payrollNz(`/Timesheets/${push.id}/RevertToDraft`, { method: 'POST' })
    return [{ userId, name, ok: true, message: 'Back to a draft in Xero.' }]
  } catch (e) {
    return [{ userId, name, ok: false, message: `Couldn't undo it - ${e instanceof Error ? e.message : 'no answer from Xero'}` }]
  } finally {
    forgetTimesheetStatus()
  }
}
