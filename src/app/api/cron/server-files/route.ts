import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkServerKey } from '@/lib/timesheets/serverLink'
import { recentWeekEndings, syncTimesheetFiles, weekEndingLabel, weekFiles } from '@/lib/timesheets/timesheetPhotos'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// Earlier weeks were filed on the server by hand.
const FIRST_WEEK = '2026-12-27'

// Called every hour by the office server (src/lib/timesheets/serverScript.ts)
// with its own key. Fetches any new emailed timesheets, then lists the last
// three weeks' files as plain text, one per line: id, folder, name, link.
// Files the Hub can't put a name to yet are left out until someone picks.
export async function GET(request: NextRequest) {
  const text = (body: string, status = 200) => new NextResponse(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
  const key = request.headers.get('x-server-key') ?? ''
  if (!/^[0-9A-F]{64}$/.test(key)) return text('Not authorized', 401)
  const check = await checkServerKey(key, request.headers.get('x-server-name') ?? '')
  if (!check.ok) return text(`Waiting for Allow on the Hub's Timesheet Check page. Code ${check.code}`)

  const weeks = recentWeekEndings(3).filter((w) => w >= FIRST_WEEK)
  try {
    if (weeks.length) await syncTimesheetFiles(weeks[0])
  } catch (e) {
    // Gmail trouble: still hand over what the Hub already has.
    console.error('server-files: Gmail fetch failed', e)
  }
  const { data: people } = await createAdminClient().from('profiles').select('id, full_name').returns<{ id: string; full_name: string }[]>()
  const nameOf = new Map((people ?? []).map((p) => [p.id, p.full_name]))
  const lines = ['OK']
  for (const w of weeks) {
    const { files } = await weekFiles(w, nameOf)
    for (const f of files) {
      if ((f.userId || f.other) && f.url) lines.push([f.id, `Week ending ${weekEndingLabel(w)}`, f.name, f.url].join('\t'))
    }
  }
  return text(lines.join('\n'))
}
