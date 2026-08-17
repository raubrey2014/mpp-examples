# mpp-proxy-authed-service

Two APIs, and a header collision between them.

1. **The downstream service** (`src/downstream`) — a traditional API authenticated the boring way: a bearer token in the `Authorization` header, Stripe-key style (`Authorization: Bearer sk_test_...`). It knows nothing about MPP.
2. **The proxy** (`src/proxy`) — charges **$1 per request via [MPP](https://mpp.dev)**, then forwards the request to the downstream service. Built with [`mppx`](https://www.npmjs.com/package/mppx)'s [`Proxy`](https://github.com/wevm/mppx#payments-proxy) module.

## The problem

MPP's payment credentials travel in the standard `Authorization` header, using the [`Payment` HTTP Authentication Scheme](https://datatracker.ietf.org/doc/draft-ryan-httpauth-payment/): `Authorization: Payment <credential>`. That's the *same* header a bearer-token API expects its own token in: `Authorization: Bearer <token>`.

So a client of this proxy needs to get **two** credentials to their destination in one request — an MPP payment credential (consumed by the proxy) and a bearer token (consumed by the downstream API) — and they only have one conventional slot to put them in. Worse: `mppx`'s proxy [unconditionally strips `Authorization`](https://github.com/wevm/mppx/blob/main/src/proxy/internal/Headers.ts) before forwarding upstream, on the reasoning that it's reserved for MPP and must never leak to a proxied service. So whatever you do, the caller's bearer token cannot ride through as `Authorization` unchanged — the proxy has to consciously put it back.

This example wires up three strategies as three separate routes, so you can try each one and see what it takes to make it work:

| Route | Payment credential | Bearer token | Verdict |
| --- | --- | --- | --- |
| `GET /two-auth-headers/v1/account` | `Authorization` (2nd value) | `Authorization` (1st value) | Works, but fragile |
| `GET /different-header-for-auth/v1/account` | `Authorization` (unchanged) | `X-Api-Key` | **Recommended** |
| `GET /different-header-for-payment/v1/account` | `X-Payment` | `Authorization` (unchanged) | Works, extra plumbing |

### `two-auth-headers`

The client sends **one logical `Authorization` header carrying both schemes**, comma-separated, per [RFC 9110 §11.6.1](https://www.rfc-editor.org/rfc/rfc9110#section-11.6.1) (multiple challenges/credentials in one `Authorization` value is legal HTTP, just rarely used):

```
Authorization: Bearer sk_test_..., Payment eyJj...
```

`mppx` already handles this on the read side — [`Credential.extractPaymentScheme`](https://github.com/wevm/mppx/blob/main/src/Credential.ts) splits the header on commas and picks out the segment matching `^Payment\s+`. So the charge handler needs zero changes.

Two catches:

- **You can't produce this with `fetch()`.** The Fetch `Headers` object silently collapses a second `Authorization` you `append()` (`.set()` overwrites; `.append()` — where supported — still serializes to a single joined line, but most runtimes only expose `set`/`get`). To genuinely put two `Authorization:` lines on the wire, this demo drops to `node:http` directly with `headers: { Authorization: [bearer, paymentHeader] }` — Node sends array header values as repeated header lines.
- **Node discards duplicate `Authorization` headers by default.** Per the [Node docs](https://nodejs.org/api/http.html#messageheaders), `authorization` is one of the header names whose duplicates are discarded unless the server opts in with `joinDuplicateHeaders: true` — which is exactly what turns two wire-level `Authorization:` lines into the same comma-joined value `mppx` already knows how to parse. This example's proxy server is started with `http.createServer({ joinDuplicateHeaders: true }, ...)` for that reason (see `src/proxy/index.ts`).
- The proxy's `rewriteRequest` hook has to re-split the combined value to pull the bearer token back out before forwarding upstream (`mppx`'s scrub deletes the whole header first). That split is naive string-splitting on commas — it breaks if the bearer token itself contains a comma.

### `different-header-for-auth` (recommended)

The client leaves `Authorization: Payment <credential>` exactly as `mppx` expects — no special handling needed on the payment side — and sends its bearer token in a separate header, `X-Api-Key`, instead. The proxy's `rewriteRequest` hook reads `X-Api-Key` off the original (un-scrubbed) request and sets `Authorization: Bearer <token>` on the outgoing request before it reaches the downstream API.

This is the cleanest of the three: nothing about MPP's own header usage is disturbed, and there's no fragile parsing involved.

### `different-header-for-payment`

The client leaves `Authorization: Bearer <token>` exactly as the downstream API expects, and sends its MPP payment credential in a separate header, `X-Payment`, instead. The catch: `mppx`'s charge handler *only* ever reads `Authorization` for the `Payment` scheme (see `Credential.fromRequest`) — it has no concept of an alternate header. So before the request reaches `mppx.charge(...)`, this route relocates `X-Payment` onto a throwaway clone's `Authorization` header (see `viaHeader()` in `src/proxy/index.ts`), verifies payment against that clone, and then in `rewriteRequest` restores the *original* `Authorization` (still holding the real bearer token, since it was never touched) onto the request being forwarded upstream.

## How payment is enforced

`src/proxy/mockPayment.ts` implements a local, deterministic mock MPP payment method (via `Method.toServer`) so this example runs completely offline — `npm start`/`npm run demo`, no funded testnet wallet, no Stripe account. It proves payment with an HMAC over the issued challenge, keyed by a secret only the demo server and demo client know. That's a much weaker guarantee than a real method (which proves payment with something a facilitator or chain can independently verify), but it exercises the exact same protocol surface (`Mppx.create`, `mppx.charge(...)`, 402 challenge/credential round-trip). Swap it for [`tempo()`](https://mpp.dev), `evm()`, or `stripe()` for a real deployment — everything else in this example, the header-plumbing patterns, is unaffected by which payment method backs it.

## Run it

```bash
npm install
npm run demo
```

`npm run demo` boots both servers in-process and scripts the full handshake for all three strategies: an unauthenticated request gets a 402 + challenge, a real credential is built for that challenge, and the request is retried with the payment credential and bearer token combined a different way each time. Expected output: all three strategies return `HTTP 200` with the downstream account payload.

To poke at it manually instead:

```bash
npm start   # boots downstream (:4001) and proxy (:4000), stays running
```

Then `GET http://localhost:4000/<strategy>/v1/account` with the headers described above. Since the mock payment credential requires an HMAC proof tied to the issued challenge, you can't hand-write one with `curl` alone — see `src/client/demo.ts` for how a valid credential is built from a 402 response (`Challenge.fromResponse` + `Credential.from` + `Credential.serialize`).

## What actually reaches the downstream service

Whichever strategy is used, the downstream API sees a single clean `Authorization: Bearer <token>` header, nothing else — no payment credential, no `X-Api-Key`/`X-Payment` signaling headers. Those get scrubbed or explicitly stripped in `rewriteRequest` before the request leaves the proxy (see `alsoStrip` in `src/proxy/index.ts`). The downstream service genuinely doesn't need to know MPP exists.
