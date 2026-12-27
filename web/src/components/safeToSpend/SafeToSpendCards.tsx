import clsx from 'clsx'
import type { ReactNode } from 'react'
import { formatCurrency, formatSignedCurrency } from '../../utils/currency'
import { formatDisplayDate } from '../../utils/dates'
import { pluralize } from '../../utils/pluralize'
import type { SafeToSpendResult } from '../../utils/safeToSpend'
import { Button, ButtonLink } from '../common/Button'
import { Card, FormWarning } from '../common/FormControls'

export function SafeToSpendHero({ billsKnown, onEdit, result }: { billsKnown: boolean; onEdit: () => void; result: SafeToSpendResult }) {
  const negative = result.safe < 0
  return (
    <Card aria-label="Safe to spend" as="section" className="space-y-3" padded>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-[13px] text-text-muted">Safe to spend until {formatDisplayDate(result.payday)}</h2>
        <Button onClick={onEdit} size="sm" variant="secondary">Edit</Button>
      </div>
      <div>
        <p className={clsx('text-4xl font-semibold tabular-nums tracking-[-1px]', negative ? 'text-negative' : 'text-text-1')} data-testid="safe-amount">{formatSignedCurrency(result.safe)}</p>
        <p className="mt-1 text-sm text-text-3">
          {negative
            ? 'You have more to cover than you have until payday.'
            : `About ${formatCurrency(result.perDay)} a day for ${pluralize(result.daysLeft, 'day')}`}
        </p>
      </div>
      <p className="text-xs text-text-muted">Based on balances from {formatDisplayDate(result.balanceDate)}.</p>
      {result.balancePredatesPayday ? <FormWarning variant="amber">Your last paycheck may not be in this balance yet, so this could be low.</FormWarning> : null}
      {billsKnown ? null : <FormWarning variant="amber">No recurring bills have been found yet, so this could be too high.</FormWarning>}
    </Card>
  )
}

function BreakdownRow({ children, label, strong = false }: { children: ReactNode; label: string; strong?: boolean }) {
  return (
    <div className={clsx('flex items-baseline justify-between gap-3 px-4 py-3 text-sm', strong ? 'font-semibold text-text-1' : 'text-text-2')}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  )
}

export function SafeToSpendBreakdown({ result }: { result: SafeToSpendResult }) {
  const subtractions = [
    { label: 'Money to move aside', amount: result.heldForReserve },
    { label: 'Bills before payday', amount: result.billsTotal },
    { label: 'Credit cards', amount: result.cardsOwed },
    { label: `Still to put away for ${result.billFund?.name}`, amount: result.billFund?.shortfall ?? 0 },
    { label: 'Still to save', amount: result.savingsLeft },
  ].filter(({ amount }) => amount > 0)

  return (
    <Card aria-label="How it adds up" as="section">
      <h2 className="px-4 pt-3.5 text-sm font-semibold text-text-1">How it adds up</h2>
      <dl className="divide-y divide-border">
        <BreakdownRow label="In your spending accounts">{formatSignedCurrency(result.spendingBalance)}</BreakdownRow>
        {subtractions.map(({ amount, label }) => <BreakdownRow key={label} label={label}>{`−${formatCurrency(amount)}`}</BreakdownRow>)}
        <BreakdownRow label="Safe to spend" strong>{formatSignedCurrency(result.safe)}</BreakdownRow>
      </dl>
      {result.reserveBalance === null ? null : (
        <p className="border-t border-border bg-raised px-4 py-3 text-[13px] text-text-muted">Set aside and not counted: <span className="font-medium tabular-nums text-text-1">{formatSignedCurrency(result.reserveBalance)}</span></p>
      )}
    </Card>
  )
}

export function SavingsCard({ fundExpected, result }: { fundExpected: boolean; result: SafeToSpendResult }) {
  const { billFund, savingsBalance } = result
  if (savingsBalance === null) return null
  return (
    <Card aria-label="Your savings" as="section">
      <h2 className="px-4 pt-3.5 text-sm font-semibold text-text-1">Your savings</h2>
      <dl className="divide-y divide-border">
        <BreakdownRow label="In your savings accounts">{formatSignedCurrency(savingsBalance)}</BreakdownRow>
        {billFund ? <BreakdownRow label={`Put away for ${billFund.name}`}>{`−${formatCurrency(billFund.inSavings)}`}</BreakdownRow> : null}
        {billFund ? <BreakdownRow label="Actually saved" strong>{formatSignedCurrency(savingsBalance - billFund.inSavings)}</BreakdownRow> : null}
      </dl>
      {billFund ? (
        <p className="border-t border-border bg-raised px-4 py-3 text-[13px] text-text-muted">{billFund.name}: about {formatCurrency(billFund.billAmount)} expected around {formatDisplayDate(billFund.dueDate)}.</p>
      ) : fundExpected ? (
        <p className="border-t border-border bg-raised px-4 py-3 text-[13px] text-text-muted">No recent payment found for the bill you save up for, so none of this is counted as bill money.</p>
      ) : null}
    </Card>
  )
}

export function UpcomingBillsCard({ result }: { result: SafeToSpendResult }) {
  return (
    <Card aria-label="Bills before payday" as="section">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
        <h2 className="text-sm font-semibold text-text-1">Bills before payday</h2>
        <ButtonLink size="sm" to="/bills" variant="secondary">All bills</ButtonLink>
      </div>
      {result.bills.length === 0 ? (
        <p className="border-t border-border px-4 py-3 text-sm text-text-muted">Nothing expected.</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {result.bills.map((bill) => (
            <li className="flex items-center justify-between gap-3 px-4 py-2.5" key={bill.id}>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-text-1">{bill.name}</span>
                <span className="block text-xs text-text-muted">{bill.overdue ? `Expected ${formatDisplayDate(bill.date)}, not seen yet` : formatDisplayDate(bill.date)}</span>
              </span>
              <span className="shrink-0 text-sm tabular-nums text-text-1">{formatCurrency(bill.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
