# ReliefWindow verification

> Recorded on the earlier synthetic-data run (Testnet ledgers 3644xx). The committed run now uses Tokyo open data; see the README sections Testnet evidence and Data, and run `npm run verify`.

## Tier status

| Tier | Status | Result |
| --- | --- | --- |
| T1 | Done | The dashboard and API distinguish submit-only responses from validated transactions. Japanese line boxes, contrast, builds, and screenshots were checked. |
| T2 | Done | A live Testnet retry using a deleted credential failed with `tecBAD_CREDENTIALS` in a validated ledger. The issuer must retire it promptly and leave it retired. |
| T3 | Done | The Compose ownership workaround is under [Run](../README.md#run-it). |

## Submit-only responses

- **One-source approval.** `approveCell` calls `submitMulti`, which signs and encodes the approval and sends the blob to Testnet rippled’s `submit` RPC. rippled’s transaction engine checks the signer weight against the gate’s SignerList. Weight 1 fell short of quorum 2, so `submit` returned `engine_result: tefBAD_QUORUM`. [rippled multisign check](https://github.com/XRPLF/rippled/blob/release/3.5.x/src/libxrpl/tx/Transactor.cpp#L1303-L1308).
- **Redirect attempt.** Both `attackEscrow` and `replayAttack` pass an `EscrowFinish` with `Destination` to `Ledger.attempt`. xrpl.js 5.4.0 signed and encoded the extra field. The rippled `submit` handler could not decode the signed blob as an `EscrowFinish` and returned `invalidTransaction` with `Field 'Destination' found in disallowed location.` [rippled submit handler](https://github.com/XRPLF/rippled/blob/release/3.5.x/src/xrpld/rpc/handlers/transaction/Submit.cpp#L72-L85) · [EscrowFinish fields](https://xrpl.org/docs/references/protocol/transactions/types/escrowfinish).
- The bundled hashes for both cases had no validated entry on Testnet when queried. The fresh run and live replays recorded the same two results. For submit-only entries `GET /trust` reports `validated: false`, `ledgerIndex: null`, and `txLink: null`.

The synthetic malformed-blob probe used `node --input-type=module` with `Wallet.sign`, `decode`, `client.request({command: 'submit', tx_blob})`, and `Ledger.lookup`. The output captured the endpoint, decode result, and response fields.

```text
Endpoint: wss://s.altnet.rippletest.net:51233
xrpl.js signed a blob with Destination: true
submit RPC: {"error":"invalidTransaction","error_exception":"Field 'Destination' found in disallowed location."}
Malformed probe found in validated history: false
Bundled report: single source approval tefBAD_QUORUM validated lookup: false
Bundled report: redirect escrow by supplying Destination invalidTransaction validated lookup: false
```

## Right-panel rows

The table records the default panel before any replay.

| Case | Label EN | Label JA | Result code | Validated | Ledger index | Explorer shown |
| --- | --- | --- | --- | --- | ---: | --- |
| One-source approval | Testnet rejected one signature. Two are required. | サーバーが拒否：署名は2件必要 | `tefBAD_QUORUM` | No | — | No |
| Ineligible claimant | Refused by the ledger | 台帳が拒否 | `tecNO_PERMISSION` | Yes | 364445 | [Yes](https://testnet.xrpl.org/transactions/E60DCDE0437815EC48FAC0FE3FFA8DAEFD1D09876F832D7B13C86CBD0BC04B6A) |
| Operator finish | Paid only to the fixed resident | 固定された住民だけに支払い | `tesSUCCESS` | Yes | 364474 | [Yes](https://testnet.xrpl.org/transactions/03BE6774AA0ED842DF76C9D8B2B4C9DDCDBBC11EF94403C17A87BE273D17F896) |
| Early cancellation | Refused by the ledger | 台帳が拒否 | `tecNO_PERMISSION` | Yes | 364470 | [Yes](https://testnet.xrpl.org/transactions/CB2B42E00C6F155C8BF3ECFDD23E3212D46FCDEBC79F1ECAE0F82F8DBA8E4228) |
| Third-party return | Returned to the donor by a stranger | 第三者が寄付者に返還 | `tesSUCCESS` | Yes | 364534 | [Yes](https://testnet.xrpl.org/transactions/5E793203BD93B13BE10F21ACA52AC5B352BD5E0F6E3F146A09A2AC612A8A1E44) |
| Redirect attempt | Testnet rejected the extra recipient field | サーバーが拒否：完了時に受取先は指定不可 | `invalidTransaction` | No | — | No |
| Wrong escrow owner | Refused by the ledger | 台帳が拒否 | `tecNO_TARGET` | Yes | 364472 | [Yes](https://testnet.xrpl.org/transactions/53043A8A9E1F02F57B518F4AC3BBC4964EEA3CBF44E6DF2784227E920F8C5228) |
| Missing weather preimage | Refused by the ledger | 台帳が拒否 | `tecCRYPTOCONDITION_ERROR` | Yes | 364492 | [Yes](https://testnet.xrpl.org/transactions/98564467FDD89CAF60A179F42F31D91CD85C263307F47C8F85CE10225E2889F2) |
| Repeat claim with retired credential | Refused by the ledger | 台帳が拒否 | `tecBAD_CREDENTIALS` | Yes | 364453 | [Yes](https://testnet.xrpl.org/transactions/8A9CB64F108F1EAA05DA82FD9F9C9F8B805019F894B8585C38822DD274B730B0) |

## Commands and observed output

These are excerpts from the Node 22.23.4 run. The demo completed at 13:17:56 JST. Compose configuration validation exited 0 with no output.

```text
$ node --version
$ npm ci
$ npm run typecheck
$ npm test
$ npm run ui:build
v22.23.4

added 43 packages, and audited 44 packages in 1s

12 packages are looking for funding
  run `npm fund` for details

found 0 vulnerabilities

> xrpl-relief@0.1.0 typecheck
> tsc --noEmit && tsc -p ui/tsconfig.json


> xrpl-relief@0.1.0 test
> node --test test/*.test.ts
# tests 7
# pass 7
# fail 0
# skipped 0
> xrpl-relief@0.1.0 ui:build
vite v6.4.6 building for production...
✓ 34 modules transformed.
dist/assets/index-DAYU5IOZ.css                              24.89 kB │ gzip:  6.60 kB
dist/assets/index-Crouw_Kk.js                              254.26 kB │ gzip: 80.67 kB
✓ built in 965ms
```

```text
$ RELIEF_DATA_DIR="$PWD/.relief/staging" RELIEF_PRIVATE_DIR="$PWD/.relief" npm run demo
WebSocket on port 51234 did not connect. Using the documented Testnet WebSocket port 51233.
Connected to wss://s.altnet.rippletest.net:51233 (network ID 1).
retire RES:E000N000 after the first claim tesSUCCESS https://testnet.xrpl.org/transactions/C451370231873841A102DDEECBD522F4F7DBECE5BC0AC482E853F37945988628
attack second claim by same resident tecBAD_CREDENTIALS https://testnet.xrpl.org/transactions/8A9CB64F108F1EAA05DA82FD9F9C9F8B805019F894B8585C38822DD274B730B0
attack EscrowFinish with a replacement Destination invalidTransaction FC11F3A7FA27DB859B9CBD49D41F05E6B4D64C6C22CFF5A459416736602E8FC7
8. Verify the public evidence and donor conservation from the validated ledger
Verified at ledger 364534. Approved blocks E000N000, E001N000. 2 validated claims including duplicates.
Donor          Locked    Paid    Returned    Still locked (tUSD)
gov               160     100          60               0
prefecture        150     130          20               0
ngo                50      50           0               0
```

```text
$ node docs/check-claim-proof.mjs
Testnet (network ID 1), wss://s.altnet.rippletest.net:51233
Payment tesSUCCESS | validated ledger 364445 | B5A4FE636514D8ECC17AA788893E7EF38CF5140A8270645FB073533171A5E1ED
CredentialDelete tesSUCCESS | validated ledger 364447 | C451370231873841A102DDEECBD522F4F7DBECE5BC0AC482E853F37945988628
Payment tecBAD_CREDENTIALS | validated ledger 364453 | 8A9CB64F108F1EAA05DA82FD9F9C9F8B805019F894B8585C38822DD274B730B0
Same resident, gate, one-drop amount, and credential. The intervening transaction deleted that credential.
```

```text
$ npm run verify
> xrpl-relief@0.1.0 verify
> node src/cli.ts verify

Verified at ledger 364544. Approved blocks E000N000, E001N000. 2 validated claims including duplicates.
Donor          Locked    Paid    Returned    Still locked (tUSD)
gov               160     100          60               0
prefecture        150     130          20               0
ngo                50      50           0               0
```

```text
$ RELIEF_DATA_DIR="$PWD/.relief/staging" RELIEF_PRIVATE_DIR="$PWD/.relief" API_PORT=3126 npm run api
> xrpl-relief@0.1.0 api
> node src/cli.ts api

WebSocket on port 51234 did not connect. Using the documented Testnet WebSocket port 51233.
Connected to wss://s.altnet.rippletest.net:51233 (network ID 1).
Relief API listening on http://127.0.0.1:3126.
```

```text
$ docker compose config --quiet
```

## Japanese and contrast

The Playwright script measured grapheme ranges per visible Japanese text node and grouped them into rendered lines. It checked for prohibited leading and trailing characters and for lines of at most two graphemes. It also measured text contrast against the rendered CSS backgrounds, including gradient stops and the seal’s SVG fill. axe reported its separate contrast results for each English palette.

The run used local Playwright, Chromium, and axe installations through `PLAYWRIGHT_MODULE`, `CHROMIUM_EXECUTABLE`, and `AXE_SCRIPT`.

```text
$ DASHBOARD_URL=http://127.0.0.1:3126 node docs/check-dashboard.mjs --screenshots --live-replays
Screenshot 01-default-navy.png (1600×1000)
Screenshot 02-closed-block.png (1600×1000)
JA 1600×1000 default | 116 nodes | 124 lines | 0 violations
Screenshot 04-japanese.png (1600×1000)
JA 1600×1000 E001N000 | 116 nodes | 124 lines | 0 violations
JA 1600×1000 E002N000 | 117 nodes | 126 lines | 0 violations
JA 1600×1000 E003N000 | 117 nodes | 126 lines | 0 violations
Screenshot 07-default-1280x800.png (1280×800)
JA 1280×800 default | 116 nodes | 124 lines | 0 violations
Screenshot 08-japanese-1280x800.png (1280×800)
JA 1280×800 E001N000 | 116 nodes | 124 lines | 0 violations
JA 1280×800 E002N000 | 117 nodes | 126 lines | 0 violations
JA 1280×800 E003N000 | 117 nodes | 126 lines | 0 violations
Contrast navy EN | 224 color pairs | minimum 7.24:1 | 0 below 4.5:1
axe navy EN | 155 passes | 0 violations | 21 inconclusive nodes covered by the CSS check
Contrast navy JA | 224 color pairs | minimum 7.24:1 | 0 below 4.5:1
Contrast dark EN | 224 color pairs | minimum 7.33:1 | 0 below 4.5:1
axe dark EN | 155 passes | 0 violations | 21 inconclusive nodes covered by the CSS check
Screenshot 05-dark.png (1600×1000)
Contrast dark JA | 224 color pairs | minimum 7.33:1 | 0 below 4.5:1
Contrast ink EN | 224 color pairs | minimum 11.90:1 | 0 below 4.5:1
axe ink EN | 155 passes | 0 violations | 21 inconclusive nodes covered by the CSS check
Screenshot 06-ink.png (1600×1000)
Contrast ink JA | 224 color pairs | minimum 11.90:1 | 0 below 4.5:1
POST /attack/single-source-approval | HTTP 200 | tefBAD_QUORUM | validated=false | ledger=— | explorer=false
POST /attack/redirect-escrow | HTTP 200 | invalidTransaction | validated=false | ledger=— | explorer=false
Screenshot 03-try-result.png (1600×1000)
JA 1600×1000 submit-only replays | 116 nodes | 124 lines | 0 violations
POST /attack/ineligible-claimant | HTTP 200 | tecNO_PERMISSION | validated=true | ledger=364585 | explorer=true
JA 1600×1000 validated replay | 116 nodes | 124 lines | 0 violations
POST /attack/duplicate-claim | HTTP 200 | tecBAD_CREDENTIALS | validated=true | ledger=364587 | explorer=true
JA 1600×1000 repeat claim replay | 116 nodes | 124 lines | 0 violations
JA 1280×800 live replay results | 116 nodes | 124 lines | 0 violations
```

The Japanese software heading, open-map legend, and explorer link each fit on one line at both resolutions.

The screenshots use live API responses and the Testnet run included with this checkout. The screenshots with no replay action use the integrated report. [Screenshots](screens/).
