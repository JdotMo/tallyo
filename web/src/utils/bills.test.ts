import type { Category, RecurringCharge, Transaction } from '../types/graphql'
import { listBills, type OwnBill } from './bills'
import { parseSafeToSpendSettings } from './safeToSpendSettings'

const today = new Date(2026, 5, 10)
const payday = new Date(2026, 5, 19)

const category = (id: string, kind: Category['kind']) => ({ id, kind, name: id }) as Category
const housing = category('housing', 'EXPENSE')

let nextId = 0
const payment = (date: string, amount: number, merchantName: string, accountId = 'checking') => ({
  id: `payment-${nextId += 1}`, account: { id: accountId }, amount, merchantName, originalName: null, category: housing, datetime: `${date}T12:00:00`, pending: false,
}) as Transaction

const charge = (merchantName: string, estimatedAmount: number, nextExpectedDate: string, extra: Partial<RecurringCharge> = {}) => ({
  id: merchantName, merchantName, estimatedAmount, nextExpectedDate, interval: 'MONTHLY', isActive: true, category: housing, lastDate: '2026-05-12', transactions: [payment('2026-05-12', estimatedAmount, merchantName)], ...extra,
}) as RecurringCharge

const own = (extra: Partial<OwnBill> = {}): OwnBill => ({
  id: 'own', name: 'Car loan', amount: 480, dueDate: '2026-06-15', frequency: 'MONTHLY', paidAs: 'alex', chargeId: null, counted: true, ...extra,
})

function list({ charges = [], bills = [], transactions = [], fundCategoryId = null }: { charges?: RecurringCharge[]; bills?: OwnBill[]; transactions?: Transaction[]; fundCategoryId?: string | null }) {
  return listBills({ charges, fundCategoryId, own: bills, payday, payerIds: new Set(['checking']), today, transactions })
}

