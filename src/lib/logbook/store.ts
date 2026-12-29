import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { BookData, Change, Trip } from "./calc";

type TripRow = {
  id: string; trip_date: string; driver: string; type: string; start_km: number; end_km: number;
  from_place: string; to_place: string; reason: string; removed: boolean; history: Change[];
};

/** The log book a private link opens, or null if the link isn't real. */
export async function bookByToken(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const { data, error } = await createAdminClient()
    .from("logbooks")
    .select("key, title, driver, vehicle, start_date, start_km, end_km")
    .eq("token", token)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function loadBook(token: string): Promise<BookData | null> {
  const b = await bookByToken(token);
  if (!b) return null;
  const db = createAdminClient();
  const [trips, readings] = await Promise.all([
    allTrips(b.key),
    db.from("logbook_readings").select("week, km").eq("book", b.key),
  ]);
  if (readings.error) throw readings.error;
  return {
    book: { key: b.key, title: b.title, driver: b.driver, vehicle: b.vehicle, startDate: b.start_date, startKm: b.start_km, endKm: b.end_km },
    trips,
    readings: Object.fromEntries(readings.data.map((r) => [r.week as string, r.km as number])),
  };
}

// Supabase returns at most 1000 rows at a time.
async function allTrips(book: string): Promise<Trip[]> {
  const out: Trip[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await createAdminClient()
      .from("logbook_trips")
      .select("id, trip_date, driver, type, start_km, end_km, from_place, to_place, reason, removed, history")
      .eq("book", book)
      .order("start_km")
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    out.push(
      ...(data as TripRow[]).map((r) => ({
        id: r.id, date: r.trip_date, driver: r.driver, type: r.type, start: r.start_km, end: r.end_km,
        from: r.from_place, to: r.to_place, why: r.reason, removed: r.removed, history: r.history,
      }))
    );
    if (data.length < 1000) return out;
  }
}
