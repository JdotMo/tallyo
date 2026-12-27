import { addDays, addMonths, differenceInCalendarDays } from 'date-fns'
import type { RecurrenceInterval, RecurringCharge, Transaction } from '../types/graphql'
import { localDateKeyFromDatetime, parseLocalDate, toDateInputValue } from './dates'

export type BillFrequency = RecurrenceInterval | 'ONCE'

/** A bill the user added, or their version of one that was found. */
export type OwnBill = {
  id: string
  name: string
  amount: number
  /** The first date it is due. Later ones follow from the frequency. */
  dueDate: string
  frequency: BillFrequency
  /** Words that identify its payments. Blank when they never show up in a linked account. */
  paidAs: string
  /** The found bill this replaces. */
  chargeId: string | null
  /** Whether it comes off the safe amount. */
  counted: boolean
}

/** Why a bill does not come off the safe amount. */
export type NotCountedReason = 'FUND' | 'ACCOUNT' | 'TRANSFER' | 'TURNED_OFF'

export type Bill = {
  id: string
  name: string
  amount: number
  frequency: BillFrequency
  /** Unpaid due dates before payday, or just the next one after it. Empty for a one-time bill that is done. */
  due: string[]
  lastPaid: string | null
  notCounted: NotCountedReason | null
  own: OwnBill | null
  charge: RecurringCharge | null
}

/** How far back transactions are needed to find the latest reserve income, recently paid bills and a late monthly bill. */
export const LOOKBACK_DAYS = 62

const PAID_AMOUNT_TOLERANCE = 0.35
// The user named the payee, so a smaller payment is still trusted to be the bill.
const OWN_BILL_MIN_PAID = 0.5
// How early or late a found bill may post and still count as the expected one.
const POSTING_SLACK_DAYS: Record<RecurrenceInterval, number> = { WEEKLY: 2, BIWEEKLY: 4, MONTHLY: 7, QUARTERLY: 7, YEARLY: 7 }
// Bills people pay by hand drift further, but never as far as the next one.
const OWN_BILL_SLACK_DAYS: Record<BillFrequency, number> = { ONCE: 14, WEEKLY: 3, BIWEEKLY: 6, MONTHLY: 14, QUARTERLY: 14, YEARLY: 14 }

export function addInterval(date: Date, interval: RecurrenceInterval, count: number) {
  switch (interval) {
    case 'WEEKLY': return addDays(date, 7 * count)
    case 'BIWEEKLY': return addDays(date, 14 * count)
    case 'MONTHLY': return addMonths(date, count)
    case 'QUARTERLY': return addMonths(date, 3 * count)
    case 'YEARLY': return addMonths(date, 12 * count)
  }
}

export function transactionDate(transaction: Transaction) {
  return localDateKeyFromDatetime(transaction.datetime)
}

/** A payee's name without the references that change every time, as Zelle and ACH names have. */
export function payeeKey(name: string | null | undefined) {
  return (name ?? '').toLowerCase().split(/\s+/).filter((word) => word && !/\d/.test(word)).join(' ')
}

function payeesOfTransaction(transaction: Transaction) {
  return [transaction.merchantName, transaction.originalName].map(payeeKey).filter(Boolean)
}

function payeesOfCharge(charge: RecurringCharge) {
  return new Set([payeeKey(charge.merchantName), ...charge.transactions.flatMap(payeesOfTransaction)].filter(Boolean))
}

/** Every due date from `from` on, ending with the first one after `through`. */
function dueDates(first: Date, frequency: BillFrequency, from: Date, through: Date) {
  if (frequency === 'ONCE') return [first]
  let count = 0
  while (addInterval(first, frequency, count) < from) count += 1
  while (addInterval(first, frequency, count - 1) >= from) count -= 1
  const dates = [addInterval(first, frequency, count)]
  while (dates[dates.length - 1] <= through) {
    count += 1
    dates.push(addInterval(first, frequency, count))
  }
  return dates
}

