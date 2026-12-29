"use client";

// The whole log book app: log a trip, check the week, read or correct the
// book, and set up the vehicle. Works on a phone, added to the home screen.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  addDays, checkTrip, corrections, facts, fmtDate, inPeriod, km, lastKm, latestKm, live, monday, nzToday, parseKm, pct, sums, toCsv, weekCheck,
  type BookData, type Trip,
} from "@/lib/logbook/calc";
import s from "./logbook.module.css";

type Msg = { text: string; bad?: boolean } | null;
type Save = (body: Record<string, unknown>) => Promise<string>;
type Draft = { driver: string; type: string; date: string; start: string; end: string; from: string; to: string; why: string };
const TABS = { log: "Log trip", week: "Week", book: "Log book", setup: "Setup" } as const;
type Tab = keyof typeof TABS;
const REASONS = ["Quote", "Site visit", "Washing job", "Resene pickup", "Meeting", "Other"];

const toTrip = (d: Draft) => ({
  driver: d.driver.trim(), type: d.type, date: d.date, start: parseKm(d.start), end: parseKm(d.end),
  from: d.from.trim(), to: d.to.trim(), why: d.why.trim(),
});

export function LogBook({ token, initial }: { token: string; initial: BookData }) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState<Tab>("log");
  const [prefill, setPrefill] = useState<{ start: number; end: number; n: number } | null>(null);
  const saving = useRef(false);
  const url = `/logbook/${token}/api`;

  const save: Save = useCallback(
    async (body) => {
      if (saving.current) return "Still saving. Try again in a moment.";
      saving.current = true;
      try {
        const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const j = await r.json();
        if (!r.ok) return (j.error as string) || "That didn’t save. Try again in a moment.";
        setData(j);
        return "";
      } catch {
        return "No connection, so that didn’t save. Your entry is still here. Try again when you have signal.";
      } finally {
        saving.current = false;
      }
    },
    [url]
  );

  // Coming back to the app shows anything saved on another phone.
  useEffect(() => {
    const refresh = async () => {
      if (document.hidden || saving.current) return;
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (r.ok && !saving.current) setData(await r.json());
      } catch {}
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [url]);

  const go = (t: Tab) => {
    setTab(t);
    window.scrollTo(0, 0);
  };
  const z = sums(data);

  return (
    <div className={s.app}>
      <header className={s.head}>
        <div className={s.in}>
          <h1>{data.book.title}</h1>
          {data.book.vehicle && <p>{data.book.vehicle}</p>}
          <div className={s.odo} role="img" aria-label={`Latest odometer reading ${km(latestKm(data))}`}>
            {String(latestKm(data)).padStart(6, "0").split("").map((x, i) => <b key={i}>{x}</b>)}
          </div>
          <p>Latest odometer reading</p>
          <div className={s.bar}><i style={{ width: `${Math.max(0, Math.min(100, (z?.share ?? 0) * 100))}%` }} /></div>
          <div className={s.pc}>
            <b>{!z ? "Fill in Setup first" : z.share == null ? "No km yet" : `${pct(z.share)} business`}</b>
            <span>{!z || z.share == null ? "The line marks 50%" : z.need ? `${km(z.need)} business km to 50%` : "At or above 50%"}</span>
          </div>
        </div>
      </header>
      <main className={s.in}>
        <div hidden={tab !== "log"}><LogTrip key={prefill?.n ?? 0} data={data} save={save} prefill={prefill} /></div>
        {tab === "week" && (
          <Week data={data} save={save} onGap={(start, end) => { setPrefill({ start, end, n: Date.now() }); go("log"); }} />
        )}
        {tab === "book" && <Book token={token} data={data} save={save} />}
        {tab === "setup" && <Setup data={data} save={save} />}
      </main>
      <nav className={s.nav} aria-label="Log book">
        <div>
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} aria-current={t === tab ? "page" : undefined} onClick={() => go(t)}>{TABS[t]}</button>
          ))}
        </div>
      </nav>
    </div>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className={s.f}>{label}{children}</label>;
const Note = ({ msg }: { msg: Msg }) => <p role="status" className={msg?.bad ? s.bad : s.note}>{msg?.text}</p>;

function Choice({ name, label, options, value, onChange }: { name: string; label: string; options: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <fieldset className={s.seg} aria-label={label}>
      {options.map(([v, text]) => (
        <label key={v}><input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} />{text}</label>
      ))}
    </fieldset>
  );
}

const TYPES: [string, string][] = [["Business", "Business"], ["Private", "Private"]];

