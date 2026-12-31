import Link from "next/link";
import {
  MARGIN_TARGET,
  STANDARD_WEEK_HOURS,
  type DashboardData,
  type DashboardJob,
  type DashboardVehicle,
  type Level,
} from "@/lib/dashboard/data";
import { Clock, FileText, Percent, TrendingUp, Truck } from "lucide-react";
import { ALERT_BAR, Bar, Empty, Heading, PAGE, Panel, QUOTED_LINE, Ring, Tag, Tile, WON_LINE } from "./dark";
import { display, fmtDate, money, moneyK, pct, todayLabel } from "./parts";
import { ADMIN_NAV, TopBar } from "./TopBar";
import { ThisWeekSection, WorkflowSection } from "./Workflow";
import type { WorkflowData } from "@/lib/dashboard/workflow";

const hrs = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-NZ");

function inDays(days: number) {
  if (days === 0) return "Today";
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  return `In ${days} day${days === 1 ? "" : "s"}`;
}

// ── Page ───────────────────────────────────────────────────────────────

export function Dashboard({
  data,
  workflow,
  fontClass,
  pendingAbsences = 0,
}: {
  data: DashboardData;
  workflow: WorkflowData;
  fontClass: string;
  pendingAbsences?: number;
}) {
  return (
    <div
      className={`${fontClass} min-h-screen text-[15px] text-[#F4F6FF] [font-family:var(--font-body)] [font-variant-numeric:tabular-nums] xl:pl-60 print:pl-0`}
      style={{ background: PAGE, colorScheme: "dark" }}
    >
      <TopBar items={ADMIN_NAV} activeHref="/dashboard" fixedMenu />
      <main className="mx-auto flex max-w-[1500px] flex-col gap-4 px-4 pb-10 pt-5 md:px-6">
        <div>
          <h1 className={`${display} text-[28px] font-bold leading-tight md:text-[32px]`}>Dashboard</h1>
          <p className="mt-1 text-[#D3DBF2]">{todayLabel(data.todayKey)}</p>
        </div>
        {pendingAbsences > 0 && (
          <Link
            href="/absences"
            className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-[#D02828] px-4 py-2.5 font-semibold text-white hover:bg-[#B91C1C]"
          >
            <span>
              {pendingAbsences} absence{pendingAbsences === 1 ? "" : "s"} still need{pendingAbsences === 1 ? "s" : ""} a
              reason recorded
            </span>
            <span aria-hidden>→</span>
          </Link>
        )}
        <Tiles data={data} />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
          <SalesSection data={data} />
          <WorkflowSection w={workflow} />
        </div>
        <Rings data={data} />
        <JobsSection jobs={data.jobs} />
        <ThisWeekSection w={workflow} />
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <PainterSection data={data} />
          <FleetSection vehicles={data.vehicles} />
        </div>
      </main>
    </div>
  );
}

// ── 0. The business at a glance, as percentages ─────────────────────────

function Rings({ data }: { data: DashboardData }) {
  const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
  const budgeted = data.jobs.filter((j) => j.hoursBudget !== null);
  const rings: { value: number | null; label: string; sub: string; href: string; colour: string }[] = [
    {
      value: data.quoted.winRate,
      label: `Win rate · ${data.monthLabel}`,
      colour: "#6BA5FF",
      sub: "Won ÷ decided this month",
      href: "/reports/won-quotes",
    },
    {
      value: data.sales.countWinRate6,
      label: "Win rate · 6 months",
      colour: WON_LINE,
      sub: `${data.sales.wonCount6} won · ${data.sales.lostCount6} lost`,
      href: "/reports/lost-quotes",
    },
    {
      value: data.sales.winRate6,
      label: "Dollars won · 6 months",
      colour: "#4FD98A",
      sub: "$ won ÷ $ quoted",
      href: "/sales",
    },
    {
      value: data.forecastMargin,
      label: "Forecast margin",
      colour: data.forecastMargin !== null && data.forecastMargin < MARGIN_TARGET ? ALERT_BAR : "#4FD98A",
      sub: `Target ${MARGIN_TARGET * 100}%`,
      href: "/reports/job-costing",
    },
    {
      value: ratio(budgeted.filter((j) => !j.overHours).length, budgeted.length),
      label: "Jobs on hours budget",
      colour: "#FFB65C",
      sub: `${budgeted.filter((j) => j.overHours).length} over hours`,
      href: "/jobs",
    },
    {
      value: ratio(data.hours.logged, data.hours.rosteredToDate),
      label: "Hours · this week",
      colour: QUOTED_LINE,
      sub: `${hrs(data.hours.logged)} of ${hrs(data.hours.rosteredToDate)} h so far`,
      href: "/timesheets/admin/reports",
    },
  ];
  return (
    <Panel label="At a glance">
      <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 xl:grid-cols-6">
        {rings.map((r) => (
          <Link key={r.label} href={r.href} className="rounded-lg py-1 transition hover:bg-white/5">
            <Ring value={r.value} label={r.label} sub={r.sub} colour={r.colour} />
          </Link>
        ))}
      </div>
    </Panel>
  );
}

// ── 1. Headline figures ────────────────────────────────────────────────

function Tiles({ data }: { data: DashboardData }) {
  const margin = data.forecastMargin;
  const month = data.monthLabel;
  const icon = "h-6 w-6 text-white";
  return (
    <section aria-label="Key figures" className="grid grid-cols-2 gap-2.5 md:gap-4 xl:grid-cols-4">
      <Tile colour="blue" icon={<TrendingUp className={icon} />} label={`Sales won · ${month}`} value={money(data.won.value)}>
        {data.won.count} job{data.won.count === 1 ? "" : "s"} won
      </Tile>
      <Tile colour="green" icon={<FileText className={icon} />} label={`Quoted · ${month}`} value={money(data.quoted.value)}>
        {data.quoted.winRate === null ? "No quotes yet this month" : `Win rate ${Math.round(data.quoted.winRate * 100)}%`}
      </Tile>
      <Tile colour="purple" icon={<Percent className={icon} />} label="Forecast margin" value={margin === null ? "—" : pct(margin)}>
        {margin !== null && margin < MARGIN_TARGET ? (
          <Tag colour="alert">Below {MARGIN_TARGET * 100}%</Tag>
        ) : (
          `Target ${MARGIN_TARGET * 100}%`
        )}
      </Tile>
      <Tile colour="amber" icon={<Clock className={icon} />} label="Hours · this week" value={`${hrs(data.hours.logged)} h`}>
        of {hrs(data.hours.rosteredWeek)} h rostered
      </Tile>
    </section>
  );
}

// ── 2. Job profit & hours to budget ────────────────────────────────────

function JobStatus({ job }: { job: DashboardJob }) {
  if (job.overHours) return <Tag colour="alert">Over hours</Tag>;
  if (job.status === "in_progress") return <Tag colour="soon">In progress</Tag>;
  if (job.status === "scheduled") return <Tag colour="scheduled">Scheduled</Tag>;
  return <Tag colour="ok">To be scheduled</Tag>;
}

function JobMargin({ job }: { job: DashboardJob }) {
  if (job.margin === null) return <span className="text-[#D3DBF2]">—</span>;
  if (job.margin < MARGIN_TARGET) return <Tag colour="alert">{pct(job.margin)}</Tag>;
  return <span className="font-semibold">{pct(job.margin)}</span>;
}

function JobHours({ job }: { job: DashboardJob }) {
  if (job.hoursBudget === null) {
    return <span className="text-sm text-[#D3DBF2]">{hrs(job.hoursUsed)} h · no hours budget</span>;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between gap-2 text-[13px] font-semibold">
        <span>
          {hrs(job.hoursUsed)} / {hrs(job.hoursBudget)} h
        </span>
        {job.overHours && <span className="text-[#FFB3B3]">+{hrs(job.hoursUsed - job.hoursBudget)} h</span>}
      </div>
      <Bar
        value={job.hoursUsed}
        max={job.hoursBudget}
        alert={job.overHours}
        colour={WON_LINE}
        label={`${hrs(job.hoursUsed)} of ${hrs(job.hoursBudget)} hours used`}
      />
    </div>
  );
}

function JobsSection({ jobs }: { jobs: DashboardJob[] }) {
  const th = "px-3 py-2.5 text-left text-[13px] font-semibold";
  const num = "text-right";
  return (
    <Panel label="Job profit and hours to budget">
      <Heading title="Job profit & hours" href="/jobs" linkLabel="All jobs" />
      {jobs.length === 0 ? (
        <Empty>No active jobs. Jobs show here once they&apos;re won.</Empty>
      ) : (
        <>
          {/* Computer: one row per job */}
          <div className="mt-2 hidden overflow-x-auto xl:block">
            <table className="w-full border-separate border-spacing-0 text-[15px]">
              <thead className="text-[#E6EBFA]">
                <tr className="[&>th:first-child]:rounded-l-lg [&>th:last-child]:rounded-r-lg [&>th]:bg-[#37457F]">
                  <th scope="col" className={th}>Job</th>
                  <th scope="col" className={th}>Status</th>
                  <th scope="col" className={`${th} ${num}`}>Quoted</th>
                  <th scope="col" className={`${th} ${num}`}>Cost to date</th>
                  <th scope="col" className={`${th} ${num}`}>Fcst profit</th>
                  <th scope="col" className={`${th} ${num}`}>Margin</th>
                  <th scope="col" className={`${th} w-52`}>Hours used / budget</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id} className="[&:last-child>td]:border-0 [&>td]:border-b [&>td]:border-[#3D4A80] [&>td]:px-3 [&>td]:py-3">
                    <td>
                      <Link href={`/jobs/${job.id}`} className="font-semibold hover:underline">
                        {job.jobNumber} · {job.client}
                      </Link>
                      <span className="block text-[13px] text-[#D3DBF2]">{job.scope}</span>
                    </td>
                    <td>
                      <JobStatus job={job} />
                    </td>
                    <td className={num}>{money(job.quoted)}</td>
                    <td className={num}>{money(job.costToDate)}</td>
                    <td className={`${num} font-semibold`}>
                      {job.forecastProfit === null ? "—" : money(job.forecastProfit)}
                    </td>
                    <td className={num}>
                      <JobMargin job={job} />
                    </td>
                    <td>
                      <JobHours job={job} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phone and tablet: one block per job */}
          <ul className="grid gap-x-6 md:grid-cols-2 xl:hidden">
            {jobs.map((job) => (
              <li key={job.id} className="flex flex-col gap-3 border-t border-[#3D4A80] py-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/jobs/${job.id}`} className="font-bold hover:underline">
                      {job.jobNumber} · {job.client}
                    </Link>
                    <span className="block text-[13px] text-[#D3DBF2]">{job.scope}</span>
                  </div>
                  <JobStatus job={job} />
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
                  {[
                    ["Quoted", money(job.quoted)],
                    ["Cost to date", money(job.costToDate)],
                    ["Fcst profit", job.forecastProfit === null ? "—" : money(job.forecastProfit)],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-[#D3DBF2]">{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                  <div>
                    <dt className="text-xs text-[#D3DBF2]">Margin</dt>
                    <dd>
                      <JobMargin job={job} />
                    </dd>
                  </div>
                </dl>
                <JobHours job={job} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

// ── 3. Sales, quoted vs won ────────────────────────────────────────────

// A round number at or above the biggest month, for the top of the chart.
function chartTop(biggest: number) {
  if (biggest <= 0) return 30000;
  const unit = Math.pow(10, Math.floor(Math.log10(biggest)));
  return [1.5, 3, 4.5, 6, 9, 15].map((n) => n * unit).find((n) => n >= biggest)!;
}

function SalesSection({ data }: { data: DashboardData }) {
  const { months, won6, awaitingCount, awaitingValue } = data.sales;
  const top = chartTop(Math.max(...months.map((m) => Math.max(m.quoted, m.won))));
  // Drawn on a 600 x 170 grid and stretched to fit; each month sits in the
  // middle of its sixth, so it lines up with the labels underneath.
  const x = (i: number) => ((i + 0.5) * 600) / months.length;
  const y = (v: number) => 170 - (v / top) * 170;
  const line = (key: "quoted" | "won") => months.map((m, i) => `${i ? "L" : "M"}${x(i)} ${y(m[key])}`).join("");
  const stroke = { fill: "none", vectorEffect: "non-scaling-stroke", strokeLinejoin: "round" } as const;

  return (
    <Panel label="Sales, quoted vs won" className="flex flex-col gap-3">
      <Heading title="Sales · quoted vs won" href="/sales" linkLabel="Sales" />
      <div className="flex gap-4 text-sm text-[#E6EBFA]" aria-hidden>
        <span className="flex items-center gap-2">
          <span className="h-[3px] w-4" style={{ background: QUOTED_LINE }} />
          Quoted
        </span>
        <span className="flex items-center gap-2">
          <span className="h-[3px] w-4" style={{ background: WON_LINE }} />
          Won
        </span>
      </div>

      <div aria-hidden className="flex gap-2.5 pt-1.5">
        <div className="flex h-[210px] flex-col justify-between text-right text-xs leading-none text-[#D3DBF2]">
          {[3, 2, 1, 0].map((n) => (
            <span key={n}>{moneyK((top * n) / 3)}</span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative">
            <svg width="100%" height={210} viewBox="0 0 600 170" preserveAspectRatio="none" className="block overflow-visible py-[5px]">
              <defs>
                <linearGradient id="won-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#8B45F5" stopOpacity={0.75} />
                  <stop offset="1" stopColor="#8B45F5" stopOpacity={0.08} />
                </linearGradient>
              </defs>
              <path d="M0 0H600M0 56.7H600M0 113.3H600M0 170H600" stroke="#4A5894" strokeWidth={1} {...stroke} />
              <path d={`${line("won")}V170H${x(0)}Z`} fill="url(#won-fill)" />
              <path d={line("quoted")} stroke={QUOTED_LINE} strokeWidth={2.5} {...stroke} />
              <path d={line("won")} stroke={WON_LINE} strokeWidth={3} {...stroke} />
              <path
                d={months.map((m, i) => `M${x(i)} ${y(m.won)}h0.01`).join("")}
                stroke="#FFFFFF"
                strokeWidth={10}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {/* Hover anywhere over a month for its exact figures. */}
            <div className="absolute inset-0 grid grid-cols-6">
              {months.map((m) => (
                <div
                  key={m.key}
                  className="rounded hover:bg-white/5"
                  title={`${m.label}: quoted ${money(m.quoted)}, won ${money(m.won)}`}
                />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-6 pt-2 text-center text-xs md:text-[13px]">
            {months.map((m) => (
              <div key={m.key} className="flex flex-col">
                <span className="font-semibold">{m.label}</span>
                <span className="text-[#D3DBF2]">{moneyK(m.quoted)}</span>
                <span className="font-semibold">{moneyK(m.won)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <table className="sr-only">
        <caption>Quoted and won by month, last 6 months</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Quoted</th>
            <th scope="col">Won</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.key}>
              <th scope="row">{m.label}</th>
              <td>{money(m.quoted)}</td>
              <td>{money(m.won)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-[#4A5894] pt-3.5">
        <div>
          <dt className="text-[13px] text-[#D3DBF2]">Won · 6 months</dt>
          <dd className="text-lg font-bold md:text-xl">{money(won6)}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-[#D3DBF2]">Awaiting reply</dt>
          <dd className="text-lg font-bold md:text-xl">
            {awaitingCount} · {money(awaitingValue)}
          </dd>
        </div>
      </dl>
    </Panel>
  );
}

// ── 4. Painter hours this week ─────────────────────────────────────────

const DISCS = ["#7A45EE", "#2F66E0", "#0F766E"];
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .filter((_, i, all) => i === 0 || i === all.length - 1)
    .join("")
    .toUpperCase();

function PainterSection({ data }: { data: DashboardData }) {
  return (
    <Panel label="Painter hours this week">
      <Heading title="Painter hours · this week" href="/timesheets/admin/reports" linkLabel="Reports" />
      {data.painters.length === 0 ? (
        <Empty>No painters on the timesheet yet.</Empty>
      ) : (
        <ul>
          {data.painters.map((p, i) => {
            const over = p.hours > STANDARD_WEEK_HOURS;
            return (
              <li key={p.id} className="flex items-center gap-3 border-t border-[#3D4A80] py-2.5">
                <span
                  aria-hidden
                  className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full text-sm font-bold"
                  style={{ background: DISCS[i % DISCS.length] }}
                >
                  {initials(p.name)}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="block font-semibold">{p.name}</span>
                      <span className="block text-[13px] text-[#D3DBF2]">
                        {p.mainJob ?? "No hours yet"} · 4-wk avg {hrs(p.avg4)} h
                      </span>
                    </div>
                    {over ? <Tag colour="alert">{hrs(p.hours)} h</Tag> : <span className="shrink-0 font-bold">{hrs(p.hours)} h</span>}
                  </div>
                  <Bar
                    value={p.hours}
                    max={STANDARD_WEEK_HOURS}
                    alert={over}
                    colour="#4FD98A"
                    label={`${hrs(p.hours)} of ${STANDARD_WEEK_HOURS} hours`}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex justify-between gap-3 border-t border-[#4A5894] pt-3.5">
        <span className="text-[#D3DBF2]">Total · vs {STANDARD_WEEK_HOURS} h week</span>
        <span className="font-bold">
          {hrs(data.weekTotal)} h{data.overtime > 0 && ` · ${hrs(data.overtime)} h over`}
        </span>
      </div>
    </Panel>
  );
}

// ── 5. Fleet WOF & servicing ───────────────────────────────────────────

function wofText(v: DashboardVehicle) {
  if (v.wofDays === null) return "not set";
  return `${fmtDate(v.wofExpiry)} · ${v.wofDays < 0 ? "expired" : inDays(v.wofDays).toLowerCase()}`;
}

function serviceText(v: DashboardVehicle) {
  const due = [v.serviceDate && fmtDate(v.serviceDate), v.serviceKm !== null && `${v.serviceKm.toLocaleString("en-NZ")} km`]
    .filter(Boolean)
    .join(" or ");
  if (!due) return "not set";
  const parts: string[] = [];
  if (v.serviceDays !== null) parts.push(inDays(v.serviceDays).toLowerCase());
  if (v.serviceKmLeft !== null) {
    parts.push(
      v.serviceKmLeft < 0
        ? `${(-v.serviceKmLeft).toLocaleString("en-NZ")} km over`
        : `${v.serviceKmLeft.toLocaleString("en-NZ")} km to go`
    );
  }
  return [due, ...parts].join(" · ");
}

const noteClass = (level: Level) => `block text-[13px] ${level === "alert" ? "font-semibold text-[#FFB3B3]" : "text-[#D3DBF2]"}`;

function FleetSection({ vehicles }: { vehicles: DashboardVehicle[] }) {
  const alerts = vehicles.filter((v) => v.labels[0].level === "alert").length;
  return (
    <Panel label="Fleet WOF and servicing">
      <Heading title="WOF & servicing" count={alerts} href="/fleet" linkLabel="Fleet" />
      {vehicles.length === 0 ? (
        <Empty>No vehicles in Fleet yet.</Empty>
      ) : (
        <ul>
          {vehicles.map((v) => (
            <li key={v.id} className="flex items-center gap-3 border-t border-[#3D4A80] py-2.5">
              <span
                aria-hidden
                className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg bg-[#4F37A8] text-[#D6C8FF]"
              >
                <Truck className="h-[22px] w-[22px]" />
              </span>
              <div className="min-w-0 flex-1">
                <span className="block font-semibold">
                  {v.name} · {v.plate}
                </span>
                <span className="block text-[13px] text-[#D3DBF2]">{v.driver ?? "Unassigned"}</span>
                <span className={noteClass(v.wofLevel)}>WOF {wofText(v)}</span>
                <span className={noteClass(v.serviceLevel)}>Service {serviceText(v)}</span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {v.labels.map((l) => (
                  <Tag key={l.text} colour={l.level}>
                    {l.text}
                  </Tag>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
