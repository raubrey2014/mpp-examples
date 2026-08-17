import * as http from 'node:http'

import { downstreamPort } from '../shared/config.js'
import { accountForKey } from './apiKeys.js'

/**
 * The "downstream service": a traditional, Stripe-style API authenticated
 * with a bearer token in the standard `Authorization` header. It knows
 * nothing about MPP or payments — it just checks the bearer token, same as
 * any API you didn't design around MPP.
 *
 * This is deliberately NOT payment-gated itself. In this example, the *proxy*
 * in front of it (see src/proxy) is what charges $1 per request via MPP.
 */
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${downstreamPort}`)

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
    return
  }

  if (req.method === 'GET' && url.pathname === '/v1/account') {
    const authorization = req.headers['authorization']
    const match = /^Bearer\s+(.+)$/i.exec(Array.isArray(authorization) ? authorization[0]! : authorization ?? '')

    if (!match) {
      res.writeHead(401, {
        'Content-Type': 'application/json',
        'WWW-Authenticate': 'Bearer realm="downstream-api"',
      })
      res.end(JSON.stringify({ error: { message: 'Missing bearer token in Authorization header.' } }))
      return
    }

    const account = accountForKey(match[1]!)
    if (!account) {
      res.writeHead(401, {
        'Content-Type': 'application/json',
        'WWW-Authenticate': 'Bearer realm="downstream-api", error="invalid_token"',
      })
      res.end(JSON.stringify({ error: { message: 'Invalid API key.' } }))
      return
    }

    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ data: account }))
    return
  }

  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: { message: 'Not found.' } }))
})

export function startDownstream(): Promise<http.Server> {
  return new Promise((resolve) => {
    server.listen(downstreamPort, () => resolve(server))
  })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startDownstream().then(() => {
    console.log(`[downstream] traditionally-authed API listening on :${downstreamPort}`)
  })
}
