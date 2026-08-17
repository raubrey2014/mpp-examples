import * as crypto from 'node:crypto'

import { Errors, Method, z } from 'mppx'

import { mockPaymentSecret } from '../shared/config.js'

/**
 * A local, deterministic, zero-dependency stand-in for a real MPP payment
 * method (`tempo`, `evm`, `stripe`, ...), so this example runs offline with
 * `npm start` and doesn't need a funded testnet wallet or a Stripe account.
 *
 * Real methods prove payment with a signature a facilitator/chain can
 * independently verify. This one proves payment with an HMAC over the
 * challenge issued by *this* server, keyed by a secret only this server and
 * the demo client know — same shape of "possession proof", far less rigor.
 * Swap this file for `tempo()`, `evm()`, or `stripe()` for a real deployment;
 * everything else in this example (the header-plumbing patterns) is unaffected.
 */

const schema = {
  credential: {
    payload: z.object({ proof: z.string() }),
  },
  request: z.object({ amount: z.string() }),
}

const mockCharge = Method.from({
  name: 'mock',
  intent: 'charge',
  schema,
})

/** Computes the HMAC proof for a given challenge id + charged amount. Shared by client and server. */
export function computeProof(challengeId: string, amount: string): string {
  return crypto.createHmac('sha256', mockPaymentSecret).update(`${challengeId}:${amount}`).digest('hex')
}

export const mockPayment = Method.toServer(mockCharge, {
  async verify({ credential, request }) {
    const expected = computeProof(credential.challenge.id, request.amount)
    if (credential.payload.proof !== expected)
      throw new Errors.VerificationFailedError({ reason: 'Invalid mock payment proof.' })

    return {
      method: 'mock',
      status: 'success',
      reference: credential.challenge.id,
      timestamp: new Date().toISOString(),
    }
  },
})
