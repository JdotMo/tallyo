import { formatCurrency } from '../../utils/currency'
import type { Bill } from '../../utils/bills'
import { formatDisplayDate, toDateInputValue } from '../../utils/dates'
import { Card } from '../common/FormControls'
import { frequencyLabel, NOT_COUNTED_LABELS } from './billText'

function dueText({ due, lastPaid }: Bill) {
  const next = due.at(0)
  if (!next) return lastPaid ? `Paid ${formatDisplayDate(lastPaid)}` : 'Date has passed'
  return next < toDateInputValue(new Date()) ? `Was due ${formatDisplayDate(next)}, not seen yet` : `Due ${formatDisplayDate(next)}`
}

export function BillsCard({ bills, empty, onSelect, title }: { bills: Bill[]; empty?: string; onSelect: (bill: Bill) => void; title: string }) {
  if (bills.length === 0 && !empty) return null
  return (
    <Card aria-label={title} as="section">
      <h2 className="px-4 py-3.5 text-sm font-semibold text-text-1">{title}</h2>
      {bills.length === 0 ? <p className="border-t border-border px-4 py-3 text-sm text-text-muted">{empty}</p> : (
        <ul className="divide-y divide-border border-t border-border">
          {bills.map((bill) => (
            <li key={bill.id}>
              <button aria-label={`Edit ${bill.name}`} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-raised" onClick={() => onSelect(bill)} type="button">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-text-1">{bill.name}</span>
                  <span className="block text-xs text-text-2">{dueText(bill)}</span>
                  <span className="block text-xs text-text-muted">
                    {[frequencyLabel(bill.frequency), bill.own ? (bill.charge ? 'Edited by you' : 'Added by you') : null, bill.notCounted ? NOT_COUNTED_LABELS[bill.notCounted] : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 text-sm tabular-nums text-text-1">{formatCurrency(bill.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
