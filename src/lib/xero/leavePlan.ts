// Which of someone's leave days can go to Xero, and why not. Plain functions,
// no database or network.
export type LeaveKind = 'sick' | 'annual' | 'unpaid'
export const LEAVE_LABEL: Record<LeaveKind, string> = { sick: 'Sick leave', annual: 'Annual leave', unpaid: 'Unpaid leave' }

export type XeroBalance = { name?: string; leaveTypeID?: string; balance?: number; typeOfUnits?: string }
export type XeroLeaveType = { leaveTypeID?: string; name: string; isPaidLeave?: boolean; isActive?: boolean }
export type XeroLeave = { leaveID?: string; leaveTypeID: string; startDate: string; endDate: string }

// ready = can be sent. done = in Xero already. short = not enough left.
// problem = something else to sort out first.
export type LeaveStatus = { day: string; kind: LeaveKind; state: 'ready' | 'done' | 'short' | 'problem'; message: string; leaveTypeId?: string }

const NAME: Record<LeaveKind, RegExp> = { sick: /\bsick\b/i, annual: /\bannual\b/i, unpaid: /\bunpaid\b|without pay/i }
const day10 = (d: string) => d.slice(0, 10)
const round = (n: number) => Math.round(n * 100) / 100

// One day off in whatever Xero counts that leave in.
function perDay(units: string | undefined, hoursPerDay: number): { need: number; unit: string } {
  if (/week/i.test(units ?? '')) return { need: 0.2, unit: 'weeks' }
  if (/day/i.test(units ?? '')) return { need: 1, unit: 'days' }
  return { need: hoursPerDay, unit: 'h' }
}

export function planLeave(p: {
  days: { day: string; kind: LeaveKind }[]
  balances: XeroBalance[]
  types: XeroLeaveType[]
  existing: XeroLeave[]
  // What the Hub sent earlier: day -> Xero leave id and kind.
  pushed: Map<string, { id: string; kind: string }>
  hoursPerDay: number
}): LeaveStatus[] {
  const left = new Map<string, number>()
  return [...p.days]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ day, kind }) => {
      const label = LEAVE_LABEL[kind]
      const active = p.types.filter((t) => t.isActive !== false && t.leaveTypeID && NAME[kind].test(t.name) && (kind === 'unpaid' || !NAME.unpaid.test(t.name)))
      const balance = p.balances.find((b) => b.leaveTypeID && active.some((t) => t.leaveTypeID === b.leaveTypeID))
      const type = active.find((t) => t.leaveTypeID === balance?.leaveTypeID) ?? active[0]

      const mine = p.pushed.get(day)
      const there = p.existing.filter((l) => day10(l.startDate) <= day && day <= day10(l.endDate))
      if (there.some((l) => l.leaveTypeID === type?.leaveTypeID)) return { day, kind, state: 'done', message: `${label} is in Xero` }
      // Ours under another reason is replaced when it's sent; anyone else's isn't touched.
      if (there.some((l) => l.leaveID !== mine?.id))
        return { day, kind, state: 'problem', message: `Xero already has different leave on this day - check it there` }

      if (!type?.leaveTypeID) return { day, kind, state: 'problem', message: `Xero has no leave type called ${label}` }
      if (kind === 'unpaid') return { day, kind, state: 'ready', message: 'Unpaid leave - goes to Xero with the timesheets', leaveTypeId: type.leaveTypeID }
      if (!balance) return { day, kind, state: 'short', message: `No ${label.toLowerCase()} set up for them in Xero` }

      const { need, unit } = perDay(balance.typeOfUnits, p.hoursPerDay)
      const have = left.get(type.leaveTypeID) ?? Number(balance.balance ?? 0)
      if (have + 0.001 < need)
        return { day, kind, state: 'short', message: `Not enough ${label.toLowerCase()} - ${round(Math.max(have, 0))} ${unit} left, needs ${need} ${unit}` }
      left.set(type.leaveTypeID, have - need)
      return { day, kind, state: 'ready', message: `${label}: ${round(have)} ${unit} left before this day`, leaveTypeId: type.leaveTypeID }
    })
}
