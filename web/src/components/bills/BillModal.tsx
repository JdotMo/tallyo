import { useState, type FormEvent } from 'react'
import { payeeKey, type Bill, type BillFrequency, type OwnBill } from '../../utils/bills'
import { parseDollars } from '../../utils/currency'
import { formatDisplayDate } from '../../utils/dates'
import { isDateValid } from '../../utils/safeToSpendSettings'
import { Button } from '../common/Button'
import { CheckboxField, FormError, SelectField, TextField } from '../common/FormControls'
import { Modal, ModalActions } from '../common/Modal'
import { ModalHeader } from '../common/ModalHeader'
import { BILL_FREQUENCIES } from './billText'

const MIN_WORDS_LENGTH = 3

export function BillModal({ bill, onClose, onRemove, onSave, saving }: {
  /** Null to add a new one. */
  bill: Bill | null
  onClose: () => void
  /** Both resolve to an error message, or null once saved. */
  onRemove: (id: string) => Promise<string | null>
  onSave: (bill: OwnBill) => Promise<string | null>
  saving: boolean
}) {
  const own = bill?.own ?? null
  const chargeId = own ? own.chargeId : bill?.charge?.id ?? null
  const [name, setName] = useState(bill?.name ?? '')
  const [amount, setAmount] = useState(bill ? String(bill.amount) : '')
  const [dueDate, setDueDate] = useState(bill?.due[0] ?? own?.dueDate ?? '')
  const [frequency, setFrequency] = useState<BillFrequency>(bill?.frequency ?? 'MONTHLY')
  const [paidAs, setPaidAs] = useState(own?.paidAs ?? '')
  const [counted, setCounted] = useState(own ? own.counted : bill === null || bill.notCounted === null || bill.notCounted === 'FUND')
  const [error, setError] = useState<string | null>(null)
  const inFund = bill?.notCounted === 'FUND'

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const dollars = parseDollars(amount)
    const words = paidAs.trim()
    if (!name.trim()) return setError('Enter a name for the bill.')
    if (!dollars) return setError('Enter the amount in dollars.')
    if (!isDateValid(dueDate)) return setError('Enter the due date.')
    if (words && payeeKey(words).length < MIN_WORDS_LENGTH) return setError('Use at least 3 letters from the bank transaction, without the numbers.')
    setError(await onSave({
      id: own?.id ?? crypto.randomUUID(),
      name: name.trim(),
      amount: dollars,
      // An untouched date keeps the original, which a month-end bill needs to stay at the end of the month.
      dueDate: own && dueDate === bill?.due[0] && frequency === own.frequency ? own.dueDate : dueDate,
      frequency,
      // Kept in case the found bill goes away.
      paidAs: chargeId ? own?.paidAs || payeeKey(bill?.charge?.merchantName) : words,
      chargeId,
      counted,
    }))
  }

  const subtitle = bill?.lastPaid ? `Last paid ${formatDisplayDate(bill.lastPaid)}.` : 'Shared by all your devices.'
  return (
    <Modal label={bill ? 'Edit bill' : 'Add a bill'} onClose={onClose} scrollable>
      <form className="space-y-4" noValidate onSubmit={handleSubmit}>
        <ModalHeader onClose={onClose} subtitle={subtitle} title={bill ? 'Edit bill' : 'Add a bill'} />
        <TextField label="Name" onChange={setName} value={name} />
        <div className="grid grid-cols-2 gap-3">
          <TextField inputMode="decimal" label="Amount ($)" onChange={setAmount} placeholder="0" value={amount} />
          <TextField label="Next due" onChange={setDueDate} type="date" value={dueDate} />
        </div>
        <SelectField label="How often" onChange={setFrequency} options={BILL_FREQUENCIES} value={frequency} />
        {chargeId ? null : (
          <div className="space-y-1.5">
            <TextField label="Words in the bank transaction" onChange={setPaidAs} placeholder="Such as the name of who you pay" value={paidAs} />
            <p className="text-xs text-text-muted">This is how Tallyo sees that it’s been paid. If you leave it blank, the bill counts as paid once its date passes.</p>
          </div>
        )}
        {inFund
          ? <p className="text-xs text-text-muted">You put money away in savings for this one, so Safe to Spend only counts what savings can’t cover.</p>
          : <CheckboxField checked={counted} label="Count in Safe to Spend" onChange={setCounted} />}
        {error ? <FormError role="alert">{error}</FormError> : null}
        <div className="flex items-center justify-between gap-3">
          {own ? <Button disabled={saving} onClick={async () => setError(await onRemove(own.id))} variant="danger">{bill?.charge ? 'Undo my changes' : 'Remove'}</Button> : null}
          <ModalActions busy={saving} className="ml-auto" disabled={saving} onCancel={onClose} />
        </div>
      </form>
    </Modal>
  )
}
