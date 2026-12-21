import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentProfile } from '@/lib/supabase/profile'
import { HubTopBar } from '@/components/dashboard/HubTopBar'
import { Watermark } from '@/components/timesheets/Watermark'
import { MyJobs } from '@/components/schedule/MyJobs'
import { ClockWidget } from './clock-widget'
import { ensureClockSitesForInProgressJobs } from '@/lib/timesheets/ensureClockSites'

type CustomerRelation = { name: string } | { name: string }[] | null

type SiteRow = {
  id: string
  name: string
  extent_of_work_filename: string | null
  safety_plan_filename: string | null
  customers: CustomerRelation
  jobs: JobRelation
}

// The site's job, and its work order from the Costing app if it has one.
type JobFields = { status: string; work_order_url: string | null; in_progress_at: string | null }
type JobRelation = JobFields | JobFields[] | null

const jobOf = (relation: JobRelation) => (Array.isArray(relation) ? relation[0] : relation) ?? null

function workOrderUrl(relation: JobRelation): string | null {
  return jobOf(relation)?.work_order_url ?? null
}

const nzDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' })

// Order: sites clocked into today (busiest first), then the newest activity -
// the later of the last clock-in there and when the job went In progress - so
// a job just started sits near the top.
async function clockInOrder(admin: ReturnType<typeof createAdminClient>, siteRows: SiteRow[]) {
  const since = new Date(Date.now() - 60 * 86400000).toISOString()
  const siteIds = siteRows.map((s) => s.id)
  const { data: recentEntries } = siteIds.length
    ? await admin.from('timesheet_entries').select('site_id, clock_in_at').in('site_id', siteIds).gte('clock_in_at', since)
    : { data: [] }
  const today = nzDay(new Date().toISOString())
  const lastClockIn = new Map<string, string>()
  const todayCount = new Map<string, number>()
  for (const e of recentEntries ?? []) {
    const site = e.site_id as string
    const at = e.clock_in_at as string
    if ((lastClockIn.get(site) ?? '') < at) lastClockIn.set(site, at)
    if (nzDay(at) === today) todayCount.set(site, (todayCount.get(site) ?? 0) + 1)
  }
  const activity = (s: SiteRow) => {
    const started = jobOf(s.jobs)?.in_progress_at ?? ''
    const last = lastClockIn.get(s.id) ?? ''
    return started > last ? started : last
  }
  return [...siteRows].sort(
    (a, b) =>
      (todayCount.get(b.id) ?? 0) - (todayCount.get(a.id) ?? 0) ||
      activity(b).localeCompare(activity(a)) ||
      a.name.localeCompare(b.name)
  )
}

type OpenEntrySite = {
  id: string
  name: string
  job_id: string | null
  is_office: boolean | null
  is_travel: boolean | null
  extent_of_work_filename: string | null
  safety_plan_filename: string | null
  customers: CustomerRelation
}

type OpenEntryRow = {
  id: string
  clock_in_at: string
  sites: OpenEntrySite | OpenEntrySite[] | null
}

const pillClass =
  'rounded-lg bg-gray-300 px-3 py-1.5 text-xs font-medium text-gray-800 transition-colors hover:bg-gray-400'

