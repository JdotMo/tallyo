import { addDays, startOfDay } from 'date-fns'
import { useMemo } from 'react'
import { useQuery } from 'urql'
import { RECURRING_CHARGES_QUERY, TRANSACTIONS_QUERY } from '../graphql/queries'
import type { RecurringChargeList, TransactionConnection, TransactionsInput } from '../types/graphql'
import { listBills, LOOKBACK_DAYS, type Bill } from '../utils/bills'
import { localDateRangeToUtcDateTimeRange, toDateInputValue } from '../utils/dates'
import { accountsMissingBalance, accountsWithRole, calculateSafeToSpend, payPeriod, type SafeToSpendSettings } from '../utils/safeToSpend'
import { useAccounts } from './useEntityQueries'

const TRANSACTION_LIMIT = 1000

export function useSafeToSpend(settings: SafeToSpendSettings | null) {
  const { accounts, data: accountsData, error: accountsError, refetch: refetchAccounts } = useAccounts({ includeLatestSnapshot: true })
  const since = toDateInputValue(addDays(new Date(), -LOOKBACK_DAYS))
  const input = useMemo<TransactionsInput>(() => ({
    filter: {
      accountIds: Object.keys(settings?.accountRoles ?? {}),
      datetimeRange: localDateRangeToUtcDateTimeRange(since),
    },
    first: TRANSACTION_LIMIT,
    sort: { field: 'DATE', direction: 'DESC' },
  }), [settings, since])
  const [charges, refetchCharges] = useQuery<{ recurringCharges: RecurringChargeList }>({ query: RECURRING_CHARGES_QUERY, pause: !settings })
  const [transactions, refetchTransactions] = useQuery<{ transactions: TransactionConnection }, { input: TransactionsInput }>({ query: TRANSACTIONS_QUERY, variables: { input }, pause: !settings })

  const chargeItems = charges.data?.recurringCharges.items
  const edges = transactions.data?.transactions.edges
  const ready = accountsData !== undefined && chargeItems !== undefined && edges !== undefined

  let result: ReturnType<typeof calculateSafeToSpend> = null
  let bills: Bill[] = []
  let payday: string | null = null
  if (settings && ready) {
    const now = new Date()
    const items = edges.map((edge) => edge.node)
    result = calculateSafeToSpend({ accounts, charges: chargeItems, now, settings, transactions: items })
    const today = startOfDay(now)
    const period = payPeriod(settings, today)
    payday = toDateInputValue(period.payday)
    // Unlike the safe amount, this does not wait for balances, so a bill shows as paid as soon as the payment does.
    bills = listBills({
      charges: chargeItems,
      fundCategoryId: result && !result.billFund ? null : settings.billFund?.categoryId ?? null,
      own: settings.ownBills,
      payday: period.payday,
      payerIds: new Set([...accountsWithRole(accounts, settings, 'SPENDING'), ...accountsWithRole(accounts, settings, 'CARD')].map((account) => account.id)),
      today,
      transactions: items,
    })
  }

  return {
    accounts,
    accountsLoaded: accountsData !== undefined,
    bills,
    billsKnown: (chargeItems?.length ?? 0) > 0,
    error: accountsError ?? charges.error ?? transactions.error,
    missingBalances: settings ? accountsMissingBalance(accounts, settings) : [],
    payday,
    ready,
    refetch: () => {
      refetchAccounts({ requestPolicy: 'network-only' })
      refetchCharges({ requestPolicy: 'network-only' })
      refetchTransactions({ requestPolicy: 'network-only' })
    },
    result,
  }
}
