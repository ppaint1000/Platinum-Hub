// The work as it flows (like Jobber's home screen), as a funnel: each stage's
// main number, and underneath what's waiting there - every stage opens that
// list. Then the jobs on the go, and money invoiced but not paid.
import Link from "next/link";
import type { WorkflowData } from "@/lib/dashboard/workflow";
import { Empty, Heading, Panel, Tag } from "./dark";
import { display, money } from "./parts";

export function WorkflowSection({ w }: { w: WorkflowData }) {
  // Each stage starts as wide as the one above it finishes.
  const stages = [
    { label: "New requests", value: w.requests.new, href: "/requests", colour: "#2563EB", width: "100%" },
    { label: "Ready to cost", value: w.measures.readyToCost, href: "/site-measures", colour: "#7C3AED", width: "92%" },
    { label: "Costings to check", value: w.costings.toCheck, href: "/costing", colour: "#15803D", width: "84.5%" },
    { label: "Proposals out", value: w.proposals.notOpened + w.proposals.opened, href: "/costing/proposals", colour: "#B45309", width: "77.5%" },
    { label: "Ready to invoice", value: w.jobs.readyToInvoice, href: "/production", colour: "#0F766E", width: "71%" },
  ];
  const waiting: [string, number][] = [
    ["Contacted", w.requests.contacted],
    ["Accepted this month", w.proposals.acceptedThisMonth],
    ["Being measured", w.measures.beingMeasured],
    ["To be scheduled", w.jobs.toSchedule],
    ["Costing drafts", w.costings.draft],
    ["Scheduled", w.jobs.scheduled],
    ["Not opened yet", w.proposals.notOpened],
    ["In progress", w.jobs.inProgress],
  ];
  return (
    <Panel label="Workflow" className="flex flex-col gap-3">
      <Heading title="Workflow" />
      <ul className="flex flex-col items-center gap-1.5">
        {stages.map((s) => (
          <li key={s.label} style={{ width: s.width }}>
            <Link
              href={s.href}
              className="flex h-12 items-center justify-between gap-2 px-[11%] text-[15px] font-semibold text-white hover:underline"
              style={{ background: s.colour, clipPath: "polygon(0 0, 100% 0, 96% 100%, 4% 100%)" }}
            >
              <span className="whitespace-nowrap">{s.label}</span>
              <span className="text-lg font-bold">{s.value}</span>
            </Link>
          </li>
        ))}
      </ul>
      <dl className="mt-auto grid grid-cols-2 gap-x-5 gap-y-1.5 border-t border-[#4A5894] pt-3.5 text-[13px] text-[#E6EBFA]">
        {waiting.map(([label, n]) => (
          <div key={label} className="flex justify-between gap-2">
            <dt>{label}</dt>
            <dd className="font-bold text-white">{n}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

export function ThisWeekSection({ w }: { w: WorkflowData }) {
  const shown = w.onTheGo.slice(0, 8);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
      <Panel label="On the go">
        <Heading title="On the go" href="/production" linkLabel="Production board" />
        {shown.length === 0 ? (
          <Empty>No jobs scheduled or in progress.</Empty>
        ) : (
          <ul>
            {shown.map((j) => (
              <li key={j.id} className="border-t border-[#3D4A80]">
                <Link href={`/jobs/${j.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:underline">
                  <span className="min-w-0">
                    <span className="font-semibold">
                      {j.jobNumber ? `${j.jobNumber} · ` : ""}
                      {j.name}
                    </span>
                    {j.client && <span className="block truncate text-[13px] text-[#D3DBF2]">{j.client}</span>}
                  </span>
                  {j.status === "in_progress" ? <Tag colour="soon">In progress</Tag> : <Tag colour="scheduled">Scheduled</Tag>}
                </Link>
              </li>
            ))}
            {w.onTheGo.length > shown.length && (
              <li className="border-t border-[#3D4A80] pt-2.5 text-sm text-[#D3DBF2]">
                and {w.onTheGo.length - shown.length} more on the Production board
              </li>
            )}
          </ul>
        )}
      </Panel>
      <Link
        href="/production"
        aria-label={`Owed to you: ${money(w.owed.value)}`}
        className="flex flex-col justify-center gap-1.5 rounded-xl border border-[#E5A044] p-5"
        style={{ background: "linear-gradient(135deg, #7E4D12, #4E300F)" }}
      >
        <span className={`${display} text-xl font-bold`}>Owed to you</span>
        <span className={`${display} text-4xl font-bold leading-tight`}>{money(w.owed.value)}</span>
        <span>
          {w.owed.count} job{w.owed.count === 1 ? "" : "s"} invoiced, not yet paid
        </span>
        <span className="text-[13px] text-[#F3DCBA]">
          At each job&apos;s quoted price + GST. Mark them Paid on the Production board.
        </span>
      </Link>
    </div>
  );
}