function beforePaydayOrNext(dates: Date[], payday: Date) {
  const before = dates.filter((date) => date < payday)
  return (before.length > 0 ? before : dates.slice(0, 1)).map(toDateInputValue)
}

function latestTransaction(charge: RecurringCharge) {
  return [...charge.transactions].sort((left, right) => right.datetime.localeCompare(left.datetime)).at(0)
}

function chargeCategory(charge: RecurringCharge) {
  return charge.category ?? latestTransaction(charge)?.category
}

function paidElsewhere(charge: RecurringCharge, payerIds: Set<string>) {
  const latest = latestTransaction(charge)
  return latest !== undefined && !payerIds.has(latest.account.id)
}

function isBill(charge: RecurringCharge) {
  return charge.isActive && Boolean(charge.interval) && Boolean(charge.nextExpectedDate) && charge.estimatedAmount > 0 && charge.category?.kind !== 'INCOME'
}

type Context = {
  fundCategoryId: string | null
  /** Accounts whose bills come off the safe amount. */
  payerIds: Set<string>
  payday: Date
  today: Date
  transactions: Transaction[]
}

function foundBill(charge: RecurringCharge, { fundCategoryId, payday, payerIds, today, transactions }: Context): Bill {
  const interval = charge.interval!
  const expected = parseLocalDate(charge.nextExpectedDate!)
  // Recurring charges refresh weekly, so a bill paid since then only shows up in the ledger.
  const paidSince = toDateInputValue(addDays(expected, -POSTING_SLACK_DAYS[interval]))
  const payees = payeesOfCharge(charge)
  const paid = transactions
    .filter((transaction) => transactionDate(transaction) >= paidSince
      && Math.abs(transaction.amount - charge.estimatedAmount) <= charge.estimatedAmount * PAID_AMOUNT_TOLERANCE
      && payeesOfTransaction(transaction).some((name) => payees.has(name)))
    .map(transactionDate)
    .sort()
    .at(-1)
  const first = paid ? addInterval(parseLocalDate(paid), interval, 1) : expected
  const earliest = addDays(today, -POSTING_SLACK_DAYS[interval])
  const from = first > earliest ? first : earliest

  let notCounted: NotCountedReason | null = null
  if (fundCategoryId && chargeCategory(charge)?.id === fundCategoryId) notCounted = 'FUND'
  else if (charge.category && charge.category.kind !== 'EXPENSE') notCounted = 'TRANSFER'
  else if (paidElsewhere(charge, payerIds)) notCounted = 'ACCOUNT'

  return {
    id: charge.id,
    name: charge.merchantName,
    amount: charge.estimatedAmount,
    frequency: interval,
    due: beforePaydayOrNext(dueDates(first, interval, from, payday), payday),
    lastPaid: paid ?? charge.lastDate,
    notCounted,
    own: null,
    charge,
  }
}

/** The found bills an own bill stands in for, so neither is counted twice. */
function replacedCharges(bill: OwnBill, charges: RecurringCharge[]) {
  const linked = charges.filter((charge) => charge.id === bill.chargeId)
  if (linked.length > 0) return linked
  const words = payeeKey(bill.paidAs)
  if (!words) return []
  return charges.filter((charge) => {
    if (!isBill(charge)) return false
    const names = [...payeesOfCharge(charge)]
    const similarAmount = Math.abs(charge.estimatedAmount - bill.amount) <= bill.amount * PAID_AMOUNT_TOLERANCE
    return names.includes(words) || (similarAmount && names.some((name) => name.includes(words)))
  })
}

function paymentMatcher(bill: OwnBill, replaced: RecurringCharge[]) {
  const payees = new Set(replaced.flatMap((charge) => [...payeesOfCharge(charge)]))
  const linked = replaced.some((charge) => charge.id === bill.chargeId)
  const words = linked ? '' : payeeKey(bill.paidAs)
  if (!words && payees.size === 0) return null
  return (transaction: Transaction) => transaction.amount >= bill.amount * OWN_BILL_MIN_PAID
    && payeesOfTransaction(transaction).some((name) => payees.has(name) || (words !== '' && name.includes(words)))
}

