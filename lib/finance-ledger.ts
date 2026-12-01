/**
 * Append settled payments to the Google Sheet ledger in the company Shared Drive.
 *
 * One master "Transactions" tab (per the agreed design); filter/pivot by the
 * Project / Cost Center / Account columns to get per-project or
 * chart-of-accounts views. Appending happens when a request is marked PAID.
 *
 * Fully optional: if the Google service-account env vars are not set, this is
 * a no-op, so the finance workflow runs unchanged until the integration is
 * configured.
 */
import { sheetsConfigured, ensureSheet, appendRows } from '@/lib/google-sheets'
import type { PaymentRequest } from '@/types/finance'
import { PAYMENT_METHOD_LABELS } from '@/types/finance'

const TAB = 'Transactions'
const HEADER = [
  'Paid At', 'Reference', 'Vendor', 'Purpose', 'Project', 'Cost Center',
  'Account Code', 'Account Name', 'Amount', 'Currency', 'Method', 'Requires Check',
  'BPV #', 'Bank Advice', 'Requested By', 'Approved By', 'Paid By', 'Source', 'Request ID',
]

export function ledgerConfigured(): boolean {
  return sheetsConfigured()
}

function toRow(pr: PaymentRequest): (string | number)[] {
  const paidAt = pr.paid_at ? new Date(pr.paid_at).toISOString().slice(0, 10) : ''
  return [
    paidAt,
    pr.reference ?? '',
    pr.vendor?.name ?? '',
    pr.purpose ?? '',
    pr.project?.name ?? '',
    pr.cost_center ? `${pr.cost_center.code}` : '',
    pr.coa_code ?? '',
    pr.coa?.name ?? '',
    Number(pr.amount),
    pr.currency ?? 'ETB',
    pr.payment_method ? PAYMENT_METHOD_LABELS[pr.payment_method] : '',
    pr.requires_check ? 'Yes' : 'No',
    pr.bpv_number ?? '',
    pr.bank_advice_ref ?? '',
    pr.requester?.name ?? '',
    pr.approver?.name ?? '',
    pr.payer?.name ?? '',
    pr.source_channel ?? 'web',
    pr.id,
  ]
}

/**
 * Append a paid payment request to the ledger.
 * Returns the written range (for external_journal_ref) or null if not configured.
 */
export async function appendPaidToLedger(pr: PaymentRequest): Promise<string | null> {
  if (!sheetsConfigured()) return null
  const spreadsheetId = process.env.FINANCE_LEDGER_SPREADSHEET_ID!
  await ensureSheet(spreadsheetId, TAB, HEADER)
  return appendRows(spreadsheetId, TAB, [toRow(pr)])
}
