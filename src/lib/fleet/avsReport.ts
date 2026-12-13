// AVS GPS Tracking's "Daily Activity Report" email: one table per vehicle
// with each trip's start/end time and the address it left from and drove
// to. Each address cell carries the exact local time in a data-action
// attribute ("params":["1699","2026-12-09T07:02:18"]), which is what we use.
// Pure functions - no server imports - so they can be tested on their own.

export type AvsTrip = { startLocal: string; endLocal: string; from: string; to: string };
export type AvsVehicleDay = { plate: string; trips: AvsTrip[] };
// A stop: the vehicle parked at `address` from arriving (end of one trip)
// to leaving (start of the next). Times are NZ local "YYYY-MM-DDTHH:mm:ss".
export type AvsStop = { address: string; arrivedLocal: string; leftLocal: string; minutes: number };

const decode = (s: string) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

type Cell = { text: string; at: string | null }

function rowsOf(html: string): Cell[][] {
  const rows: Cell[][] = []
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: Cell[] = []
    for (const td of tr[1].matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      const attrs = td[1].replace(/&quot;/g, '"')
      const at = attrs.match(/"params":\["[^"]*","(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)"\]/)?.[1] ?? null
      cells.push({ text: decode(td[2]), at })
    }
    rows.push(cells)
  }
  return rows
}

const TIME = /^\d{1,2}:\d{2}\s*[AP]M$/i
const PLATE = /^[A-Z0-9]{2,7}$/

export function parseAvsDailyReport(html: string): AvsVehicleDay[] {
  const out: AvsVehicleDay[] = []
  let current: AvsVehicleDay | null = null
  let awaitingAddresses = false
  for (const cells of rowsOf(html)) {
    const texts = cells.map((c) => c.text)
    // "PGA466 | Wednesday, 9 December 2026 - Wednesday, 9 December 2026"
    if (texts.length >= 2 && PLATE.test(texts[0]) && / - /.test(texts[1]) && /\d{4}/.test(texts[1])) {
      current = { plate: texts[0].toUpperCase(), trips: [] }
      out.push(current)
      awaitingAddresses = false
      continue
    }
    if (!current) continue
    if (texts.length >= 2 && TIME.test(texts[0]) && TIME.test(texts[1])) {
      awaitingAddresses = true
      continue
    }
    if (awaitingAddresses && cells.length >= 2 && cells[0].at && cells[1].at) {
      current.trips.push({ startLocal: cells[0].at, endLocal: cells[1].at, from: texts[0], to: texts[1] })
      awaitingAddresses = false
    }
  }
  return out
}

const localMs = (local: string) => Date.parse(`${local.length === 16 ? `${local}:00` : local}Z`)

// Where the vehicle sat between trips - not where it started the day or
// ended it (home, overnight). Short stops (a red light, a quick drop-off)
// are left out.
export function stopsFromTrips(trips: AvsTrip[], minMinutes = 5): AvsStop[] {
  const sorted = [...trips].sort((a, b) => a.startLocal.localeCompare(b.startLocal))
  const stops: AvsStop[] = []
  for (let i = 0; i < sorted.length - 1; i++) {
    const arrived = sorted[i].endLocal
    const left = sorted[i + 1].startLocal
    const minutes = Math.round((localMs(left) - localMs(arrived)) / 60000)
    if (minutes < minMinutes) continue
    stops.push({ address: sorted[i].to, arrivedLocal: arrived, leftLocal: left, minutes })
  }
  return stops
}

// ── Matching an address to a job site ────────────────────────────────────

const ABBREV: Record<string, string> = {
  rd: 'road', st: 'street', dr: 'drive', ave: 'avenue', av: 'avenue', pl: 'place', cres: 'crescent',
  cr: 'crescent', tce: 'terrace', hwy: 'highway', ln: 'lane', pde: 'parade', cl: 'close', gr: 'grove',
  ct: 'court', blvd: 'boulevard', sq: 'square', mt: 'mount',
}
const STREET_TYPES = 'road|street|drive|avenue|place|crescent|terrace|highway|lane|way|parade|close|grove|court|boulevard|square|rise|mews|esplanade|quay|loop|track|walk'

export function normaliseAddress(s: string): string {
  return s
    .toLowerCase()
    .replace(/,?\s*new zealand\b/g, '')
    .replace(/[.]/g, '')
    .replace(/\b[a-z]+\b/g, (w) => ABBREV[w] ?? w)
    .replace(/\s+/g, ' ')
    .trim()
}

// "23/123 Ormiston Road, Flat Bush" -> { from: 123, to: 123, street: "ormiston road" }
// "67-73 View Road" -> { from: 67, to: 73, street: "view road" }
export type StreetKey = { from: number; to: number; street: string }

export function streetKey(address: string): StreetKey | null {
  const a = normaliseAddress(address)
  const re = new RegExp(`(?:^|[\\s,])(?:[a-z]?\\d+[a-z]?\\s*/\\s*)?(\\d+)[a-z]?(?:\\s*-\\s*(\\d+)[a-z]?)?\\s+([a-z' ]+?\\s(?:${STREET_TYPES}))\\b`)
  const m = a.match(re)
  if (!m) return null
  const from = Number(m[1])
  const to = m[2] ? Math.max(from, Number(m[2])) : from
  return { from, to, street: m[3].trim().replace(/\s+/g, ' ') }
}

export const sameStreetAddress = (a: StreetKey | null, b: StreetKey | null) =>
  !!a && !!b && a.street === b.street && a.from <= b.to && b.from <= a.to

// The key a remembered choice is stored under: the street address if we can
// read one, otherwise the whole cleaned-up text ("platinum painters office").
export function addressKey(address: string): string {
  const k = streetKey(address)
  return k ? `${k.from === k.to ? k.from : `${k.from}-${k.to}`} ${k.street}` : normaliseAddress(address)
}
