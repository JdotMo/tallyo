import { useState, type FormEvent } from 'react'
import { useCategories } from '../../hooks/useEntityQueries'
import type { Account } from '../../types/graphql'
import { accountDisplayLabel } from '../../utils/accounts'
import type { AccountRole, PayFrequency, SafeToSpendSettings } from '../../utils/safeToSpend'
import { isPaydayValid } from '../../utils/safeToSpendSettings'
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

function parseDollars(value: string) {
  const amount = Number(value.replace(/[$,\s]/g, ''))
  return Number.isFinite(amount) && amount >= 0 ? amount : null
}

export function SafeToSpendSettingsModal({ accounts, onClose, onSave, saving, settings }: {
  accounts: Account[]
  onClose: () => void
  /** Resolves to an error message, or null once saved. */
  onSave: (settings: SafeToSpendSettings) => Promise<string | null>
  saving: boolean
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
  const [fundCategoryId, setFundCategoryId] = useState(settings?.billFund?.categoryId ?? '')
  const [fundPerPaycheck, setFundPerPaycheck] = useState(settings?.billFund ? String(settings.billFund.perPaycheck) : '')
  const [error, setError] = useState<string | null>(null)

  const hasReserve = choices.some((account) => roles[account.id] === 'RESERVE')
  const hasSavings = choices.some((account) => roles[account.id] === 'SAVINGS')
  const incomeCategories = categories.filter((category) => category.kind === 'INCOME')
  const expenseCategories = categories.filter((category) => category.kind === 'EXPENSE')

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const savingsPerPaycheck = parseDollars(savings)
    const perPaycheck = hasSavings && fundCategoryId ? parseDollars(fundPerPaycheck) : 0
    if (!choices.some((account) => roles[account.id] === 'SPENDING')) return setError('Choose at least one everyday spending account.')
    if (!isPaydayValid(nextPayday)) return setError('Enter your next payday.')
    if (savingsPerPaycheck === null) return setError('Enter savings as a dollar amount, or leave it blank.')
    if (hasSavings && fundCategoryId && !perPaycheck) return setError('Enter how much you put away for the bill from each paycheck.')
    setError(await onSave({
      accountRoles: Object.fromEntries(choices.flatMap((account) => {
        const role = roles[account.id]
        return role && role !== 'IGNORE' ? [[account.id, role]] : []
      })),
      reserveIncomeCategoryId: hasReserve && reserveIncomeCategoryId ? reserveIncomeCategoryId : null,
      nextPayday,
      payFrequency,
      savingsPerPaycheck,
      billFund: perPaycheck ? { categoryId: fundCategoryId, perPaycheck } : null,
    }))
  }

  return (
    <Modal label="Safe to spend settings" onClose={onClose} scrollable>
      <form className="space-y-5" noValidate onSubmit={handleSubmit}>
        <ModalHeader onClose={onClose} subtitle="Shared by all your devices." title="Safe to spend settings" />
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
        {hasSavings ? (
          <section className="space-y-3">
            <SectionLabel>Bill money kept in savings</SectionLabel>
            <SelectField
              label="Monthly bill you save up for"
              onChange={setFundCategoryId}
              options={[{ label: 'None', value: '' }, ...expenseCategories.map((category) => ({ label: `${category.emoji} ${category.name}`, value: category.id }))]}
              value={fundCategoryId}
            />
            {fundCategoryId ? <TextField inputMode="decimal" label="Put away from each paycheck ($)" onChange={setFundPerPaycheck} placeholder="0" value={fundPerPaycheck} /> : null}
            <p className="text-xs text-text-muted">This money sits in savings but belongs to the bill, so it isn’t counted as saved.</p>
          </section>
        ) : null}
        {error ? <FormError role="alert">{error}</FormError> : null}
        <ModalActions busy={saving} disabled={saving} onCancel={onClose} />
      </form>
    </Modal>
  )
}
