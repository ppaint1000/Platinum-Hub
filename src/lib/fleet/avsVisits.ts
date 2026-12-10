// Supervisor time on each job from the AVS tracker (supabase/avs_vehicle_visits.sql).
// Reads AVS GPS Tracking's "Daily Activity Report" email from the office
// Gmail (same IMAP login as the timesheet photos), keeps each tracked
// vehicle's trips and stops for the day, and matches every stop to a job
// site by its address. Information only - nothing goes on timesheets,
// payroll or job budgets. Server-side only.
import "server-only";
import { ImapFlow, type MessageStructureObject } from "imapflow";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, nzLocalToIso } from "@/lib/timesheets/formatNZ";
import {
  addressKey,
  normaliseAddress,
  parseAvsDailyReport,
  sameStreetAddress,
  stopsFromTrips,
  streetKey,
  type AvsVehicleDay,
} from "@/lib/fleet/avsReport";

type Db = ReturnType<typeof createAdminClient>;
export type SiteLite = { id: string; name: string; address: string | null; is_active: boolean; is_office: boolean | null; is_travel: boolean | null };
type Remembered = { address_key: string; site_id: string | null; is_ignored: boolean };

const gmailDate = (day: string) => day.replaceAll("-", "/");
// AVS's local "YYYY-MM-DDTHH:mm:ss" (NZ time) -> UTC ISO, keeping the seconds.
const localToIso = (local: string) => {
  const base = nzLocalToIso(local.slice(0, 16));
  const secs = Number(local.slice(17, 19) || 0);
  return new Date(Date.parse(base) + secs * 1000).toISOString();
};

function htmlPart(node: MessageStructureObject | undefined): MessageStructureObject | null {
  if (!node) return null;
  if (node.childNodes?.length) {
    for (const c of node.childNodes) {
      const found = htmlPart(c);
      if (found) return found;
    }
    return null;
  }
  return node.type?.toLowerCase() === "text/html" ? node : null;
}

// The reports covering `from`..`to` (each arrives about 6am the next
// morning), as each day's vehicles and trips - one email connection.
// What the last read found, for the page's message.
export const avsReadStats = { emails: 0, html: 0, vehicles: 0, mailbox: "" };

