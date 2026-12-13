'use server'

// Timesheets → Timesheet Photos → Fix a day: put the times from a
// painter's emailed timesheet into the Hub, from the link in the weekly
// "Timesheet check" email. Admins only.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/timesheets/authGuards'
import { nzLocalToIso } from '@/lib/timesheets/formatNZ'

const str = (f: FormData, k: string) => {
  const v = f.get(k)
  return typeof v === 'string' ? v.trim() : ''
}
const isTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)

function noteWith(existing: string | null, date: string) {
  const [y, m, d] = date.split('-')
  const add = `Changed to match emailed timesheet (${d}/${m}/${y})`
  return existing && existing.includes(add) ? existing : existing ? `${existing} · ${add}` : add
}

// mode = "one": change the day's only shift to the sheet's start, finish and
// lunch. mode = "span": several shifts - first shift starts at the sheet's
// start (and carries the lunch), last shift finishes at the sheet's finish.
// mode = "add": no shift that day - add one on the chosen site.
export async function applyTimesheetTimes(formData: FormData) {
  await requireAdmin()
  const back = str(formData, 'back')
  const backTo = back.startsWith('/timesheets/') ? back : '/timesheets/admin/timesheet-photos/hours'
  const fail = (msg: string) => redirect(`${backTo}${backTo.includes('?') ? '&' : '?'}error=${encodeURIComponent(msg)}`)

  const mode = str(formData, 'mode')
  const userId = str(formData, 'user_id')
  const date = str(formData, 'date')
  const start = str(formData, 'start')
  const finish = str(formData, 'finish')
  const breakMinutes = Math.max(0, parseInt(str(formData, 'break_minutes'), 10) || 0)
  if (!userId || !isDate(date) || !isTime(start) || !isTime(finish)) fail('The timesheet times are missing or not valid.')
  const clockIn = nzLocalToIso(`${date}T${start}`)
  const clockOut = nzLocalToIso(`${date}T${finish}`)
  if (clockOut <= clockIn) fail('The finish time is before the start time.')

  const supabase = await createClient()

  if (mode === 'one' || mode === 'span') {
    const firstId = str(formData, 'first_id')
    const lastId = mode === 'one' ? firstId : str(formData, 'last_id')
    const { data: rows } = await supabase
      .from('timesheet_entries')
      .select('id, user_id, notes')
      .in('id', [firstId, lastId])
    const first = rows?.find((r) => r.id === firstId)
    const last = rows?.find((r) => r.id === lastId)
    if (!first || !last || first.user_id !== userId || last.user_id !== userId) fail("Couldn't find that shift - it may have been changed or deleted.")
    if (mode === 'one') {
      const { error } = await supabase
        .from('timesheet_entries')
        .update({ clock_in_at: clockIn, clock_out_at: clockOut, break_minutes: breakMinutes, notes: noteWith(first!.notes as string | null, date) })
        .eq('id', firstId)
      if (error) fail(error.message)
    } else {
      const a = await supabase
        .from('timesheet_entries')
        .update({ clock_in_at: clockIn, break_minutes: breakMinutes, notes: noteWith(first!.notes as string | null, date) })
        .eq('id', firstId)
      if (a.error) fail(a.error.message)
      const b = await supabase
        .from('timesheet_entries')
        .update({ clock_out_at: clockOut, notes: noteWith(last!.notes as string | null, date) })
        .eq('id', lastId)
      if (b.error) fail(b.error.message)
    }
  } else if (mode === 'add') {
    const siteId = str(formData, 'site_id')
    if (!siteId) fail('Choose the site/job for the shift.')
    const { data: overlapping } = await supabase
      .from('timesheet_entries')
      .select('id')
      .eq('user_id', userId)
      .lt('clock_in_at', clockOut)
      .or(`clock_out_at.is.null,clock_out_at.gt.${clockIn}`)
      .limit(1)
    if (overlapping?.length) fail('That overlaps a shift they already have - refresh the page.')
    const { error } = await supabase.from('timesheet_entries').insert({
      user_id: userId,
      site_id: siteId,
      clock_in_at: clockIn,
      clock_out_at: clockOut,
      break_minutes: breakMinutes,
      notes: noteWith(null, date),
    })
    if (error) fail(error.message)
  } else {
    fail('Nothing to change.')
  }

  revalidatePath('/timesheets/admin/reports')
  revalidatePath('/timesheets/admin/timesheet-photos/hours')
  redirect(`${backTo}${backTo.includes('?') ? '&' : '?'}done=1`)
}
