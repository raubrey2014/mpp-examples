import * as http from 'node:http'

// mppx/proxy's route matcher uses the `URLPattern` global (standard in
// browsers/Deno/Bun, and Node 24+); polyfill it for older Node.
import 'urlpattern-polyfill'

import { Mppx } from 'mppx/server'
import { custom, Proxy, type Service } from 'mppx/proxy'

import { authHeaderName, downstreamUrl, mppSecretKey, paymentHeaderName, proxyPort } from '../shared/config.js'
import { mockPayment } from './mockPayment.js'

/**
 * The MPP-gated proxy. It charges $1 via MPP for every request, then
 * forwards the request to the downstream bearer-token-authed API.
 *
 * The core problem this example explores: MPP credentials travel in the
 * `Authorization` header (`Authorization: Payment <credential>`), the exact
 * same header a traditional bearer-token API expects its own token in
 * (`Authorization: Bearer <token>`). A caller of this proxy needs both an
 * MPP payment credential (for the proxy) *and* a bearer token (for the
 * downstream API) to reach their destination in a single request. Below are
 * three ways a client might try to supply both, mounted as three services so
 * you can compare them directly: /two-auth-headers/v1/account,
 * /different-header-for-auth/v1/account, /different-header-for-payment/v1/account.
 *
 * (Each strategy is its own mppx/proxy `Service`, rather than three routes on
 * one service, because mppx forwards everything after `/{serviceId}/` as the
 * literal upstream path -- a shared service would forward the strategy name
 * itself as a path segment the downstream API doesn't know about.)
 */

const mppx = Mppx.create({
  methods: [mockPayment],
  secretKey: mppSecretKey,
  realm: 'mpp-proxy-authed-service',
})

const charge = mppx.charge({ amount: '1' })

/** Reads `sourceHeader` off the inbound request and moves its value onto `Authorization` before delegating. */
function viaHeader(sourceHeader: string, intent: Service.IntentHandler): Service.IntentHandler {
  return (request) => {
    const value = request.headers.get(sourceHeader)
    const headers = new Headers(request.headers)
    if (value) headers.set('Authorization', value)
    else headers.delete('Authorization')
    return intent(new Request(request, { headers }))
  }
}

/**
 * Recovers the caller's downstream bearer token and sets it on the
 * (already payment-scrubbed) outgoing request. mppx's built-in scrub only
 * strips the standard payment/auth header names (see mppx's
 * proxy/internal/Headers.ts) -- it doesn't know about our custom
 * X-Api-Key/X-Payment signaling headers, so we drop those ourselves via
 * `alsoStrip` to avoid leaking proxy-internal headers to the downstream API.
 */
function forwardBearerFrom(extract: (original: Request) => string | null, alsoStrip: string[] = []) {
  return (req: Request, ctx: Service.Context): Request => {
    const bearer = extract(ctx.request)
    if (bearer) req.headers.set('Authorization', `Bearer ${bearer}`)
    for (const header of alsoStrip) req.headers.delete(header)
    return req
  }
}

const commonService = {
  baseUrl: downstreamUrl,
  routes: { 'GET /v1/account': charge },
}

const services: Service.Service[] = [
  custom('two-auth-headers', {
    ...commonService,
    title: 'two-auth-headers',
    description:
      'Client sends one Authorization header carrying both schemes, comma-separated per RFC 9110 ' +
      '§11.6.1: "Bearer <token>, Payment <credential>". mppx already splits on comma to find the ' +
      '"Payment ..." segment, so the charge handler needs no changes -- but this only round-trips ' +
      'through Node at all if the server opts into joinDuplicateHeaders (see index.ts), and it breaks ' +
      'if the bearer token itself contains a comma.',
    // ctx.request.headers.get('authorization') is the raw combined value,
    // e.g. "Bearer sk_test_..., Payment eyJj...". Pull the Bearer segment back out.
    rewriteRequest: forwardBearerFrom((original) => {
      const raw = original.headers.get('authorization') ?? ''
      const bearerPart = raw
        .split(',')
        .map((s) => s.trim())
        .find((s) => /^Bearer\s+/i.test(s))
      return bearerPart?.replace(/^Bearer\s+/i, '') ?? null
    }),
  }),

  custom('different-header-for-auth', {
    ...commonService,
    title: 'different-header-for-auth',
    description:
      `Client keeps Authorization: Payment <credential> exactly as mppx expects, and sends its bearer ` +
      `token in a separate ${authHeaderName} header instead. Nothing about the payment side needs ` +
      `touching -- this is the strategy we'd recommend by default.`,
    rewriteRequest: forwardBearerFrom((original) => original.headers.get(authHeaderName), [authHeaderName]),
  }),

  custom('different-header-for-payment', {
    ...commonService,
    title: 'different-header-for-payment',
    description:
      `Client keeps Authorization: Bearer <token> exactly as the downstream API expects, and sends its ` +
      `MPP payment credential in a separate ${paymentHeaderName} header instead. mppx only ever reads ` +
      `Authorization for the Payment scheme, so we relocate ${paymentHeaderName} -> Authorization on a ` +
      `throwaway clone of the request before handing it to the charge handler.`,
    routes: { 'GET /v1/account': viaHeader(paymentHeaderName, charge) },
    // Authorization was never touched by mppx here (the payment credential travels
    // over X-Payment instead), so it still holds the caller's real bearer token.
    rewriteRequest: forwardBearerFrom((original) => {
      const raw = original.headers.get('authorization') ?? ''
      return raw ? raw.replace(/^Bearer\s+/i, '') : null
    }, [paymentHeaderName]),
  }),
]

const proxy = Proxy.create({
  title: 'mpp-proxy-authed-service',
  description: 'Pay $1 via MPP, then reach a traditionally bearer-token-authed API through it.',
  services,
})

// `joinDuplicateHeaders: true` makes Node join repeated header lines (e.g. two
// literal `Authorization:` lines) with `, ` instead of silently discarding all
// but one, which is what lets the two-auth-headers strategy work at all.
// See https://nodejs.org/api/http.html#messageheaders.
const server = http.createServer({ joinDuplicateHeaders: true }, proxy.listener)

export function startProxy(): Promise<http.Server> {
  return new Promise((resolve) => {
    server.listen(proxyPort, () => resolve(server))
  })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startProxy().then(() => {
    console.log(`[proxy] $1 MPP paywall listening on :${proxyPort} -> ${downstreamUrl}`)
  })
}