export async function fetchAvsReports(from: string, to: string): Promise<Map<string, AvsVehicleDay[]>> {
  avsReadStats.emails = 0;
  avsReadStats.html = 0;
  avsReadStats.vehicles = 0;
  avsReadStats.mailbox = process.env.GMAIL_USER ?? "";
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) throw new Error("Email isn't set up on the Hub (GMAIL_USER / GMAIL_APP_PASSWORD).");
  const byDay = new Map<string, AvsVehicleDay[]>();
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false });
  await client.connect();
  try {
    const lock = await client.getMailboxLock("[Gmail]/All Mail");
    try {
      const uids = await client.search(
        { gmraw: `subject:"Daily Activity Report" "AVS GPS TRACKING" after:${gmailDate(from)} before:${gmailDate(addDays(to, 3))}` },
        { uid: true },
      );
      if (!uids || !uids.length) return byDay;
      avsReadStats.emails = uids.length;
      const messages = await client.fetchAll(uids, { bodyStructure: true, uid: true }, { uid: true });
      for (const msg of messages) {
        const part = htmlPart(msg.bodyStructure);
        if (!part) continue;
        avsReadStats.html++;
        // A plain HTML email (not multipart) has no part number: its body is part "1".
        const dl = await client.download(String(msg.uid), part.part ?? "1", { uid: true });
        if (!("content" in dl) || !dl.content) continue;
        const chunks: Buffer[] = [];
        for await (const chunk of dl.content) chunks.push(Buffer.from(chunk));
        const parsed = parseAvsDailyReport(Buffer.concat(chunks).toString("utf8"));
        avsReadStats.vehicles += parsed.length;
        for (const v of parsed) {
          for (const t of v.trips) {
            const day = t.startLocal.slice(0, 10);
            if (day < from || day > to) continue;
            const list = byDay.get(day) ?? [];
            let entry = list.find((x) => x.plate === v.plate);
            if (!entry) list.push((entry = { plate: v.plate, trips: [] }));
            if (!entry.trips.some((x) => x.startLocal === t.startLocal)) entry.trips.push(t);
            byDay.set(day, list);
          }
        }
      }
      return byDay;
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
}

export async function loadSites(db: Db): Promise<SiteLite[]> {
  const { data } = await db
    .from("sites")
    .select("id, name, address, is_active, is_office, is_travel")
    .returns<SiteLite[]>();
  return (data ?? []).filter((s) => !s.is_travel);
}

const SUPPLIERS = /\b(resene|bunnings|mitre 10|placemakers|dulux|wattyl|carters|itm|paint ?& ?paper)\b/;

// Which site a stop was at, and how sure we are.
export function matchSite(
  address: string,
  sites: SiteLite[],
  remembered: Map<string, Remembered>,
): { siteId: string | null; match: string } {
  const key = addressKey(address);
  const mem = remembered.get(key);
  if (mem?.is_ignored) return { siteId: null, match: "ignored" };
  if (mem?.site_id) return { siteId: mem.site_id, match: "remembered" };

  const norm = normaliseAddress(address);
  if (norm.includes("platinum painters office")) {
    const office = sites.find((s) => s.is_office);
    if (office) return { siteId: office.id, match: "office" };
  }
  // Paint shops and suppliers: never a job.
  if (SUPPLIERS.test(norm)) return { siteId: null, match: "ignored" };
  const k = streetKey(address);
  if (!k) return { siteId: null, match: "none" };
  // A site's address, or its name when that is an address ("651 Whangaparaoa Rd Stanmore Bay").
  const siteKey = (s: SiteLite) => (s.address ? streetKey(s.address) : null) ?? streetKey(s.name);
  let atAddress = sites.filter((s) => sameStreetAddress(k, siteKey(s)));
  // GPS often puts the vehicle a few doors along: same street, number within 20.
  if (!atAddress.length) {
    atAddress = sites.filter((s) => {
      const sk = siteKey(s);
      return !!sk && sk.street === k.street && Math.abs(sk.from - k.from) <= 20;
    });
  }
  const active = atAddress.filter((s) => s.is_active);
  const pool = active.length ? active : atAddress;
  if (pool.length === 1) return { siteId: pool[0].id, match: pool[0].is_office ? "office" : "auto" };
  if (pool.length > 1) return { siteId: pool[0].id, match: "several" };
  return { siteId: null, match: "none" };
}

async function rememberedMap(db: Db) {
  const { data } = await db.from("avs_address_sites").select("address_key, site_id, is_ignored").returns<Remembered[]>();
  return new Map((data ?? []).map((r) => [r.address_key, r]));
}

// Read the report for `day` and store each followed vehicle's trips and
// stops. Re-running replaces that day, keeping any site picked by hand.
export async function importAvsDay(day: string, db: Db = createAdminClient(), preloaded?: Map<string, AvsVehicleDay[]>) {
  const { data: vehicles } = await db.from("avs_vehicles").select("plate").eq("is_active", true).returns<{ plate: string }[]>();
  const plates = new Set((vehicles ?? []).map((v) => v.plate.toUpperCase()));
  if (!plates.size) return { day, skipped: "No vehicles to follow" };

  const report = (preloaded ?? (await fetchAvsReports(day, day))).get(day);
  if (!report?.length) return { day, skipped: "No AVS report found" };

  const [sites, remembered] = await Promise.all([loadSites(db), rememberedMap(db)]);
  const result: Record<string, { trips: number; stops: number }> = {};
  for (const v of report.filter((r) => plates.has(r.plate))) {
    await db.from("avs_trips").delete().eq("plate", v.plate).eq("day", day);
    if (v.trips.length) {
      await db.from("avs_trips").insert(
        v.trips.map((t) => ({
          plate: v.plate,
          day,
          started_at: localToIso(t.startLocal),
          ended_at: localToIso(t.endLocal),
          from_address: t.from,
          to_address: t.to,
        })),
      );
    }

    const { data: manual } = await db
      .from("avs_visits")
      .select("arrived_at")
      .eq("plate", v.plate)
      .eq("day", day)
      .eq("match", "manual")
      .returns<{ arrived_at: string }[]>();
    const keep = new Set((manual ?? []).map((m) => new Date(m.arrived_at).toISOString()));
    await db.from("avs_visits").delete().eq("plate", v.plate).eq("day", day).neq("match", "manual");

    const stops = stopsFromTrips(v.trips)
      .map((s) => ({ ...s, arrivedIso: localToIso(s.arrivedLocal), leftIso: localToIso(s.leftLocal) }))
      .filter((s) => !keep.has(s.arrivedIso));
    if (stops.length) {
      await db.from("avs_visits").insert(
        stops.map((s) => {
          const m = matchSite(s.address, sites, remembered);
          return {
            plate: v.plate,
            day,
            arrived_at: s.arrivedIso,
            left_at: s.leftIso,
            address: s.address,
            address_key: addressKey(s.address),
            site_id: m.siteId,
            match: m.match,
          };
        }),
      );
    }
    result[v.plate] = { trips: v.trips.length, stops: stops.length + keep.size };
  }
  return { day, vehicles: result };
}

// ── The weekly table ─────────────────────────────────────────────────────

export type VisitRow = {
  id: string;
  plate: string;
  day: string;
  arrived_at: string;
  left_at: string;
  address: string;
  address_key: string;
  site_id: string | null;
  match: string;
};
type TripRow = { plate: string; day: string; started_at: string; ended_at: string };

const hoursBetween = (a: string, b: string) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 3600000);

