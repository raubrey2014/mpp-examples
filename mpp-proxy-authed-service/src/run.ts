import { startDownstream } from './downstream/index.js'
import { startProxy } from './proxy/index.js'
import { downstreamPort, proxyPort } from './shared/config.js'

const [, ] = await Promise.all([startDownstream(), startProxy()])

console.log(`[downstream] traditionally-authed API listening on :${downstreamPort}`)
console.log(`[proxy]      $1 MPP paywall listening on :${proxyPort}`)
console.log('\nTry: npm run demo (in another terminal)')
