import { useState, type FormEvent } from 'react'
import { isPaydayValid } from '../../hooks/useSafeToSpendSettings'
import { useCategories } from '../../hooks/useEntityQueries'
import type { Account } from '../../types/graphql'
import { accountDisplayLabel } from '../../utils/accounts'
import type { AccountRole, PayFrequency, SafeToSpendSettings } from '../../utils/safeToSpend'
import { FormError, SectionLabel, SelectField, TextField } from '../common/FormControls'
import { Modal, ModalActions } from '../common/Modal'
import { ModalHeader } from '../common/ModalHeader'

type RoleChoice = AccountRole | 'IGNORE'

const DEPOSIT_ROLES: Array<{ label: string; value: RoleChoice }> = [
  { label: 'Not included', value: 'IGNORE' },
  { label: 'Everyday spending', value: 'SPENDING' },
  { label: 'Set aside (not spendable)', value: 'RESERVE' },
  { label: 'Savings', value: 'SAVINGS' },
]

const CARD_ROLES: Array<{ label: string; value: RoleChoice }> = [
  { label: 'Subtract what I owe', value: 'CARD' },
  { label: 'Not included', value: 'IGNORE' },
]

const PAY_FREQUENCIES: Array<{ label: string; value: PayFrequency }> = [
  { label: 'Every week', value: 'WEEKLY' },
  { label: 'Every 2 weeks', value: 'BIWEEKLY' },
  { label: 'Every month', value: 'MONTHLY' },
]

function defaultRoles(accounts: Account[]): Record<string, RoleChoice> {
  const checking = accounts.filter((account) => account.type === 'DEPOSITORY' && account.subtype === 'checking')
  return Object.fromEntries(accounts.map((account) => {
    if (account.type === 'CREDIT') return [account.id, 'CARD']
    if (account.subtype === 'savings') return [account.id, 'SAVINGS']
    return [account.id, checking.length === 1 && account.id === checking[0].id ? 'SPENDING' : 'IGNORE']
  }))
}

function parseSavings(value: string) {
  const amount = Number(value.replace(/[$,\s]/g, ''))
  return Number.isFinite(amount) && amount >= 0 ? amount : null
}

export function SafeToSpendSettingsModal({ accounts, onClose, onSave, settings }: {
  accounts: Account[]
  onClose: () => void
  onSave: (settings: SafeToSpendSettings) => void
  settings: SafeToSpendSettings | null
}) {
  const { categories } = useCategories()
  const choices = accounts.filter((account) => (account.type === 'DEPOSITORY' || account.type === 'CREDIT') && !account.closed && !account.hidden)
  const [roles, setRoles] = useState<Record<string, RoleChoice>>(() => settings
    ? Object.fromEntries(choices.map((account) => [account.id, settings.accountRoles[account.id] ?? 'IGNORE']))
    : defaultRoles(choices))
  const [reserveIncomeCategoryId, setReserveIncomeCategoryId] = useState(settings?.reserveIncomeCategoryId ?? '')
  const [nextPayday, setNextPayday] = useState(settings?.nextPayday ?? '')
  const [payFrequency, setPayFrequency] = useState<PayFrequency>(settings?.payFrequency ?? 'BIWEEKLY')
  const [savings, setSavings] = useState(settings ? String(settings.savingsPerPaycheck) : '')
  const [error, setError] = useState<string | null>(null)

  const hasReserve = choices.some((account) => roles[account.id] === 'RESERVE')
  const incomeCategories = categories.filter((category) => category.kind === 'INCOME')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const savingsPerPaycheck = parseSavings(savings)
    if (!choices.some((account) => roles[account.id] === 'SPENDING')) return setError('Choose at least one everyday spending account.')
    if (!isPaydayValid(nextPayday)) return setError('Enter your next payday.')
    if (savingsPerPaycheck === null) return setError('Enter savings as a dollar amount, or leave it blank.')
    onSave({
      accountRoles: Object.fromEntries(choices.flatMap((account) => {
        const role = roles[account.id]
        return role && role !== 'IGNORE' ? [[account.id, role]] : []
      })),
      reserveIncomeCategoryId: hasReserve && reserveIncomeCategoryId ? reserveIncomeCategoryId : null,
      nextPayday,
      payFrequency,
      savingsPerPaycheck,
    })
  }

  return (
    <Modal label="Safe to spend settings" onClose={onClose} scrollable>
      <form className="space-y-5" noValidate onSubmit={handleSubmit}>
        <ModalHeader onClose={onClose} subtitle="Saved on this device only." title="Safe to spend settings" />
        <section className="space-y-3">
          <SectionLabel>Paychecks</SectionLabel>
          <div className="grid grid-cols-2 gap-3">
            <TextField label="Next payday" onChange={setNextPayday} type="date" value={nextPayday} />
            <SelectField label="How often" onChange={setPayFrequency} options={PAY_FREQUENCIES} value={payFrequency} />
          </div>
          <TextField inputMode="decimal" label="Save from each paycheck ($)" onChange={setSavings} placeholder="0" value={savings} />
        </section>
        <section className="space-y-3">
          <SectionLabel>Accounts</SectionLabel>
          {choices.map((account) => (
            <SelectField
              key={account.id}
              label={accountDisplayLabel(account)}
              onChange={(role) => setRoles((current) => ({ ...current, [account.id]: role }))}
              options={account.type === 'CREDIT' ? CARD_ROLES : DEPOSIT_ROLES}
              value={roles[account.id] ?? 'IGNORE'}
            />
          ))}
        </section>
        {hasReserve ? (
          <section className="space-y-2">
            <SectionLabel>Money to move aside</SectionLabel>
            <SelectField
              label="Income that belongs in the set-aside account"
              onChange={setReserveIncomeCategoryId}
              options={[{ label: 'None', value: '' }, ...incomeCategories.map((category) => ({ label: `${category.emoji} ${category.name}`, value: category.id }))]}
              value={reserveIncomeCategoryId}
            />
            <p className="text-xs text-text-muted">When this arrives in an everyday account, it isn’t counted as spendable, even before you move it.</p>
          </section>
        ) : null}
        {error ? <FormError role="alert">{error}</FormError> : null}
        <ModalActions onCancel={onClose} />
      </form>
    </Modal>
  )
}