function TripFieldsForm({ d, set, name }: { d: Draft; set: (p: Partial<Draft>) => void; name: string }) {
  return (
    <>
      <Choice name={name} label="Trip type" options={TYPES} value={d.type} onChange={(type) => set({ type })} />
      <Field label="Date"><input type="date" value={d.date} max={nzToday()} onChange={(e) => set({ date: e.target.value })} /></Field>
      <div className={s.two}>
        <Field label="Start km"><input inputMode="numeric" autoComplete="off" value={d.start} onChange={(e) => set({ start: e.target.value })} /></Field>
        <Field label="End km"><input inputMode="numeric" autoComplete="off" value={d.end} onChange={(e) => set({ end: e.target.value })} /></Field>
      </div>
      <div className={s.two}>
        <Field label="From"><input autoComplete="off" value={d.from} onChange={(e) => set({ from: e.target.value })} /></Field>
        <Field label="To"><input autoComplete="off" value={d.to} onChange={(e) => set({ to: e.target.value })} /></Field>
      </div>
      <Field label="Reason or job"><input autoComplete="off" placeholder="Quote, Red Beach School" value={d.why} onChange={(e) => set({ why: e.target.value })} /></Field>
    </>
  );
}

function LogTrip({ data, save, prefill }: { data: BookData; save: Save; prefill: { start: number; end: number } | null }) {
  // null = not typed yet, so the date follows today and the start km follows the last trip.
  const [d, setD] = useState<Omit<Draft, "date" | "start"> & { date: string | null; start: string | null }>({
    driver: data.book.driver, type: "", date: prefill ? "" : null, start: prefill ? String(prefill.start) : null,
    end: prefill ? String(prefill.end) : "", from: "", to: "", why: "",
  });
  const [msg, setMsg] = useState<Msg>(
    prefill ? { text: "Fill in what this trip was. If it was more than one, change the end km and log them one at a time." } : null
  );
  const [busy, setBusy] = useState(false);
  const last = lastKm(data);
  const draft: Draft = { ...d, date: d.date ?? nzToday(), start: d.start ?? (last == null ? "" : String(last)) };
  const set = (p: Partial<Draft>) => {
    setD((x) => ({ ...x, ...p }));
    setMsg(null);
  };
  const t = toTrip(draft);
  const length = t.start != null && t.end != null && t.end > t.start ? t.end - t.start : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = checkTrip(t, data.trips);
    if (problem) return setMsg({ text: problem, bad: true });
    setBusy(true);
    const error = await save({ op: "add", ...t });
    setBusy(false);
    if (error) return setMsg({ text: error, bad: true });
    // Keep the date, so a whole day can be entered one trip after another.
    setD((x) => ({ ...x, type: "", start: null, end: "", from: t.to, to: "", why: "", date: x.date || null }));
    setMsg({ text: `Saved: ${km(t.end! - t.start!)} km on ${fmtDate(t.date)}.` });
  };

  return (
    <section>
      <h2>Log a trip</h2>
      <form className={s.stack} onSubmit={submit} noValidate>
        <TripFieldsForm d={draft} set={set} name="type" />
        <div className={s.chips}>
          {REASONS.map((r) => (
            <button key={r} type="button" onClick={() => set({ why: r === "Other" ? "Other: " : `${r}, ` })}>{r}</button>
          ))}
        </div>
        <Field label="Driver"><input autoComplete="off" value={d.driver} onChange={(e) => set({ driver: e.target.value })} /></Field>
        <Note msg={msg ?? (length ? { text: `${km(length)} km trip` } : null)} />
        <button className={s.go} disabled={busy}>{busy ? "Saving…" : "Save trip"}</button>
        <p className={s.note}>Only log trips driven in this vehicle. Driving between home and the office is normally private.</p>
      </form>
    </section>
  );
}

