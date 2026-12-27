import { useEffect, useMemo, useRef } from 'react'
import { useMutation, useQuery } from 'urql'
import { SET_SAFE_TO_SPEND_SETTINGS_MUTATION } from '../graphql/mutations'
import { SAFE_TO_SPEND_SETTINGS_QUERY } from '../graphql/queries'
import type { SafeToSpendSettings } from '../utils/safeToSpend'
import { parseSafeToSpendSettings } from '../utils/safeToSpendSettings'

/** Where the first version kept settings, one browser at a time. */
export const SAFE_TO_SPEND_STORAGE_KEY = 'safe-to-spend-v1'

function loadDeviceSettings() {
  try {
    return parseSafeToSpendSettings(localStorage.getItem(SAFE_TO_SPEND_STORAGE_KEY))
  } catch {
    return null
  }
}

/** Settings live on the server, so every device shares them. */
export function useSafeToSpendSettings() {
  const [{ data, error }, refetch] = useQuery<{ safeToSpendSettings?: string | null }>({ query: SAFE_TO_SPEND_SETTINGS_QUERY, requestPolicy: 'cache-and-network' })
  const [{ fetching: saving }, runSave] = useMutation<{ setSafeToSpendSettings: string }, { settings: string }>(SET_SAFE_TO_SPEND_SETTINGS_MUTATION)
  const stored = data?.safeToSpendSettings
  const shared = useMemo(() => parseSafeToSpendSettings(stored), [stored])

  // Hand over what this device saved before settings were shared, unless another device got there first.
  const deviceSettings = useMemo(loadDeviceSettings, [])
  const needsHandover = data !== undefined && !error && !stored && deviceSettings !== null
  const handedOver = useRef(false)
  useEffect(() => {
    if (!needsHandover || handedOver.current) return
    handedOver.current = true
    void runSave({ settings: JSON.stringify(deviceSettings) })
  }, [deviceSettings, needsHandover, runSave])

  /** Resolves to an error message, or null once saved. */
  async function saveSettings(next: SafeToSpendSettings) {
    const result = await runSave({ settings: JSON.stringify(next) })
    return result.error ? (result.error.graphQLErrors[0]?.message ?? 'Could not reach Tallyo. Try again.') : null
  }

  return {
    error,
    loaded: data !== undefined,
    refetch: () => refetch({ requestPolicy: 'network-only' }),
    saveSettings,
    saving,
    settings: shared ?? (needsHandover ? deviceSettings : null),
  }
}
