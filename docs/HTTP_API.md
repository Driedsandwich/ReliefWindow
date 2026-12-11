# HTTP API

The local dashboard uses this same API server. The routes are in [src/api.ts](../src/api.ts).

| Request | Response |
| --- | --- |
| `GET /health` | Whether the API is running. |
| `GET /state` | Blocks, evidence, claims and donor totals from a validated snapshot. |
| `GET /block/:id` | Signed readings, approval or reason a block stayed closed. Use the block ID shown on the map. |
| `GET /roles` | Checks of the operator's role and the other ledger accounts. |
| `GET /trust` | Testnet results, app checks and the assumptions shown on the dashboard. |
| `GET /tx` | Recent validated transactions and attempts rejected at submission. The default is 50 entries. Set `limit` from 1 to 100. |
| `POST /attack/:name` | Replays a named Testnet check using the matching local demo wallets. Use a name from the [Testnet evidence table](../README.md#testnet-evidence), for example `POST /attack/operator-finish`. |
