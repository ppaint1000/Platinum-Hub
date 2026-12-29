// Put one day's start, finish and lunch into the Hub for one person.
//  - no shift that day: adds one on the chosen job
//  - one shift: changes its times
//  - several (moved between jobs): the first shift takes the start, the last
//    takes the finish; anything in between is left alone.
// Never deletes a shift. The caller checks the person is an admin.
import type { createClient } from '@/lib/supabase/server'
import { nzDayEndUtcIso, nzDayStartUtcIso, nzLocalToIso } from './formatNZ'
import { isTime } from './sheetCompare'

type Db = Awaited<ReturnType<typeof createClient>>

function noteWith(existing: string | null, add: string) {
  return existing?.includes(add) ? existing : existing ? `${existing} · ${add}` : add
}

export async function applyDay(
  db: Db,
  d: { userId: string; date: string; start: string; finish: string; lunch: number; siteId: string | null }
): Promise<string | null> {
  if (!isTime(d.start) || !isTime(d.finish)) return 'enter a start and a finish time.'
  const clockIn = nzLocalToIso(`${d.date}T${d.start}`)
  const clockOut = nzLocalToIso(`${d.date}T${d.finish}`)
  if (clockOut <= clockIn) return 'the finish time is before the start time.'
  if (Date.parse(clockOut) > Date.now()) return "that shift hasn't finished yet."
  const lunch = Math.max(0, Math.min(600, Math.round(d.lunch) || 0))
  if (lunch * 60000 >= Date.parse(clockOut) - Date.parse(clockIn)) return 'lunch is longer than the shift.'
  const [y, m, day] = d.date.split('-')
  const note = `Timesheet check (${day}/${m}/${y})`

  const { data: shifts, error: readError } = await db
    .from('timesheet_entries')
    .select('id, clock_in_at, clock_out_at, break_minutes, notes')
    .eq('user_id', d.userId)
    .gte('clock_in_at', nzDayStartUtcIso(d.date))
    .lte('clock_in_at', nzDayEndUtcIso(d.date))
    .order('clock_in_at')
    .returns<{ id: string; clock_in_at: string; clock_out_at: string | null; break_minutes: number | null; notes: string | null }[]>()
  if (readError) return readError.message

  if (!shifts?.length) {
    if (!d.siteId) return 'choose the job.'
    const { data: overlapping } = await db
      .from('timesheet_entries')
      .select('id')
      .eq('user_id', d.userId)
      .lt('clock_in_at', clockOut)
      .or(`clock_out_at.is.null,clock_out_at.gt.${clockIn}`)
      .limit(1)
    if (overlapping?.length) return 'that overlaps a shift they already have.'
    const { error } = await db.from('timesheet_entries').insert({
      user_id: d.userId,
      site_id: d.siteId,
      clock_in_at: clockIn,
      clock_out_at: clockOut,
      break_minutes: lunch,
      notes: note,
    })
    return error?.message ?? null
  }

  const first = shifts[0]
  const last = shifts[shifts.length - 1]
  if (shifts.length > 1) {
    if (first.clock_out_at && clockIn >= first.clock_out_at) return 'the start is after they left the first job - fix it in the Timesheet Report.'
    if (clockOut <= last.clock_in_at) return 'the finish is before they started the last job - fix it in the Timesheet Report.'
  }
  // Lunch is for the whole day: the first shift carries whatever the others don't.
  const elsewhere = shifts.slice(1).reduce((s, e) => s + (e.break_minutes ?? 0), 0)
  if (elsewhere > lunch) return 'they have lunch on more than one shift - fix it in the Timesheet Report.'
  const a = await db
    .from('timesheet_entries')
    .update({
      clock_in_at: clockIn,
      break_minutes: lunch - elsewhere,
      notes: noteWith(first.notes, note),
      ...(shifts.length === 1 ? { clock_out_at: clockOut } : {}),
    })
    .eq('id', first.id)
    .select('id')
  if (a.error) return a.error.message
  if (!a.data?.length) return "the shift couldn't be changed."
  if (shifts.length > 1) {
    const b = await db.from('timesheet_entries').update({ clock_out_at: clockOut, notes: noteWith(last.notes, note) }).eq('id', last.id)
    if (b.error) return b.error.message
  }
  return null
}
