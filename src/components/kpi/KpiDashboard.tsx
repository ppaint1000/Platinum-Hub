import { Card, Empty, Headline, Pill, SectionHeading, fmtDate } from "@/components/dashboard/parts";
import type { KpiData, KpiJob, SiteVisit, WeeklyCheck } from "@/lib/kpi/data";
import { WEEKLY_GROUPS, WEEKLY_KEYS } from "@/lib/kpi/items";
import Link from "next/link";
import { practiceSaveAction, recordVisitAction, saveWeeklyCheckAction } from "@/app/kpi/actions";

const input =
  "min-h-11 w-full rounded-lg border border-[#D9D6CC] bg-white px-3 py-2 text-sm text-[#16202E] focus:border-[#1F4E8C] focus:outline-none";
const button = "min-h-11 rounded-lg bg-[#16202E] px-4 text-sm font-semibold text-white transition hover:bg-black";
const tickRow = "flex min-h-11 items-center gap-3 rounded-lg px-2 text-sm hover:bg-[#F5F4F0]";

const CHECKS: { name: keyof SiteVisit & string; label: string }[] = [
  { name: "rubbish_removed", label: "Rubbish removed from site" },
  { name: "gear_accounted", label: "All gear on site accounted for" },
  { name: "gear_returned", label: "Gear not needed returned to the warehouse" },
  { name: "orders_entered", label: "Orders for this job entered in the Hub" },
];

function pct(n: number, d: number) {
  return d === 0 ? "–" : `${Math.round((n / d) * 100)}%`;
}

function ticked(w: WeeklyCheck) {
  return WEEKLY_KEYS.filter((k) => w.ticks[k]).length;
}

function VisitSummary({ v }: { v: SiteVisit }) {
  const done = CHECKS.filter((c) => v[c.name]).length;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{fmtDate(v.visit_date)}</span>
        {v.visited_by_name && <span className="text-[#5B6472]">{v.visited_by_name}</span>}
        {v.percent_complete != null && <Pill level="ok">{v.percent_complete}% done</Pill>}
        <Pill level={done === CHECKS.length ? "ok" : "soon"}>
          {done}/{CHECKS.length} site checks
        </Pill>
      </div>
      <p className="whitespace-pre-line text-[#3F4753]">{v.progress_notes}</p>
      {v.issues && <p className="whitespace-pre-line font-semibold text-[#B91C1C]">Issues: {v.issues}</p>}
    </div>
  );
}

function JobCard({ job, practice }: { job: KpiJob; practice: boolean }) {
  const v = job.today;
  return (
    <Card className="flex flex-col gap-4 p-4 md:p-5">
      <div id={`job-${job.id}`} className="flex flex-wrap items-start justify-between gap-2 scroll-mt-24">
        <div>
          <p className="font-semibold">
            {job.job_number ? `${job.job_number} · ` : ""}
            {job.name}
          </p>
          {job.client_name && <p className="text-sm text-[#5B6472]">{job.client_name}</p>}
          {job.site_names.some((n) => n !== job.name) && (
            <p className="text-xs text-[#5B6472]">Timesheet site: {job.site_names.join(", ")}</p>
          )}
        </div>
        {v ? <Pill level="ok">Visited today</Pill> : <Pill level="alert">Not visited today</Pill>}
      </div>

      <p className="text-sm text-[#5B6472]">
        Last {job.daysDue} working day{job.daysDue === 1 ? "" : "s"}: visited {job.daysVisited} ({pct(job.daysVisited, job.daysDue)})
        {job.missed.length > 0 && (
          <span className="font-semibold text-[#B91C1C]"> · missed {job.missed.slice(0, 4).map(fmtDate).join(", ")}{job.missed.length > 4 ? "…" : ""}</span>
        )}
      </p>

      {v && <VisitSummary v={v} />}

      <details open={!v} className="rounded-lg border border-[#E3E1DA] p-3">
        <summary className="cursor-pointer text-sm font-semibold text-[#1F4E8C]">
          {v ? "Edit today's site visit" : "Record today's site visit"}
        </summary>
        <form action={practice ? practiceSaveAction : recordVisitAction} className="mt-3 flex flex-col gap-3">
          <input type="hidden" name="job_id" value={job.id} />
          <textarea
            name="notes"
            required
            rows={3}
            defaultValue={v?.progress_notes ?? ""}
            placeholder="Progress notes: areas done, what's next, anything the crew needs"
            className={input}
          />
          <label className="flex items-center gap-2 text-sm font-semibold">
            % complete
            <input
              name="percent_complete"
              type="number"
              inputMode="numeric"
              min={0}
              max={100}
              defaultValue={v?.percent_complete ?? ""}
              className="min-h-11 w-24 rounded-lg border border-[#D9D6CC] px-3"
            />
          </label>
          <div className="flex flex-col">
            {CHECKS.map((c) => (
              <label key={c.name} className={tickRow}>
                <input type="checkbox" name={c.name} defaultChecked={!!v?.[c.name]} className="h-5 w-5" />
                {c.label}
              </label>
            ))}
          </div>
          <textarea name="issues" rows={2} defaultValue={v?.issues ?? ""} placeholder="Issues or delays (optional)" className={input} />
          <button type="submit" className={`${button} self-start`}>
            Save site visit
          </button>
        </form>
      </details>

      {job.recent.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-[#1F4E8C]">Earlier visits ({job.recent.length})</summary>
          <div className="mt-3 flex flex-col gap-4">
            {job.recent.map((r) => (
              <VisitSummary key={r.id} v={r} />
            ))}
          </div>
        </details>
      )}
    </Card>
  );
}

