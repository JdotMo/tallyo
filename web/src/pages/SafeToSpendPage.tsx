import { Landmark, PiggyBank } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../components/common/Button'
import { EmptyState } from '../components/common/EmptyState'
import { PageHeader } from '../components/common/PageHeader'
import { QueryGate } from '../components/common/QueryGate'
import { SafeToSpendBreakdown, SafeToSpendHero, UpcomingBillsCard } from '../components/safeToSpend/SafeToSpendCards'
import { SafeToSpendSettingsModal } from '../components/safeToSpend/SafeToSpendSettingsModal'
import { useSafeToSpend } from '../hooks/useSafeToSpend'
import { useSafeToSpendSettings } from '../hooks/useSafeToSpendSettings'
import { accountDisplayLabel } from '../utils/accounts'
import type { SafeToSpendSettings } from '../utils/safeToSpend'

export function SafeToSpendPage() {
  const { saveSettings, settings } = useSafeToSpendSettings()
  const { accounts, accountsLoaded, billsKnown, error, missingBalances, ready, refetch, result } = useSafeToSpend(settings)
  const [editing, setEditing] = useState(false)
  const edit = () => setEditing(true)

  function handleSave(next: SafeToSpendSettings) {
    saveSettings(next)
    setEditing(false)
  }

  const loaded = settings ? ready : accountsLoaded

  return (
    <div className="mx-auto max-w-[720px] space-y-4">
      <PageHeader title="Safe to Spend" />
      <QueryGate data={loaded || error ? true : undefined} empty={false} emptyTitle="" error={error} errorPrefix="Could not work out what’s safe to spend" fetching={!loaded} loadingLabel="Adding things up" onRetry={refetch}>
        {!settings ? (
          <EmptyState action={<Button onClick={edit}>Set it up</Button>} description="Tell Tallyo when you get paid and which accounts to use. It takes about a minute." icon={PiggyBank} title="See what’s safe to spend" />
        ) : result ? (
          <>
            <SafeToSpendHero billsKnown={billsKnown} onEdit={edit} result={result} />
            <SafeToSpendBreakdown result={result} />
            <UpcomingBillsCard result={result} />
          </>
        ) : missingBalances.length > 0 ? (
          <EmptyState action={<Button onClick={edit} variant="secondary">Edit settings</Button>} description={`No balance yet for ${missingBalances.map(accountDisplayLabel).join(', ')}. Bank balances update once each weekday.`} icon={Landmark} title="Waiting for balances" />
        ) : (
          <EmptyState action={<Button onClick={edit}>Edit settings</Button>} description="None of your everyday spending accounts are connected any more." icon={Landmark} title="Choose a spending account" />
        )}
      </QueryGate>
      {editing ? <SafeToSpendSettingsModal accounts={accounts} onClose={() => setEditing(false)} onSave={handleSave} settings={settings} /> : null}
    </div>
  )
}