function Week({ data, save, onGap }: { data: BookData; save: Save; onGap: (a: number, b: number) => void }) {
  const [week, setWeek] = useState(() => monday(nzToday()));
  const [typed, setTyped] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const w = weekCheck(data, week);
  const z = sums(data);
  const move = (n: number) => {
    setWeek((x) => addDays(x, n));
    setTyped(null);
    setMsg(null);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = parseKm(typed ?? "");
    if (v == null) return setMsg({ text: "Enter the odometer as a whole number.", bad: true });
    const error = await save({ op: "reading", week, km: v });
    setMsg(error ? { text: error, bad: true } : { text: "Saved." });
    if (!error) setTyped(null);
  };
  return (
    <section>
      <h2>Weekly check</h2>
      <div className={s.wk}>
        <button onClick={() => move(-7)}>Back</button>
        <b>{fmtDate(week).replace(/ \d{4}$/, "")} to {fmtDate(addDays(week, 6))}</b>
        <button onClick={() => move(7)} disabled={addDays(week, 7) > nzToday()}>Next</button>
      </div>
      {!w ? (
        <p className={s.note}>Add this vehicle’s starting odometer in Setup.</p>
      ) : (
        <>
          <div className={s.nums}>
            <div><b>{km(w.total)}</b>km driven</div>
            <div><b>{km(w.business)}</b>business</div>
            <div><b>{km(w.priv)}</b>private</div>
          </div>
          <p>
            <b>{w.total > 0 ? `${pct(w.business / w.total)} business this week.` : "No km this week."}</b>{" "}
            {z?.share != null && `${pct(z.share)} over the log book so far.`}
          </p>
          {w.mismatch && <p className={s.bad}>Readings don’t line up. Check the start and end km in the log book.</p>}
          {w.gaps.map(([a, b]) => (
            <div key={a} className={s.gap}>
              <span className={s.bad}>{km(b - a)} km not logged ({km(a)} to {km(b)})</span>
              <button onClick={() => onGap(a, b)}>Log it</button>
            </div>
          ))}
          {!w.gaps.length && !w.mismatch && w.total > 0 && <p>Every km matches the odometer.</p>}
        </>
      )}
      <form className={s.rd} onSubmit={submit}>
        <Field label="Odometer at the end of this week">
          <input inputMode="numeric" autoComplete="off" value={typed ?? data.readings[week] ?? ""} onChange={(e) => setTyped(e.target.value)} />
        </Field>
        <button>Save</button>
      </form>
      <Note msg={msg ?? (w?.reading == null ? { text: "Enter Sunday’s odometer reading to finish the check." } : null)} />
    </section>
  );
}

const onPhone = () =>
  matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.({ files: [new File(["x"], "x.pdf", { type: "application/pdf" })] });

async function share(file: File): Promise<"done" | "tap" | "no"> {
  if (!navigator.canShare?.({ files: [file] })) return "no";
  try {
    await navigator.share({ files: [file] });
    return "done";
  } catch (e) {
    const name = (e as Error).name;
    return name === "AbortError" ? "done" : name === "NotAllowedError" ? "tap" : "no";
  }
}

