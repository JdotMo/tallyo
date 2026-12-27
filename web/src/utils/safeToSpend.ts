import { addDays, addMonths, differenceInCalendarDays, startOfDay } from 'date-fns'
import type { Account, RecurrenceInterval, RecurringCharge, Transaction } from '../types/graphql'
import { accountNetContributionUSD } from './accounts'
import { localDateKeyFromDatetime, parseLocalDate, toDateInputValue } from './dates'

export type AccountRole = 'SPENDING' | 'RESERVE' | 'CARD' | 'SAVINGS'
export type PayFrequency = 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY'

export type SafeToSpendSettings = {
  accountRoles: Record<string, AccountRole>
  /** Income in this category is held back until it has been moved to a reserve account. */
  reserveIncomeCategoryId: string | null
  nextPayday: string
  payFrequency: PayFrequency
  savingsPerPaycheck: number
}

export type UpcomingBill = { id: string; name: string; amount: number; date: string; overdue: boolean }

export type SafeToSpendResult = {
  safe: number
  perDay: number
  daysLeft: number
  payday: string
  balanceDate: string
  balancePredatesPayday: boolean
  spendingBalance: number
  heldForReserve: number
  bills: UpcomingBill[]
  billsTotal: number
  cardsOwed: number
  savingsLeft: number
  reserveBalance: number | null
}

/** How far back transactions are needed to find the latest reserve income and recently paid bills. */
export const LOOKBACK_DAYS = 45

const RESERVE_INCOME_WINDOW_DAYS = 7
const PAID_AMOUNT_TOLERANCE = 0.35
// How early or late a bill may post and still count as the expected one.
const POSTING_SLACK_DAYS: Record<RecurrenceInterval, number> = { WEEKLY: 2, BIWEEKLY: 4, MONTHLY: 7, QUARTERLY: 7, YEARLY: 7 }

function toCentsRounded(amount: number) {
  return Math.round(amount * 100) / 100
}

function sumBy<T>(items: T[], amount: (item: T) => number) {
  return toCentsRounded(items.reduce((sum, item) => sum + amount(item), 0))
}

function addInterval(date: Date, interval: RecurrenceInterval, count: number) {
  switch (interval) {
    case 'WEEKLY': return addDays(date, 7 * count)
    case 'BIWEEKLY': return addDays(date, 14 * count)
    case 'MONTHLY': return addMonths(date, count)
    case 'QUARTERLY': return addMonths(date, 3 * count)
    case 'YEARLY': return addMonths(date, 12 * count)
  }
}

/** The pay period containing `today`. On payday itself the new period has already started. */
export function payPeriod({ nextPayday, payFrequency }: Pick<SafeToSpendSettings, 'nextPayday' | 'payFrequency'>, today: Date) {
  const anchor = parseLocalDate(nextPayday)
  const day = startOfDay(today)
  let count = 0
  while (addInterval(anchor, payFrequency, count) <= day) count += 1
  while (addInterval(anchor, payFrequency, count - 1) > day) count -= 1
  return { start: addInterval(anchor, payFrequency, count - 1), payday: addInterval(anchor, payFrequency, count) }
}

export function accountsWithRole(accounts: Account[], settings: SafeToSpendSettings, role: AccountRole) {
  return accounts.filter((account) => settings.accountRoles[account.id] === role)
}

export function accountsMissingBalance(accounts: Account[], settings: SafeToSpendSettings) {
  return accounts.filter((account) => {
    const role = settings.accountRoles[account.id]
    return (role === 'SPENDING' || role === 'CARD') && accountNetContributionUSD(account) === null
  })
}

// Zelle and ACH names end in a reference that changes every time.
function payeeKey(name: string | null | undefined) {
  return (name ?? '').toLowerCase().split(/\s+/).filter((word) => word && !/\d/.test(word)).join(' ')
}

function transactionDate(transaction: Transaction) {
  return localDateKeyFromDatetime(transaction.datetime)
}

function transfersInto(transactions: Transaction[], accountIds: Set<string>, since: string) {
  return sumBy(
    transactions.filter((transaction) => accountIds.has(transaction.account.id) && transaction.amount < 0 && transaction.category.kind === 'TRANSFER' && transactionDate(transaction) >= since),
    (transaction) => -transaction.amount,
  )
}

function reserveIncomeStillHeld(transactions: Transaction[], settings: SafeToSpendSettings, spendingIds: Set<string>, reserveIds: Set<string>) {
  if (!settings.reserveIncomeCategoryId || reserveIds.size === 0) return 0
  const income = transactions.filter((transaction) => spendingIds.has(transaction.account.id) && transaction.amount < 0 && transaction.category.id === settings.reserveIncomeCategoryId)
  if (income.length === 0) return 0
  const latest = income.map(transactionDate).sort().at(-1)!
  const windowStart = toDateInputValue(addDays(parseLocalDate(latest), -RESERVE_INCOME_WINDOW_DAYS))
  const current = income.filter((transaction) => transactionDate(transaction) >= windowStart)
  const firstReceived = current.map(transactionDate).sort()[0]
  return Math.max(0, toCentsRounded(sumBy(current, (transaction) => -transaction.amount) - transfersInto(transactions, reserveIds, firstReceived)))
}

