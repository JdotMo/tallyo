import type { Account, Category, RecurringCharge, Transaction } from '../types/graphql'
import { calculateSafeToSpend, payPeriod, type SafeToSpendSettings } from './safeToSpend'

const now = new Date(2026, 5, 10, 9)

const category = (id: string, kind: Category['kind']) => ({ id, kind, name: id }) as Category
const housing = category('housing', 'EXPENSE')
const transfer = category('transfer', 'TRANSFER')
const rent = category('rent', 'INCOME')

const account = (id: string, net: number | null, date = '2026-06-10') => ({
  id, name: id, latestSnapshot: net === null ? null : { date, balanceUSD: Math.abs(net), netContributionUSD: net },
}) as Account

const transaction = (accountId: string, date: string, amount: number, merchantName: string, of = housing, extra: Partial<Transaction> = {}) => ({
  id: `${accountId}-${date}-${merchantName}`, account: { id: accountId }, amount, merchantName, originalName: null, category: of, datetime: `${date}T12:00:00`, pending: false, ...extra,
}) as Transaction

const charge = (merchantName: string, estimatedAmount: number, nextExpectedDate: string | null, extra: Partial<RecurringCharge> = {}) => ({
  id: merchantName, merchantName, estimatedAmount, nextExpectedDate, interval: 'MONTHLY', isActive: true, category: housing, lastDate: '2026-05-01', transactions: [transaction('checking', '2026-05-01', estimatedAmount, merchantName)], ...extra,
}) as RecurringCharge

const settings: SafeToSpendSettings = {
  accountRoles: { checking: 'SPENDING', rental: 'RESERVE', visa: 'CARD', savings: 'SAVINGS' },
  reserveIncomeCategoryId: 'rent',
  nextPayday: '2026-06-19',
  payFrequency: 'BIWEEKLY',
  savingsPerPaycheck: 100,
  billFund: null,
  ownBills: [],
}

const accounts = [account('checking', 3_000), account('rental', 900), account('visa', -400), account('savings', 50)]

function calculate(overrides: Partial<Parameters<typeof calculateSafeToSpend>[0]> = {}) {
  return calculateSafeToSpend({ accounts, charges: [], now, settings, transactions: [], ...overrides })
}

describe('payPeriod', () => {
  const period = (nextPayday: string, payFrequency: SafeToSpendSettings['payFrequency'], today = now) => {
    const { payday, start } = payPeriod({ nextPayday, payFrequency }, today)
    return [start, payday].map((date) => date.toDateString())
  }

  it('rolls an old payday forward and a far-off one back', () => {
    expect(period('2026-05-08', 'BIWEEKLY')).toEqual(['Fri Jun 05 2026', 'Fri Jun 19 2026'])
    expect(period('2026-07-03', 'BIWEEKLY')).toEqual(['Fri Jun 05 2026', 'Fri Jun 19 2026'])
  })

  it('starts the next period on payday', () => {
    expect(period('2026-06-10', 'WEEKLY')).toEqual(['Wed Jun 10 2026', 'Wed Jun 17 2026'])
  })

  it('keeps a month-end payday at the end of the month', () => {
    expect(period('2026-01-31', 'MONTHLY', new Date(2026, 2, 5))).toEqual(['Sat Feb 28 2026', 'Tue Mar 31 2026'])
  })
})

