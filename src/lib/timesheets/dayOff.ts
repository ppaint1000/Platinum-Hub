// Why someone has no hours on a day, picked on Timesheet Check. Kept in the
// Hub's absences (one per person per day), so the Absences page and its
// "needs a reason" list agree with it. Plain functions, no database.
import type { AbsenceType } from '@/lib/absences/types'

export const DAY_OFF = [
  { value: 'sick', label: 'Sick leave', type: 'sick' },
  { value: 'annual', label: 'Annual leave', type: 'authorised_leave' },
  { value: 'unpaid', label: 'Unpaid leave', type: 'authorised_leave' },
  // Whatever is typed. Not counted as an absence in the stats.
  { value: 'other', label: 'Other…', type: 'not_rostered' },
] as const satisfies readonly { value: string; label: string; type: AbsenceType }[]

export type DayOffValue = (typeof DAY_OFF)[number]['value']
export type DayOff = { value: DayOffValue; label: string }

// What an absence record (made here or on the Absences page) shows as here.
export function dayOffOf(type: AbsenceType | null, reason: string | null, typeLabel: string): DayOff | null {
  if (!type) return null
  const text = reason?.trim() ?? ''
  const named = DAY_OFF.find((d) => d.value !== 'other' && text.toLowerCase() === d.label.toLowerCase())
  if (named && named.type === type) return { value: named.value, label: named.label }
  if (type === 'sick') return { value: 'sick', label: text && !/^sick/i.test(text) ? `Sick leave (${text})` : 'Sick leave' }
  return { value: 'other', label: text || typeLabel }
}

// "Sick leave" written on the timesheet, say.
export function dayOffFromNote(note: string | null | undefined): DayOffValue | null {
  if (!note) return null
  if (/\bsick\b/i.test(note)) return 'sick'
  if (/\bannual\b|\bholiday leave\b/i.test(note)) return 'annual'
  if (/\bunpaid\b/i.test(note)) return 'unpaid'
  return null
}
