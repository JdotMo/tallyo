import { SAFE_TO_SPEND_SETTINGS_QUERY } from '../queries'
import { invalidateRoot, invalidateRoots, invalidateRootVariants, TAX_ROOTS, type MutationUpdater, type MutationUpdaters } from './shared'

const adminMutationRoots = {
  createOwner: 'owners',
  addUser: 'users',
  removeUser: 'users',
  updateUser: 'users',
} as const

const invalidatesRoot = (fieldName: string): MutationUpdater => (_result, _args, cache) => invalidateRoot(cache, fieldName)

export const adminMutationUpdaters: MutationUpdaters = {
  ...Object.fromEntries(Object.entries(adminMutationRoots).map(([mutationName, fieldName]) => [mutationName, invalidatesRoot(fieldName)])),
  // The server un-pairs the deleted owner's filing partner, but deleteOwner returns only a Boolean.
  setSafeToSpendSettings: (result, _args, cache) => {
    const { setSafeToSpendSettings } = result as { setSafeToSpendSettings: string }
    cache.updateQuery({ query: SAFE_TO_SPEND_SETTINGS_QUERY }, () => ({ __typename: 'Query', safeToSpendSettings: setSafeToSpendSettings }))
  },
  updateConfiguration: (_result, _args, cache) => invalidateRoots(cache, 'configuration', 'llmCategorizationStatus'),
  deleteOwner: (_result, _args, cache) => {
    invalidateRoot(cache, 'owners')
    invalidateRootVariants(cache, ...TAX_ROOTS)
  },
}
