// Saves from a log book. A plain API rather than server actions, because the
// app stays open on a phone's home screen for days and a server action stops
// working in it as soon as the Hub is redeployed.
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkTrip, FIELDS, fieldsOf, isDate, monday, nzToday, type TripFields } from "@/lib/logbook/calc";
import { loadBook } from "@/lib/logbook/store";

export const dynamic = "force-dynamic";

const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 300) : "");
const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 9_999_999 ? v : null);
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const readTrip = (v: Record<string, unknown>): TripFields => ({
  date: text(v.date), driver: text(v.driver), type: text(v.type), start: whole(v.start), end: whole(v.end),
  from: text(v.from), to: text(v.to), why: text(v.why),
});
const row = (t: TripFields) => ({
  trip_date: t.date, driver: t.driver, type: t.type, start_km: t.start, end_km: t.end, from_place: t.from, to_place: t.to, reason: t.why,
});

type Ctx = { params: Promise<{ token: string }> };

export async function GET(_: Request, { params }: Ctx) {
  const data = await loadBook((await params).token);
  return data ? NextResponse.json(data, { headers: { "Cache-Control": "no-store" } }) : bad("This link no longer works.", 404);
}

export async function POST(request: Request, { params }: Ctx) {
  const { token } = await params;
  const data = await loadBook(token);
  if (!data) return bad("This link no longer works.", 404);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return bad("Nothing to save.");
  const db = createAdminClient();
  const book = data.book.key;
  let error: unknown = null;

  if (body.op === "add") {
    const t = readTrip(body);
    const problem = checkTrip(t, data.trips);
    if (problem) return bad(problem);
    ({ error } = await db.from("logbook_trips").insert({ book, ...row(t) }));
  } else if (body.op === "fix" || body.op === "remove") {
    const old = data.trips.find((t) => t.id === body.id && !t.removed);
    if (!old) return bad("That trip has already been removed.");
    const note = text(body.note);
    const removed = body.op === "remove";
    const t = readTrip(body);
    if (!removed) {
      const problem = checkTrip(t, data.trips, old.id);
      if (problem) return bad(problem);
      if (FIELDS.every((k) => old[k] === t[k])) return bad("Nothing has changed.");
    }
    if (!note) return bad("Say what was wrong, so the log book shows why it changed.");
    const history = [...old.history, { at: new Date().toISOString(), note, before: fieldsOf(old), removed }];
    ({ error } = await db
      .from("logbook_trips")
      .update(removed ? { removed: true, history } : { ...row(t), history })
      .eq("id", old.id)
      .eq("book", book));
  } else if (body.op === "reading") {
    const week = body.week;
    const value = whole(body.km);
    if (!isDate(week) || monday(week) !== week || week > nzToday()) return bad("That week hasn’t started yet.");
    if (value == null) return bad("Enter the odometer as a whole number.");
    ({ error } = await db.from("logbook_readings").upsert({ book, week, km: value }));
  } else if (body.op === "setup") {
    const vehicle = text(body.vehicle);
    const start = whole(body.startKm);
    const end = body.endKm == null ? null : whole(body.endKm);
    if (!vehicle || !isDate(body.startDate) || start == null) return bad("Add the name, first day and starting odometer.");
    if (body.endKm != null && (end == null || end < start)) return bad("The last odometer reading must be higher than the first.");
    ({ error } = await db.from("logbooks").update({ vehicle, start_date: body.startDate, start_km: start, end_km: end }).eq("key", book));
  } else return bad("Nothing to save.");

  if (error) {
    console.error("[logbook]", error);
    return bad("That didn’t save. Try again in a moment.", 500);
  }
  return NextResponse.json(await loadBook(token));
}