function WeeklyForm({ week, title, open, practice }: { week: WeeklyCheck; title: string; open: boolean; practice: boolean }) {
  return (
    <details open={open} className="rounded-xl border border-[#E3E1DA] bg-white">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 p-4 md:p-5">
        <span className="font-semibold">
          {title} - week of {fmtDate(week.week_start)}
        </span>
        <Pill level={ticked(week) === WEEKLY_KEYS.length ? "ok" : "soon"}>
          {ticked(week)}/{WEEKLY_KEYS.length} done
        </Pill>
      </summary>
      <form action={practice ? practiceSaveAction : saveWeeklyCheckAction} className="flex flex-col gap-5 px-4 pb-5 md:px-5">
        <input type="hidden" name="week_start" value={week.week_start} />
        {WEEKLY_GROUPS.map((g) => (
          <fieldset key={g.title} className="flex flex-col">
            <legend className="mb-1 text-sm font-bold text-[#3F4753]">{g.title}</legend>
            {g.items.map((i) => (
              <label key={i.key} className={tickRow}>
                <input type="checkbox" name={i.key} defaultChecked={!!week.ticks[i.key]} className="h-5 w-5" />
                {i.label}
              </label>
            ))}
          </fieldset>
        ))}
        <textarea name="notes" rows={2} defaultValue={week.notes ?? ""} placeholder="Notes for the week (optional)" className={input} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={button}>
            Save checklist
          </button>
          {week.updated_at && (
            <span className="text-xs text-[#5B6472]">
              Last saved {fmtDate(week.updated_at.slice(0, 10))}
              {week.updated_by_name ? ` by ${week.updated_by_name}` : ""}
            </span>
          )}
        </div>
      </form>
    </details>
  );
}

export function KpiDashboard({
  data,
  error,
  saved,
  practice = false,
  practiceSaved = false,
  isAdmin = false,
}: {
  data: KpiData;
  error?: string;
  saved?: boolean;
  practice?: boolean;
  practiceSaved?: boolean;
  isAdmin?: boolean;
}) {
  const notVisited = data.jobs.length - data.visitedToday;
  return (
    <>
      {error && (
        <p role="alert" className="rounded-lg bg-[#B91C1C] px-4 py-3 text-sm font-semibold text-white">
          {error}
        </p>
      )}
      {saved && <p className="rounded-lg bg-[#ECEAE3] px-4 py-3 text-sm font-semibold">Saved.</p>}
      {practice ? (
        <div className="rounded-lg border-2 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-bold">Practice mode - nothing is saved</p>
          <p>
            Fill in and save the forms to see how they work.{" "}
            <Link href="/timesheets/clock?practice=1" className="font-semibold underline">
              Practise the clock screen
            </Link>{" "}
            ·{" "}
            <Link href="/kpi" className="font-semibold underline">
              Leave practice mode
            </Link>
          </p>
          {practiceSaved && <p className="mt-1 font-semibold">Practice save - nothing was recorded.</p>}
        </div>
      ) : (
        isAdmin && (
          <Link href="/kpi?practice=1" className="self-start text-sm font-semibold text-amber-700 underline">
            Try practice mode (nothing saved)
          </Link>
        )
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
        <Headline label="Visited today" value={`${data.visitedToday}/${data.jobs.length}`}>
          {data.isWorkingDay ? "running jobs" : "not a working day"}
        </Headline>
        <Headline label="Visit rate, last 10 working days" value={pct(data.daysVisited, data.daysDue)}>
          {data.daysVisited} of {data.daysDue} job-days · target 100%
        </Headline>
        <Headline label="Weekly checklist" value={`${ticked(data.thisWeek)}/${WEEKLY_KEYS.length}`}>
          this week · last week {ticked(data.lastWeek)}/{WEEKLY_KEYS.length}
        </Headline>
      </div>

      <section className="flex flex-col gap-3">
        <SectionHeading title="Daily site visits" count={data.isWorkingDay ? notVisited : undefined} />
        <p className="text-sm text-[#5B6472]">
          Every job In progress needs a visit with progress notes each working day. Record each visit here while you&apos;re on
          site - no clocking in or out needed.
        </p>
        {data.jobs.length === 0 ? (
          <Card>
            <Empty>No jobs are In progress on the timesheets.</Empty>
          </Card>
        ) : (
          data.jobs.map((j) => <JobCard key={j.id} job={j} practice={practice} />)
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SectionHeading title="Visits by day" />
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F5F4F0] text-xs uppercase tracking-wide text-[#5B6472]">
              <tr>
                <th className="px-4 py-2">Day</th>
                <th className="px-4 py-2">Visited</th>
                <th className="px-4 py-2">Missed</th>
              </tr>
            </thead>
            <tbody>
              {data.byDay.map((d) => (
                <tr key={d.day} className="border-t border-[#ECEAE3] align-top">
                  <td className="whitespace-nowrap px-4 py-2 font-semibold">
                    {d.day === data.todayKey ? "Today" : fmtDate(d.day)}
                    <span className="block text-xs font-normal text-[#5B6472]">
                      {d.visited.length}/{d.visited.length + d.missed.length}
                    </span>
                  </td>
                  <td className="px-4 py-2">{d.visited.join(", ") || "–"}</td>
                  <td className={`px-4 py-2 ${d.missed.length ? "font-semibold text-[#B91C1C]" : ""}`}>
                    {d.missed.join(", ") || "None"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <p className="text-xs text-[#5B6472]">Jobs are those In progress on the timesheets today, counted from the day each went In progress.</p>
      </section>

      <section id="weekly" className="flex scroll-mt-24 flex-col gap-3">
        <SectionHeading title="Weekly KPI checklist" />
        <WeeklyForm week={data.thisWeek} title="This week" open practice={practice} />
        <WeeklyForm week={data.lastWeek} title="Last week" open={false} practice={practice} />
      </section>
    </>
  );
}
