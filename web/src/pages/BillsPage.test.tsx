import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { graphql, HttpResponse } from 'msw'
import { buildDemoData } from '../mocks/demo/data'
import { server } from '../mocks/server'
import { mockGraphqlError, mockQuery } from '../test/msw'
import { renderWithProviders } from '../test/renderWithProviders'
import type { RecurringCharge } from '../types/graphql'
import type { SafeToSpendSettings } from '../utils/safeToSpend'
import { BillsPage } from './BillsPage'

const now = new Date(2026, 5, 10, 12)
const demo = buildDemoData(now)
const accounts = demo.accounts.filter((account) => ['demo-checking', 'demo-visa'].includes(account.id))
const found = demo.recurringCharges.find((charge) => charge.merchantName === 'Pacific Gas & Electric')!
const power = { ...found, estimatedAmount: 150, nextExpectedDate: '2026-06-12', lastDate: '2026-05-12', transactions: [] } satisfies RecurringCharge
const phone = { ...power, id: 'phone', merchantName: 'Phone Co', estimatedAmount: 60, nextExpectedDate: '2026-06-28' } satisfies RecurringCharge

const settings: SafeToSpendSettings = {
  accountRoles: { 'demo-checking': 'SPENDING', 'demo-visa': 'CARD' },
  reserveIncomeCategoryId: null,
  nextPayday: '2026-06-19',
  payFrequency: 'BIWEEKLY',
  savingsPerPaycheck: 100,
  billFund: null,
  ownBills: [],
}

function setup(saved: SafeToSpendSettings | null = settings) {
  vi.useFakeTimers({ now, toFake: ['Date'] })
  mockQuery('SafeToSpendSettings', { safeToSpendSettings: saved ? JSON.stringify(saved) : null })
  mockQuery('Accounts', { accounts: { __typename: 'AccountList', items: accounts } })
  mockQuery('RecurringCharges', { recurringCharges: { __typename: 'RecurringChargeList', items: [power, phone] } })
  mockQuery('Transactions', { transactions: { __typename: 'TransactionConnection', edges: [], pageInfo: { __typename: 'PageInfo', hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null }, totalCount: 0 } })
  const saves: SafeToSpendSettings[] = []
  server.use(graphql.link('/query').mutation('SetSafeToSpendSettings', ({ variables }) => {
    saves.push(JSON.parse(variables.settings as string) as SafeToSpendSettings)
    return HttpResponse.json({ data: { setSafeToSpendSettings: variables.settings } })
  }))
  renderWithProviders(<BillsPage />, { withGraphql: true })
  return saves
}

const section = (name: string) => within(screen.getByRole('region', { name }))

