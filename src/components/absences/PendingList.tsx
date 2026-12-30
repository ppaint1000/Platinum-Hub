"use client";

// "Needs a reason", one row per person: their days as buttons and one
// dropdown. Nothing tapped = every day.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { recordDaysAction } from "@/app/absences/actions";
import { ABSENCE_PICKS } from "@/lib/timesheets/dayOff";
import { mondayOf } from "@/lib/timesheets/formatNZ";

export type PendingPerson = { id: string; name: string; days: { id: string; date: string }[] };

const fmt = (date: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-NZ", { timeZone: "UTC", ...o }).format(new Date(`${date}T00:00:00Z`));
const field = "min-h-11 rounded-lg border border-[#D9D6CC] bg-white px-3 text-sm text-[#16202E]";

export function PendingList({ people }: { people: PendingPerson[] }) {
  return (
    <ul className="flex flex-col divide-y divide-[#EFEDE7] rounded-xl border border-[#E3E1DA] bg-white">
      {people.map((p) => (
        <Person key={p.id} person={p} />
      ))}
    </ul>
  );
}

function Person({ person }: { person: PendingPerson }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [pick, setPick] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const chosen = person.days.filter((d) => picked.includes(d.id));
  const target = chosen.length ? chosen : person.days;
  const n = target.length;
  const count = `${n} day${n === 1 ? "" : "s"}`;
  const weeks = [...new Set(person.days.map((d) => mondayOf(d.date)))].sort().reverse();

  function save() {
    setError("");
    start(async () => {
      const r = await recordDaysAction(target.map((d) => d.id), pick, text);
      if (r.error) return setError(r.error);
      setPicked([]);
      setPick("");
      setText("");
      router.refresh();
    });
  }

  return (
    <li data-person={person.name} className="flex flex-col gap-3 px-4 py-4 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
      <div className="flex min-w-0 flex-col gap-2">
        <span className="text-[15px] font-semibold">
          {person.name} · {person.days.length} day{person.days.length === 1 ? "" : "s"}
        </span>
        {weeks.map((w) => (
          <div key={w} className="flex flex-wrap items-center gap-1.5">
            <span className="w-28 text-[13px] text-[#5B6472]">Week of {fmt(w, { day: "numeric", month: "short" })}</span>
            {person.days
              .filter((d) => mondayOf(d.date) === w)
              .sort((a, b) => a.date.localeCompare(b.date))
              .map((d) => {
                const on = picked.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPicked(on ? picked.filter((x) => x !== d.id) : [...picked, d.id])}
                    className={`min-h-9 rounded-full border px-3 text-[13px] font-semibold ${
                      on ? "border-[#16202E] bg-[#16202E] text-white" : "border-[#D9D6CC] bg-white text-[#3F4753]"
                    }`}
                  >
                    {fmt(d.date, { weekday: "short" })} {fmt(d.date, { day: "numeric" })}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2 lg:w-72 lg:shrink-0">
        <select
          value={pick}
          onChange={(e) => setPick(e.target.value)}
          aria-label={`Reason for ${person.name}`}
          className={field}
        >
          <option value="">{chosen.length ? `Reason for ${count}…` : n === 1 ? "Reason…" : `Reason for all ${count}…`}</option>
          {ABSENCE_PICKS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
          <option value="hide">Take off the list, record nothing</option>
        </select>
        {pick === "other" && (
          <input
            type="text"
            value={text}
            maxLength={200}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type the reason"
            aria-label={`Other reason for ${person.name}`}
            className={field}
          />
        )}
        {pick && (
          <button
            type="button"
            onClick={save}
            disabled={pending || (pick === "other" && !text.trim())}
            className="min-h-11 rounded-lg bg-[#16202E] px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending ? "Saving…" : pick === "hide" ? `Take ${count} off the list` : `Save for ${count}`}
          </button>
        )}
        {error && <p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p>}
      </div>
    </li>
  );
}
