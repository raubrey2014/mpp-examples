import { demoApiKey } from '../shared/config.js'

export type Account = {
  id: string
  email: string
  plan: 'starter' | 'pro'
}

/** Stand-in for a real API-key table (e.g. Stripe's merchant key -> account mapping). */
const accountsByKey = new Map<string, Account>([
  [demoApiKey, { id: 'acct_demo123', email: 'merchant@example.com', plan: 'pro' }],
])

export function accountForKey(key: string): Account | undefined {
  return accountsByKey.get(key)
}
