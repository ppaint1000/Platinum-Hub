// The Hub's connection to Xero (Payroll NZ). OAuth 2 with the "Platinum
// Hub" app registered at developer.xero.com - its keys are the Vercel
// settings XERO_CLIENT_ID and XERO_CLIENT_SECRET. Tokens live in
// xero_connection (service role only) and are refreshed here as needed.
// Server-side only.
import { createAdminClient } from '@/lib/supabase/admin'
import { nzTodayDateString } from '@/lib/timesheets/formatNZ'

const AUTHORIZE_URL = 'https://login.xero.com/identity/connect/authorize'
const TOKEN_URL = 'https://identity.xero.com/connect/token'
const CONNECTIONS_URL = 'https://api.xero.com/connections'
const PAYROLL_NZ = 'https://api.xero.com/payroll.xro/2.0'

// Read employees and pay settings, write timesheets and leave (leave comes
// under payroll.employees); offline_access keeps
// the connection going without signing in again.
// accounting.invoices: customer invoices and supplier bills onto jobs (read),
// and approved variations as draft invoices (write - drafts only).
// accounting.contacts.read: find the customer for a variation invoice.
// files: tidy suppliers' email logos out of the Documents inbox.
// accounting.attachments: copy Resene's credit PDF from the draft bill onto
// the supplier credit note (credit notes and allocations themselves come
// under accounting.invoices).
export const XERO_SCOPES =
  'openid profile email offline_access payroll.employees payroll.timesheets payroll.settings.read accounting.invoices accounting.contacts.read accounting.attachments files'

// The Files API (Xero's Documents / Files). Throws MISSING_FILES_PERMISSION
// when the connection was made before 'files' was added - reconnect to fix.
export async function filesApi<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { token, tenantId } = await accessToken()
  const send = () =>
    fetch(`https://api.xero.com/files.xro/1.0${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Xero-Tenant-Id': tenantId,
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
    })
  let res = await send()
  // Too many requests: wait as long as Xero asks (up to 20s) and try once more.
  if (res.status === 429) {
    const wait = Math.min(Number(res.headers.get('Retry-After') ?? 5) || 5, 20)
    await new Promise((r) => setTimeout(r, wait * 1000))
    res = await send()
  }
  const json = await res.json().catch(() => null)
  if (res.status === 401 || res.status === 403) throw new Error('MISSING_FILES_PERMISSION')
  if (!res.ok) throw new Error(problemText(json, res.status))
  return json as T
}

// Accounting API writes (variation draft invoices, supplier credit notes).
// POST updates (or creates), PUT creates. A 429 waits as long as Xero asks
// (up to 20s) and tries once more, as filesApi does.
async function accountingWrite<T>(method: 'POST' | 'PUT', path: string, body: unknown): Promise<T> {
  const { token, tenantId } = await accessToken()
  const send = () =>
    fetch(`https://api.xero.com/api.xro/2.0${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Xero-Tenant-Id': tenantId, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    })
  let res = await send()
  if (res.status === 429) {
    const wait = Math.min(Number(res.headers.get('Retry-After') ?? 5) || 5, 20)
    await new Promise((r) => setTimeout(r, wait * 1000))
    res = await send()
  }
  const json = await res.json().catch(() => null)
  if (res.status === 401 || res.status === 403) throw new Error('MISSING_INVOICE_PERMISSION')
  if (!res.ok) {
    const j = json as { Message?: string; Elements?: { ValidationErrors?: { Message: string }[] }[] } | null
    throw new Error(j?.Elements?.[0]?.ValidationErrors?.map((v) => v.Message).join('; ') || j?.Message || `Xero error ${res.status}`)
  }
  return json as T
}

export const accountingPost = <T>(path: string, body: unknown) => accountingWrite<T>('POST', path, body)
export const accountingPut = <T>(path: string, body: unknown) => accountingWrite<T>('PUT', path, body)