describe('calculateSafeToSpend', () => {
  it('uses the edited amount and date of the bill saved up for', () => {
    const mortgage = category('mortgage', 'EXPENSE')
    const paid = transaction('checking', '2026-05-25', 2_000, 'Home Lender', mortgage)
    const lender = charge('Home Lender', 2_000, '2026-06-25', { category: mortgage, transactions: [paid] })
    const edited = { id: 'own', name: 'Home loan', amount: 2_100, dueDate: '2026-06-15', frequency: 'MONTHLY' as const, paidAs: 'home lender', chargeId: 'Home Lender', counted: true }
    const result = (ownBills: SafeToSpendSettings['ownBills']) => calculate({
      accounts: [account('checking', 3_000), account('savings', 5_000)], charges: [lender], transactions: [paid], settings: { ...settings, billFund: { categoryId: 'mortgage', perPaycheck: 900 }, ownBills },
    })
    expect(result([])).toMatchObject({ billsTotal: 0, billFund: { billAmount: 2_000, dueDate: '2026-06-25', needed: 900 } })
    expect(result([edited])).toMatchObject({ billsTotal: 0, billFund: { billAmount: 2_100, dueDate: '2026-06-15', needed: 2_100 } })
  })

  it('takes added bills off, but not ones turned off', () => {
    const bill = { id: 'own', name: 'Loan', amount: 480, dueDate: '2026-06-15', frequency: 'MONTHLY' as const, paidAs: 'alex', chargeId: null, counted: true }
    expect(calculate({ settings: { ...settings, ownBills: [bill] } })).toMatchObject({ safe: 2_020, billsTotal: 480, bills: [{ name: 'Loan', date: '2026-06-15', overdue: false }] })
    expect(calculate({ settings: { ...settings, ownBills: [{ ...bill, counted: false }] } })).toMatchObject({ safe: 2_500, bills: [] })
  })

  it('takes cards and savings off the spending balance and leaves the reserve out', () => {
    expect(calculate()).toMatchObject({ safe: 2_500, spendingBalance: 3_000, cardsOwed: 400, savingsLeft: 100, reserveBalance: 900, daysLeft: 9, perDay: 277.78, payday: '2026-06-19' })
  })

  it('ignores a card with a credit balance', () => {
    expect(calculate({ accounts: [account('checking', 3_000), account('visa', 25)] })).toMatchObject({ cardsOwed: 0, safe: 2_900 })
  })

  it('goes negative without a negative daily amount', () => {
    expect(calculate({ accounts: [account('checking', 200), account('visa', -400)] })).toMatchObject({ safe: -300, perDay: 0 })
  })

  it('has no answer until every spending and card balance has arrived', () => {
    expect(calculate({ accounts: [account('checking', 3_000), account('visa', null)] })).toBeNull()
    expect(calculate({ accounts: [account('visa', -400)] })).toBeNull()
    expect(calculate({ accounts: [account('checking', 3_000), account('rental', null)] })).toMatchObject({ reserveBalance: null })
  })

  it('flags a balance from before the last payday', () => {
    expect(calculate()?.balancePredatesPayday).toBe(false)
    expect(calculate({ accounts: [account('checking', 3_000, '2026-06-04')] })).toMatchObject({ balancePredatesPayday: true, balanceDate: '2026-06-04' })
  })

  describe('bills', () => {
    const bills = (charges: RecurringCharge[], transactions: Transaction[] = []) => calculate({ charges, transactions })?.bills.map((bill) => `${bill.name} ${bill.date}`)

    it('counts bills up to the day before payday', () => {
      expect(bills([charge('Power', 80, '2026-06-18'), charge('Water', 40, '2026-06-19'), charge('Phone', 60, '2026-06-10')])).toEqual(['Phone 2026-06-10', 'Power 2026-06-18'])
    })

    it('counts every weekly occurrence', () => {
      expect(bills([charge('Cleaner', 50, '2026-06-11', { interval: 'WEEKLY' })])).toEqual(['Cleaner 2026-06-11', 'Cleaner 2026-06-18'])
    })

    it('keeps a slightly late bill and skips one that never came', () => {
      expect(calculate({ charges: [charge('Power', 80, '2026-06-06')] })?.bills).toEqual([expect.objectContaining({ date: '2026-06-06', overdue: true })])
      expect(bills([charge('Old gym', 80, '2026-05-20')])).toEqual([])
    })

    it('skips transfers, income, inactive and undated charges, and bills paid from the reserve', () => {
      expect(bills([
        charge('Card payment', 400, '2026-06-12', { category: transfer }),
        charge('Paycheck', 2_000, '2026-06-12', { category: rent }),
        charge('Refund', -20, '2026-06-12'),
        charge('Cancelled', 20, '2026-06-12', { isActive: false }),
        charge('Irregular', 20, null, { interval: null }),
        charge('Rental mortgage', 800, '2026-06-12', { transactions: [transaction('rental', '2026-05-12', 800, 'Rental mortgage')] }),
      ])).toEqual([])
    })

    it('drops a bill already paid since the last recurring refresh', () => {
      const power = charge('Power', 80, '2026-06-09')
      expect(bills([power], [transaction('checking', '2026-06-08', 95, 'Power')])).toEqual([])
      expect(bills([power], [transaction('checking', '2026-06-08', 400, 'Power')])).toEqual(['Power 2026-06-09'])
      expect(bills([power], [transaction('checking', '2026-05-20', 80, 'Power')])).toEqual(['Power 2026-06-09'])
    })

    it('matches payees whose names end in a changing reference', () => {
      const loan = charge('Zelle payment to Alex 111AAA', 80, '2026-06-09')
      expect(bills([loan], [transaction('checking', '2026-06-09', 80, 'ZELLE PAYMENT TO ALEX 222BBB')])).toEqual([])
    })

    it('still counts a bill paid after the balance was taken', () => {
      const charges = [charge('Power', 80, '2026-06-09')]
      const transactions = [transaction('checking', '2026-06-09', 80, 'Power')]
      expect(calculate({ accounts: [account('checking', 3_000, '2026-06-08')], charges, transactions })?.billsTotal).toBe(80)
    })
  })

  describe('reserve income', () => {
    const received = transaction('checking', '2026-06-03', -2_500, 'Tenant', rent)
    const moved = (amount: number, date = '2026-06-05') => transaction('rental', date, -amount, 'Transfer in', transfer)
    const held = (transactions: Transaction[], overrides: Partial<SafeToSpendSettings> = {}) => calculate({ transactions, settings: { ...settings, ...overrides } })?.heldForReserve

    it('holds what has not been moved yet', () => {
      expect(held([received])).toBe(2_500)
      expect(held([received, moved(2_000)])).toBe(500)
      expect(held([received, moved(2_600)])).toBe(0)
    })

    it('ignores transfers from before the income arrived', () => {
      expect(held([received, moved(2_500, '2026-06-01')])).toBe(2_500)
    })

    it('uses only the latest payment, counting ones split over a few days', () => {
      expect(held([transaction('checking', '2026-05-03', -2_500, 'Tenant', rent), received])).toBe(2_500)
      expect(held([transaction('checking', '2026-06-01', -1_000, 'Tenant', rent), received])).toBe(3_500)
    })

    it('holds nothing when the setting is off, or the income landed in the reserve', () => {
      expect(held([received], { reserveIncomeCategoryId: null })).toBe(0)
      expect(held([received], { accountRoles: { checking: 'SPENDING' } })).toBe(0)
      expect(held([transaction('rental', '2026-06-03', -2_500, 'Tenant', rent)])).toBe(0)
    })

    it('waits for the balance to include the income', () => {
      expect(calculate({ accounts: [account('checking', 3_000, '2026-06-02'), account('rental', 900)], transactions: [received] })?.heldForReserve).toBe(0)
    })
  })

  it('counts savings already moved this pay period', () => {
    const saved = (amount: number, date: string) => transaction('savings', date, -amount, 'Transfer in', transfer)
    expect(calculate({ transactions: [saved(60, '2026-06-05')] })?.savingsLeft).toBe(40)
    expect(calculate({ transactions: [saved(150, '2026-06-06')] })?.savingsLeft).toBe(0)
    expect(calculate({ transactions: [saved(60, '2026-06-04')] })?.savingsLeft).toBe(100)
  })

  it('stops counting savings that were taken back out', () => {
    const moved = (amount: number, date: string) => transaction('savings', date, -amount, 'Transfer', transfer)
    expect(calculate({ transactions: [moved(150, '2026-06-05'), moved(-80, '2026-06-08')] })?.savingsLeft).toBe(30)
    expect(calculate({ transactions: [moved(50, '2026-06-05'), moved(-500, '2026-06-08')] })?.savingsLeft).toBe(100)
  })

  describe('a bill saved up for in savings', () => {
    // Paychecks land on May 8, May 22, Jun 5 and Jun 19.
    const withFund: SafeToSpendSettings = { ...settings, billFund: { categoryId: 'mortgage', perPaycheck: 900 } }
    const mortgage = category('mortgage', 'EXPENSE')
    const paid = (date: string, amount = 2_000) => transaction('checking', date, amount, 'Home Lender', mortgage)
    const moved = (amount: number, date: string) => transaction('savings', date, -amount, 'Transfer', transfer)
    const withSavings = (balance: number | null) => [account('checking', 3_000), account('visa', -400), account('savings', balance)]
    const fund = (transactions: Transaction[], savings: number | null = 5_000, extra: Partial<Parameters<typeof calculateSafeToSpend>[0]> = {}) =>
      calculate({ settings: withFund, accounts: withSavings(savings), transactions, ...extra })

    it('expects one share for every paycheck since the bill was paid', () => {
      expect(fund([paid('2026-06-08')])?.billFund).toMatchObject({ needed: 0 })
      expect(fund([paid('2026-06-01')])?.billFund).toMatchObject({ needed: 900 })
      expect(fund([paid('2026-05-22')])?.billFund).toMatchObject({ name: 'mortgage', billAmount: 2_000, needed: 1_800, inSavings: 1_800, shortfall: 0, dueDate: '2026-06-22' })
    })

    it('counts a paycheck that lands the day the bill is paid', () => {
      expect(fund([paid('2026-06-05')])?.billFund).toMatchObject({ needed: 900 })
    })

    it('never puts away more than the bill', () => {
      expect(fund([paid('2026-05-22', 1_500)])?.billFund).toMatchObject({ needed: 1_500 })
    })

    it('needs the whole bill once it is due before payday', () => {
      expect(fund([paid('2026-05-18')])?.billFund).toMatchObject({ dueDate: '2026-06-18', needed: 2_000 })
      expect(fund([paid('2026-05-05')])?.billFund).toMatchObject({ dueDate: '2026-06-05', needed: 2_000 })
    })

    it('takes only what savings cannot cover off the safe amount', () => {
      expect(fund([paid('2026-06-01')], 900)).toMatchObject({ safe: 2_500, billFund: { inSavings: 900, shortfall: 0 } })
      expect(fund([paid('2026-06-01')], 250)).toMatchObject({ safe: 1_850, billFund: { inSavings: 250, shortfall: 650 } })
      expect(fund([paid('2026-06-01')], -20)?.billFund).toMatchObject({ inSavings: 0, shortfall: 900 })
    })

    it('does not also list it as an upcoming bill', () => {
      const charges = [charge('Home Lender', 2_000, '2026-06-18', { category: mortgage }), charge('Power', 80, '2026-06-18')]
      expect(fund([paid('2026-05-18')], 5_000, { charges })?.bills.map((bill) => bill.name)).toEqual(['Power'])
      expect(calculate({ charges })?.bills).toHaveLength(2)
      expect(fund([], 5_000, { charges })).toMatchObject({ billFund: null, billsTotal: 2_080 })
    })

    it('does not count the bill share as saved', () => {
      expect(fund([paid('2026-06-01'), moved(900, '2026-06-06')])?.savingsLeft).toBe(100)
      expect(fund([paid('2026-06-01'), moved(900, '2026-06-06'), moved(60, '2026-06-08')])?.savingsLeft).toBe(40)
      expect(fund([paid('2026-06-05'), moved(900, '2026-06-06'), moved(250, '2026-06-05'), moved(-400, '2026-06-09')])?.savingsLeft).toBe(100)
    })

    it('does not treat taking the bill money out as spending savings', () => {
      const saved = moved(100, '2026-06-06')
      // Out for a bill that is about to be paid: 1,100 of the 1,200 moved in was still needed for it.
      expect(fund([paid('2026-05-10'), moved(1_200, '2026-06-06'), moved(-2_000, '2026-06-08')])?.savingsLeft).toBe(0)
      // Out for a bill already paid this period.
      expect(fund([paid('2026-06-08'), saved, moved(-2_000, '2026-06-07')])?.savingsLeft).toBe(0)
      // Out after the bill was paid, so it was for something else.
      expect(fund([paid('2026-06-08'), saved, moved(-2_000, '2026-06-09')])?.savingsLeft).toBe(100)
    })

    it('waits for the savings balance, and needs one only for the fund', () => {
      expect(fund([paid('2026-06-01')], null)).toBeNull()
      expect(calculate({ accounts: withSavings(null) })).toMatchObject({ savingsBalance: null })
    })
  })
})