// Recurring charges refresh weekly, so a bill paid since then only shows up in the ledger.
function latestPayment(charge: RecurringCharge, expected: Date, interval: RecurrenceInterval, transactions: Transaction[]) {
  const earliest = toDateInputValue(addDays(expected, -POSTING_SLACK_DAYS[interval]))
  const payees = new Set([charge.merchantName, ...charge.transactions.flatMap((transaction) => [transaction.merchantName, transaction.originalName])].map(payeeKey).filter(Boolean))
  return transactions
    .filter((transaction) => transactionDate(transaction) >= earliest
      && Math.abs(transaction.amount - charge.estimatedAmount) <= charge.estimatedAmount * PAID_AMOUNT_TOLERANCE
      && [transaction.merchantName, transaction.originalName].some((name) => payees.has(payeeKey(name))))
    .map(transactionDate)
    .sort()
    .at(-1)
}

function billsForCharge(charge: RecurringCharge, transactions: Transaction[], payerIds: Set<string>, today: Date, payday: Date): UpcomingBill[] {
  const { interval, nextExpectedDate } = charge
  if (!charge.isActive || !interval || !nextExpectedDate || charge.estimatedAmount <= 0) return []
  if (charge.category && charge.category.kind !== 'EXPENSE') return []
  const latest = [...charge.transactions].sort((left, right) => right.datetime.localeCompare(left.datetime)).at(0)
  if (latest && !payerIds.has(latest.account.id)) return []

  const expected = parseLocalDate(nextExpectedDate)
  const paid = latestPayment(charge, expected, interval, transactions)
  const first = paid ? addInterval(parseLocalDate(paid), interval, 1) : expected
  const earliest = addDays(today, -POSTING_SLACK_DAYS[interval])

  const bills: UpcomingBill[] = []
  for (let count = 0, date = first; date < payday; count += 1, date = addInterval(first, interval, count)) {
    if (date >= earliest) bills.push({ id: `${charge.id}-${count}`, name: charge.merchantName, amount: charge.estimatedAmount, date: toDateInputValue(date), overdue: date < today })
  }
  return bills
}

/** Null until every spending and card account has a balance. */
export function calculateSafeToSpend({ accounts, charges, now, settings, transactions }: {
  accounts: Account[]
  charges: RecurringCharge[]
  now: Date
  settings: SafeToSpendSettings
  transactions: Transaction[]
}): SafeToSpendResult | null {
  const spending = accountsWithRole(accounts, settings, 'SPENDING')
  const cards = accountsWithRole(accounts, settings, 'CARD')
  const reserve = accountsWithRole(accounts, settings, 'RESERVE')
  const savings = accountsWithRole(accounts, settings, 'SAVINGS')
  if (spending.length === 0 || accountsMissingBalance(accounts, settings).length > 0) return null

  const today = startOfDay(now)
  const { start, payday } = payPeriod(settings, today)
  const balanceDate = [...spending, ...cards].map((account) => account.latestSnapshot!.date).sort()[0]
  // Anything newer than the balance is not in it yet, so counting it would be wrong twice.
  const settled = transactions.filter((transaction) => !transaction.pending && transactionDate(transaction) <= balanceDate)

  const idsOf = (group: Account[]) => new Set(group.map((account) => account.id))
  const spendingIds = idsOf(spending)
  const payerIds = idsOf([...spending, ...cards])
  const payments = settled.filter((transaction) => payerIds.has(transaction.account.id))

  const spendingBalance = sumBy(spending, (account) => accountNetContributionUSD(account) ?? 0)
  const heldForReserve = reserveIncomeStillHeld(settled, settings, spendingIds, idsOf(reserve))
  const bills = charges
    .flatMap((charge) => billsForCharge(charge, payments, payerIds, today, payday))
    .sort((left, right) => left.date.localeCompare(right.date) || right.amount - left.amount)
  const billsTotal = sumBy(bills, (bill) => bill.amount)
  const cardsOwed = sumBy(cards, (account) => Math.max(0, -(accountNetContributionUSD(account) ?? 0)))
  const savingsLeft = Math.max(0, toCentsRounded(settings.savingsPerPaycheck - transfersInto(settled, idsOf(savings), toDateInputValue(start))))
  const safe = toCentsRounded(spendingBalance - heldForReserve - billsTotal - cardsOwed - savingsLeft)
  const daysLeft = differenceInCalendarDays(payday, today)

  return {
    safe,
    perDay: toCentsRounded(Math.max(0, safe) / daysLeft),
    daysLeft,
    payday: toDateInputValue(payday),
    balanceDate,
    balancePredatesPayday: balanceDate < toDateInputValue(start),
    spendingBalance,
    heldForReserve,
    bills,
    billsTotal,
    cardsOwed,
    savingsLeft,
    reserveBalance: reserve.length > 0 && reserve.every((account) => accountNetContributionUSD(account) !== null)
      ? sumBy(reserve, (account) => accountNetContributionUSD(account) ?? 0)
      : null,
  }
}
