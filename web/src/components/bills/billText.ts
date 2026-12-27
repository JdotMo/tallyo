import type { BillFrequency, NotCountedReason } from '../../utils/bills'

export const BILL_FREQUENCIES: Array<{ label: string; value: BillFrequency }> = [
  { label: 'Every week', value: 'WEEKLY' },
  { label: 'Every 2 weeks', value: 'BIWEEKLY' },
  { label: 'Every month', value: 'MONTHLY' },
  { label: 'Every 3 months', value: 'QUARTERLY' },
  { label: 'Every year', value: 'YEARLY' },
  { label: 'Just once', value: 'ONCE' },
]

export function frequencyLabel(frequency: BillFrequency) {
  return BILL_FREQUENCIES.find(({ value }) => value === frequency)!.label
}

export const NOT_COUNTED_LABELS: Record<NotCountedReason, string> = {
  FUND: 'Paid with money you put away in savings',
  ACCOUNT: 'Not paid from an everyday account',
  TRANSFER: 'Looks like a transfer or card payment',
  TURNED_OFF: 'You chose not to count this',
}