export type WeekSummary = {
  days: string[];
  // One row per site (job or office): hours each day, and the week.
  sites: { siteId: string; byDay: number[]; total: number }[];
  travelBetween: number[];
  travelHome: number[];
  visits: VisitRow[];
};

export async function weekSummary(plate: string, monday: string, db: Db = createAdminClient()): Promise<WeekSummary> {
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const sunday = days[6];
  const [{ data: visits }, { data: trips }] = await Promise.all([
    db.from("avs_visits").select("id, plate, day, arrived_at, left_at, address, address_key, site_id, match").eq("plate", plate).gte("day", monday).lte("day", sunday).order("arrived_at").returns<VisitRow[]>(),
    db.from("avs_trips").select("plate, day, started_at, ended_at").eq("plate", plate).gte("day", monday).lte("day", sunday).order("started_at").returns<TripRow[]>(),
  ]);

  const bySite = new Map<string, number[]>();
  const travelBetween = days.map(() => 0);
  const travelHome = days.map(() => 0);
  days.forEach((day, i) => {
    const work = (visits ?? []).filter((v) => v.day === day && v.site_id && v.match !== "ignored");
    for (const v of work) {
      const row = bySite.get(v.site_id!) ?? days.map(() => 0);
      row[i] += hoursBetween(v.arrived_at, v.left_at);
      bySite.set(v.site_id!, row);
    }
    const dayTrips = (trips ?? []).filter((t) => t.day === day);
    if (!work.length) {
      // No work stops that day: all its driving is "other".
      travelHome[i] = dayTrips.reduce((s, t) => s + hoursBetween(t.started_at, t.ended_at), 0);
      return;
    }
    const firstArrive = Date.parse(work[0].arrived_at);
    const lastLeave = Date.parse(work[work.length - 1].left_at);
    for (const t of dayTrips) {
      const h = hoursBetween(t.started_at, t.ended_at);
      if (Date.parse(t.started_at) >= firstArrive && Date.parse(t.ended_at) <= lastLeave) travelBetween[i] += h;
      else travelHome[i] += h;
    }
  });

  return {
    days,
    sites: [...bySite.entries()]
      .map(([siteId, byDay]) => ({ siteId, byDay, total: byDay.reduce((a, b) => a + b, 0) }))
      .sort((a, b) => b.total - a.total),
    travelBetween,
    travelHome,
    visits: visits ?? [],
  };
}
