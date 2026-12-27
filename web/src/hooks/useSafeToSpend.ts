import { addDays } from 'date-fns'
import { useMemo } from 'react'
import { useQuery } from 'urql'
import { RECURRING_CHARGES_QUERY, TRANSACTIONS_QUERY } from '../graphql/queries'
import type { RecurringChargeList, TransactionConnection, TransactionsInput } from '../types/graphql'
import { localDateRangeToUtcDateTimeRange, toDateInputValue } from '../utils/dates'
import { accountsMissingBalance, calculateSafeToSpend, LOOKBACK_DAYS, type SafeToSpendSettings } from '../utils/safeToSpend'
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

  return {
    accounts,
    accountsLoaded: accountsData !== undefined,
    billsKnown: (chargeItems?.length ?? 0) > 0,
    error: accountsError ?? charges.error ?? transactions.error,
    missingBalances: settings ? accountsMissingBalance(accounts, settings) : [],
    ready,
    refetch: () => {
      refetchAccounts({ requestPolicy: 'network-only' })
      refetchCharges({ requestPolicy: 'network-only' })
      refetchTransactions({ requestPolicy: 'network-only' })
    },
    result: settings && ready
      ? calculateSafeToSpend({ accounts, charges: chargeItems, now: new Date(), settings, transactions: edges.map((edge) => edge.node) })
      : null,
  }
}
