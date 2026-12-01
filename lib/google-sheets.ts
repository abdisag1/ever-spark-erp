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

export function sheetsConfigured(): boolean {
  return !!(
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY &&
    process.env.FINANCE_LEDGER_SPREADSHEET_ID
  )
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

/** Ensure a tab with the given title exists and carries the header row. */
export async function ensureSheet(
  spreadsheetId: string,
  tab: string,
  header: string[]
): Promise<void> {
  const meta = await sheetsFetch(`${spreadsheetId}?fields=sheets.properties.title`, { method: 'GET' })
  const sheets = (meta.sheets as { properties?: { title?: string } }[] | undefined) ?? []
  const exists = sheets.some((s) => s.properties?.title === tab)

  if (!exists) {
    await sheetsFetch(`${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab } } }] }),
    })
  }

  // Write the header if row 1 is empty.
  const first = await sheetsFetch(
    `${spreadsheetId}/values/${encodeURIComponent(`${tab}!A1:A1`)}`,
    { method: 'GET' }
  )
  const hasHeader = Array.isArray((first as { values?: unknown[] }).values)
  if (!hasHeader) {
    await sheetsFetch(
      `${spreadsheetId}/values/${encodeURIComponent(`${tab}!A1`)}?valueInputOption=USER_ENTERED`,
      { method: 'PUT', body: JSON.stringify({ values: [header] }) }
    )
  }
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
