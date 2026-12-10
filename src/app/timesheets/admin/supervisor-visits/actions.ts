'use server'

// Timesheets → Supervisor Visits: pick the job for a stop (just this one, or
// every stop at that address from now on), and read a day's AVS report again.
// Admins only.
import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/timesheets/authGuards'
import { createAdminClient } from '@/lib/supabase/admin'
import { addDays, nzTodayDateString } from '@/lib/timesheets/formatNZ'
import { importAvsDay } from '@/lib/fleet/avsVisits'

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

// Read the AVS reports again for a week (Mon-Sun, up to yesterday).
export async function reimportWeek(formData: FormData) {
  await requireAdmin()
  const monday = str(formData, 'monday')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(monday)) return
  const today = nzTodayDateString()
  for (let i = 0; i < 7; i++) {
    const day = addDays(monday, i)
    if (day >= today) break
    await importAvsDay(day)
  }
  revalidatePath(PATH)
}
