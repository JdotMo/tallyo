import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SAFE_TO_SPEND_STORAGE_KEY } from '../hooks/useSafeToSpendSettings'
import { buildDemoData } from '../mocks/demo/data'
import { captureQuery, mockGraphqlError, mockQuery } from '../test/msw'
import { renderWithProviders } from '../test/renderWithProviders'
import type { Account, RecurringCharge } from '../types/graphql'
import type { SafeToSpendSettings } from '../utils/safeToSpend'
import { SafeToSpendPage } from './SafeToSpendPage'

const now = new Date(2026, 5, 10, 12)
const demo = buildDemoData(now)
const balances: Record<string, number> = { 'demo-checking': 5_000, 'demo-savings': 900, 'demo-rental': 700, 'demo-visa': -600, 'demo-amex': -150 }
const accounts = demo.accounts
  .filter((account) => account.id in balances)
  .map((account): Account => ({ ...account, latestSnapshot: { ...account.latestSnapshot!, date: '2026-06-10', balanceUSD: Math.abs(balances[account.id]), netContributionUSD: balances[account.id], holdings: [] } }))

const settings: SafeToSpendSettings = {
  accountRoles: { 'demo-checking': 'SPENDING', 'demo-rental': 'RESERVE', 'demo-visa': 'CARD', 'demo-amex': 'CARD' },
  reserveIncomeCategoryId: '14',
  nextPayday: '2026-06-19',
  payFrequency: 'BIWEEKLY',
  savingsPerPaycheck: 100,
}

const power = { ...demo.recurringCharges.find((charge) => charge.merchantName === 'Pacific Gas & Electric')!, estimatedAmount: 150, nextExpectedDate: '2026-06-12', transactions: [] } satisfies RecurringCharge

function setup({ charges = [power], saved = settings as SafeToSpendSettings | null, items = accounts } = {}) {
  vi.useFakeTimers({ now, toFake: ['Date'] })
  if (saved) localStorage.setItem(SAFE_TO_SPEND_STORAGE_KEY, JSON.stringify(saved))
  mockQuery('Accounts', { accounts: { __typename: 'AccountList', items } })
  mockQuery('RecurringCharges', { recurringCharges: { __typename: 'RecurringChargeList', items: charges } })
  mockQuery('Categories', { categories: { __typename: 'CategoryList', items: demo.categories } })
  return captureQuery('Transactions', { transactions: { __typename: 'TransactionConnection', edges: [], pageInfo: { __typename: 'PageInfo', hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null }, totalCount: 0 } })
}

const renderPage = () => renderWithProviders(<SafeToSpendPage />, { withGraphql: true })

describe('SafeToSpendPage', () => {
  beforeEach(() => localStorage.removeItem(SAFE_TO_SPEND_STORAGE_KEY))
  afterEach(() => {
    vi.useRealTimers()
    localStorage.removeItem(SAFE_TO_SPEND_STORAGE_KEY)
  })

  it('shows the amount, how it adds up and the bills behind it', async () => {
    const transactions = setup()
    renderPage()

    expect(await screen.findByTestId('safe-amount')).toHaveTextContent('$4,000.00')
    expect(screen.getByText('Safe to spend until Jun 19, 2026')).toBeInTheDocument()
    expect(screen.getByText('About $444.44 a day for 9 days')).toBeInTheDocument()
    const breakdown = within(screen.getByRole('region', { name: 'How it adds up' }))
    expect(breakdown.getByText('−$750.00')).toBeInTheDocument()
    expect(breakdown.getByText('−$100.00')).toBeInTheDocument()
    expect(breakdown.queryByText('Money to move aside')).not.toBeInTheDocument()
    expect(breakdown.getByText('$700.00')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Bills before payday' })).getByText('Pacific Gas & Electric')).toBeInTheDocument()
    expect(transactions.variables).toMatchObject({ input: { filter: { accountIds: Object.keys(settings.accountRoles) } } })
  })

  it('sets up from scratch and remembers the answers', async () => {
    const user = userEvent.setup()
    setup({ saved: null })
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Set it up' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Safe to spend settings' }))
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(dialog.getByRole('alert')).toHaveTextContent('Choose at least one everyday spending account.')

    await user.selectOptions(dialog.getByLabelText('Rivera Household Checking (...4821)'), 'Everyday spending')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(dialog.getByRole('alert')).toHaveTextContent('Enter your next payday.')

    expect(dialog.queryByLabelText('Income that belongs in the set-aside account')).not.toBeInTheDocument()
    await user.selectOptions(dialog.getByLabelText('Rental Checking (...5530)'), 'Set aside (not spendable)')
    await user.selectOptions(dialog.getByLabelText('Income that belongs in the set-aside account'), await dialog.findByRole('option', { name: /Rental Income/ }))
    await user.type(dialog.getByLabelText('Next payday'), '2026-06-19')
    await user.type(dialog.getByLabelText('Save from each paycheck ($)'), 'lots')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(dialog.getByRole('alert')).toHaveTextContent('Enter savings as a dollar amount')
    await user.clear(dialog.getByLabelText('Save from each paycheck ($)'))
    await user.type(dialog.getByLabelText('Save from each paycheck ($)'), '$100')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByTestId('safe-amount')).toHaveTextContent('$4,000.00')
    expect(JSON.parse(localStorage.getItem(SAFE_TO_SPEND_STORAGE_KEY)!)).toEqual({ ...settings, accountRoles: { ...settings.accountRoles, 'demo-savings': 'SAVINGS' } })
  })

  it('recalculates after an edit', async () => {
    const user = userEvent.setup()
    setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.selectOptions(screen.getByLabelText('Amex Blue Cash (...3104)'), 'Not included')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByTestId('safe-amount')).toHaveTextContent('$4,150.00'))
  })

  it('says which balance it is waiting for', async () => {
    setup({ items: accounts.map((account) => account.id === 'demo-visa' ? { ...account, latestSnapshot: null } : account) })
    renderPage()

    expect(await screen.findByText('Waiting for balances')).toBeInTheDocument()
    expect(screen.getByText(/No balance yet for Chase Sapphire Preferred/)).toBeInTheDocument()
  })

  it('warns when no recurring bills are known', async () => {
    setup({ charges: [] })
    renderPage()

    expect(await screen.findByText(/No recurring bills have been found yet/)).toBeInTheDocument()
  })

  it('starts over when the saved settings are unreadable', async () => {
    setup({ saved: null })
    localStorage.setItem(SAFE_TO_SPEND_STORAGE_KEY, '{"nextPayday":"soon"')
    renderPage()

    expect(await screen.findByRole('button', { name: 'Set it up' })).toBeInTheDocument()
  })

  it('reports a failed load', async () => {
    setup()
    mockGraphqlError('RecurringCharges', 'offline')
    renderPage()

    expect(await screen.findByText(/Could not work out what’s safe to spend/)).toBeInTheDocument()
  })
})
