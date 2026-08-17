/** Ports and shared constants for the downstream API and the MPP proxy in front of it. */

export const downstreamPort = Number(process.env.DOWNSTREAM_PORT ?? 4001)
export const proxyPort = Number(process.env.PROXY_PORT ?? 4000)

export const downstreamUrl = `http://localhost:${downstreamPort}`
export const proxyUrl = `http://localhost:${proxyPort}`

/**
 * Header the client uses to carry its downstream bearer token in the
 * "different-header-for-auth" strategy, leaving `Authorization` free for MPP.
 */
export const authHeaderName = 'X-Api-Key'

/**
 * Header the client uses to carry its MPP payment credential in the
 * "different-header-for-payment" strategy, leaving `Authorization` free for
 * the downstream bearer token.
 */
export const paymentHeaderName = 'X-Payment'

/** A demo API key the downstream "authed service" recognizes, standing in for a Stripe-style secret key. */
export const demoApiKey = process.env.DEMO_API_KEY ?? 'sk_test_51DemoMerchantKey000000000000'

/**
 * Secret shared between the proxy's mock payment method and the demo client,
 * standing in for a real payment method's signature/settlement check. See
 * `src/proxy/mockPayment.ts` for why this is safe to keep this simple.
 */
export const mockPaymentSecret = process.env.MOCK_PAYMENT_SECRET ?? 'mpp-proxy-authed-service-demo-secret'

export const mppSecretKey =
  process.env.MPP_SECRET_KEY ?? 'mpp-proxy-authed-service-demo-mpp-secret-key-32bytes!'
