import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { budgetSyncConfigured, syncBudgetActuals } from '@/lib/finance-budget-sync'

export const runtime = 'nodejs'

// POST — recompute and push the budget-vs-actuals report (finance/admin).
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (!profile || !['finance', 'admin'].includes(profile.role)) {
    return NextResponse.json({ error: 'Only finance or admin can sync budgets' }, { status: 403 })
  }

  if (!budgetSyncConfigured()) {
    return NextResponse.json(
      { error: 'Google Sheets is not configured. Set GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY and a spreadsheet id.' },
      { status: 400 }
    )
  }

  try {
    const count = await syncBudgetActuals()
    return NextResponse.json({ ok: true, synced: count })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Sync failed'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
