import { Plus, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { BillModal } from '../components/bills/BillModal'
import { BillsCard } from '../components/bills/BillsCard'
import { Button, ButtonLink } from '../components/common/Button'
import { EmptyState } from '../components/common/EmptyState'
import { Card } from '../components/common/FormControls'
import { PageHeader } from '../components/common/PageHeader'
import { QueryGate } from '../components/common/QueryGate'
import { monthlyAmount } from '../components/transactions/recurringCadence'
import { useSafeToSpend } from '../hooks/useSafeToSpend'
import { useSafeToSpendSettings } from '../hooks/useSafeToSpendSettings'
import type { Bill, OwnBill } from '../utils/bills'
import { formatCurrency } from '../utils/currency'
import { formatDisplayDate } from '../utils/dates'

export function BillsPage() {
  const { error: settingsError, loaded: settingsLoaded, refetch: refetchSettings, saveSettings, saving, settings } = useSafeToSpendSettings()
  const { bills, error: dataError, payday, ready, refetch: refetchData } = useSafeToSpend(settings)
  const [editing, setEditing] = useState<Bill | 'NEW' | null>(null)

  const error = settingsError ?? dataError
  const loaded = settingsLoaded && (!settings || ready)
  // A bill paid from savings or another account is still a bill, so it stays in the main lists with a note.
  const isLeftOut = (bill: Bill) => bill.notCounted === 'TRANSFER' || bill.notCounted === 'TURNED_OFF'
  const active = bills.filter((bill) => !isLeftOut(bill))
  const isSoon = (bill: Bill) => payday !== null && bill.due.length > 0 && bill.due[0] < payday
  const perMonth = active.reduce((sum, bill) => sum + (bill.frequency === 'ONCE' ? 0 : monthlyAmount(bill.amount, bill.frequency)), 0)

  async function saveBills(ownBills: OwnBill[]) {
    if (!settings) return null
    const failure = await saveSettings({ ...settings, ownBills })
    if (!failure) setEditing(null)
    return failure
  }

  const saveBill = (bill: OwnBill) => {
    const current = settings?.ownBills ?? []
    return saveBills(current.some(({ id }) => id === bill.id) ? current.map((item) => item.id === bill.id ? bill : item) : [...current, bill])
  }
  const removeBill = (id: string) => saveBills((settings?.ownBills ?? []).filter((bill) => bill.id !== id))

  return (
    <div className="mx-auto max-w-[720px] space-y-4">
      <PageHeader title="Bills" />
      <QueryGate
        data={loaded || error ? true : undefined}
        empty={false}
        emptyTitle=""
        error={error}
        errorPrefix="Could not load your bills"
        fetching={!loaded}
        loadingLabel="Loading bills"
        onRetry={() => {
          refetchSettings()
          refetchData()
        }}
      >
        {!settings || !payday ? (
          <EmptyState action={<ButtonLink to="/safe-to-spend">Go to Safe to Spend</ButtonLink>} description="Tallyo needs to know when you get paid and which accounts you use first." icon={ReceiptText} title="Set up Safe to Spend" />
        ) : (
          <>
            <Card className="flex items-center justify-between gap-3" padded>
              <p className="text-sm text-text-2">About <span className="font-semibold tabular-nums text-text-1">{formatCurrency(perMonth)}</span> a month</p>
              <Button onClick={() => setEditing('NEW')}><Plus aria-hidden className="h-4 w-4" />Add bill</Button>
            </Card>
            <BillsCard bills={active.filter(isSoon)} empty="Nothing expected." onSelect={setEditing} title={`Before payday, ${formatDisplayDate(payday)}`} />
            <BillsCard bills={active.filter((bill) => !isSoon(bill))} onSelect={setEditing} title="Later" />
            <BillsCard bills={bills.filter(isLeftOut)} onSelect={setEditing} title="Not counted as bills" />
          </>
        )}
      </QueryGate>
      {editing ? <BillModal bill={editing === 'NEW' ? null : editing} onClose={() => setEditing(null)} onRemove={removeBill} onSave={saveBill} saving={saving} /> : null}
    </div>
  )
}