type OwnEntry = { bill: OwnBill; matches: ReturnType<typeof paymentMatcher>; replaced: RecurringCharge[] }

function ownBills(entries: OwnEntry[], { fundCategoryId, payday, payerIds, today, transactions }: Context): Bill[] {
  const from = addDays(today, -LOOKBACK_DAYS)
  const occurrences = entries.flatMap((entry) => {
    const slack = OWN_BILL_SLACK_DAYS[entry.bill.frequency]
    const horizon = addDays(payday > today ? payday : today, slack)
    return dueDates(parseLocalDate(entry.bill.dueDate), entry.bill.frequency, from, horizon).map((date) => ({ date, entry, slack }))
  })

  // Two bills can go to the same person, so each payment settles only one: whichever was due closest to it.
  const candidates = occurrences
    .flatMap((occurrence) => transactions.filter((transaction) => occurrence.entry.matches?.(transaction)).map((payment) => ({
      occurrence,
      payment,
      days: Math.abs(differenceInCalendarDays(parseLocalDate(transactionDate(payment)), occurrence.date)),
      difference: Math.abs(payment.amount - occurrence.entry.bill.amount),
    })))
    .filter(({ days, occurrence }) => days <= occurrence.slack)
    .sort((left, right) => left.days - right.days || left.difference - right.difference)
  const settledBy = new Map<(typeof occurrences)[number], string>()
  const used = new Set<string>()
  for (const { occurrence, payment } of candidates) {
    if (settledBy.has(occurrence) || used.has(payment.id)) continue
    settledBy.set(occurrence, transactionDate(payment))
    used.add(payment.id)
  }

  return entries.map((entry) => {
    const { bill, matches, replaced } = entry
    const mine = occurrences.filter((occurrence) => occurrence.entry === entry)
    // Without a way to see the payment, a bill is taken as paid once its date passes.
    const earliest = matches ? addDays(today, -OWN_BILL_SLACK_DAYS[bill.frequency]) : today
    const start = parseLocalDate(bill.dueDate)
    const unpaid = mine.filter((occurrence) => !settledBy.has(occurrence) && occurrence.date >= start && occurrence.date >= earliest).map(({ date }) => date)
    const paid = [...mine.flatMap((occurrence) => settledBy.get(occurrence) ?? []), ...replaced.map((charge) => charge.lastDate)].sort().at(-1)
    const inFund = fundCategoryId !== null && replaced.some((charge) => chargeCategory(charge)?.id === fundCategoryId)
    const turnedOff = replaced.some((charge) => paidElsewhere(charge, payerIds)) ? 'ACCOUNT' : 'TURNED_OFF'
    return {
      id: bill.id,
      name: bill.name,
      amount: bill.amount,
      frequency: bill.frequency,
      due: beforePaydayOrNext(unpaid, payday),
      lastPaid: paid ?? null,
      notCounted: inFund ? 'FUND' : bill.counted ? null : turnedOff,
      own: bill,
      charge: replaced[0] ?? null,
    }
  })
}

/** Every bill, soonest first: the ones found in the ledger, and the ones the user added or changed. */
export function listBills({ charges, own, ...context }: Context & { charges: RecurringCharge[]; own: OwnBill[] }): Bill[] {
  const entries = own.map((bill): OwnEntry => {
    const replaced = replacedCharges(bill, charges)
    return { bill, matches: paymentMatcher(bill, replaced), replaced }
  })
  const replacedIds = new Set(entries.flatMap(({ replaced }) => replaced.map((charge) => charge.id)))
  const found = charges.filter((charge) => isBill(charge) && !replacedIds.has(charge.id)).map((charge) => foundBill(charge, context))
  return [...found, ...ownBills(entries, context)].sort((left, right) => (left.due[0] ?? '9').localeCompare(right.due[0] ?? '9') || right.amount - left.amount)
}
