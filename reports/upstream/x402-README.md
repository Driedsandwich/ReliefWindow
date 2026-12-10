# WEATHER50 on XRPL Testnet

## How it works

1. The buyer requests `GET /reading?cell=tokyo-2-3&var=rain` only when the cell score is within 0.05 of the 0.60 decision threshold.
2. The vendor returns HTTP 402 with x402 v2 `PAYMENT-REQUIRED`, a price, its XRPL address, and a unique invoice ID for that reading request.
3. The t54 TypeScript SDK signs an exact XRPL Payment with the invoice memo and InvoiceID hash, then retries the GET with `PAYMENT-SIGNATURE`.
4. The vendor calls t54 Testnet `/verify` and `/settle`, then looks up the transaction in a validated Testnet ledger.
5. On success, the vendor returns `PAYMENT-RESPONSE` and the canonical reading JSON with its XRPL public key and detached signature in headers.
6. The buyer checks the signature against its pinned vendor address, independently verifies the payment, and returns the reading and proof.

## Run with Node.js 22

```sh
npm ci
npm run build
npm run setup
npm run demo
```

Setup creates two disposable Testnet wallets in a Git-ignored, mode-0600 `.env` and funds them through the official XRP Testnet faucet. For existing Testnet wallets, use the names in [`.env.example`](../../.env.example). Keep wallet seeds in that private file. You can point the commands at a different private file with `X402_ENV_FILE`.

The demo starts a loopback server, evaluates three cells, prints each purchase's [Testnet explorer](https://testnet.xrpl.org/) link, and writes `x402_report.json`. Set `X402_REPORT_PATH` to preserve the included run when trying a fresh demo. Use `npm run demo -- --no-fallback` to require t54 settlement. To serve the endpoint by itself, run `npm run server` and use `http://127.0.0.1:8080/reading`. For code integration, `createBuyer({ origin, wallet, vendorAddress, ledger })` returns an agent with `buyReading(cellId, variable)`. Pass a connected Testnet client as `ledger`. [t54 TypeScript guide](https://xrpl-x402.t54.ai/docs/client-guides/typescript) · [x402 XRPL exact scheme](https://xrpl-x402.t54.ai/docs/xrpl-scheme)

XRP is quoted first at 100 drops (0.0001 Testnet XRP) per reading. The optional second pass costs 0.001 Testnet RLUSD, using the XRPL currency code `524C555344000000000000000000000000000000` and issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`. Run `npm run setup -- --rlusd` to create the two trust lines, fund the buyer with Testnet RLUSD, then run `npm run demo -- --with-rlusd`. The demo checks the buyer's balance and vendor's trust-line capacity before offering RLUSD. The included run used a small Testnet DEX fill to fund the buyer after the RLUSD faucet requested authentication. [Ripple RLUSD setup and faucet](https://docs.ripple.com/products/stablecoin/developer-resources/rlusd-on-the-xrpl) · [Testnet funding fill](https://testnet.xrpl.org/transactions/5816AA426691BDC81DC4CDF0AF9FF62B3B8753DC89D619FD556E285EECB8D3C3)

## What is verified

- The vendor and buyer each query XRPL Testnet using separate connections. They require a validated `Payment` with `tesSUCCESS`, the expected hash, payer, destination, source tag, invoice binding, and exact `meta.delivered_amount`, including currency and issuer for RLUSD. They also reject partial payments and enforce a fee cap of 1,000 drops. [XRPL transaction lookup](https://xrpl.org/docs/references/http-websocket-apis/public-api-methods/transaction-methods/tx) · [XRPL delivered amount](https://xrpl.org/docs/tutorials/advanced-developer-topics/client-library-development/monitor-incoming-payments-with-websocket)
- The response body contains the nine reading fields with keys sorted lexicographically, no extra whitespace, and UTF-8 encoding. The vendor signs those bytes with its XRPL wallet key. To verify, hex-encode the exact UTF-8 response bytes and pass them with the `WEATHER50-SIGNATURE` and `WEATHER50-PUBLIC-KEY` values to `ripple-keypairs.verify`. Derive the address from that public key and compare it to the expected vendor address.
- When t54 rejects or cannot complete verification or settlement and demo fallback is enabled, the vendor submits the same signed transaction through XRPL and validates it locally. The response carries `WEATHER50-FALLBACK` and the report labels the proof `direct-xrpl-fallback`. The report records the facilitator URL, HTTP status, request ID, and exact response body where available, or the transport error.

## Limits

The synthetic field is a 6 × 6 grid 50 m on a side per cell. The southwest origin is 35.681236° N, 139.767125° E near Tokyo Station. IDs are `tokyo-<east index>-<north index>`, with zero-based indices. The fixed observation time is 2026-06-01 03:00 UTC. SHA-256 of `WEATHER50-TOKYO-v1/<cellId>/<var>` gives deterministic noise, which is added to a spatial gradient. Rain is in mm/h, temperature in °C, and wind in m/s. The field and decision scores are synthetic.

Invoices live in memory for 90 seconds. The same signed transaction can recover the same response within that window. Use one active buyer process per wallet to avoid competing XRPL sequence numbers. An interruption after payment may require looking up the original transaction. Testnet can reset, and the data and funding have no real-world value.

## Docker

```sh
docker build -t x402-weather .
docker create --name x402-weather-demo --env-file .env x402-weather
docker start -a x402-weather-demo
docker cp x402-weather-demo:/app/x402_report.json ./x402_report.docker.json
docker rm x402-weather-demo
```

For both assets, append `node dist/demo.js --with-rlusd` to the `docker create` line after the image name. Use the same funded Testnet wallet file.
