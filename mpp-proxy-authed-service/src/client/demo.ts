import * as http from 'node:http'

import { Challenge, Credential } from 'mppx'

import { startDownstream } from '../downstream/index.js'
import { computeProof } from '../proxy/mockPayment.js'
import { startProxy } from '../proxy/index.js'
import { authHeaderName, demoApiKey, paymentHeaderName, proxyPort, proxyUrl } from '../shared/config.js'

/**
 * Scripted walkthrough of the three header strategies. Boots both servers
 * in-process, then drives each proxy route through the full MPP handshake:
 * an unauthenticated request gets a 402 + challenge, then a real credential
 * is built for that challenge and the request is retried with the payment
 * credential and the downstream bearer token combined a different way each
 * time. Run with `npm run demo`.
 */

async function getChallenge(path: string): Promise<Challenge.Challenge> {
  const res = await fetch(`${proxyUrl}${path}`)
  if (res.status !== 402) throw new Error(`Expected 402 challenge for ${path}, got ${res.status}`)
  return Challenge.fromResponse(res)
}

function buildPaymentHeader(challenge: Challenge.Challenge): string {
  const { amount } = challenge.request as { amount: string }
  const proof = computeProof(challenge.id, amount)
  const credential = Credential.from({ challenge, payload: { proof } })
  return Credential.serialize(credential)
}

/** Issues a raw request with `node:http`, sending array header values as repeated header lines on the wire. */
function rawGet(
  path: string,
  headers: Record<string, string | string[]>,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: 'localhost', port: proxyPort, path, method: 'GET', headers },
      (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

function report(strategy: string, status: number, body: string) {
  const ok = status === 200
  console.log(`\n${ok ? '✅' : '❌'} ${strategy} -> HTTP ${status}`)
  console.log(`   ${body}`)
}

async function tryTwoAuthHeaders() {
  const path = '/two-auth-headers/v1/account'
  const challenge = await getChallenge(path)
  const paymentHeader = buildPaymentHeader(challenge)
  const bearer = `Bearer ${demoApiKey}`

  console.log('\n--- two-auth-headers ---')
  console.log('Sending two literal `Authorization:` header lines over the wire:')
  console.log(`  Authorization: ${bearer}`)
  console.log(`  Authorization: ${paymentHeader}`)
  console.log('(fetch() cannot do this -- Headers collapses repeats -- so this uses node:http directly.)')

  const { status, body } = await rawGet(path, { Authorization: [bearer, paymentHeader] })
  report('two-auth-headers', status, body)
}

async function tryDifferentHeaderForAuth() {
  const path = '/different-header-for-auth/v1/account'
  const challenge = await getChallenge(path)
  const paymentHeader = buildPaymentHeader(challenge)

  console.log('\n--- different-header-for-auth ---')
  console.log(`  Authorization: ${paymentHeader}`)
  console.log(`  ${authHeaderName}: ${demoApiKey}`)

  const res = await fetch(`${proxyUrl}${path}`, {
    headers: { Authorization: paymentHeader, [authHeaderName]: demoApiKey },
  })
  report('different-header-for-auth', res.status, await res.text())
}

async function tryDifferentHeaderForPayment() {
  const path = '/different-header-for-payment/v1/account'
  const challenge = await getChallenge(path)
  const paymentHeader = buildPaymentHeader(challenge)

  console.log('\n--- different-header-for-payment ---')
  console.log(`  Authorization: Bearer ${demoApiKey}`)
  console.log(`  ${paymentHeaderName}: ${paymentHeader}`)

  const res = await fetch(`${proxyUrl}${path}`, {
    headers: { Authorization: `Bearer ${demoApiKey}`, [paymentHeaderName]: paymentHeader },
  })
  report('different-header-for-payment', res.status, await res.text())
}

async function main() {
  const [downstreamServer, proxyServer] = await Promise.all([startDownstream(), startProxy()])
  console.log('Servers up. Proxy charges $1 (mock MPP method) per request, then forwards to the')
  console.log('downstream bearer-token-authed API. Trying all three header strategies:\n')

  console.log('--- unauthenticated baseline ---')
  const unauth = await fetch(`${proxyUrl}/different-header-for-auth/v1/account`)
  console.log(`No credential at all -> HTTP ${unauth.status} (${unauth.headers.get('WWW-Authenticate')})`)

  try {
    await tryTwoAuthHeaders()
    await tryDifferentHeaderForAuth()
    await tryDifferentHeaderForPayment()
  } finally {
    await Promise.all([
      new Promise((resolve) => downstreamServer.close(resolve)),
      new Promise((resolve) => proxyServer.close(resolve)),
    ])
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