describe('BillsPage', () => {
  afterEach(() => vi.useRealTimers())

  it('splits bills around payday', async () => {
    setup()
    const soon = within(await screen.findByRole('region', { name: 'Before payday, Jun 19, 2026' }))
    expect(soon.getByText('Pacific Gas & Electric')).toBeInTheDocument()
    expect(soon.getByText('Due Jun 12, 2026')).toBeInTheDocument()
    expect(section('Later').getByText('Phone Co')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Not counted as bills' })).not.toBeInTheDocument()
    expect(screen.getByText('$210.00')).toBeInTheDocument()
  })

  it('adds a bill, then removes it', async () => {
    const user = userEvent.setup()
    const saves = setup()
    await user.click(await screen.findByRole('button', { name: 'Add bill' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Add a bill' }))
    const save = () => user.click(dialog.getByRole('button', { name: 'Save' }))
    await save()
    expect(dialog.getByRole('alert')).toHaveTextContent('Enter a name')
    await user.type(dialog.getByLabelText('Name'), 'Car loan')
    await save()
    expect(dialog.getByRole('alert')).toHaveTextContent('Enter the amount')
    await user.type(dialog.getByLabelText('Amount ($)'), '$480')
    await save()
    expect(dialog.getByRole('alert')).toHaveTextContent('Enter the due date')
    await user.type(dialog.getByLabelText('Next due'), '2026-06-15')
    await user.type(dialog.getByLabelText('Words in the bank transaction'), '12345')
    await save()
    expect(dialog.getByRole('alert')).toHaveTextContent('at least 3 letters')
    await user.clear(dialog.getByLabelText('Words in the bank transaction'))
    await user.type(dialog.getByLabelText('Words in the bank transaction'), 'Alex')
    await save()

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(section('Before payday, Jun 19, 2026').getByText('Car loan')).toBeInTheDocument()
    expect(saves.at(-1)).toEqual({ ...settings, ownBills: [{ id: expect.any(String) as string, name: 'Car loan', amount: 480, dueDate: '2026-06-15', frequency: 'MONTHLY', paidAs: 'Alex', chargeId: null, counted: true }] })

    await user.click(screen.getByRole('button', { name: 'Edit Car loan' }))
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByText('Car loan')).not.toBeInTheDocument())
    expect(saves.at(-1)?.ownBills).toEqual([])
  })

  it('changes the due date of a found bill, and can go back', async () => {
    const user = userEvent.setup()
    const saves = setup()
    await user.click(await screen.findByRole('button', { name: 'Edit Pacific Gas & Electric' }))
    expect(screen.queryByLabelText('Words in the bank transaction')).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText('Next due'))
    await user.type(screen.getByLabelText('Next due'), '2026-06-25')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await section('Later').findByText('Due Jun 25, 2026')).toBeInTheDocument()
    expect(screen.getAllByText('Pacific Gas & Electric')).toHaveLength(1)
    expect(saves.at(-1)?.ownBills).toMatchObject([{ chargeId: power.id, dueDate: '2026-06-25', amount: 150, counted: true }])

    await user.click(screen.getByRole('button', { name: 'Edit Pacific Gas & Electric' }))
    await user.click(screen.getByRole('button', { name: 'Undo my changes' }))
    expect(await section('Before payday, Jun 19, 2026').findByText('Due Jun 12, 2026')).toBeInTheDocument()
  })

  it('keeps the original month-end date when only the amount changes', async () => {
    const user = userEvent.setup()
    const saves = setup({ ...settings, ownBills: [{ id: 'own', name: 'Rent', amount: 900, dueDate: '2026-01-31', frequency: 'MONTHLY', paidAs: '', chargeId: null, counted: true }] })
    await user.click(await screen.findByRole('button', { name: 'Edit Rent' }))
    expect(screen.getByLabelText('Next due')).toHaveValue('2026-06-30')
    await user.clear(screen.getByLabelText('Amount ($)'))
    await user.type(screen.getByLabelText('Amount ($)'), '950')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saves.at(-1)?.ownBills).toMatchObject([{ amount: 950, dueDate: '2026-01-31' }]))
  })

  it('sets aside a bill that is turned off', async () => {
    const user = userEvent.setup()
    setup()
    await user.click(await screen.findByRole('button', { name: 'Edit Phone Co' }))
    await user.click(screen.getByLabelText('Count in Safe to Spend'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(within(await screen.findByRole('region', { name: 'Not counted as bills' })).getByText('Phone Co')).toBeInTheDocument()
    expect(screen.getByText('$150.00', { selector: 'p span' })).toBeInTheDocument()
  })

  it('keeps the form open when saving fails', async () => {
    const user = userEvent.setup()
    setup()
    mockGraphqlError('SetSafeToSpendSettings', 'forbidden: write:wealth access required', { kind: 'mutation' })
    await user.click(await screen.findByRole('button', { name: 'Edit Phone Co' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('write:wealth access required')
  })

  it('points to Safe to Spend when that is not set up', async () => {
    setup(null)
    expect(await screen.findByRole('link', { name: 'Go to Safe to Spend' })).toHaveAttribute('href', '/safe-to-spend')
  })
})
