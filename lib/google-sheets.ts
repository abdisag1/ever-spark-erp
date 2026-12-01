/**
 * Minimal Google Sheets client using a service-account JWT grant.
 *
 * No extra npm dependency: we sign the JWT with Node's crypto and call the
 * Sheets REST API with fetch. Intended for appending ledger rows from the
 * server (payment settlement). Every function is a no-op-friendly building
 * block — callers check `sheetsConfigured()` first.
 */
import crypto from 'node:crypto'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets'
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets'

/** Service-account credentials present (independent of any spreadsheet id). */
export function googleAuthConfigured(): boolean {
  return !!(
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
  )
}

export function sheetsConfigured(): boolean {
  return googleAuthConfigured() && !!process.env.FINANCE_LEDGER_SPREADSHEET_ID
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// Cache the access token for its lifetime (minus a safety margin).
let cachedToken: { value: string; exp: number } | null = null

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.value

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL!
  const privateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY!.replace(/\\n/g, '\n')

  const now = Math.floor(Date.now() / 1000)
  const header = { alg: 'RS256', typ: 'JWT' }
  const claim = {
    iss: email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  }
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claim))}`
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(unsigned)
  signer.end()
  const signature = b64url(signer.sign(privateKey))
  const assertion = `${unsigned}.${signature}`

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  const data = await res.json()
  if (!res.ok || !data.access_token) {
    throw new Error(`Google auth failed: ${data.error_description || data.error || res.status}`)
  }
  cachedToken = { value: data.access_token, exp: (now + (data.expires_in ?? 3600)) * 1000 }
  return cachedToken.value
}

async function sheetsFetch(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  const token = await getAccessToken()
  const res = await fetch(`${SHEETS_BASE}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const message = (data as { error?: { message?: string } }).error?.message ?? `HTTP ${res.status}`
    throw new Error(`Google Sheets API error: ${message}`)
  }
  return data as Record<string, unknown>
}

/** Ensure a tab with the given title exists (does not touch its contents). */
export async function ensureTab(spreadsheetId: string, tab: string): Promise<void> {
  const meta = await sheetsFetch(`${spreadsheetId}?fields=sheets.properties.title`, { method: 'GET' })
  const sheets = (meta.sheets as { properties?: { title?: string } }[] | undefined) ?? []
  if (!sheets.some((s) => s.properties?.title === tab)) {
    await sheetsFetch(`${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab } } }] }),
    })
  }
}

/** Ensure a tab exists and carries the header row (header written only if row 1 is empty). */
export async function ensureSheet(
  spreadsheetId: string,
  tab: string,
  header: string[]
): Promise<void> {
  await ensureTab(spreadsheetId, tab)
  const first = await sheetsFetch(
    `${spreadsheetId}/values/${encodeURIComponent(`${tab}!A1:A1`)}`,
    { method: 'GET' }
  )
  const hasHeader = Array.isArray((first as { values?: unknown[] }).values)
  if (!hasHeader) {
    await writeValues(spreadsheetId, `${tab}!A1`, [header])
  }
}

/** Clear a range's values (not formatting). */
export async function clearValues(spreadsheetId: string, range: string): Promise<void> {
  await sheetsFetch(`${spreadsheetId}/values/${encodeURIComponent(range)}:clear`, { method: 'POST' })
}

/** Write (overwrite) values starting at a cell, e.g. "Sheet1!A1". */
export async function writeValues(
  spreadsheetId: string,
  rangeA1: string,
  rows: (string | number)[][]
): Promise<void> {
  await sheetsFetch(
    `${spreadsheetId}/values/${encodeURIComponent(rangeA1)}?valueInputOption=USER_ENTERED`,
    { method: 'PUT', body: JSON.stringify({ values: rows }) }
  )
}

/** Full replace of a tab: ensure it exists, clear it, write header + rows. */
export async function replaceSheet(
  spreadsheetId: string,
  tab: string,
  header: string[],
  rows: (string | number)[][]
): Promise<void> {
  await ensureTab(spreadsheetId, tab)
  await clearValues(spreadsheetId, `${tab}!A:Z`)
  await writeValues(spreadsheetId, `${tab}!A1`, [header, ...rows])
}

/** Append rows to a tab. Returns the updated range (e.g. "Transactions!A42:R42"). */
export async function appendRows(
  spreadsheetId: string,
  tab: string,
  rows: (string | number)[][]
): Promise<string | null> {
  const data = await sheetsFetch(
    `${spreadsheetId}/values/${encodeURIComponent(`${tab}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: rows }) }
  )
  const updates = data.updates as { updatedRange?: string } | undefined
  return updates?.updatedRange ?? null
}
