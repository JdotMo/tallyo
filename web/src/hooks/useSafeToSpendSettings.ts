import { useState } from 'react'
import { parseLocalDate } from '../utils/dates'
import type { AccountRole, PayFrequency, SafeToSpendSettings } from '../utils/safeToSpend'

export const SAFE_TO_SPEND_STORAGE_KEY = 'safe-to-spend-v1'

const ROLES: readonly AccountRole[] = ['SPENDING', 'RESERVE', 'CARD', 'SAVINGS']
const FREQUENCIES: readonly PayFrequency[] = ['WEEKLY', 'BIWEEKLY', 'MONTHLY']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isPaydayValid(value: unknown): value is string {
  return typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parseLocalDate(value).getTime())
}

function parseSettings(raw: string | null): SafeToSpendSettings | null {
  if (!raw) return null
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed) || !isRecord(parsed.accountRoles) || !isPaydayValid(parsed.nextPayday)) return null
  const payFrequency = FREQUENCIES.find((frequency) => frequency === parsed.payFrequency)
  if (!payFrequency) return null
  const { reserveIncomeCategoryId, savingsPerPaycheck } = parsed
  return {
    accountRoles: Object.fromEntries(Object.entries(parsed.accountRoles).flatMap(([id, value]) => {
      const role = ROLES.find((item) => item === value)
      return role ? [[id, role]] : []
    })),
    reserveIncomeCategoryId: typeof reserveIncomeCategoryId === 'string' ? reserveIncomeCategoryId : null,
    nextPayday: parsed.nextPayday,
    payFrequency,
    savingsPerPaycheck: typeof savingsPerPaycheck === 'number' && savingsPerPaycheck > 0 ? savingsPerPaycheck : 0,
  }
}

function loadSettings() {
  try {
    return parseSettings(localStorage.getItem(SAFE_TO_SPEND_STORAGE_KEY))
  } catch {
    return null
  }
}

/** Settings live in this browser only. */
export function useSafeToSpendSettings() {
  const [settings, setSettings] = useState(loadSettings)

  function saveSettings(next: SafeToSpendSettings) {
    setSettings(next)
    try {
      localStorage.setItem(SAFE_TO_SPEND_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // localStorage may be unavailable
    }
  }

  return { settings, saveSettings }
}
