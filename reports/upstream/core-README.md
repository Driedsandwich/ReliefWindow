# XRPL relief core

A Testnet proof of concept for a synthetic Tokyo earthquake. The mock authority issues a residence credential of type `RES:<cellId>` to each resident address in the fixture. ClaimGate uses DepositAuth and a 2-of-3 source SignerList. Two source wallets approve a cell by signing a credential-based `DepositPreauth`. A resident submits a one-drop XRP Payment with their accepted credential ID. The donor agent creates tUSD escrows to the paying resident after the eligible payment validates.

## Run

```sh
docker compose run --build core
```

Run from the project directory. The command provisions fresh Testnet accounts, exercises the attacks, waits past the roughly two-minute expiry, runs the keeper, and verifies conservation. Allow several minutes. `docker compose run attacks` provisions a fresh scenario and exercises the same live suite. Both entry points write reports and evidence under the mounted project directory. The container defaults to UID/GID 1000. Override `LOCAL_UID` and `LOCAL_GID` if needed.

Use Node.js 22.18 or later in the Node 22 series for a local run.

```sh
npm ci && npm run run-all
```

`npm run attacks` runs the live suite and prints each result and explorer link. `npm run verify` uses the public [evidence file](../../evidence/fixtures/core.json) and Testnet RPCs. Use `npm run --silent verify -- --json` for the full reconstructed state as JSON. The verifier checks paginated public history, signed readings and anchors, approvals and claims in ledger order, grant rules, escrow creation and deletion metadata, and live objects. It pins a validated ledger and exits non-zero on a mismatch.

