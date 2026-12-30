// The record of changes made on Timesheet Check (timesheet_check_changes):
// what was there, what it became, and the office's comment. Server-side only.
import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import type { createClient } from '@/lib/supabase/server'
import { nzDayEndUtcIso, nzDayStartUtcIso, nzTimeString } from './formatNZ'

type Db = Awaited<ReturnType<typeof createClient>>

export type Shift = { id: string; clock_in_at: string; clock_out_at: string | null; break_minutes: number | null } & Record<string, unknown>
// Everything needed to put a shift back exactly as it was.
const SHIFT =
  'id, user_id, site_id, clock_in_at, clock_out_at, break_minutes, notes, clock_in_lat, clock_in_lng, clock_out_lat, clock_out_lng, clock_in_device_id, clock_in_device_label, clock_out_device_id, clock_out_device_label'

export async function shiftsOn(db: Db, userId: string, day: string): Promise<{ shifts: Shift[]; error: string | null }> {
  const { data, error } = await db
    .from('timesheet_entries')
    .select(SHIFT)
    .eq('user_id', userId)
    .gte('clock_in_at', nzDayStartUtcIso(day))
    .lte('clock_in_at', nzDayEndUtcIso(day))
    .order('clock_in_at')
    .returns<Shift[]>()
  return { shifts: data ?? [], error: error?.message ?? null }
}

export const times = (shifts: Shift[]) =>
  shifts.length
    ? shifts.map((s) => `${nzTimeString(s.clock_in_at)}-${s.clock_out_at ? nzTimeString(s.clock_out_at) : 'still on'}, ${s.break_minutes ?? 0} min lunch`).join(' + ')
    : 'nothing'

export type ChangeKind = 'added' | 'changed' | 'removed' | 'restored' | 'comment'

export async function recordChange(c: { userId: string; day: string; kind: ChangeKind; before: Shift[]; after: Shift[]; comment: string | null; by: string }) {
  const { data, error } = await createAdminClient()
    .from('timesheet_check_changes')
    .insert({
      user_id: c.userId,
      day: c.day,
      kind: c.kind,
      before: c.before,
      summary: c.kind === 'comment' ? times(c.after) : `${times(c.before)} → ${c.kind === 'removed' ? 'removed' : times(c.after)}`,
      comment: c.comment,
      changed_by: c.by,
    })
    .select('id')
    .single()
  return { id: data?.id as string | undefined, error: error?.message ?? null }
}

export type Change = { id: string; userId: string; person: string; day: string; kind: ChangeKind; summary: string; comment: string | null; by: string; at: string }

// Oldest first. Empty if the table hasn't been set up yet.
export async function changesBetween(from: string, to: string, userId?: string): Promise<Change[]> {
  let q = createAdminClient()
    .from('timesheet_check_changes')
    .select('id, user_id, day, kind, summary, comment, changed_at, person:profiles!user_id(full_name), by:profiles!changed_by(full_name)')
    .order('changed_at')
    .limit(500)
  if (from) q = q.gte('day', from)
  if (to) q = q.lte('day', to)
  if (userId) q = q.eq('user_id', userId)
  const { data } = await q.returns<
    { id: string; user_id: string; day: string; kind: ChangeKind; summary: string; comment: string | null; changed_at: string; person: { full_name: string } | null; by: { full_name: string } | null }[]
  >()
  return (data ?? []).map((c) => ({
    id: c.id,
    userId: c.user_id,
    person: c.person?.full_name ?? '',
    day: c.day,
    kind: c.kind,
    summary: c.summary,
    comment: c.comment,
    by: c.by?.full_name ?? 'Someone',
    at: c.changed_at,
  }))
}
