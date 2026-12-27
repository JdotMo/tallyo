import type { BillFrequency, OwnBill } from './bills'
import { parseLocalDate } from './dates'
import type { AccountRole, BillFund, PayFrequency, SafeToSpendSettings } from './safeToSpend'

const ROLES: readonly AccountRole[] = ['SPENDING', 'RESERVE', 'CARD', 'SAVINGS']
const FREQUENCIES: readonly PayFrequency[] = ['WEEKLY', 'BIWEEKLY', 'MONTHLY']
const BILL_FREQUENCIES: readonly BillFrequency[] = ['ONCE', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function positiveAmount(value: unknown) {
  return typeof value === 'number' && value > 0 ? value : 0
}

function parseBillFund(value: unknown): BillFund | null {
  if (!isRecord(value) || typeof value.categoryId !== 'string') return null
  const perPaycheck = positiveAmount(value.perPaycheck)
  return perPaycheck ? { categoryId: value.categoryId, perPaycheck } : null
}

export function isDateValid(value: unknown): value is string {
  return typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parseLocalDate(value).getTime())
}

function parseOwnBill(value: unknown): OwnBill[] {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || !isDateValid(value.dueDate)) return []
  const amount = positiveAmount(value.amount)
  const frequency = BILL_FREQUENCIES.find((item) => item === value.frequency)
  if (!amount || !frequency) return []
  return [{
    id: value.id,
    name: value.name,
    amount,
    dueDate: value.dueDate,
    frequency,
    paidAs: typeof value.paidAs === 'string' ? value.paidAs : '',
    chargeId: typeof value.chargeId === 'string' ? value.chargeId : null,
    counted: value.counted !== false,
  }]
}

/** Null when nothing usable is saved, including settings this version cannot read. */
export function parseSafeToSpendSettings(raw: string | null | undefined): SafeToSpendSettings | null {
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.accountRoles) || !isDateValid(parsed.nextPayday)) return null
  const payFrequency = FREQUENCIES.find((frequency) => frequency === parsed.payFrequency)
  if (!payFrequency) return null
  return {
    accountRoles: Object.fromEntries(Object.entries(parsed.accountRoles).flatMap(([id, value]) => {
      const role = ROLES.find((item) => item === value)
      return role ? [[id, role]] : []
    })),
    reserveIncomeCategoryId: typeof parsed.reserveIncomeCategoryId === 'string' ? parsed.reserveIncomeCategoryId : null,
    nextPayday: parsed.nextPayday,
    payFrequency,
    savingsPerPaycheck: positiveAmount(parsed.savingsPerPaycheck),
    billFund: parseBillFund(parsed.billFund),
    ownBills: Array.isArray(parsed.ownBills) ? parsed.ownBills.flatMap(parseOwnBill) : [],
  }
}