export default async function ClockPage({ searchParams }: { searchParams: Promise<{ practice?: string; as?: string }> }) {
  const profile = await getCurrentProfile()
  // Practice mode (admins only): someone's clock screen with nothing saved.
  const params = await searchParams
  const practice = profile.role === 'admin' && params.practice === '1'
  const supabase = await createClient()
  // Jobs tables are admin-only RLS in the Hub, so a painter's own session
  // can't read job status at all — the admin client is only used here to
  // resolve which sites are clockable, never to expose job financials.
  const admin = createAdminClient()

  // Practice: whose login to try (any active staff member; default yourself).
  type StaffOption = { id: string; full_name: string; role: string }
  const { data: staffRows } = practice
    ? await admin
        .from('profiles')
        .select('id, full_name, role')
        .is('deleted_at', null)
        .or('is_active.is.null,is_active.eq.true')
        .order('full_name')
        .returns<StaffOption[]>()
    : { data: [] as StaffOption[] }
  const practiceAs = practice ? ((staffRows ?? []).find((p) => p.id === params.as) ?? null) : null
  // Whose screen this is: the person being practised as, or the viewer.
  const viewerId = practiceAs?.id ?? profile.id
  const viewerRole = practiceAs?.role ?? profile.role
  const viewerName = practiceAs?.full_name ?? profile.full_name

  // Painters land here, not the Hub, so anyone with Fleet access gets a
  // direct "Log fuel" button rather than having to find it via Hub -> Fleet.
  const { data: appAccess } = await supabase
    .from('user_app_access')
    .select('fleet')
    .eq('user_id', profile.id)
    .maybeSingle<{ fleet: boolean }>()
  const canLogFuel = profile.role === 'admin' || !!appAccess?.fleet

  // Every In progress job must be clockable - give it an active site first.
  await ensureClockSitesForInProgressJobs()

  // Supervisors (and admins) can switch sites during the day without
  // clocking off; they see today's site visits under the clock.
  const canSwitch = viewerRole === 'supervisor' || viewerRole === 'admin'
  const dayStart = new Date(`${nzDay(new Date().toISOString())}T00:00:00+13:00`)
  dayStart.setUTCHours(dayStart.getUTCHours() - 1) // either side of daylight saving; filtered to NZ today below

  const [{ data: siteRows }, { data: openEntryRow }, { data: acknowledgements }, { data: extraDocRows }, { data: todayRows }] =
    await Promise.all([
      admin
        .from('sites')
        .select(
          'id, name, extent_of_work_filename, safety_plan_filename, customers:clients(name), jobs!inner(status, work_order_url, in_progress_at)'
        )
        .eq('is_active', true)
        .eq('jobs.status', 'in_progress')
        .order('name')
        .returns<SiteRow[]>(),
      supabase
        .from('timesheet_entries')
        .select(
          'id, clock_in_at, sites(id, name, job_id, is_office, is_travel, extent_of_work_filename, safety_plan_filename, customers:clients(name))'
        )
        .eq('user_id', profile.id)
        .is('clock_out_at', null)
        .order('clock_in_at', { ascending: false })
        .limit(1)
        .maybeSingle<OpenEntryRow>(),
      (practiceAs ? admin : supabase)
        .from('site_safety_acknowledgements')
        .select('site_id')
        .eq('user_id', viewerId),
      supabase.from('site_documents').select('id, site_id, name').order('created_at'),
      canSwitch
        ? supabase
            .from('timesheet_entries')
            .select('id, clock_in_at, clock_out_at, sites(name)')
            .eq('user_id', profile.id)
            .gte('clock_in_at', dayStart.toISOString())
            .order('clock_in_at')
            .returns<{ id: string; clock_in_at: string; clock_out_at: string | null; sites: { name: string } | { name: string }[] | null }[]>()
        : Promise.resolve({ data: [] as { id: string; clock_in_at: string; clock_out_at: string | null; sites: { name: string } | { name: string }[] | null }[] }),
    ])

  const today = nzDay(new Date().toISOString())
  const todayVisits = (todayRows ?? [])
    .filter((r) => nzDay(r.clock_in_at) === today)
    .map((r) => ({
      id: r.id,
      site: (Array.isArray(r.sites) ? r.sites[0]?.name : r.sites?.name) ?? 'Site',
      from: r.clock_in_at,
      to: r.clock_out_at,
    }))

  const acknowledgedSiteIds = new Set((acknowledgements ?? []).map((a) => a.site_id as string))

  const extraDocsBySite = new Map<string, { id: string; name: string }[]>()
  for (const doc of extraDocRows ?? []) {
    const list = extraDocsBySite.get(doc.site_id) ?? []
    list.push({ id: doc.id, name: doc.name })
    extraDocsBySite.set(doc.site_id, list)
  }

  const workOrderBySite = new Map((siteRows ?? []).map((s) => [s.id, workOrderUrl(s.jobs)]))

  const ordered = await clockInOrder(admin, siteRows ?? [])

  // Supervisors can also clock in at the office (supabase/sites_office.sql) -
  // listed first. Before that's run the column doesn't exist and this is empty.
  const { data: officeRows } = canSwitch
    ? await admin
        .from('sites')
        .select('id, name, extent_of_work_filename, safety_plan_filename, customers:clients(name), jobs(status, work_order_url, in_progress_at)')
        .eq('is_office', true)
        .eq('is_active', true)
        .order('name')
        .returns<SiteRow[]>()
    : { data: [] as SiteRow[] }
  // And Travel (supabase/sites_travel.sql) - for driving between sites, with
  // its own one-tap button. Empty until that's run.
  const { data: travelRows } = canSwitch
    ? await admin
        .from('sites')
        .select('id, name, extent_of_work_filename, safety_plan_filename, customers:clients(name), jobs(status, work_order_url, in_progress_at)')
        .eq('is_travel', true)
        .eq('is_active', true)
        .order('name')
        .limit(1)
        .returns<SiteRow[]>()
    : { data: [] as SiteRow[] }
  const travelSiteId = travelRows?.[0]?.id ?? null
  const pinned = [...(officeRows ?? []), ...(travelRows ?? [])]
  const pinnedIds = new Set(pinned.map((s) => s.id))
  const clockable = [...pinned, ...ordered.filter((s) => !pinnedIds.has(s.id))]

  const sites = clockable.map((s) => ({
    id: s.id,
    workOrderUrl: workOrderBySite.get(s.id) ?? null,
    // Just the site - painters don't need to see the customer.
    label: s.name,
    hasExtentOfWork: Boolean(s.extent_of_work_filename),
    hasSafetyPlan: Boolean(s.safety_plan_filename),
    safetyAcknowledged: acknowledgedSiteIds.has(s.id),
    extraDocuments: extraDocsBySite.get(s.id) ?? [],
    // Job sites (not the office or Travel) ask supervisors for a visit report.
    needsVisitReport: canSwitch && !pinnedIds.has(s.id),
  }))

  const openEntrySite = openEntryRow?.sites
    ? Array.isArray(openEntryRow.sites)
      ? openEntryRow.sites[0]
      : openEntryRow.sites
    : null

  const openEntry = openEntryRow
    ? {
        id: openEntryRow.id,
        clock_in_at: openEntryRow.clock_in_at,
        site_id: openEntrySite?.id ?? null,
        site_name: openEntrySite?.name ?? 'Site',
        workOrderUrl: openEntrySite ? (workOrderBySite.get(openEntrySite.id) ?? null) : null,
        hasExtentOfWork: Boolean(openEntrySite?.extent_of_work_filename),
        hasSafetyPlan: Boolean(openEntrySite?.safety_plan_filename),
        extraDocuments: openEntrySite ? (extraDocsBySite.get(openEntrySite.id) ?? []) : [],
        // Supervisors leaving a job's site give a site visit report (PM KPIs).
        needsVisitReport: canSwitch && Boolean(openEntrySite?.job_id) && !openEntrySite?.is_office && !openEntrySite?.is_travel,
      }
    : null

  return (
    <>
      <HubTopBar activeHref="/timesheets/clock" />
      <main className="relative flex flex-1 flex-col items-center justify-center gap-6 p-4">
        <Watermark />
        <p className="text-sm text-black/60">
          {practice ? `Practising as ${viewerName} (${viewerRole})` : `Signed in as ${profile.full_name}`}
        </p>
        {practice && (
          <div className="w-full max-w-sm rounded-lg border-2 border-amber-500 bg-amber-50 p-3 text-center text-sm text-amber-900">
            <p className="font-bold">Practice mode - nothing is saved</p>
            <form method="get" action="/timesheets/clock" className="my-2 flex items-center gap-2">
              <input type="hidden" name="practice" value="1" />
              <label htmlFor="practice-as" className="shrink-0 font-semibold">
                Practise as
              </label>
              <select
                id="practice-as"
                name="as"
                defaultValue={practiceAs?.id ?? ''}
                className="min-w-0 flex-1 rounded-md border border-amber-400 bg-white px-2 py-2 text-black"
              >
                <option value="">Me ({profile.full_name})</option>
                {(staffRows ?? [])
                  .filter((p) => p.id !== profile.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} - {p.role}
                    </option>
                  ))}
              </select>
              <button type="submit" className="rounded-md bg-amber-600 px-3 py-2 font-semibold text-white">
                Go
              </button>
            </form>
            <p>
              {canSwitch
                ? 'Supervisors can switch site, and leaving a job site asks for the site visit report.'
                : 'Painters clock in at one site and clock out at the end of the day.'}
            </p>
            <Link href="/timesheets/clock" className="mt-1 inline-block font-semibold underline">
              Leave practice mode
            </Link>
          </div>
        )}
        <ClockWidget
          key={practice ? `practice-${viewerId}` : 'live'}
          sites={sites}
          openEntry={practice ? null : openEntry}
          canSwitch={canSwitch}
          practice={practice}
          todayVisits={practice ? [] : todayVisits}
          travelSiteId={travelSiteId}
        />
        {profile.role === 'admin' && !practice && (
          <Link href="/timesheets/clock?practice=1" className="text-sm font-semibold text-amber-700 underline">
            Try practice mode (nothing saved)
          </Link>
        )}
        {/* Quick links for the phone - the menu above has the rest. */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Link href="/timesheets/timesheet" className={pillClass}>
            My Timesheet
          </Link>
          <Link href="/timesheets/timesheet/weekly" className={pillClass}>
            Weekly Timesheet
          </Link>
          <Link href="/timesheets/timesheet/requests" className={pillClass}>
            Request a Change
          </Link>
          {canLogFuel && (
            <Link href="/fleet/log" className={pillClass}>
              Log fuel
            </Link>
          )}
        </div>
        <MyJobs myName={viewerName} />
      </main>
    </>
  )
}