describe('listBills', () => {
  it('lists every found bill soonest first, with why some are not counted', () => {
    const bills = list({
      fundCategoryId: 'mortgage',
      charges: [
        charge('Phone', 60, '2026-06-25'),
        charge('Power', 80, '2026-06-12'),
        charge('Home Lender', 2_000, '2026-06-17', { category: category('mortgage', 'EXPENSE') }),
        charge('Card payment', 300, '2026-06-18', { category: category('transfer', 'TRANSFER') }),
        charge('Rental loan', 900, '2026-06-20', { transactions: [payment('2026-05-20', 900, 'Rental loan', 'rental')] }),
        charge('Paycheck', -3_000, '2026-06-19'),
      ],
    })
    expect(bills.map(({ due, name, notCounted }) => [name, due, notCounted])).toEqual([
      ['Power', ['2026-06-12'], null],
      ['Home Lender', ['2026-06-17'], 'FUND'],
      ['Card payment', ['2026-06-18'], 'TRANSFER'],
      ['Rental loan', ['2026-06-20'], 'ACCOUNT'],
      ['Phone', ['2026-06-25'], null],
    ])
  })

  it('moves a paid bill on to its next due date', () => {
    expect(list({ charges: [charge('Power', 80, '2026-06-09')], transactions: [payment('2026-06-08', 85, 'Power')] })[0]).toMatchObject({ due: ['2026-07-08'], lastPaid: '2026-06-08' })
  })

  describe('own bills', () => {
    const due = (bill: Partial<OwnBill>, transactions: Transaction[] = []) => list({ bills: [own(bill)], transactions })[0].due

    it('repeats from the first due date, and not before it', () => {
      expect(due({ dueDate: '2026-02-15' })).toEqual(['2026-06-15'])
      expect(due({ dueDate: '2026-07-01' })).toEqual(['2026-07-01'])
      expect(due({ dueDate: '2026-06-04', frequency: 'WEEKLY' })).toEqual(['2026-06-11', '2026-06-18'])
      expect(due({ dueDate: '2026-01-31' }, [payment('2026-05-29', 480, 'Alex')])).toEqual(['2026-06-30'])
    })

    it('is settled by a payment near the due date, ignoring changing references', () => {
      expect(due({}, [payment('2026-06-09', 477, 'Zelle payment to Alex 123ABC')])).toEqual(['2026-07-15'])
      expect(due({}, [payment('2026-06-09', 40, 'Zelle payment to Alex 123ABC')])).toEqual(['2026-06-15'])
      expect(due({}, [payment('2026-06-09', 480, 'Zelle payment to Sam 123ABC')])).toEqual(['2026-06-15'])
      expect(due({}, [payment('2026-05-16', 480, 'Zelle payment to Alex 123ABC')])).toEqual(['2026-06-15'])
    })

    it('stays on the list for two weeks when it is late', () => {
      expect(due({ dueDate: '2026-05-28' })).toEqual(['2026-05-28'])
      expect(due({ dueDate: '2026-05-25' })).toEqual(['2026-06-25'])
    })

    it('lets each payment settle only one of two bills to the same person', () => {
      const bills = [own(), own({ id: 'second', name: 'Student loan', amount: 495, dueDate: '2026-06-18' })]
      const dues = (transactions: Transaction[]) => list({ bills, transactions }).map((bill) => `${bill.name} ${bill.due[0]}`)
      expect(dues([payment('2026-06-08', 490, 'Alex')])).toEqual(['Student loan 2026-06-18', 'Car loan 2026-07-15'])
      expect(dues([payment('2026-06-08', 490, 'Alex'), payment('2026-06-09', 480, 'Alex')])).toEqual(['Car loan 2026-07-15', 'Student loan 2026-07-18'])
    })

    it('counts as paid once its date passes when its payments cannot be seen', () => {
      expect(due({ paidAs: '', dueDate: '2026-06-10' })).toEqual(['2026-06-10'])
      expect(due({ paidAs: '', dueDate: '2026-06-09' })).toEqual(['2026-07-09'])
    })

    it('is done after one payment when it happens once', () => {
      expect(due({ frequency: 'ONCE' })).toEqual(['2026-06-15'])
      expect(list({ bills: [own({ frequency: 'ONCE' })], transactions: [payment('2026-06-09', 480, 'Alex')] })[0]).toMatchObject({ due: [], lastPaid: '2026-06-09' })
    })

    it('replaces the found bill it was made from, and follows its payments', () => {
      const power = charge('Power Co 123', 80, '2026-06-09')
      const edited = own({ name: 'Electric', amount: 150, dueDate: '2026-06-12', chargeId: power.id })
      expect(list({ charges: [power], bills: [edited] })).toMatchObject([{ name: 'Electric', due: ['2026-06-12'], lastPaid: '2026-05-12', charge: { id: power.id } }])
      expect(list({ charges: [power], bills: [edited], transactions: [payment('2026-06-10', 140, 'POWER CO 456')] })[0].due).toEqual(['2026-07-12'])
    })

    it('replaces a found bill with the same payee, but not a different one', () => {
      const names = (paidAs: string, amount: number) => list({ charges: [charge('Stream', 15, '2026-06-12'), charge('Stream Video', 10, '2026-06-13')], bills: [own({ paidAs, amount })] }).map((bill) => bill.name)
      expect(names('stream', 40)).toEqual(['Stream Video', 'Car loan'])
      expect(names('video', 10)).toEqual(['Stream', 'Car loan'])
      expect(names('video', 40)).toEqual(['Stream', 'Stream Video', 'Car loan'])
    })

    it('says why it is not counted', () => {
      const reason = (bill: Partial<OwnBill>, charges: RecurringCharge[] = [], fundCategoryId: string | null = null) => list({ bills: [own(bill)], charges, fundCategoryId })[0].notCounted
      const rental = charge('Rental loan', 900, '2026-06-20', { transactions: [payment('2026-05-20', 900, 'Rental loan', 'rental')] })
      expect(reason({})).toBeNull()
      expect(reason({ counted: false })).toBe('TURNED_OFF')
      expect(reason({ counted: false, chargeId: rental.id }, [rental])).toBe('ACCOUNT')
      expect(reason({ counted: true, chargeId: rental.id }, [rental])).toBeNull()
      expect(reason({ chargeId: 'Power' }, [charge('Power', 80, '2026-06-12')], 'housing')).toBe('FUND')
    })
  })
})

describe('saved bills', () => {
  const parse = (ownBills: unknown) => parseSafeToSpendSettings(JSON.stringify({ accountRoles: {}, nextPayday: '2026-06-19', payFrequency: 'WEEKLY', ownBills }))?.ownBills

  it('round trips, and drops only what it cannot read', () => {
    expect(parse([own(), { ...own(), amount: -5 }, { ...own(), dueDate: 'soon' }, { ...own(), frequency: 'DAILY' }, 'x'])).toEqual([own()])
    expect(parse(undefined)).toEqual([])
    expect(parse([{ id: 'a', name: 'Water', amount: 40, dueDate: '2026-06-20', frequency: 'MONTHLY' }])).toEqual([{ id: 'a', name: 'Water', amount: 40, dueDate: '2026-06-20', frequency: 'MONTHLY', paidAs: '', chargeId: null, counted: true }])
  })
})
