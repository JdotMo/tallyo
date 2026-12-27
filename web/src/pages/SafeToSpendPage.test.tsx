import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SAFE_TO_SPEND_STORAGE_KEY } from '../hooks/useSafeToSpendSettings'
import { buildDemoData } from '../mocks/demo/data'
import { graphql, HttpResponse } from 'msw'
import { server } from '../mocks/server'
import { captureMutation, captureQuery, mockGraphqlError, mockQuery } from '../test/msw'
import { renderWithProviders } from '../test/renderWithProviders'
import type { Account, RecurringCharge, Transaction } from '../types/graphql'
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
  billFund: null,
  ownBills: [],
}

const power = { ...demo.recurringCharges.find((charge) => charge.merchantName === 'Pacific Gas & Electric')!, estimatedAmount: 150, nextExpectedDate: '2026-06-12', transactions: [] } satisfies RecurringCharge

function setup({ charges = [power], saved = settings as SafeToSpendSettings | null, items = accounts, payments = [] as Transaction[] } = {}) {
  vi.useFakeTimers({ now, toFake: ['Date'] })
  mockQuery('SafeToSpendSettings', { safeToSpendSettings: saved ? JSON.stringify(saved) : null })
  mockQuery('Accounts', { accounts: { __typename: 'AccountList', items } })
  mockQuery('RecurringCharges', { recurringCharges: { __typename: 'RecurringChargeList', items: charges } })
  mockQuery('Categories', { categories: { __typename: 'CategoryList', items: demo.categories } })
  return captureQuery('Transactions', { transactions: { __typename: 'TransactionConnection', edges: payments.map((node) => ({ __typename: 'TransactionEdge', cursor: node.id, node })), pageInfo: { __typename: 'PageInfo', hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null }, totalCount: 0 } })
}

/** Like the server: stores what it is sent and hands it back. */
function acceptSaves() {
  const saves: SafeToSpendSettings[] = []
  server.use(graphql.link('/query').mutation('SetSafeToSpendSettings', ({ variables }) => {
    saves.push(JSON.parse(variables.settings as string) as SafeToSpendSettings)
    return HttpResponse.json({ data: { setSafeToSpendSettings: variables.settings } })
  }))
  return saves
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
    const saves = acceptSaves()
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
    expect(saves.at(-1)).toEqual({ ...settings, accountRoles: { ...settings.accountRoles, 'demo-savings': 'SAVINGS' } })
  })

  it('recalculates after an edit', async () => {
    const user = userEvent.setup()
    setup()
    acceptSaves()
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
    setup()
    mockQuery('SafeToSpendSettings', { safeToSpendSettings: '{"nextPayday":"soon"' })
    renderPage()

    expect(await screen.findByRole('button', { name: 'Set it up' })).toBeInTheDocument()
  })

  it('shares what this device saved before settings were shared', async () => {
    setup({ saved: null })
    const { billFund, ownBills, ...older } = settings
    localStorage.setItem(SAFE_TO_SPEND_STORAGE_KEY, JSON.stringify(older))
    const saves = acceptSaves()
    renderPage()

    expect(await screen.findByTestId('safe-amount')).toHaveTextContent('$4,000.00')
    await waitFor(() => expect(saves).toEqual([{ ...older, billFund, ownBills }]))
  })

  it('prefers the shared settings over ones left on this device', async () => {
    setup()
    localStorage.setItem(SAFE_TO_SPEND_STORAGE_KEY, JSON.stringify({ ...settings, savingsPerPaycheck: 900 }))
    const saves = captureMutation('SetSafeToSpendSettings', { setSafeToSpendSettings: '{}' })
    renderPage()

    expect(await screen.findByTestId('safe-amount')).toHaveTextContent('$4,000.00')
    expect(saves.called).toBe(false)
  })

  it('keeps the form open when saving fails', async () => {
    const user = userEvent.setup()
    setup()
    mockGraphqlError('SetSafeToSpendSettings', 'forbidden: write:wealth access required', { kind: 'mutation' })
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('write:wealth access required')
    expect(screen.getByRole('dialog', { name: 'Safe to spend settings' })).toBeInTheDocument()
  })

  it('splits bill money from real savings', async () => {
    const user = userEvent.setup()
    const withSavings = { ...settings, accountRoles: { ...settings.accountRoles, 'demo-savings': 'SAVINGS' as const } }
    const groceries = demo.categories.find((category) => category.kind === 'EXPENSE')!
    const payment = { ...demo.allTransactions.find((transaction) => transaction.account.id === 'demo-checking')!, id: 'bill', amount: 1_200, category: groceries, datetime: '2026-06-01T12:00:00', pending: false } satisfies Transaction
    setup({ saved: withSavings, payments: [payment] })
    const saves = acceptSaves()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.selectOptions(screen.getByLabelText('Monthly bill you save up for'), await screen.findByRole('option', { name: `${groceries.emoji} ${groceries.name}` }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter how much you put away')
    await user.type(screen.getByLabelText('Put away from each paycheck ($)'), '600')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const card = within(await screen.findByRole('region', { name: 'Your savings' }))
    expect(await card.findByText('−$600.00')).toBeInTheDocument()
    expect(card.getByText('$300.00')).toBeInTheDocument()
    expect(card.getByText(/about \$1,200.00 expected around Jul 1, 2026/)).toBeInTheDocument()
    expect(saves.at(-1)?.billFund).toEqual({ categoryId: groceries.id, perPaycheck: 600 })
  })

  it('reports a failed load', async () => {
    setup()
    mockGraphqlError('RecurringCharges', 'offline')
    renderPage()

    expect(await screen.findByText(/Could not work out what’s safe to spend/)).toBeInTheDocument()
  })
})
