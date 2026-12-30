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
// comment = why, as typed by the office.
export type DayOff = { value: DayOffValue; label: string; comment: string }

// Quick picks on the Absences page: the same, plus the ones only that page needs.
export const ABSENCE_PICKS = [
  { value: 'sick', label: 'Sick leave', type: 'sick' },
  { value: 'annual', label: 'Annual leave', type: 'authorised_leave' },
  { value: 'unpaid', label: 'Unpaid leave', type: 'authorised_leave' },
  { value: 'no_notice', label: 'Unauthorised - no notice', type: 'unauthorised_leave' },
  { value: 'rained', label: 'Rained off', type: 'rained_off' },
  { value: 'not_rostered', label: 'Not working that day', type: 'not_rostered' },
  { value: 'other', label: 'Other…', type: 'not_rostered' },
] as const satisfies readonly { value: string; label: string; type: AbsenceType }[]

// The absence type and wording to save for a pick; null if it isn't valid.
export function pickToRecord(value: unknown, text: string): { absence_type: AbsenceType; reason: string } | null {
  const pick = ABSENCE_PICKS.find((p) => p.value === value)
  if (!pick) return null
  const typed = text.trim().slice(0, 200)
  if (pick.value === 'other') return typed ? { absence_type: pick.type, reason: typed } : null
  return { absence_type: pick.type, reason: typed ? `${pick.label} - ${typed}` : pick.label }
}

// Added to the reason when the Hub took it from the emailed timesheet.
export const FROM_SHEET = ' - From their timesheet'

// What an absence record (made here or on the Absences page) shows as here.
export function dayOffOf(type: AbsenceType | null, reason: string | null, typeLabel: string): DayOff | null {
  if (!type) return null
  // (…) is how it was first written when taken from the timesheet.
  const text = (reason ?? '').replace(' (from their timesheet)', FROM_SHEET).trim()
  const named = DAY_OFF.find((d) => d.value !== 'other' && d.type === type && (text.toLowerCase() === d.label.toLowerCase() || text.toLowerCase().startsWith(`${d.label.toLowerCase()} - `)))
  if (named) return { value: named.value, label: named.label, comment: text.slice(named.label.length + 3).trim() }
  if (type === 'sick') return { value: 'sick', label: 'Sick leave', comment: text }
  return { value: 'other', label: text || typeLabel, comment: text }
}

// "Sick leave" written on the timesheet, say.
export function dayOffFromNote(note: string | null | undefined): DayOffValue | null {
  if (!note) return null
  if (/\bsick\b/i.test(note)) return 'sick'
  if (/\bannual\b|\bholiday leave\b/i.test(note)) return 'annual'
  if (/\bunpaid\b/i.test(note)) return 'unpaid'
  return null
}
