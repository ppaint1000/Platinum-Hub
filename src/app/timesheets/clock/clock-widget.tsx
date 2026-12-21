'use client'

import { useEffect, useState, useTransition } from 'react'
import { clockIn, clockOut, switchSite } from '@/lib/timesheets/actions/timesheet'
import { getDeviceId, getDeviceLabel } from '@/lib/timesheets/deviceId'

type ExtraDocument = { id: string; name: string }
type Site = {
  id: string
  label: string
  workOrderUrl: string | null
  hasExtentOfWork: boolean
  hasSafetyPlan: boolean
  safetyAcknowledged: boolean
  extraDocuments: ExtraDocument[]
  // A job's site: leaving it asks supervisors for a site visit report.
  needsVisitReport?: boolean
}
type OpenEntry = {
  id: string
  clock_in_at: string
  site_id: string | null
  site_name: string
  workOrderUrl: string | null
  hasExtentOfWork: boolean
  hasSafetyPlan: boolean
  extraDocuments: ExtraDocument[]
  needsVisitReport?: boolean
}
type Coords = { lat: number | null; lng: number | null }
type Visit = { id: string; site: string; from: string; to: string | null }

// How long the lunch break was (asked once they say they had one).
const BREAK_OPTIONS = [
  { value: '30', label: '30 mins' },
  { value: '45', label: '45 mins' },
  { value: '60', label: '60 mins' },
  { value: 'custom', label: 'Custom' },
] as const

function getPosition(): Promise<Coords> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) {
      resolve({ lat: null, lng: null })
      return
    }

    // A high-accuracy GPS fix can take a while (especially indoors or on a
    // cold start) and silently fails to a blank location if it doesn't land
    // within the timeout. Give it more room, then fall back to a faster,
    // lower-accuracy (network-based) fix rather than giving up entirely.
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
          () => resolve({ lat: null, lng: null }),
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
        )
      },
      { enableHighAccuracy: true, timeout: 15000 }
    )
  })
}

function formatDuration(ms: number) {
  const diff = Math.max(0, ms)
  const h = String(Math.floor(diff / 3600000)).padStart(2, '0')
  const m = String(Math.floor((diff % 3600000) / 60000)).padStart(2, '0')
  const s = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0')
  return `${h}:${m}:${s}`
}

function formatTimestamp(ms: number) {
  const d = new Date(ms)
  return {
    // NZ time whatever the phone's own time zone is set to.
    time: d.toLocaleTimeString('en-NZ', { hour: 'numeric', minute: '2-digit', timeZone: 'Pacific/Auckland' }),
    date: d.toLocaleDateString('en-NZ', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Pacific/Auckland' }),
  }
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])

  return now
}

