'use server'

// Timesheets → Supervisor Visits: pick the job for a stop (just this one, or
// every stop at that address from now on), and read a day's AVS report again.
// Admins only.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/timesheets/authGuards'
import { createAdminClient } from '@/lib/supabase/admin'
import { addDays, nzTodayDateString } from '@/lib/timesheets/formatNZ'
import { avsReadStats, fetchAvsReports, importAvsDay } from '@/lib/fleet/avsVisits'

const PATH = '/timesheets/admin/supervisor-visits'
const str = (f: FormData, k: string) => {
  const v = f.get(k)
  return typeof v === 'string' ? v.trim() : ''
}

// choice = a site id, or "ignore" (not a job). scope = "one" or "address".
export async function setVisitSite(formData: FormData) {
  await requireAdmin()
  const visitId = str(formData, 'visit_id')
  const choice = str(formData, 'choice')
  const scope = str(formData, 'scope')
  if (!visitId || !choice) return
  const db = createAdminClient()
  const ignore = choice === 'ignore'
  const siteId = ignore ? null : choice

  if (scope === 'address') {
    const { data: visit } = await db.from('avs_visits').select('address_key').eq('id', visitId).maybeSingle()
    if (!visit) return
    await db
      .from('avs_address_sites')
      .upsert({ address_key: visit.address_key, site_id: siteId, is_ignored: ignore, updated_at: new Date().toISOString() })
    // Every stop at that address that wasn't picked one-by-one.
    await db
      .from('avs_visits')
      .update({ site_id: siteId, match: ignore ? 'ignored' : 'remembered' })
      .eq('address_key', visit.address_key)
      .neq('match', 'manual')
  }
  await db.from('avs_visits').update({ site_id: siteId, match: ignore ? 'ignored' : 'manual' }).eq('id', visitId)
  revalidatePath(PATH)
}

// Read the AVS reports again for a week (Mon-Sun, up to yesterday), and
// say how each day went.
export async function reimportWeek(formData: FormData) {
  await requireAdmin()
  const monday = str(formData, 'monday')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(monday)) return
  const today = nzTodayDateString()
  const notes: string[] = []
  const last = addDays(today, -1) < addDays(monday, 6) ? addDays(today, -1) : addDays(monday, 6)
  let reports
  try {
    reports = last >= monday ? await fetchAvsReports(monday, last) : new Map()
  } catch (e) {
    redirect(`${PATH}?week=${addDays(monday, 6)}&msg=${encodeURIComponent(e instanceof Error ? e.message : 'Could not read the email')}`)
  }
  for (let i = 0; i < 7; i++) {
    const day = addDays(monday, i)
    if (day >= today) break
    try {
      const r = await importAvsDay(day, undefined, reports)
      if ('skipped' in r) notes.push(`${day.slice(8, 10)}/${day.slice(5, 7)}: ${r.skipped}`)
      else {
        const v = Object.entries(r.vehicles ?? {})
        notes.push(`${day.slice(8, 10)}/${day.slice(5, 7)}: ${v.length ? v.map(([p, c]) => `${p} ${c.trips} trips, ${c.stops} stops`).join('; ') : 'tracked vehicle not in the report'}`)
      }
    } catch (e) {
      notes.push(`${day.slice(8, 10)}/${day.slice(5, 7)}: ${e instanceof Error ? e.message : 'failed'}`)
    }
  }
  notes.push(`(${avsReadStats.emails} report emails found, ${avsReadStats.html} read, ${avsReadStats.vehicles} vehicle tables)`)
  revalidatePath(PATH)
  redirect(`${PATH}?week=${addDays(monday, 6)}&msg=${encodeURIComponent(notes.join(' · ') || 'Nothing to read yet this week')}`)
}
