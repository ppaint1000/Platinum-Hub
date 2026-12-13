"use client";

// Job Overview → "On site now": who is clocked in on this job right now,
// with a live clock for each person and a running total for the job today.
// Ticks every second; the page itself refreshes every minute so new
// clock-ins and clock-outs show up without reloading.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Panel } from "@/components/ui";

export type OnSitePerson = {
  entryId: string;
  name: string;
  site: string;
  clockInAt: string; // ISO
  breakMinutes: number;
};

// 3725 seconds -> "1:02:05"
function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const nzTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-NZ", { timeZone: "Pacific/Auckland", hour: "numeric", minute: "2-digit" });

export function OnSiteNow({
  people,
  finishedTodayHours,
  forgotten,
  serverNow,
}: {
  people: OnSitePerson[];
  // Shifts on this job today that are already clocked out (lunch taken off).
  finishedTodayHours: number;
  // Still clocked in from an earlier day - probably forgot to clock out.
  forgotten: { name: string; since: string }[];
  serverNow: number;
}) {
  const router = useRouter();
  // Start from the server's time so the first paint matches, then tick.
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const refresh = setInterval(() => router.refresh(), 60_000);
    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  }, [router]);

  const secondsFor = (p: OnSitePerson) => (now - Date.parse(p.clockInAt)) / 1000 - p.breakMinutes * 60;
  const liveSeconds = people.reduce((s, p) => s + Math.max(0, secondsFor(p)), 0);
  const todaySeconds = liveSeconds + finishedTodayHours * 3600;

  return (
    <Panel className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-ink-faint">
          {people.length > 0 && (
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#15803D] opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#15803D]" />
            </span>
          )}
          On site now
        </h2>
        <p className="text-sm text-ink-soft">
          Clocked to this job today:{" "}
          <span className="font-bold tabular-nums text-ink">{clock(todaySeconds)}</span>
        </p>
      </div>

      {people.length === 0 ? (
        <p className="text-sm text-ink-soft">No one is clocked in on this job right now.</p>
      ) : (
        <ul className="divide-y divide-line">
          {people.map((p) => (
            <li key={p.entryId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
              <span className="text-sm">
                <span className="font-semibold text-ink">{p.name}</span>
                <span className="text-ink-soft">
                  {" "}
                  · in at {nzTime(p.clockInAt)}
                  {p.site ? ` · ${p.site}` : ""}
                  {p.breakMinutes > 0 ? ` · ${p.breakMinutes} min break taken` : ""}
                </span>
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums text-ink">{clock(secondsFor(p))}</span>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 text-xs text-ink-faint">
        {people.length > 0 ? `${people.length} clocked in · ${clock(liveSeconds)} on the clock now` : ""}
        {people.length > 0 && finishedTodayHours > 0 ? " · " : ""}
        {finishedTodayHours > 0 ? `${clock(finishedTodayHours * 3600)} from shifts already finished today` : ""}
        {people.length > 0 || finishedTodayHours > 0 ? ". " : ""}
        Live time with breaks taken off, before payroll rounding - it goes into Hours once approved.
      </p>

      {forgotten.length > 0 && (
        <p className="mt-2 text-xs text-[#B91C1C]">
          Still clocked in from an earlier day (not counted):{" "}
          {forgotten.map((f) => `${f.name} since ${f.since}`).join(", ")}
        </p>
      )}
    </Panel>
  );
}
