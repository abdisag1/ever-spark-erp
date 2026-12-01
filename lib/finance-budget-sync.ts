/**
 * Sync a "Budget vs Actuals" report to a Google Sheet.
 *
 * Per project: the `projects.budget` figure against paid totals (actuals) and
 * approved-but-unpaid amounts (committed), with remaining budget and % spent.
 * Full replace on each sync — recomputed from the database.
 *
 * Lives in the ledger spreadsheet by default, or its own file via
 * FINANCE_BUDGET_SPREADSHEET_ID (e.g. the "02 – Budgeting & Reporting" folder).
 * No-op unless the Google service-account env vars are configured.
 */
import { createClient as createAdmin } from '@supabase/supabase-js'
import { googleAuthConfigured, replaceSheet } from '@/lib/google-sheets'

const TAB = 'Budget vs Actuals'
const HEADER = [
  'Project', 'Budget (ETB)', 'Paid (Actual)', 'Committed (Approved, unpaid)',
  'Remaining', '% Spent', '# Payments', 'Last Payment',
]

// Statuses that count as real spend vs. money still in the pipeline.
const PAID_STATUSES = new Set(['paid', 'posted'])
const COMMITTED_STATUSES = new Set(['approved', 'processing'])

function targetSpreadsheetId(): string | undefined {
  return process.env.FINANCE_BUDGET_SPREADSHEET_ID || process.env.FINANCE_LEDGER_SPREADSHEET_ID
}

export function budgetSyncConfigured(): boolean {
  return googleAuthConfigured() && !!targetSpreadsheetId()
}

interface ProjectRow { id: string; name: string; budget: number | null }
interface PaymentRow { project_id: string | null; amount: number; status: string; paid_at: string | null }

/** Recompute budget vs actuals per project and replace the sheet tab. Returns the row count. */
export async function syncBudgetActuals(): Promise<number | null> {
  const spreadsheetId = targetSpreadsheetId()
  if (!googleAuthConfigured() || !spreadsheetId) return null

  const admin = createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const [{ data: projects, error: projErr }, { data: payments, error: payErr }] = await Promise.all([
    admin.from('projects').select('id, name, budget').order('name'),
    admin.from('payment_requests').select('project_id, amount, status, paid_at').not('project_id', 'is', null),
  ])
  if (projErr) throw new Error(projErr.message)
  if (payErr) throw new Error(payErr.message)

  // Aggregate spend per project.
  const agg = new Map<string, { paid: number; committed: number; count: number; last: string | null }>()
  for (const p of (payments as PaymentRow[]) ?? []) {
    if (!p.project_id) continue
    const a = agg.get(p.project_id) ?? { paid: 0, committed: 0, count: 0, last: null }
    const amount = Number(p.amount)
    if (PAID_STATUSES.has(p.status)) {
      a.paid += amount
      a.count += 1
      if (p.paid_at && (!a.last || p.paid_at > a.last)) a.last = p.paid_at
    } else if (COMMITTED_STATUSES.has(p.status)) {
      a.committed += amount
    }
    agg.set(p.project_id, a)
  }

  const round2 = (n: number) => Math.round(n * 100) / 100
  const rows: (string | number)[][] = []
  for (const proj of (projects as ProjectRow[]) ?? []) {
    const a = agg.get(proj.id) ?? { paid: 0, committed: 0, count: 0, last: null }
    const hasBudget = proj.budget != null
    // Skip projects with neither a budget nor any spend.
    if (!hasBudget && a.paid === 0 && a.committed === 0) continue

    const budget = hasBudget ? Number(proj.budget) : null
    const remaining = budget != null ? round2(budget - a.paid - a.committed) : ''
    const pctSpent = budget && budget > 0 ? round2((a.paid / budget) * 100) : ''

    rows.push([
      proj.name,
      budget != null ? round2(budget) : '',
      round2(a.paid),
      round2(a.committed),
      remaining,
      pctSpent,
      a.count,
      a.last ? new Date(a.last).toISOString().slice(0, 10) : '',
    ])
  }

  await replaceSheet(spreadsheetId, TAB, HEADER, rows)
  return rows.length
}
