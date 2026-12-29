// The office server collects the timesheet files itself: a small script on it
// (see serverScript.ts) asks the Hub every hour. It makes its own random key,
// and nothing is handed over until an admin presses Allow for it on Timesheet
// Check. Only a hash of the key is kept, in app_cron_tokens (service role
// only), as "<hash>|<computer name>".
import 'server-only'
import { createHash } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { safeEqual } from '@/lib/security/safeEqual'

const ALLOWED = 'timesheet_server'
const PENDING = 'timesheet_server_pending'
const SEEN = 'timesheet_server_seen'

const hash = (key: string) => createHash('sha256').update(key).digest('hex')
// Shown on the server and on the form, so you allow the right computer.
const codeOf = (h: string) => String(parseInt(h.slice(0, 10), 16) % 1_000_000).padStart(6, '0')

async function read() {
  const { data } = await createAdminClient().from('app_cron_tokens').select('name, token').in('name', [ALLOWED, PENDING, SEEN])
  const of = (n: string) => (data ?? []).find((d) => d.name === n)?.token as string | undefined
  return { allowed: of(ALLOWED), pending: of(PENDING), seen: of(SEEN) }
}
const put = (name: string, token: string) => createAdminClient().from('app_cron_tokens').upsert({ name, token }, { onConflict: 'name' })

export async function checkServerKey(key: string, computer: string): Promise<{ ok: true } | { ok: false; code: string }> {
  const h = hash(key)
  const { allowed } = await read()
  if (safeEqual(h, allowed?.split('|')[0])) {
    await put(SEEN, new Date().toISOString())
    return { ok: true }
  }
  await put(PENDING, `${h}|${computer.replace(/[^\w .-]/g, '').slice(0, 40) || 'Unnamed'}`)
  return { ok: false, code: codeOf(h) }
}

export type ServerState = { name: string | null; seen: string | null; pending: { name: string; code: string } | null }
export async function serverState(): Promise<ServerState> {
  const { allowed, pending, seen } = await read()
  const waiting = pending && pending !== allowed ? pending.split('|') : null
  return {
    name: allowed?.split('|')[1] ?? null,
    seen: allowed ? seen ?? null : null,
    pending: waiting ? { name: waiting[1], code: codeOf(waiting[0]) } : null,
  }
}

// `code` is the one the admin saw: a different computer may have asked since.
export async function answerServer(code: string, allow: boolean): Promise<string | null> {
  const { pending } = await read()
  if (!pending || codeOf(pending.split('|')[0]) !== code) return 'That request has gone - refresh the page.'
  if (allow) {
    const { error } = await put(ALLOWED, pending)
    if (error) return error.message
  }
  const { error } = await createAdminClient().from('app_cron_tokens').delete().eq('name', PENDING)
  return error?.message ?? null
}
