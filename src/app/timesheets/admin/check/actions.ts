'use server'

// Timesheets → Timesheet Check. Admins only.
import { revalidatePath } from 'next/cache'
import { getCurrentProfile } from '@/lib/supabase/profile'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { addDays } from '@/lib/timesheets/formatNZ'
import { DAY_OFF, type DayOffValue } from '@/lib/timesheets/dayOff'
import { recordChange, times, shiftsOn, type Shift } from '@/lib/timesheets/checkChanges'
import { applyDay } from '@/lib/timesheets/applyDay'
import { isTime } from '@/lib/timesheets/sheetCompare'
import { hoursForPeriod } from '@/lib/xero/timesheets'

const PAGE = '/timesheets/admin/check'
const isSunday = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).getUTCDay() === 0
const inWeek = (d: string, week: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= addDays(week, -6) && d <= week

async function admin() {
  const profile = await getCurrentProfile()
  if (profile.role !== 'admin') throw new Error('Admins only.')
  return profile
}

type Result = { error?: string; message?: string; added?: number; more?: boolean }

export async function getTimesheetsAction(week: string): Promise<Result> {
  await admin()
  if (!isSunday(week)) return { error: 'Pick a week ending (a Sunday).' }
  try {
    const { syncTimesheetFiles } = await import('@/lib/timesheets/timesheetPhotos')
    const { added, more } = await syncTimesheetFiles(week)
    revalidatePath(PAGE)
    return { added, more }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Something went wrong.'
    return {
      error: /auth|login|credentials/i.test(msg)
        ? "Gmail wouldn't let the Hub sign in to read email - check the Gmail app password in Vercel (GMAIL_APP_PASSWORD)."
        : msg,
    }
  }
}

// Whose a file is, when it came from an address the Hub doesn't know.
export async function assignFileAction(fileId: string, userId: string): Promise<Result> {
  await admin()
  const { error } = await createAdminClient().from('timesheet_files').update({ user_id: userId || null }).eq('id', fileId)
  if (error) return { error: error.message }
  revalidatePath(PAGE)
  return {}
}

// Not a timesheet: the file is deleted from the Hub (the email stays in
// Gmail). Its row is kept, with no path, so it isn't fetched again.
export async function dismissFileAction(fileId: string): Promise<Result> {
  await admin()
  const db = createAdminClient()
  const { data: file } = await db.from('timesheet_files').select('path').eq('id', fileId).maybeSingle()
  if (!file) return { error: "Couldn't find that file - refresh the page." }
  if (file.path) {
    const { error } = await db.storage.from('timesheet-photos').remove([file.path as string])
    if (error) return { error: error.message }
  }
  const { error } = await db.from('timesheet_files').update({ path: '', user_id: null }).eq('id', fileId)
  if (error) return { error: error.message }
  revalidatePath(PAGE)
  return {}
}

// The office server asking to collect the week's files.
export async function answerServerAction(code: string, allow: boolean): Promise<Result> {
  await admin()
  const { answerServer } = await import('@/lib/timesheets/serverLink')
  const error = await answerServer(code, allow)
  if (error) return { error }
  revalidatePath(PAGE)
  return { message: allow ? 'Allowed. The files will be on the server within the hour.' : 'Turned down.' }
}

async function tick(userId: string, week: string, by: string) {
  const { total } = await hoursForPeriod(userId, addDays(week, -6), week)
  const { error } = await createAdminClient()
    .from('timesheet_checks')
    .upsert(
      { user_id: userId, week_ending: week, hub_hours: Math.round(total * 100) / 100, checked_by: by, checked_at: new Date().toISOString() },
      { onConflict: 'user_id,week_ending' }
    )
  return error?.message
}

export async function setCheckedAction(userId: string, week: string, on: boolean): Promise<Result> {
  const profile = await admin()
  if (!isSunday(week)) return { error: 'Pick a week ending (a Sunday).' }
  if (on) {
    const error = await tick(userId, week, profile.id)
    if (error) return { error }
  } else {
    const { error } = await createAdminClient().from('timesheet_checks').delete().eq('user_id', userId).eq('week_ending', week)
    if (error) return { error: error.message }
  }
  revalidatePath(PAGE)
  return {}
}

// Tick everyone whose timesheet and Hub agree in one go.
export async function tickAllAction(userIds: string[], week: string): Promise<Result> {
  const profile = await admin()
  if (!isSunday(week)) return { error: 'Pick a week ending (a Sunday).' }
  for (const id of userIds.slice(0, 100)) {
    const error = await tick(id, week, profile.id)
    if (error) return { error }
  }
  revalidatePath(PAGE)
  return { message: `${userIds.length} ticked.` }
}

// remove = take the day's shifts out of the Hub. keep = leave the times alone
// and only save the comment.
export type DayEdit = { date: string; start: string; finish: string; lunch: number; siteId: string | null; comment: string; remove: boolean; keep: boolean }

// Save the days that were changed into the Hub, then tick the person. If a
// day can't be saved the others still are, and the person isn't ticked.
// tickAfter false = one day changed on its own, with the rest still to check.
export async function saveDaysAction(userId: string, week: string, edits: DayEdit[], tickAfter = true): Promise<Result> {
  const profile = await admin()
  if (!isSunday(week) || !edits.length || edits.some((e) => !inWeek(e.date, week))) return { error: 'Nothing to save.' }
  const supabase = await createClient()
  const db = createAdminClient()
  const problems: string[] = []
  for (const e of edits) {
    const comment = e.comment.trim().slice(0, 500) || null
    const problem = e.remove ? await removeDay(supabase, userId, e.date, comment, profile.id) : await changeDay(supabase, { ...e, userId, comment }, profile.id)
    if (problem) problems.push(`${new Date(`${e.date}T00:00:00Z`).toLocaleDateString('en-NZ', { weekday: 'long', timeZone: 'UTC' })}: ${problem}`)
    // Remember which job that place of work means.
    else if (e.siteId) await db.from('timesheet_sheet_days').update({ site_id: e.siteId }).eq('user_id', userId).eq('day', e.date)
  }
  if (!problems.length && tickAfter) {
    const error = await tick(userId, week, profile.id)
    if (error) problems.push(error)
  }
  revalidatePath(PAGE)
  revalidatePath('/timesheets/admin/reports')
  revalidatePath('/jobs', 'layout')
  return problems.length ? { error: problems.join(' ') } : { message: 'Saved to the Hub.' }
}

type Db = Awaited<ReturnType<typeof createClient>>

async function changeDay(db: Db, e: Omit<DayEdit, 'comment'> & { userId: string; comment: string | null }, by: string): Promise<string | null> {
  const before = await shiftsOn(db, e.userId, e.date)
  if (before.error) return before.error
  if (!e.keep) {
    const problem = await applyDay(db, e)
    if (problem) return problem
  } else if (!e.comment) return null
  const after = await shiftsOn(db, e.userId, e.date)
  const kind = e.keep ? 'comment' : before.shifts.length ? 'changed' : 'added'
  const { error } = await recordChange({ userId: e.userId, day: e.date, kind, before: before.shifts, after: after.shifts, comment: e.comment, by })
  return error ? `${e.keep ? '' : 'the times were saved, but '}the comment wasn't (${error}).` : null
}

// The copy is saved first: nothing is deleted without one.
async function removeDay(db: Db, userId: string, day: string, comment: string | null, by: string): Promise<string | null> {
  const { shifts, error } = await shiftsOn(db, userId, day)
  if (error) return error
  if (!shifts.length) return 'there is nothing in the Hub to remove.'
  // The note opens with the clock in and out, so they're never lost from view.
  const note = [`Was ${times(shifts)}`, comment].filter(Boolean).join(' - ')
  const saved = await recordChange({ userId, day, kind: 'removed', before: shifts, after: [], comment: note, by })
  if (saved.error) return `not removed (${saved.error}).`
  const { data, error: deleteError } = await createAdminClient().from('timesheet_entries').delete().in('id', shifts.map((s) => s.id)).select('id')
  if (!deleteError && data?.length === shifts.length) return null
  if (!data?.length) await createAdminClient().from('timesheet_check_changes').delete().eq('id', saved.id!)
  return deleteError?.message ?? "the shifts couldn't all be removed - check the Timesheet Report."
}

// Why someone has no hours on a day: saved as the day's absence. null clears
// it - back to "needs a reason" if the 9am check raised it.
export async function setDayOffAction(userId: string, week: string, day: string, value: DayOffValue | null, text: string): Promise<Result> {
  const profile = await admin()
  if (!isSunday(week) || !inWeek(day, week)) return { error: 'That day is outside this week.' }
  const db = createAdminClient()
  const { data: existing, error: readError } = await db
    .from('absences')
    .select('id, flagged_by_check')
    .eq('user_id', userId)
    .eq('absence_date', day)
    .maybeSingle<{ id: string; flagged_by_check: boolean }>()
  if (readError) return { error: readError.message }
  const now = new Date().toISOString()
  let error
  if (value) {
    const pick = DAY_OFF.find((d) => d.value === value)
    // Always say why, whatever is picked.
    const why = text.trim().slice(0, 200)
    if (!pick || !why) return { error: 'Add a comment to say why.' }
    const reason = value === 'other' ? why : `${pick.label} - ${why}`
    const row = { absence_type: pick.type, reason, recorded_by: profile.id, recorded_at: now, dismissed_at: null }
    ;({ error } = existing
      ? await db.from('absences').update(row).eq('id', existing.id)
      : await db.from('absences').insert({ ...row, user_id: userId, absence_date: day, flagged_by_check: false }))
  } else if (existing) {
    ;({ error } = await db
      .from('absences')
      .update(existing.flagged_by_check ? { absence_type: null, reason: null, recorded_by: null, recorded_at: null } : { dismissed_at: now })
      .eq('id', existing.id))
  }
  if (error) return { error: error.message }
  revalidatePath(PAGE)
  revalidatePath('/absences')
  revalidatePath('/dashboard')
  return {}
}

// Change the note on something already recorded. The original times are kept
// separately with it, whatever the note says.
export async function editNoteAction(changeId: string, note: string): Promise<Result> {
  await admin()
  const { data, error } = await createAdminClient()
    .from('timesheet_check_changes')
    .update({ comment: note.trim().slice(0, 500) || null })
    .eq('id', changeId)
    .select('id')
  if (error || !data?.length) return { error: error?.message ?? "Couldn't find that note - refresh the page." }
  revalidatePath(PAGE)
  revalidatePath('/timesheets/admin/reports')
  return {}
}

// Put back what was removed, exactly as it was.
export async function putBackAction(changeId: string): Promise<Result> {
  const profile = await admin()
  const { data: change } = await createAdminClient()
    .from('timesheet_check_changes')
    .select('user_id, day, before')
    .eq('id', changeId)
    .eq('kind', 'removed')
    .maybeSingle<{ user_id: string; day: string; before: Shift[] }>()
  if (!change?.before?.length) return { error: "Couldn't find what was removed - refresh the page." }
  const supabase = await createClient()
  const now = await shiftsOn(supabase, change.user_id, change.day)
  if (now.error) return { error: now.error }
  if (now.shifts.length) return { error: 'That day already has times in the Hub.' }
  const { error } = await supabase.from('timesheet_entries').insert(change.before)
  if (error) return { error: error.message }
  await recordChange({ userId: change.user_id, day: change.day, kind: 'restored', before: [], after: change.before, comment: null, by: profile.id })
  revalidatePath(PAGE)
  revalidatePath('/timesheets/admin/reports')
  revalidatePath('/jobs', 'layout')
  return { message: 'Put back.' }
}

// What's written on the week's timesheets, read by Claude, as
// {"people":[{"name":"...","days":[{"date":"YYYY-MM-DD","start":"07:30",
//   "finish":"16:00","lunch":30,"place":"...","job":"<Hub job name, only if certain>","note":"..."}]}]}
// Replaces those people's readings for the week. Never touches shifts or ticks.
export async function saveReadingsAction(week: string, json: string): Promise<Result> {
  await admin()
  if (!isSunday(week)) return { error: 'Pick a week ending (a Sunday).' }
  let people: { name?: unknown; days?: unknown }[]
  try {
    people = JSON.parse(json).people
    if (!Array.isArray(people) || !people.length) throw new Error()
  } catch {
    return { error: "That isn't a set of timesheet readings." }
  }
  const db = createAdminClient()
  const [{ data: staff }, { data: sites }] = await Promise.all([
    db.from('profiles').select('id, full_name').eq('is_active', true).is('deleted_at', null),
    db.from('sites').select('id, name').eq('is_active', true),
  ])
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null)
  const key = (v: unknown) => (text(v) ?? '').toLowerCase().replace(/\s+/g, ' ')
  const saved: string[] = []
  const problems: string[] = []
  for (const p of people) {
    const who = (staff ?? []).filter((s) => key(s.full_name) === key(p.name))
    if (who.length !== 1) {
      problems.push(`${text(p.name) ?? 'Someone'} isn't in the Hub.`)
      continue
    }
    const { data: before } = await db
      .from('timesheet_sheet_days')
      .select('place, site_id')
      .eq('user_id', who[0].id)
      .gte('day', addDays(week, -6))
      .lte('day', week)
      .not('site_id', 'is', null)
    // Read again: keep the job already picked for the same place.
    const picked = new Map((before ?? []).map((b) => [key(b.place), b.site_id as string]))
    const rows: { user_id: string; day: string; start_time: string | null; finish_time: string | null; lunch_minutes: number; place: string | null; site_id: string | null; note: string | null; updated_at: string }[] = []
    for (const d of Array.isArray(p.days) ? (p.days as Record<string, unknown>[]) : []) {
      const day = text(d.date) ?? ''
      if (!inWeek(day, week) || rows.some((r) => r.day === day)) {
        problems.push(`${text(p.name)}: skipped ${day || 'a day with no date'}.`)
        continue
      }
      const jobs = text(d.job) ? (sites ?? []).filter((s) => key(s.name) === key(d.job)) : []
      if (text(d.job) && jobs.length !== 1) problems.push(`${text(p.name)} ${day}: no single job called "${text(d.job)}".`)
      rows.push({
        user_id: who[0].id as string,
        day,
        start_time: isTime(d.start) ? d.start : null,
        finish_time: isTime(d.finish) ? d.finish : null,
        lunch_minutes: Math.max(0, Math.min(600, Math.round(Number(d.lunch) || 0))),
        place: text(d.place),
        site_id: jobs.length === 1 ? (jobs[0].id as string) : (text(d.place) && picked.get(key(d.place))) || null,
        note: text(d.note),
        updated_at: new Date().toISOString(),
      })
    }
    if (!rows.length) continue
    const { error } = await db.from('timesheet_sheet_days').upsert(rows, { onConflict: 'user_id,day' })
    if (error) return { error: error.message }
    // Days no longer in the reading.
    await db
      .from('timesheet_sheet_days')
      .delete()
      .eq('user_id', who[0].id)
      .gte('day', addDays(week, -6))
      .lte('day', week)
      .not('day', 'in', `(${rows.map((r) => r.day).join(',')})`)
    saved.push(who[0].full_name as string)
  }
  revalidatePath(PAGE)
  const message = `Readings saved for ${saved.length}: ${saved.join(', ') || 'nobody'}.`
  return problems.length ? { error: `${message} ${problems.join(' ')}` } : { message }
}
