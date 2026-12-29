// Comparing a day on someone's emailed timesheet with the same day in the
// Hub. Plain functions with no database, used by Timesheet Check.

export type SheetDay = { start: string | null; finish: string | null; lunch: number; place: string | null; siteId: string | null; note: string | null }
export type HubDay = { start: string; finish: string; lunch: number; hours: number; sites: string; shifts: number; open: boolean }

export const isTime = (t: unknown): t is string => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

export function sheetHours(d: Pick<SheetDay, 'start' | 'finish' | 'lunch'>): number {
  if (!isTime(d.start) || !isTime(d.finish)) return 0
  return Math.max(0, Math.round(((mins(d.finish) - mins(d.start) - d.lunch) / 60) * 100) / 100)
}

// Same limits as the weekly email: hours out by a quarter hour or more, or a
// start or finish more than 15 minutes apart.
const HOURS_OUT = 0.25
const MINUTES_OUT = 15

const amount = (h: number) => `${Math.round(h * 100) / 100} h`

// What's different, in a few words each. Empty = the day agrees.
export function dayDifferences(sheet: SheetDay | null, hub: HubDay | null): string[] {
  const written = !!sheet && isTime(sheet.start) && isTime(sheet.finish)
  if (hub?.open) return ['still clocked on in the Hub']
  // A public holiday nobody worked is nothing to look at.
  if (!written && !hub) return sheet?.note && !/^public holiday/i.test(sheet.note) ? [sheet.note] : []
  if (!written) return [sheet?.note ? `${sheet.note} - but clocked in the Hub` : 'not on the timesheet']
  if (!hub) return ['not in the Hub']
  const out: string[] = []
  const diff = hub.hours - sheetHours(sheet!)
  if (Math.abs(diff) >= HOURS_OUT - 0.001) out.push(`Hub ${amount(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}`)
  const s = mins(hub.start) - mins(sheet!.start!)
  if (Math.abs(s) > MINUTES_OUT) out.push(`started ${Math.abs(s)} min ${s > 0 ? 'later' : 'earlier'} in the Hub`)
  const f = mins(hub.finish) - mins(sheet!.finish!)
  if (Math.abs(f) > MINUTES_OUT) out.push(`finished ${Math.abs(f)} min ${f > 0 ? 'later' : 'earlier'} in the Hub`)
  return out
}