// Attachments (accounting.attachments): download one as bytes, or upload
// bytes onto a transaction. Throws MISSING_ATTACHMENT_PERMISSION when the
// connection was made before the scope was added - reconnect to fix.
export async function accountingDownload(path: string): Promise<Uint8Array> {
  const { token, tenantId } = await accessToken()
  const res = await fetch(`https://api.xero.com/api.xro/2.0${path}`, {
    headers: { Authorization: `Bearer ${token}`, 'Xero-Tenant-Id': tenantId, Accept: 'application/octet-stream' },
    cache: 'no-store',
  })
  if (res.status === 401 || res.status === 403) throw new Error('MISSING_ATTACHMENT_PERMISSION')
  if (!res.ok) throw new Error(`Could not download the attachment (Xero error ${res.status}).`)
  return new Uint8Array(await res.arrayBuffer())
}

export async function accountingUpload(path: string, bytes: Uint8Array, mimeType: string): Promise<void> {
  const { token, tenantId } = await accessToken()
  const res = await fetch(`https://api.xero.com/api.xro/2.0${path}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Xero-Tenant-Id': tenantId, Accept: 'application/json', 'Content-Type': mimeType },
    body: new Blob([bytes as BlobPart], { type: mimeType }),
    cache: 'no-store',
  })
  if (res.status === 401 || res.status === 403) throw new Error('MISSING_ATTACHMENT_PERMISSION')
  if (!res.ok) {
    const json = await res.json().catch(() => null)
    throw new Error(problemText(json, res.status))
  }
}

export type XeroConnection = {
  tenant_id: string
  tenant_name: string | null
  access_token: string
  refresh_token: string
  expires_at: string
  earnings_rate_id: string | null
  earnings_rate_name: string | null
  // The pay item public holidays go on.
  holiday_rate_id?: string | null
  connected_at: string
}

export const xeroConfigured = () => !!(process.env.XERO_CLIENT_ID && process.env.XERO_CLIENT_SECRET)

export const xeroRedirectUri = (origin: string) => `${origin}/api/xero/callback`

export function xeroAuthorizeUrl(origin: string, state: string) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.XERO_CLIENT_ID ?? '',
    redirect_uri: xeroRedirectUri(origin),
    scope: XERO_SCOPES,
    state,
  })
  return `${AUTHORIZE_URL}?${params}`
}

function basicAuth() {
  return 'Basic ' + Buffer.from(`${process.env.XERO_CLIENT_ID}:${process.env.XERO_CLIENT_SECRET}`).toString('base64')
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Xero sign-in failed: ${json.error ?? res.status}`)
  return json as { access_token: string; refresh_token: string; expires_in: number }
}