function Book({ token, data, save }: { token: string; data: BookData; save: Save }) {
  const [show, setShow] = useState("All");
  const [edit, setEdit] = useState<Trip | null>(null);
  const trips = live(data).filter((t) => show === "All" || t.type === "Business").reverse();
  const fixes = corrections(data);
  const [pdf, setPdf] = useState<{ file: File; of: BookData } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const print = async () => {
    // On a computer the PDF opens in a new tab, ready to print. On a phone
    // it goes to the share sheet, which has Print, Mail and Save to Files.
    if (!onPhone()) return void window.open(`/logbook/${token}/pdf`, "_blank");
    // Made again if the trips have changed since.
    let file = pdf?.of === data ? pdf.file : null;
    if (!file) {
      setMsg({ text: "Making the PDF…" });
      try {
        const r = await fetch(`/logbook/${token}/pdf`);
        if (!r.ok) throw new Error();
        file = new File([await r.blob()], `${data.book.title}.pdf`, { type: "application/pdf" });
      } catch {
        return setMsg({ text: "Couldn’t make the PDF. Check your connection and try again.", bad: true });
      }
    }
    setPdf({ file, of: data });
    setMsg(null);
    // If making it took too long, the phone wants a second tap to share it.
    if ((await share(file)) === "tap") setMsg({ text: "The PDF is ready. Tap Print or PDF again to open it." });
  };
  const download = async () => {
    const file = new File([toCsv(data)], `${data.book.title}.csv`, { type: "text/csv" });
    if (onPhone() && (await share(file)) !== "no") return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  return (
    <section>
      <h2>Log book</h2>
      <dl className={s.facts}>{facts(data).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className={s.chips}>
        <button onClick={print}>Print or PDF</button>
        <button onClick={download}>Download for Excel</button>
      </div>
      <Note msg={msg} />
      <div className={s.gapTop}>
        <Choice name="show" label="Show" options={[["Business", "Business trips"], ["All", "All trips"]]} value={show} onChange={setShow} />
      </div>
      {!trips.length && <p className={s.gapTop}>No trips yet. Add the first one from Log trip.</p>}
      {trips.map((t) => (
        <div key={t.id} className={s.trip}>
          <div><b>{fmtDate(t.date)}</b>, {t.driver} <span className={t.type === "Business" ? s.biz : s.tag}>{t.type}</span></div>
          <b className={s.k}>{km(t.end - t.start)} km</b>
          <div>
            {[t.from, t.to].filter(Boolean).join(" to ")}
            {t.why && <div>{t.why}</div>}
            <div className={s.note}>
              {km(t.start)} to {km(t.end)}
              {t.history.length > 0 && ", corrected"}
              {data.book.startDate && !inPeriod(data.book, t.date) && ", outside the 90 days"}
            </div>
          </div>
          <button onClick={() => setEdit(t)}>Edit</button>
        </div>
      ))}
      <h3 className={s.gapTop}>Corrections</h3>
      {!fixes.length && <p className={s.note}>None. Any fix you make shows here with the old and new details.</p>}
      {fixes.map((c, i) => (
        <p key={i} className={s.note}>
          {new Date(c.at).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short", timeZone: "Pacific/Auckland" })}: {c.what}. Reason: {c.note}
        </p>
      ))}
      {edit && <Fix trip={edit} data={data} save={save} close={() => setEdit(null)} />}
    </section>
  );
}

function Fix({ trip, data, save, close }: { trip: Trip; data: BookData; save: Save; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [d, setD] = useState<Draft>({ ...trip, start: String(trip.start), end: String(trip.end) });
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => ref.current?.showModal(), []);
  const send = async (op: "fix" | "remove") => {
    const t = toTrip(d);
    const problem =
      (op === "fix" && checkTrip(t, data.trips, trip.id)) || (note.trim() ? "" : "Say what was wrong, so the log book shows why it changed.");
    const error = problem || (await save({ op, id: trip.id, note, ...t }));
    if (error) return setMsg({ text: error, bad: true });
    close();
  };
  return (
    <dialog ref={ref} className={s.dlg} onClose={close} aria-label="Fix this trip">
      <form className={s.stack} noValidate onSubmit={(e) => { e.preventDefault(); void send("fix"); }}>
        <h3>Fix this trip</h3>
        <TripFieldsForm d={d} set={(p) => setD((x) => ({ ...x, ...p }))} name="fixtype" />
        <Field label="Driver"><input value={d.driver} onChange={(e) => setD({ ...d, driver: e.target.value })} /></Field>
        <Field label="What was wrong?"><input placeholder="Typed the wrong end km" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <Note msg={msg} />
        <button className={s.go}>Save correction</button>
        <div className={s.two}>
          <button type="button" onClick={() => void send("remove")}>Remove trip</button>
          <button type="button" onClick={close}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}

function Setup({ data, save }: { data: BookData; save: Save }) {
  const b = data.book;
  const [f, setF] = useState({ vehicle: b.vehicle, startDate: b.startDate ?? "", startKm: String(b.startKm ?? ""), endKm: String(b.endKm ?? "") });
  const [msg, setMsg] = useState<Msg>(null);
  const set = (p: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...p }));
    setMsg(null);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const endKm = f.endKm.trim() ? parseKm(f.endKm) : null;
    if (f.endKm.trim() && endKm == null) return setMsg({ text: "Enter the odometer as a whole number.", bad: true });
    const error = await save({ op: "setup", vehicle: f.vehicle, startDate: f.startDate, startKm: parseKm(f.startKm), endKm });
    setMsg(error ? { text: error, bad: true } : { text: "Saved." });
  };
  return (
    <section>
      <h2>Vehicle setup</h2>
      <form className={s.stack} onSubmit={submit} noValidate>
        <Field label="Name and rego"><input autoComplete="off" value={f.vehicle} onChange={(e) => set({ vehicle: e.target.value })} /></Field>
        <Field label="First day of the 90 days"><input type="date" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} /></Field>
        <Field label="Odometer on the first day"><input inputMode="numeric" autoComplete="off" value={f.startKm} onChange={(e) => set({ startKm: e.target.value })} /></Field>
        <Field label="Odometer on the last day">
          <input inputMode="numeric" autoComplete="off" placeholder="Leave blank until day 90" value={f.endKm} onChange={(e) => set({ endKm: e.target.value })} />
        </Field>
        <Note msg={msg} />
        <button className={s.go}>Save vehicle details</button>
      </form>
    </section>
  );
}