export function ClockWidget({
  sites,
  openEntry: realEntry,
  canSwitch = false,
  practice = false,
  todayVisits = [],
  travelSiteId = null,
}: {
  sites: Site[]
  openEntry: OpenEntry | null
  // Admins only: walk through clocking in, switching and the site visit
  // report with nothing saved - everything happens on this screen.
  practice?: boolean
  // Supervisors: switch to another site without clocking off.
  canSwitch?: boolean
  todayVisits?: Visit[]
  // The Travel site: one tap from the clock screen.
  travelSiteId?: string | null
}) {
  const [practiceEntry, setPracticeEntry] = useState<OpenEntry | null>(null)
  const openEntry = practice ? practiceEntry : realEntry
  function practiceEntryFor(site: Site, at = new Date().toISOString()): OpenEntry {
    return {
      id: 'practice',
      clock_in_at: at,
      site_id: site.id,
      site_name: site.label,
      workOrderUrl: site.workOrderUrl,
      hasExtentOfWork: site.hasExtentOfWork,
      hasSafetyPlan: site.hasSafetyPlan,
      extraDocuments: site.extraDocuments,
      needsVisitReport: Boolean(site.needsVisitReport),
    }
  }
  const [siteId, setSiteId] = useState('')
  const selectedSite = sites.find((s) => s.id === siteId) ?? null
  const [notes, setNotes] = useState('')
  // Site visit report (supervisors leaving a job's site).
  const [visitNotes, setVisitNotes] = useState('')
  const [visitPercent, setVisitPercent] = useState('')
  const [visitIssues, setVisitIssues] = useState('')
  const [visitChecks, setVisitChecks] = useState({ rubbishRemoved: false, gearAccounted: false, gearReturned: false, ordersEntered: false })
  const visit = {
    notes: visitNotes,
    percentComplete: visitPercent === '' ? null : Math.round(Number(visitPercent)),
    issues: visitIssues,
    ...visitChecks,
  }
  function resetVisit() {
    setVisitNotes('')
    setVisitPercent('')
    setVisitIssues('')
    setVisitChecks({ rubbishRemoved: false, gearAccounted: false, gearReturned: false, ordersEntered: false })
  }
  function visitMissing() {
    if (openEntry?.needsVisitReport && !visitNotes.trim()) {
      setError('Add your progress notes for this site visit before you leave the site.')
      return true
    }
    return false
  }
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const [safetyChecked, setSafetyChecked] = useState(false)

  const needsSafetyAck = Boolean(selectedSite?.hasSafetyPlan && !selectedSite.safetyAcknowledged)

  function handleSiteChange(id: string) {
    setSiteId(id)
    setSafetyChecked(false)
  }

  // Stop asks the lunch question first; Clock out then ends the shift with
  // the break taken off the hours.
  const [asking, setAsking] = useState(false)
  // Clocking out asks: did you have a lunch break? Yes means picking how long.
  const [hadLunch, setHadLunch] = useState<'yes' | 'no' | null>(null)
  const [breakChoice, setBreakChoice] = useState<(typeof BREAK_OPTIONS)[number]['value'] | null>(null)
  const [customBreak, setCustomBreak] = useState('')
  // Shown once they've answered: where from, when, and that nothing is still running.
  const [done, setDone] = useState<{ site: string; at: string; breakMinutes: number; stillRunning: number } | null>(null)
  const breakMinutes =
    hadLunch !== 'yes' || !breakChoice
      ? 0
      : breakChoice === 'custom'
        ? Math.max(0, parseInt(customBreak, 10) || 0)
        : Number(breakChoice)
  const lunchAnswered =
    hadLunch === 'no' || (hadLunch === 'yes' && !!breakChoice && (breakChoice !== 'custom' || breakMinutes > 0))

  // Switching site (supervisors): pick the next site, then one tap.
  const [switching, setSwitching] = useState(false)
  const [nextSiteId, setNextSiteId] = useState('')
  const [nextSafetyChecked, setNextSafetyChecked] = useState(false)
  const [switchedTo, setSwitchedTo] = useState<string | null>(null)
  const nextSite = sites.find((s) => s.id === nextSiteId) ?? null
  const nextNeedsSafetyAck = Boolean(nextSite?.hasSafetyPlan && !nextSite.safetyAcknowledged)

  function cancelSwitch() {
    setSwitching(false)
    setNextSiteId('')
    setNextSafetyChecked(false)
  }

  function handleSwitch(toSiteId: string = nextSiteId) {
    if (!openEntry || !toSiteId) return
    if (visitMissing()) return
    setError('')
    if (practice) {
      const to = sites.find((s) => s.id === toSiteId)
      if (!to) return
      if (to.hasSafetyPlan && !to.safetyAcknowledged && !(toSiteId === nextSiteId && nextSafetyChecked)) {
        return setError('Please confirm you have read the Site Safety Plan for the next site.')
      }
      setPracticeEntry(practiceEntryFor(to))
      cancelSwitch()
      setNotes('')
      resetVisit()
      setSwitchedTo(to.label)
      return
    }
    startTransition(async () => {
      const coords = await getPosition()
      const result = await switchSite({
        entryId: openEntry.id,
        siteId: toSiteId,
        notes,
        visit: openEntry.needsVisitReport ? visit : undefined,
        safetyAcknowledged: toSiteId === nextSiteId && nextSafetyChecked,
        lat: coords.lat,
        lng: coords.lng,
        deviceId: getDeviceId(),
        deviceLabel: getDeviceLabel(),
      })
      if (result?.error) return setError(result.error)
      cancelSwitch()
      setNotes('')
      resetVisit()
      setSwitchedTo(result?.siteName ?? 'the next site')
    })
  }

  const startMs = openEntry ? new Date(openEntry.clock_in_at).getTime() : null
  const now = useNow(Boolean(openEntry))
  const durationMs = startMs === null ? 0 : now - startMs
  const paidMs = Math.max(0, durationMs - breakMinutes * 60000)

  function handleClockIn() {
    setError('')
    if (practice) {
      if (!selectedSite) return setError('Pick a site.')
      if (needsSafetyAck && !safetyChecked) return setError('Please confirm you have read the Site Safety Plan before clocking in.')
      setPracticeEntry(practiceEntryFor(selectedSite))
      return
    }
    startTransition(async () => {
      const { lat, lng } = await getPosition()
      const result = await clockIn({
        siteId,
        lat,
        lng,
        safetyAcknowledged: safetyChecked,
        deviceId: getDeviceId(),
        deviceLabel: getDeviceLabel(),
      })
      if (result?.error) setError(result.error)
    })
  }

  function resetLunch() {
    setAsking(false)
    setHadLunch(null)
    setBreakChoice(null)
    setCustomBreak('')
  }

  // Answered the lunch question: clock out now, the break off their hours.
  function handleClockOut() {
    if (!openEntry) return
    if (hadLunch === null) return setError('Did you have a lunch break? Choose Yes or No.')
    if (!lunchAnswered) return setError('Choose how long your lunch break was.')
    if (breakMinutes * 60000 >= durationMs) return setError('Your lunch break is longer than your shift - check the time.')
    if (visitMissing()) return

    setError('')
    if (practice) {
      setDone({ site: openEntry.site_name, at: new Date().toISOString(), breakMinutes, stillRunning: 0 })
      setPracticeEntry(null)
      resetVisit()
      return
    }
    startTransition(async () => {
      const coords = await getPosition()
      const result = await clockOut({
        entryId: openEntry.id,
        notes,
        visit: openEntry.needsVisitReport ? visit : undefined,
        breakMinutes,
        clockOutAt: new Date().toISOString(),
        lat: coords.lat,
        lng: coords.lng,
        deviceId: getDeviceId(),
        deviceLabel: getDeviceLabel(),
      })
      if (result?.error) return setError(result.error)
      setDone({
        site: openEntry.site_name,
        at: result?.clockedOutAt ?? new Date().toISOString(),
        breakMinutes,
        stillRunning: result?.stillRunning ?? 0,
      })
    })
  }

  // Clocked out: confirm it, and that nothing is still running for them.
  if (done) {
    const at = formatTimestamp(new Date(done.at).getTime())
    return (
      // A pop-up over the whole screen so it can't be missed.
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="clocked-off-title"
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
      >
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-5 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-600 text-3xl text-white" aria-hidden>
          ✓
        </div>
        <div className="rounded-lg border-2 border-green-600 bg-green-50 p-5">
          <p id="clocked-off-title" className="text-xl font-bold text-green-800">You have clocked off</p>
          {practice && <p className="mt-1 text-sm font-semibold text-amber-700">Practice mode - nothing was saved.</p>}
          <p className="mt-1 text-sm text-green-900">
            Logged off <span className="font-semibold">{done.site}</span> at {at.time}, {at.date}.
          </p>
          <p className="mt-1 text-sm text-green-900">
            {done.breakMinutes > 0 ? `Lunch break: ${done.breakMinutes} min (taken off your hours).` : 'No lunch break.'}
          </p>
          {done.stillRunning === 0 ? (
            <p className="mt-2 text-sm text-green-900">Nothing is still running for you.</p>
          ) : (
            <p className="mt-2 text-sm font-semibold text-red-700">
              You still have {done.stillRunning} other shift{done.stillRunning === 1 ? '' : 's'} open - check My Timesheet or tell the
              office.
            </p>
          )}
        </div>
        <button
          onClick={() => {
            setDone(null)
            resetLunch()
            setNotes('')
          }}
          autoFocus
          className="w-full rounded-md bg-black px-4 py-3 text-white"
        >
          OK
        </button>
      </div>
      </div>
    )
  }

  if (openEntry && startMs !== null) {
    const siteName = openEntry.site_name
    const started = formatTimestamp(startMs)
    const ended = asking ? formatTimestamp(now) : null

    return (
      <div className="w-full max-w-sm space-y-4">
        <p className="text-center text-sm text-black/60">{siteName}</p>
        {switchedTo && (
          <p className="rounded-md border border-green-600 bg-green-50 px-3 py-2 text-center text-sm font-semibold text-green-800">
            Switched - you&apos;re now on {switchedTo}.
          </p>
        )}

        {openEntry.site_id &&
          (openEntry.workOrderUrl ||
            openEntry.hasExtentOfWork ||
            openEntry.hasSafetyPlan ||
            openEntry.extraDocuments.length > 0) && (
            <div className="flex flex-wrap gap-2">
              {openEntry.workOrderUrl && (
                <a
                  href={openEntry.workOrderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 rounded-md border border-black/20 px-3 py-2 text-center text-sm font-medium hover:bg-black/5"
                >
                  Work Order
                </a>
              )}
              {openEntry.hasExtentOfWork && (
                <a
                  href={`/api/timesheets/site-documents/${openEntry.site_id}/extent-of-work`}
                  target="_blank"
                  className="flex-1 rounded-md border border-black/20 px-3 py-2 text-center text-sm font-medium hover:bg-black/5"
                >
                  Extent of Work
                </a>
              )}
              {openEntry.hasSafetyPlan && (
                <a
                  href={`/api/timesheets/site-documents/${openEntry.site_id}/safety-plan`}
                  target="_blank"
                  className="flex-1 rounded-md border border-black/20 px-3 py-2 text-center text-sm font-medium hover:bg-black/5"
                >
                  Safety Plan
                </a>
              )}
              {openEntry.extraDocuments.map((doc) => (
                <a
                  key={doc.id}
                  href={`/api/timesheets/site-documents/doc/${doc.id}`}
                  target="_blank"
                  className="flex-1 rounded-md border border-black/20 px-3 py-2 text-center text-sm font-medium hover:bg-black/5"
                >
                  {doc.name}
                </a>
              ))}
            </div>
          )}

        <div className="grid grid-cols-2 gap-4 rounded-lg border border-black/10 p-4 text-center">
          <div>
            <p className="text-xs uppercase tracking-wide text-black/50">Started</p>
            <p className="font-medium">{started.time}</p>
            <p className="text-xs text-black/50">{started.date}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-black/50">Ended</p>
            {ended ? (
              <>
                <p className="font-medium">{ended.time}</p>
                <p className="text-xs text-black/50">{ended.date}</p>
              </>
            ) : (
              <p className="font-medium text-black/40">— — —</p>
            )}
          </div>
        </div>

        <div className="text-center">
          <p className="text-xs uppercase tracking-wide text-black/50">Duration</p>
          <p className="text-3xl font-semibold tabular-nums">{formatDuration(durationMs)}</p>
          {asking && breakMinutes > 0 && (
            <p className="text-sm text-black/60">
              {formatDuration(paidMs)} worked after a {breakMinutes} min lunch break
            </p>
          )}
        </div>

        {openEntry.needsVisitReport && (
          <div className="space-y-3 rounded-lg border-2 border-[#1F4E8C] bg-[#E3ECF8] p-4">
            <p className="text-sm font-semibold text-[#163A69]">Site visit report - needed before you leave {siteName}</p>
            <textarea
              value={visitNotes}
              onChange={(e) => setVisitNotes(e.target.value)}
              placeholder="Progress notes: areas done, what's next, anything the crew needs"
              rows={3}
              className="w-full rounded-md border border-black/20 bg-white px-3 py-2 text-sm"
            />
            <div className="flex items-center gap-2">
              <label htmlFor="visit-percent" className="text-sm font-medium">% complete</label>
              <input
                id="visit-percent"
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                value={visitPercent}
                onChange={(e) => setVisitPercent(e.target.value)}
                className="w-20 rounded-md border border-black/20 bg-white px-2 py-2 text-sm"
              />
            </div>
            <div className="space-y-2">
              {(
                [
                  ['rubbishRemoved', 'Rubbish removed from site'],
                  ['gearAccounted', 'All gear on site accounted for'],
                  ['gearReturned', 'Gear not needed returned to the warehouse'],
                  ['ordersEntered', 'Orders for this job entered in the Hub'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex min-h-11 items-center gap-3 rounded-md bg-white px-3 text-sm">
                  <input
                    type="checkbox"
                    checked={visitChecks[key]}
                    onChange={(e) => setVisitChecks((c) => ({ ...c, [key]: e.target.checked }))}
                    className="h-5 w-5"
                  />
                  {label}
                </label>
              ))}
            </div>
            <textarea
              value={visitIssues}
              onChange={(e) => setVisitIssues(e.target.value)}
              placeholder="Issues or delays (optional)"
              rows={2}
              className="w-full rounded-md border border-black/20 bg-white px-3 py-2 text-sm"
            />
          </div>
        )}

        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Notes (optional)"
          rows={2}
          className="w-full rounded-md border border-black/20 px-3 py-2 text-sm"
        />

        {error && <p className="text-center text-sm text-red-600">{error}</p>}

        {switching ? (
          <div className="space-y-3 rounded-lg border border-black/10 p-4">
            <label htmlFor="next-site" className="block text-sm font-medium">
              Switch to which site?
            </label>
            <select
              id="next-site"
              value={nextSiteId}
              onChange={(e) => {
                setNextSiteId(e.target.value)
                setNextSafetyChecked(false)
              }}
              className="w-full rounded-md border border-black/20 px-3 py-2"
            >
              <option value="" disabled>
                Select the next site…
              </option>
              {sites
                .filter((s) => s.id !== openEntry.site_id)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
            </select>
            {nextSite?.hasSafetyPlan && (
              <a
                href={`/api/timesheets/site-documents/${nextSite.id}/safety-plan`}
                target="_blank"
                className="block rounded-md border border-black/20 px-3 py-2 text-center text-sm font-medium hover:bg-black/5"
              >
                Safety Plan
              </a>
            )}
            {nextNeedsSafetyAck && (
              <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-left text-sm">
                <input type="checkbox" checked={nextSafetyChecked} onChange={(e) => setNextSafetyChecked(e.target.checked)} className="mt-0.5" />
                <span>I have read and understood the Site Safety Plan for this site.</span>
              </label>
            )}
            <p className="text-xs text-black/50">
              Clocks you off {siteName} and on to the next site now. Any note above stays with {siteName}. Lunch is asked when you clock off for the day.
            </p>
            <button
              onClick={() => handleSwitch()}
              disabled={pending || !nextSiteId || (nextNeedsSafetyAck && !nextSafetyChecked)}
              className="w-full rounded-md bg-[#1F4E8C] px-4 py-3 font-semibold text-white disabled:opacity-50"
            >
              {pending ? 'Switching…' : nextSite ? `Switch to ${nextSite.label}` : 'Switch site'}
            </button>
            <button type="button" onClick={cancelSwitch} disabled={pending} className="w-full text-center text-sm text-black/60 underline">
              Cancel - stay on {siteName}
            </button>
          </div>
        ) : !asking ? (
          <div className="space-y-2">
            {canSwitch && (
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setError('')
                    setSwitchedTo(null)
                    setSwitching(true)
                  }}
                  className="flex-1 rounded-md bg-[#1F4E8C] px-4 py-3 font-semibold text-white"
                >
                  Switch site
                </button>
                {travelSiteId && openEntry.site_id !== travelSiteId && (
                  <button
                    onClick={() => {
                      setSwitchedTo(null)
                      handleSwitch(travelSiteId)
                    }}
                    disabled={pending}
                    className="flex-1 rounded-md bg-amber-500 px-4 py-3 font-semibold text-white disabled:opacity-50"
                  >
                    {pending ? 'Switching…' : 'Travel'}
                  </button>
                )}
              </div>
            )}
            <button
              onClick={() => {
                setError('')
                setSwitchedTo(null)
                setAsking(true)
              }}
              className="w-full rounded-md bg-red-600 px-4 py-3 text-white"
            >
              {canSwitch ? 'Clock off for the day' : 'Stop and clock out'}
            </button>
          </div>
        ) : (
          <div className="space-y-3 rounded-lg border border-black/10 p-4">
            <p className="text-sm font-medium">Did you have a lunch break{canSwitch && todayVisits.length > 1 ? ' today' : ''}?</p>
            {canSwitch && todayVisits.length > 1 && (
              <p className="text-xs text-black/50">It comes off your longest site visit today.</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {(['yes', 'no'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    setHadLunch(v)
                    if (v === 'no') setBreakChoice(null)
                  }}
                  className={`rounded-lg px-3 py-3 text-sm font-semibold transition-colors ${
                    hadLunch === v ? 'bg-red-600 text-white' : 'bg-gray-200 text-gray-800 hover:bg-gray-300'
                  }`}
                >
                  {v === 'yes' ? 'Yes' : 'No'}
                </button>
              ))}
            </div>
            {hadLunch === 'yes' && (
              <>
            <p className="text-sm font-medium">How long?</p>
            <div className="flex flex-wrap gap-2">
              {BREAK_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setBreakChoice(option.value)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    breakChoice === option.value
                      ? 'bg-red-600 text-white'
                      : 'bg-gray-200 text-gray-800 hover:bg-gray-300'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {breakChoice === 'custom' && (
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={customBreak}
                onChange={(e) => setCustomBreak(e.target.value)}
                placeholder="Minutes"
                className="w-full rounded-md border border-black/20 px-3 py-2 text-sm"
              />
            )}
              </>
            )}
            <button
              onClick={handleClockOut}
              disabled={pending || !lunchAnswered}
              className="w-full rounded-md bg-red-600 px-4 py-3 text-white disabled:opacity-50"
            >
              {pending ? 'Clocking out…' : 'Clock out'}
            </button>
            <button
              type="button"
              onClick={resetLunch}
              disabled={pending}
              className="w-full text-center text-sm text-black/60 underline"
            >
              Cancel - keep working
            </button>
          </div>
        )}
        {canSwitch && todayVisits.length > 0 && <TodayVisits visits={todayVisits} now={now} />}
      </div>
    )
  }

  return (
    <div className="w-full max-w-sm space-y-4 text-center">
      {sites.length === 0 ? (
        <p className="text-sm text-black/60">
          No active sites yet — ask your admin or supervisor to add one.
        </p>
      ) : (
        <>
          <div className="space-y-1 text-left">
            <label htmlFor="site" className="text-sm font-medium">
              Site
            </label>
            <select
              id="site"
              value={siteId}
              required
              onChange={(e) => handleSiteChange(e.target.value)}
              className="w-full rounded-md border border-black/20 px-3 py-2"
            >
              <option value="" disabled>
                Select a site…
              </option>
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.label}
                </option>
              ))}
            </select>
          </div>
          {selectedSite &&
            (selectedSite.workOrderUrl ||
              selectedSite.hasExtentOfWork ||
              selectedSite.hasSafetyPlan ||
              selectedSite.extraDocuments.length > 0) && (
            <div className="flex flex-wrap gap-2">
              {selectedSite.workOrderUrl && (
                <a
                  href={selectedSite.workOrderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 rounded-md border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5"
                >
                  Work Order
                </a>
              )}
              {selectedSite.hasExtentOfWork && (
                <a
                  href={`/api/timesheets/site-documents/${selectedSite.id}/extent-of-work`}
                  target="_blank"
                  className="flex-1 rounded-md border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5"
                >
                  Extent of Work
                </a>
              )}
              {selectedSite.hasSafetyPlan && (
                <a
                  href={`/api/timesheets/site-documents/${selectedSite.id}/safety-plan`}
                  target="_blank"
                  className="flex-1 rounded-md border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5"
                >
                  Safety Plan
                </a>
              )}
              {selectedSite.extraDocuments.map((doc) => (
                <a
                  key={doc.id}
                  href={`/api/timesheets/site-documents/doc/${doc.id}`}
                  target="_blank"
                  className="flex-1 rounded-md border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5"
                >
                  {doc.name}
                </a>
              ))}
            </div>
          )}
          {needsSafetyAck && (
            <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-left text-sm">
              <input
                type="checkbox"
                checked={safetyChecked}
                onChange={(e) => setSafetyChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I have read and understood the Site Safety Plan for this site.
              </span>
            </label>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button
            onClick={handleClockIn}
            disabled={pending || !siteId || (needsSafetyAck && !safetyChecked)}
            className="w-full rounded-md bg-black px-4 py-3 text-white disabled:opacity-50"
          >
            {pending ? 'Clocking in…' : 'Clock In'}
          </button>
        </>
      )}
    </div>
  )
}

// A supervisor's sites so far today, under the clock.
function TodayVisits({ visits, now }: { visits: Visit[]; now: number }) {
  const time = (iso: string) => formatTimestamp(new Date(iso).getTime()).time
  const mins = (v: Visit) => Math.max(0, Math.round(((v.to ? new Date(v.to).getTime() : now) - new Date(v.from).getTime()) / 60000))
  const total = visits.reduce((sum, v) => sum + mins(v), 0)
  const hm = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
  return (
    <div className="rounded-lg border border-black/10 p-3 text-sm">
      <p className="mb-2 flex justify-between text-xs uppercase tracking-wide text-black/50">
        <span>Today</span>
        <span>{hm(total)}</span>
      </p>
      <ul className="space-y-1">
        {visits.map((v) => (
          <li key={v.id} className={`flex justify-between gap-2 ${v.to ? '' : 'font-semibold'}`}>
            <span className="min-w-0 truncate">{v.site}</span>
            <span className="whitespace-nowrap tabular-nums text-black/60">
              {time(v.from)}–{v.to ? time(v.to) : 'now'} · {hm(mins(v))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