// After "Allow" in Xero: swap the code for tokens and remember the organisation.
export async function completeXeroConnection(code: string, origin: string, userId: string) {
  const tokens = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: xeroRedirectUri(origin) })
  const conns = await fetch(CONNECTIONS_URL, {
    headers: { Authorization: `Bearer ${tokens.access_token}`, 'Content-Type': 'application/json' },
  }).then((r) => r.json() as Promise<{ tenantId: string; tenantName: string; tenantType: string }[]>)
  const org = conns.find((c) => c.tenantType === 'ORGANISATION') ?? conns[0]
  if (!org) throw new Error('No Xero organisation was chosen.')

  const { error } = await createAdminClient()
    .from('xero_connection')
    .upsert({
      id: 1,
      tenant_id: org.tenantId,
      tenant_name: org.tenantName,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
      connected_by: userId,
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
  if (error) throw new Error(error.message)
  return org.tenantName
}

export async function getXeroConnection(): Promise<XeroConnection | null> {
  const { data } = await createAdminClient().from('xero_connection').select('*').eq('id', 1).maybeSingle<XeroConnection>()
  return data ?? null
}

export async function disconnectXero() {
  await createAdminClient().from('xero_connection').delete().eq('id', 1)
}

// A current access token, refreshing it (and saving the new refresh token -
// Xero gives a new one each time) when it's about to expire.
async function accessToken(): Promise<{ token: string; tenantId: string }> {
  const conn = await getXeroConnection()
  if (!conn) throw new Error('Xero is not connected.')
  if (Date.parse(conn.expires_at) - Date.now() > 60_000) return { token: conn.access_token, tenantId: conn.tenant_id }

  const tokens = await tokenRequest({ grant_type: 'refresh_token', refresh_token: conn.refresh_token })
  await createAdminClient()
    .from('xero_connection')
    .update({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', 1)
  return { token: tokens.access_token, tenantId: conn.tenant_id }
}

// Xero's error message from a failed request, in plain words where possible.
function problemText(json: unknown, status: number): string {
  const j = json as { title?: string; detail?: string; invalidFields?: { name?: string; reason?: string }[] } | null
  const fields = j?.invalidFields?.map((f) => f.reason).filter(Boolean).join('; ')
  return fields || j?.detail || j?.title || `Xero error ${status}`
}

export async function payrollNz<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { token, tenantId } = await accessToken()
  const send = () => fetch(`${PAYROLL_NZ}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Xero-Tenant-Id': tenantId,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  })
  let res = await send()
  if (res.status === 429) {
    const wait = Math.min(Number(res.headers.get('Retry-After') ?? 5) || 5, 20)
    await new Promise((r) => setTimeout(r, wait * 1000))
    res = await send()
  }
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(problemText(json, res.status))
  return json as T
}

// The Accounting API (invoices). Throws MISSING_INVOICE_PERMISSION when the
// connection was made before invoices were added - reconnect to fix.
export async function accountingGet<T>(path: string, headers: Record<string, string> = {}): Promise<T> {
  const { token, tenantId } = await accessToken()
  const res = await fetch(`https://api.xero.com/api.xro/2.0${path}`, {
    headers: { Authorization: `Bearer ${token}`, 'Xero-Tenant-Id': tenantId, Accept: 'application/json', ...headers },
    cache: 'no-store',
  })
  if (res.status === 304) return { Invoices: [] } as T
  const json = await res.json().catch(() => null)
  if (res.status === 401 || res.status === 403) throw new Error('MISSING_INVOICE_PERMISSION')
  if (!res.ok) throw new Error(problemText(json, res.status))
  return json as T
}

export type XeroEmployee = { employeeID: string; firstName: string; lastName: string; payrollCalendarID: string | null; endDate: string | null }
export type XeroCalendar = { payrollCalendarID: string; name: string; calendarType: string; periodStartDate: string; periodEndDate: string; paymentDate: string }
export type XeroEarningsRate = { earningsRateID: string; name: string; earningsType: string; currentRecord?: boolean }

export async function xeroEmployees(): Promise<XeroEmployee[]> {
  const all: XeroEmployee[] = []
  for (let page = 1; page < 20; page++) {
    const r = await payrollNz<{ employees: XeroEmployee[] }>(`/Employees?page=${page}`)
    all.push(...(r.employees ?? []))
    if ((r.employees ?? []).length < 100) break
  }
  return all.filter((e) => !e.endDate || e.endDate.slice(0, 10) >= nzTodayDateString())
}

export async function xeroCalendars(): Promise<XeroCalendar[]> {
  const r = await payrollNz<{ payRunCalendars: XeroCalendar[] }>('/PayRunCalendars')
  return (r.payRunCalendars ?? []).map((c) => ({
    ...c,
    periodStartDate: c.periodStartDate.slice(0, 10),
    periodEndDate: c.periodEndDate.slice(0, 10),
    paymentDate: c.paymentDate?.slice(0, 10),
  }))
}

// Supervisors and sales staff are paid salary: their hours go on Xero's
// "Salary" pay item unless they've been given their own.
export const SALARY_ROLES = ['supervisor', 'sales']
export const salaryRateId = (rates: XeroEarningsRate[]) => rates.find((r) => r.name.trim().toLowerCase() === 'salary')?.earningsRateID ?? null

// The pay item for a public holiday not worked: the one chosen on the Xero
// payroll page, else Xero's own if there's only one it could be.
// Chosen instead of a pay item when Xero puts public holidays in itself.
export const XERO_ADDS_HOLIDAYS = 'none'

export function holidayRateId(rates: XeroEarningsRate[], chosen?: string | null): string | null {
  if (chosen === XERO_ADDS_HOLIDAYS) return XERO_ADDS_HOLIDAYS
  if (chosen && rates.some((r) => r.earningsRateID === chosen)) return chosen
  const named = rates.filter((r) => /^(statutory|public) holidays?$/i.test(r.name.trim()))
  return named.length === 1 ? named[0].earningsRateID : null
}

export async function xeroEarningsRates(): Promise<XeroEarningsRate[]> {
  const r = await payrollNz<{ earningsRates: XeroEarningsRate[] }>('/EarningsRates')
  return (r.earningsRates ?? []).filter((e) => e.currentRecord !== false)
}
