// The log book's sums and checks, shared by the page and the server.
export type TripFields = {
  date: string;
  driver: string;
  type: string;
  start: number | null;
  end: number | null;
  from: string;
  to: string;
  why: string;
};
export type Change = { at: string; note: string; before: TripFields; removed: boolean };
export type Trip = TripFields & { id: string; start: number; end: number; removed: boolean; history: Change[] };
export type Book = {
  key: string;
  title: string;
  driver: string;
  vehicle: string;
  startDate: string | null;
  startKm: number | null;
  endKm: number | null;
};
export type BookData = { book: Book; trips: Trip[]; readings: Record<string, number> };

export const isDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
export const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const monday = (s: string) => addDays(s, -((new Date(`${s}T00:00:00Z`).getUTCDay() + 6) % 7));
/** Today in New Zealand, whatever the server's or phone's clock is set to. */
export const nzToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland" }).format(new Date());
export const fmtDate = (s: string | null) =>
  s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Not set";
export const km = (n: number) => Math.round(n).toLocaleString("en-NZ");
export const pct = (x: number) => (Math.floor(x * 1000) / 10).toFixed(1) + "%";
export const parseKm = (v: string) => {
  const t = v.replace(/[,\s]/g, "");
  return /^\d{1,7}$/.test(t) ? Number(t) : null;
};

export const live = (d: BookData) => d.trips.filter((t) => !t.removed).sort((a, b) => a.start - b.start);
export const inPeriod = (b: Book, date: string) => !!b.startDate && date >= b.startDate && date <= addDays(b.startDate, 89);
export const lastKm = (d: BookData) => {
  const t = live(d);
  return t.length ? Math.max(...t.map((x) => x.end)) : d.book.startKm;
};
export const latestKm = (d: BookData) =>
  Math.max(d.book.startKm ?? 0, d.book.endKm ?? 0, ...live(d).map((t) => t.end), ...Object.values(d.readings));

export function sums(d: BookData) {
  const { startDate, startKm, endKm } = d.book;
  if (!startDate || startKm == null) return null;
  const T = live(d).filter((t) => inPeriod(d.book, t.date));
  const R = Object.entries(d.readings).filter(([w]) => inPeriod(d.book, w)).map(([, v]) => v);
  const total = (endKm ?? Math.max(startKm, ...T.map((t) => t.end), ...R)) - startKm;
  const of = (k: string) => T.filter((t) => t.type === k).reduce((a, t) => a + t.end - t.start, 0);
  const business = of("Business");
  const priv = of("Private");
  return { total, business, priv, unlogged: total - business - priv, share: total > 0 ? business / total : null, need: Math.max(0, total - 2 * business) };
}

export function weekCheck(d: BookData, week: string) {
  const A = live(d);
  const W = A.filter((t) => t.date >= week && t.date <= addDays(week, 6));
  const before = A.filter((t) => t.date < week);
  const open =
    d.readings[addDays(week, -7)] ?? (before.length ? Math.max(...before.map((t) => t.end)) : (d.book.startKm ?? W[0]?.start));
  if (open == null) return null;
  const reading = d.readings[week];
  const close = reading ?? (W.length ? Math.max(...W.map((t) => t.end)) : open);
  let cur = open;
  let mismatch = false;
  let business = 0;
  let priv = 0;
  const gaps: [number, number][] = [];
  for (const t of W) {
    if (t.start > cur) gaps.push([cur, t.start]);
    if (t.start < cur) mismatch = true;
    cur = Math.max(cur, t.end);
    if (t.type === "Business") business += t.end - t.start;
    else priv += t.end - t.start;
  }
  if (close > cur) gaps.push([cur, close]);
  if (close < cur) mismatch = true;
  return { total: close - open, business, priv, gaps, mismatch, reading };
}

/** What's wrong with a trip, or "" if it can be saved. */
export function checkTrip(t: TripFields, others: Trip[], id?: string): string {
  if (!t.driver) return "Add the driver’s name.";
  if (t.type !== "Business" && t.type !== "Private") return "Choose Business or Private.";
  if (!isDate(t.date)) return "Add the date.";
  if (t.date > nzToday()) return "The date is in the future.";
  if (t.start == null || t.end == null) return "Enter the start and end km as whole numbers.";
  if (t.end <= t.start) return "End km must be higher than start km.";
  if (t.type === "Business" && (!t.why || !t.from || !t.to)) return "Business trips need from, to and a reason for IRD.";
  if (/^other\W*$/i.test(t.why)) return "Say what the other reason was, after “Other”.";
  const o = others.find((x) => !x.removed && x.id !== id && x.start < t.end! && x.end > t.start!);
  if (o) return `Those km overlap ${o.driver}’s trip on ${fmtDate(o.date)} (${km(o.start)} to ${km(o.end)}).`;
  return "";
}

export const FIELD_LABELS: Record<keyof TripFields, string> = {
  date: "date", driver: "driver", type: "type", start: "start km", end: "end km", from: "from", to: "to", why: "reason",
};
export const FIELDS = Object.keys(FIELD_LABELS) as (keyof TripFields)[];
export const fieldsOf = (t: TripFields): TripFields => ({
  date: t.date, driver: t.driver, type: t.type, start: t.start, end: t.end, from: t.from, to: t.to, why: t.why,
});

export function corrections(d: BookData) {
  return d.trips
    .flatMap((t) =>
      t.history.map((h, i) => {
        const after = t.history[i + 1]?.before ?? t;
        const what = h.removed
          ? `Removed ${h.before.type.toLowerCase()} trip, ${km(h.before.start ?? 0)} to ${km(h.before.end ?? 0)}`
          : FIELDS.filter((k) => h.before[k] !== after[k])
              .map((k) => `${FIELD_LABELS[k]}: ${h.before[k] || "blank"} → ${after[k] || "blank"}`)
              .join("; ");
        return { at: h.at, note: h.note, what };
      })
    )
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}

export function facts(d: BookData): [string, string][] {
  const b = d.book;
  const z = sums(d);
  return [
    ["Vehicle", b.vehicle || "Not set"],
    ["First day", fmtDate(b.startDate)],
    ["Odometer, first day", b.startKm == null ? "Not set" : km(b.startKm)],
    ["Last day (90 days)", b.startDate ? fmtDate(addDays(b.startDate, 89)) : "Not set"],
    ["Odometer, last day", b.endKm == null ? "Not finished" : km(b.endKm)],
    ["Total km", z ? km(z.total) : "–"],
    ["Business km", z ? km(z.business) : "–"],
    ["Private km", z ? km(z.priv) : "–"],
    ["Km not logged", z ? km(z.unlogged) : "–"],
    ["Business use", z?.share != null ? pct(z.share) : "–"],
  ];
}

export function toCsv(d: BookData) {
  const rows: (string | number)[][] = [
    ...facts(d),
    [],
    ["Date", "Driver", "Type", "Start km", "End km", "Km", "From", "To", "Reason", "Corrected"],
    ...live(d).map((t) => [t.date, t.driver, t.type, t.start, t.end, t.end - t.start, t.from, t.to, t.why, t.history.length ? "Yes" : ""]),
    [],
    ["Corrections"],
    ...corrections(d).map((c) => [new Date(c.at).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland" }), c.what, c.note]),
  ];
  // A leading = + - @ would run as a formula in Excel.
  const cell = (v: string | number) => {
    const s = typeof v === "string" && /^[=+\-@]/.test(v) ? `'${v}` : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
