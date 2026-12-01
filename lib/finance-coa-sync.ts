/**
 * Sync the chart of accounts from the database to a Google Sheet.
 *
 * Reference data (not append-only), so each sync is a full replace of the
 * "Chart of Accounts" tab — edits and removals mirror correctly. Lives in the
 * ledger spreadsheet by default, or its own file via FINANCE_COA_SPREADSHEET_ID
 * (e.g. in the Drive's "01.1 – Chart of Accounts & Policies" folder).
 *
 * No-op unless the Google service-account env vars are configured.
 */
import { createClient as createAdmin } from '@supabase/supabase-js'
import { googleAuthConfigured, replaceSheet } from '@/lib/google-sheets'
import type { ChartAccount, AccountClass } from '@/types/finance'

const TAB = 'Chart of Accounts'
const HEADER = ['Code', 'Account Name', 'Class']

const CLASS_LABELS: Record<AccountClass, string> = {
  asset: 'Asset',
  liability: 'Liability',
  equity: 'Equity',
  revenue: 'Revenue',
  expense: 'Expense',
}

function targetSpreadsheetId(): string | undefined {
  return process.env.FINANCE_COA_SPREADSHEET_ID || process.env.FINANCE_LEDGER_SPREADSHEET_ID
}

export function coaSyncConfigured(): boolean {
  return googleAuthConfigured() && !!targetSpreadsheetId()
}

/** Push the full chart of accounts to the sheet. Returns the row count, or null if not configured. */
export async function syncChartOfAccounts(): Promise<number | null> {
  const spreadsheetId = targetSpreadsheetId()
  if (!googleAuthConfigured() || !spreadsheetId) return null

  const admin = createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
  const { data, error } = await admin
    .from('chart_of_accounts')
    .select('code, name, class')
    .order('code')
  if (error) throw new Error(error.message)

  const accounts = (data as ChartAccount[]) ?? []
  const rows = accounts.map((a) => [a.code, a.name, CLASS_LABELS[a.class] ?? a.class])
  await replaceSheet(spreadsheetId, TAB, HEADER, rows)
  return rows.length
}