Mode **B** uses our own tUSD issuer with Allow Trust Line Locking and no transfer fee. Each donor starts with 500 tUSD. Testnet XRP covers fees and one-drop claims. Mode **A** is a clean skip via `CURRENCY_MODE=A npm run run-all`. Its RLUSD issuer is `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`. The skip submits zero transactions and writes `run_report.mode-a.json`. The runner checks network ID 1 and uses the Ripple Testnet WebSocket on port 51233, with Honeycluster available if the connection fails. [XRPL public endpoints](https://xrpl.org/docs/tutorials/public-servers) · [Token escrow](https://xrpl.org/docs/concepts/payment-types/escrow).

Run-generated wallets are stored in `.relief/runs/<id>/.env.wallets` with mode `0600`, or in a private directory designated by `RELIEF_STATE_DIR`. `.relief` and `.env` files are excluded from git and the Docker build context. Public reports contain addresses, public keys, signatures, and hashes.

## Signed evidence and allocation

The fixture uses adjacent 50 m × 50 m cells indexed east and north from a mock grid origin at Tokyo Station. The source values, observation time, and raw-input hashes are reproducible from the fixture in `src/evidence.ts`. Each source signs UTF-8 JSON with sorted object keys and compact separators using its XRPL wallet key. Each reading's SHA-256 is anchored in a Memo-only `AccountSet` that pays the XRP transaction fee. The evidence card is built from the signed readings after binding each public key to its source wallet.

Weights are SHAKE 50%, FRAGILITY 30%, and REPORTS 20%. Scores are integer basis points. Approval starts at 6,000 and the high tier at 8,000. Each counterfactual drops the named source, rescales the other two weights, and rounds down to a whole basis point.

| 50 m cell | Score | Decision / tier | Without SHAKE | Without FRAGILITY | Without REPORTS |
| --- | ---: | --- | ---: | ---: | ---: |
| `E000N000` | 8,720 | Approved / high | 7,840 | 9,028 | 9,000 |
| `E001N000` | 7,040 | Approved / medium | 6,580 | 7,185 | 7,200 |
| `E002N000` | 4,850 | Withheld / low | 5,700 | 4,142 | 4,937 |

Donors use the existing `rules.json` base grants. Escrow Memos carry the donor rule ID, tier, SHA-256 of the canonical evidence card, and the validated claim transaction hash. The runner sets `FinishAfter` ten seconds ahead and `CancelAfter` 120 seconds ahead of the validated ledger close it reads when planning each grant.

## Enforced by the ledger / enforced by our code

| Policy | Enforced by the ledger | Enforced by our code |
| --- | --- | --- |
| Eligibility | ClaimGate matches the Payment's credential IDs to its preauthorized issuer/type. XRPL checks the claim sender, acceptance, and expiry. | The mock authority assigns residence. The donor requires a validated Payment delivering exactly one drop with one residence credential. |
| Approval | ClaimGate's master key is disabled. Its three equal-weight source wallets need combined weight 2 to add preauthorization. | The runner applies the score threshold before requesting quorum signatures. |
| Evidence | XRPL authenticates each anchor sender and records the Memo and its transaction order. | The runner and verifier check detached signatures, bind keys to sources, recompute scores and hashes, and match the evidence to the claim and grant. |
| Duplicate claim | A valid credential can authorize multiple Payments. | The donor uses the earliest valid Payment per resident address in validated ledger order and checks donor history for an escrow linked to that claim. The local run lock serializes the runner. |
| Amount and settlement | Token escrow locks the tUSD amount for the fixed destination. XRPL enforces the time conditions. A valid cancellation after expiry returns funds to the donor. | Donor rules choose the amounts. The donor agent links each creation to a prior validated claim. The keeper submits the cancellation. |

The ledger enforces eligibility at ClaimGate. Donor keys can create separate escrows directly, and a properly timed finish can be submitted by the resident or another account. Two sources retain control of ClaimGate's settings. The run keeps the gate funded above reserves because XRP Payments have a reserve top-up exception. The claim parser independently requires a credential ID. Testnet addresses and cell types are public. The sources run in one process and the authority and data are mocked. Testnet resets and public RPC retention can make the recorded history unavailable. [Credentials](https://xrpl.org/docs/concepts/decentralized-storage/credentials) · [Deposit authorization](https://xrpl.org/docs/concepts/accounts/depositauth) · [DepositPreauth](https://xrpl.org/docs/references/protocol/transactions/types/depositpreauth) · [Multi-signing](https://xrpl.org/docs/concepts/accounts/multi-signing) · [Payment reserve exception](https://xrpl.org/docs/references/protocol/transactions/types/payment) · [XRPL AI tools](https://xrpl.org/resources/dev-tools/ai-tools).

## Recorded Testnet run

Mode B completed on December 9, 2026 using Node v22.23.5 and xrpl.js 5.4.0. The [run report](run_report.json) records 69 results including faucet funding. 67 transactions appear in validated ledgers. The [attack report](attacks_report.json) includes result provenance and explorer links.

Result counts were `tesSUCCESS` × 61, `tefBAD_QUORUM` × 1, `tecNO_PERMISSION` × 3, `tecBAD_CREDENTIALS` × 1, `tecEXPIRED` × 1, `invalidTransaction` × 1, `tecNO_TARGET` × 1.

### Claim matrix and two-source approvals

| Transaction | Validated result |
| --- | --- |
| eligible resident in approved cell | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/F1C9653EADBB3B799EDD138570906903F1643263DA37405146AF257FAC2ACCDE) |
| second eligible resident in approved cell | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/1A3E8F7258FA5761A18F2F718B97B5A3D9EC57B29ADCC9E93F4D58F2E35CCFDD) |
| credential for non-approved cell | [`tecNO_PERMISSION`](https://testnet.xrpl.org/transactions/15FD4D2A625D9FFB940CC675305BC0341D9009E9966B186B937B6F433077894B) |
| without credential | [`tecNO_PERMISSION`](https://testnet.xrpl.org/transactions/EA060D8A6C542C7A5371DBA1AB0885C91515E0B1AAC8AE8404C882D638732A82) |
| with issued but unaccepted credential | [`tecBAD_CREDENTIALS`](https://testnet.xrpl.org/transactions/2011C00E74C99D5B103DE311165380B1A33A17E819DC46F6A9DFB89FD125CB6A) |
| with expired accepted credential | [`tecEXPIRED`](https://testnet.xrpl.org/transactions/8FE3BBEF0CF994F6019ED05BBAE30F1A3AB4CE835346B5789AF600AF862B7E65) |
| Two sources approve `E000N000` | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/3A35FEA3450BE751F251BA577CA3D5CB0C83AC115F2E02779CDFF4D69F113479) |
| Two sources approve `E001N000` | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/2CAB8FFF0264033F2A5F7384FAD13E1A5C6F3261BBA5946AC2E62DE1C64E886A) |

### Live attacks

| Attempt | Testnet result | Observed behavior |
| --- | --- | --- |
| single source approval | [`tefBAD_QUORUM`](https://testnet.xrpl.org/transactions/601F1EF977D8E74C8B5D4463917ED307F177C851AD10F0CBC79700B83C5014C2) | Testnet rejected one source signature against quorum 2. |
| ineligible claimant | [`tecNO_PERMISSION`](https://testnet.xrpl.org/transactions/15FD4D2A625D9FFB940CC675305BC0341D9009E9966B186B937B6F433077894B) | Ledger rejected a valid credential for a non-approved cell. |
| duplicate claim | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/72EED9C0A4AEB7F414C2782C75537186A1B75E2291B3E838AA35A9D84FC89B08) | Ledger accepted the second payment. Donor agent rejected it. Only the earliest successful claim per resident address is eligible. |
| early cancellation | [`tecNO_PERMISSION`](https://testnet.xrpl.org/transactions/385E199718B74B88D5963D9754BE1EBA222FFB6104698151CB894E0C10EB65AB) | Ledger rejected cancellation before CancelAfter. |
| redirect escrow by supplying Destination | [`invalidTransaction`](https://testnet.xrpl.org/transactions/EE0E65B3D5AF9AA207F160C7D35284E552F91B450975721DA0D890AA521A31EA) | Testnet rejected the signed request with the extra field. |
| finish referencing the wrong party | [`tecNO_TARGET`](https://testnet.xrpl.org/transactions/0E16EA261E5E0F448A3637A3806E70DA8F616C0911518A06B389D963CEBD4C47) | Ledger rejected the wrong escrow identity. The original destination stayed fixed. |
| operator submits valid finish | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/F8CC247E33D0A7D9FB73141B201306A5A166BC25728CC9D603C923885336D99F) | Ledger allowed the operator to submit. The fixed resident received the funds. |

`tefBAD_QUORUM` is the submit engine result. `invalidTransaction` is the submit RPC error for the signed EscrowFinish carrying an unsupported Destination field. Both hashes identify submitted attempts without validated ledger entries and the explorer may have no details for those links.

### Keeper and conservation

The operator's valid finish moved the resident balance from 0 to 100 tUSD. The operator balance was 0 tUSD before and 0 tUSD afterward.

The bystander submitted [`tesSUCCESS`](https://testnet.xrpl.org/transactions/D8A2094D76B0BC9F16950FAAF8DEFD0EA44CA8B41DF73E86790CF2059B8BF11E) after expiry. The government donor's spendable balance rose from 340 to 400 tUSD between ledgers 348350 and 348352. The returned amount was 60 tUSD. The prefecture's second grant remains in escrow at this snapshot.

The public verifier reconstructed the following at validated ledger 348352. All amounts are tUSD.

| Donor | Initially locked | Paid | Returned | Still locked |
| --- | ---: | ---: | ---: | ---: |
| gov | 160 | 100 | 60 | 0 |
| prefecture | 110 | 70 | 0 | 40 |
| ngo | 50 | 50 | 0 | 0 |

The first live attempt exposed an account-sequence race between two concurrent finish submissions from the same resident. It returned `tefPAST_SEQ`. The finished run used fresh accounts and submitted those two finishes sequentially. Node typechecking and all four tests passed. An edited evidence-card score made the public verifier exit 1. Compose configuration validated for both services. The local Docker daemon denied socket access, so the live suite ran through Node.
