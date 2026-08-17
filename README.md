# mpp-examples

A collection of interesting sample apps built on the [Machine Payments Protocol](https://mpp.dev) (MPP), primarily using the [`mppx`](https://www.npmjs.com/package/mppx) TypeScript SDK.

Each example lives in its own directory with its own `package.json` and README. Run `npm install && npm run demo` (or see the example's README) inside an example's directory to try it.

## Examples

| Example | Description |
| --- | --- |
| [`mpp-proxy-authed-service`](./mpp-proxy-authed-service) | A $1-per-request MPP paywall proxying to a traditionally bearer-token-authed API — and the header-collision problem that creates, since both bearer auth and MPP payment credentials want the `Authorization` header. |
