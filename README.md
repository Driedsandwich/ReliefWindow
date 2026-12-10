# ReliefWindow

**We can press Pay. We can't change who gets paid.**

Address, amount and return date are fixed when the donor seals it.

ReliefWindow is a disaster-relief payout demo for a synthetic Tokyo earthquake on XRPL Testnet.

## Why the operator says this

In a disaster, whoever holds the money gets suspected, targeted, or knocked offline - us included. So we never hold it. Donors lock a fixed amount for a fixed resident with a fixed return date. Our operator can press Pay after the checks pass, but cannot redirect the money.

## The four required parts

| Required part | XRPL feature used | What we proved on Testnet |
|---|---|---|
| 1. Damage evidence plus identity | XRPL Credentials and a 2-of-3 multi-signature list on each block's gate account (three independent sources; the operator holds no key) | One source alone: `tefBAD_QUORUM` - the Testnet server rejected it on submit, so it never entered a ledger. Ineligible resident: `tecNO_PERMISSION`, validated ledger 364445. Repeat claim after the issuer deleted the used credential: `tecBAD_CREDENTIALS`, validated ledger 364453. |
| 2. Rule-based payout | XRPL Escrow; a labelled test token (`tUSD`, Allow Trust Line Locking) by default; Testnet RLUSD supported | Operator presses Pay: `tesSUCCESS`, validated ledger 364474 - only the fixed resident is paid. Trying to name a new recipient: `invalidTransaction` - an escrow finish has no recipient field, the server rejected it at submission, and it never entered a ledger. |
| 3. One escrow per donor, with memos | Separate escrows with memos for Government, Prefecture and NGO | Finishing an escrow that belongs to someone else: `tecNO_TARGET`, validated ledger 364472. `npm run verify` rebuilds all three donors' totals from the ledger alone. |
| 4. Expiry and return | `CancelAfter` and `EscrowCancel` | Cancelling early: `tecNO_PERMISSION`, validated ledger 364470. After the return date, a brand-new wallet returned the grant to the NGO with our API switched off: `tesSUCCESS`, validated ledger 364534. |

Every row comes from [attacks_report.json](attacks_report.json) and can be re-run with the Try buttons in the dashboard.

## Run it

```bash
docker compose run --build demo
```

One command, no keys needed: it funds fresh Testnet wallets and takes about ten minutes.

## What you still have to trust

- The three sources report honestly and keep separate keys.
- The credential issuer gives credentials to the right residents and deletes each one right after it is used.
- Donors follow the published grant rules.
- The weather vendor reports honestly, and the buyer keeps the top-up key until two paid readings agree.

## What our software does, not the ledger

- Checks each block's score against the cutoff before the sources sign.
- Applies grant limits, and holds a repeat claim while the used credential is being deleted.
- Checks the two paid weather readings before releasing a top-up.

## Limits

Testnet only and synthetic data only. Weather never decides earthquake damage; it only adds a top-up after the quake.

## Run options

Use Node.js 22.18+ in the Node 22 series.

```sh
npm ci && npm run demo
```

Run the Compose job from the same directory.

```sh
docker compose run --build demo
```

If the container cannot write the folder (`EACCES`), run `LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build demo`.

The demo funds fresh Testnet wallets, prints phase and transaction results, waits for the validated ledger to pass escrow expiry, and writes [demo_report.json](demo_report.json), [attacks_report.json](attacks_report.json), and the live [evidence cards](evidence/tokyo.json). Allow several minutes. Compose starts the vendor service automatically. The local Node command starts a loopback vendor with its own Testnet connection.

| Command | Behavior |
| --- | --- |
| `npm run verify` | Reconstructs the latest run from public evidence and validated Testnet history. Use `npm run --silent verify -- --json` for the full audit. |
| `npm run api` | Serves state, block receipts, roles, trust lists, the ledger ribbon, and named attack replays on `127.0.0.1:3000`. |
| `npm run roles` | Audits the operator against the validated SignerList, account keys, residence issuers, escrow owners and destinations, and weather fulfillment submissions. Prints a role table and exits nonzero if any check fails. |
| `npm run demo -- --leave-expiring 120` | Runs Mode B and creates the resident's 50 tUSD NGO grant in the final phase with a 120-second cancellation deadline measured from the validated ledger time at allocation. The report includes its exact deadline. |
| `npm run keeper -- --new-wallet` | Funds a fresh Testnet wallet and cancels expired live escrows owned by the donors in the public evidence. Prints the sender of each cancel, the donor who received the return, and explorer links. |
| `npm run attacks` | Provisions a fresh scenario and runs the integrated attack suite. Pass `-- <name>` to replay one case against the latest local demo. |
| `npm run vendor` | Serves the x402 mock on `127.0.0.1:8080`. |
| `npm test` and `npm run typecheck` | Run the core, weather, and closed-receipt tests plus TypeScript checks. |

The Compose equivalents are `docker compose run --build verify`, `docker compose up --build api`, and `docker compose run --build attacks`. For one Compose attack, use `docker compose run attacks node src/cli.ts attacks single-source-approval`.

The demo creates mode-0600 env files under ignored `.relief/` by default. The operator wallet has its own `.env.operator` file. Set `RELIEF_PRIVATE_DIR` for a private location and keep it available to replay attacks against that run. The verifier, keeper, and role audit work with public evidence and a Testnet connection. The trust endpoint also uses the public attack report and recorded replay results. Use a local `.env` for configuration if needed. A new demo replaces the current evidence and reports. Keep copies to compare runs. Mode A remains the original core skip and writes `demo_report.mode-a.json`.

To demonstrate the outage, run the demo with `--leave-expiring 120`, show the still-locked grant in the API, and stop the API. After the printed deadline, run `npm run keeper -- --new-wallet` from a checkout with the published [evidence/tokyo.json](evidence/tokyo.json). The keeper reads the donor addresses there and uses Testnet history and live objects to recover each owner and create sequence. It skips live grants until validated ledger time passes their deadlines. Run `npm run verify` afterwards to see the NGO total move from still locked to returned. [XRPL EscrowCancel](https://xrpl.org/docs/references/protocol/transactions/types/escrowcancel).

## Record the demo video

Install the repo dependencies and Playwright Chromium once. Use Node 22.18+ in the 22 series and make `ffmpeg` with `libx264` and `ffprobe` available on `PATH`.

```sh
npm ci
npx playwright install chromium
npm run video
```

The recorder builds the UI, runs the synthetic Testnet demo with a 120-second NGO return window, and captures the donor tabs and validated ledger countdown first. It stops its API, checks that the health connection is refused, then runs the keeper with a fresh wallet and a directory containing only public evidence. It restarts the dashboard for the Pay and redirect replays. The edit changes one signed reading in a temporary copy.

The recorder burns English captions into the film and saves the public evidence for `RELIEF_DATA_DIR=docs/demo_evidence npm run verify`. If a live step fails, the recorder shows the observed result and exits nonzero after exporting the available footage. [Full film](docs/demo.mp4) · [60-second cut](docs/demo_60s.mp4) · [Captions](docs/demo_captions.srt) · [Narration cues](docs/demo_narration.txt).

To use a just-completed run, pass `npm run video -- --reuse PATH`. Here `PATH` is the run's data directory, with the matching `.relief` fixture wallets and the captured demo command output in `demo.log`. Start the recorder immediately after the demo exits to catch the expiry. `FFMPEG` and `FFPROBE` can point to specific binaries.

## UI

ReliefWindow is a Vite and TypeScript dashboard for the synthetic Tokyo earthquake scenario. It reads public evidence through the existing API and submits the listed Testnet replays on request. The checked-in public evidence is enough to load the dashboard. Run `npm run demo` in the same environment to give **Try** and **Pay** access to matching Testnet fixture wallets. Pay replays use a 0.01 Testnet XRP escrow. The dashboard leaves the displayed relief grants alone.

Install dependencies with `npm ci`. For development, start `npm run api` in one terminal and `npm run ui:dev` in another. Open <http://127.0.0.1:5173>. Vite proxies the API routes locally and honors `API_PORT`.

For the static build, run `npm run ui:build` and then `npm run api`. The API serves the build at <http://127.0.0.1:3000/>. With Docker, use `docker compose up --build ui` and open the same address. The `ui` and `api` Compose services are two names for the same API and static UI, so start one of them per host port. To provision the matching demo wallets with Compose, run `docker compose run --build demo` from this directory.

The default view is navy with the counter at the center. Use `?theme=dark` or `?theme=ink` for the alternative palettes, `?layout=m1` for a wider ledger panel, and `?lang=ja` to open in Japanese. The language buttons work in every view. The ribbon shows example milestones from validated history. It uses the first opened block for the source, gate, and claim steps. The final cell links to a recorded escrow return. In the right panel, each validated result shows its ledger number and an explorer link. Submit-only results show “not in any ledger” in place of the link.

The [Playwright screenshots](docs/screens/) show the default dashboard at 1600 × 1000 and 1280 × 800, a closed block, a live Testnet replay, Japanese at both sizes, and the dark and ink palettes. The [verification report](docs/verification.md) gives the replay result and each palette’s measured contrast.

## Four layers

| Layer | Inputs and operation | Public output |
| --- | --- | --- |
| Structural assessment | SHAKE, FRAGILITY, and REPORTS sign their own readings. The weights are 50%, 30%, and 20%. The approval and high-tier cutoffs are 6,000 and 8,000 basis points. | Four 50 m cards with signed readings, ledger anchors, scores, tiers, and leave-one-source-out scores. |
| ClaimGate | The authority issues a residence credential for a block. DepositAuth uses issuer/type preauthorization signed by any two of three source wallets. An eligible resident submits a one-drop XRP claim. | Two opened blocks and two closed receipts, plus claim outcomes and credential retirements after the first validated claims. |
| Donor settlement | The government, prefecture, and NGO lock base grants under [rules.json](rules.json). Each escrow points to a resident, their validated claim, and the structural evidence hash. | Ledger histories of grant creation, payment, expiry, and return. |
| Weather exposure | The prefecture locks a separate 20 tUSD conditional escrow for each eligible claimant with a hazardous forecast. The x402 buyer checks two readings at distinct fixture times for each near-threshold variable. | Weather decisions, signed readings, payment tx hashes, an evidence anchor, and conditional escrow settlement. |

The weather forecast fixture marks heavy rain at **10 mm/h or more** and cold at **2 °C or less**. The buyer requests readings only for opened blocks within **1 mm/h** or **1 °C** of the corresponding threshold. It logs the reason for each variable. The two paid readings must cross the same forecast hazard's threshold to authorize a preimage. Each conditional escrow has its own 32-byte preimage.

The buyer checks the vendor's address, reading signature, exact amount, issuer, invoice binding, and validated payment. The mock vendor checks and settles each invoice through t54 before signing the reading. The demo requires t54 settlement. The XRP quote is 100 drops and the RLUSD quote is 0.001 per reading. A fill-or-kill offer attempts to buy 0.1 RLUSD for at most 0.2 Testnet XRP from the public pool. The demo uses XRP if the wallet cannot obtain enough RLUSD within that cap. [t54 exact payment scheme](https://xrpl-x402.t54.ai/docs/xrpl-scheme) · [XRPL token escrow](https://xrpl.org/docs/concepts/payment-types/escrow).

## Closed-block receipts

Each card distinguishes the score decision from the live gate state. All four cards include the three signed readings, their anchor hashes, score, cutoff, and the combinations of source wallets that satisfy the gate's two-signature quorum.

| Block | Score / cutoff (basis points) | Receipt |
| --- | ---: | --- |
| `E002N000` | 4,850 / 6,000 | Below cutoff. The application needs new readings that meet the cutoff before it requests any pair's approval. |
| `E003N000` | 6,600 / 6,000 | SHAKE signed a one-source approval attempt. FRAGILITY or REPORTS could supply the second signature for a new submission. |

`npm run verify -- --block E003N000` verifies the public reading signatures and anchors, the signed approval attempt, and the block’s live preauthorization state. During `submit`, rippled compares the weight of the one valid signature (1) with the ClaimGate quorum (2) and returns `tefBAD_QUORUM`. The verifier checks the signature and confirms that the attempt has no validated transaction with that hash. [rippled multisign check](https://github.com/XRPLF/rippled/blob/release/3.5.x/src/libxrpl/tx/Transactor.cpp#L1303-L1308).

## Enforcement

| Policy | Enforced by XRPL | Enforced by the application |
| --- | --- | --- |
| Opening a block | ClaimGate's master key is disabled. Two source signatures are required for credential preauthorization. | Recompute the earthquake score from the three source signatures and anchors before requesting approval. |
| Residence and claim | DepositAuth checks the attached credential, its acceptance and expiry, and the preauthorized issuer/type. After `CredentialDelete` validates, reusing the removed credential fails with `tecBAD_CREDENTIALS`. | The mock authority assigns residence and retires the credential after the first validated claim. Donors check that a claim delivered one drop with one credential and use the earliest valid claim while deletion is pending. |
| Base grant | Escrow fixes the destination and amount and enforces the ledger time bounds. | Apply donor tier and cap rules and bind the escrow to a validated claim and evidence hash. |
| Weather top-up | The tUSD escrow commits to PREIMAGE-SHA-256. A finish requires a matching fulfillment before expiry. | Buy within the margin, verify both t54 payments and signatures, and anchor the weather evidence before the buyer submits the fulfillment. |
| Expiry and conservation | A valid cancel returns the escrowed amount to the original donor. | The bystander waits for validated ledger time. The verifier reconciles successful creates and deletions with live escrow objects and checks `locked = paid + returned + still locked`. |

The public verifier replays transaction order, checks the source anchors and asset, validates the weather payments against the same Testnet history, and requires each paid top-up's evidence anchor to precede its finish. The escrow create must precede the weather purchases. The proof includes invoices, hashes, public keys, and signatures. [Deposit authorization](https://xrpl.org/docs/concepts/accounts/depositauth) · [Credentials](https://xrpl.org/docs/concepts/decentralized-storage/credentials) · [EscrowCreate](https://xrpl.org/docs/references/protocol/transactions/types/escrowcreate).

### Repeat claims

The residence authority submits a `CredentialDelete` after the first eligible Payment validates. The demo checks that the deletion’s validated metadata identifies the same credential, then retries the one-drop Payment. XRPL records the failed retry with `tecBAD_CREDENTIALS`. The [attack report](attacks_report.json) records the first claim, retirement, and retry. Run `node docs/check-claim-proof.mjs` to check all three directly on Testnet.

The authority is trusted to retire the credential promptly and leave it retired. A new issuance can authorize later claims again, and a payment submitted while deletion is pending can still validate. Donors keep the earliest-claim check for that interval and for earlier evidence. [CredentialDelete](https://xrpl.org/docs/references/protocol/transactions/types/credentialdelete).

## HTTP API

| Route | Response |
| --- | --- |
| `GET /state` | Pinned validated ledger snapshot, opened blocks, evidence cards, donor totals and escrows, accepted claims, and claim attempts. |
| `GET /block/:id` | Verified receipt for an open or closed block, including quorum options and a public verifier command. |
| `GET /roles` | Validated snapshot, role table and checks. A failed audit returns HTTP 409 with the failed checks. |
| `GET /trust` | The UI's `ledgerEnforced`, `appEnforced`, and `stillTrusted` lists. Results include English and Japanese outcome labels, validation status, and a ledger number and explorer link when validated. |
| `GET /tx?limit=50` | Up to 100 recent scenario transactions, including the validated result codes and explorer links. Recorded submit-only attempts carry `validated: false` and a hash. |
| `POST /attack/<name>` | Submits one named Testnet attack and returns its actual result, hash and validation status, plus a ledger number and explorer link when validated. The operator-finish replay includes pinned balance snapshots and the fee. Use a name from the table below. |

The GET routes reconstruct data from XRPL and the public evidence files. Set `UI_ORIGIN` to the UI origin for browser calls across ports. POST needs the private wallets from a local demo and uses the same lock as the runner. Escrow replays use a small Testnet XRP fixture outside the relief grants, so they can run after the tUSD escrows have settled. The demo itself exercises the attacks using the real tUSD escrows.

## Assumptions and threat model

- The grid, authority, source values, and weather are synthetic. The two weather observations use the same vendor at different fixture times. A valid signature establishes who provided the reading.
- The fixture has one eligible resident in each open block. The first receives three base grants by default. In outage mode the NGO grant for the first resident is left unclaimed. The second receives a prefecture base grant and leaves the government base grant unredeemed. Here an unclaimed escrow means no successful `EscrowFinish`.
- The donor wallets can create other escrows directly. Two colluding source wallets can change gate settings. The weather vendor can sign false readings. The demo keeps unreleased preimages in the weather buyer’s memory and submits the weather finish from that wallet. The role audit checks visible account rights and fulfillment submissions. Private knowledge and wallet-key sharing are outside what XRPL can attest. The local test harness can access the role wallets for provisioning and replays. XRPL exposes account addresses, credential types, public proofs, and any fulfilled preimage.
- The gate keeps XRP above reserves to avoid the XRP reserve top-up exception to DepositAuth. XRP fees and weather purchases are outside the tUSD conservation table. Testnet resets and RPC history retention may eventually affect reproduction of the report.

A real deployment needs independently run sources and weather products, verified residency and consent, separate keys and issuance controls, durable private fulfillment custody, idempotent recovery for payments and escrows, audit history retention, a funded keeper, and a policy for appeals, data retention, and outages.

The original module notes and reports are archived under [reports/upstream](reports/upstream).

## What production would need

- **A real credential issuer.** A public body or an organisation it appoints would check residents and issue, then delete, the XRPL Credentials. This demo uses synthetic residents and no personal data, and nothing personal goes on the ledger.
- **Real, independent sources.** Each signing source (for example seismic intensity, building fragility, citizen reports) would be run by a different organisation with its own key in managed key storage, so that no single party, including us, can open a block.
- **Mainnet money and compliance.** Mainnet RLUSD or another issued currency, with the issuer's and the payer's legal and compliance checks.
- **Always-on keepers.** Several independent keepers watching return dates, so expired grants go back to donors even if every operator is offline.
- **Scale and fees.** One escrow per resident per donor costs ledger reserves; a city-scale rollout needs a reserve budget and batching plan.
- **Review.** A security review of the gate accounts, signer lists and keeper scripts, and a legal review of escrowed public relief funds.

## Current Testnet evidence

On December 10, 2026, the updated Mode B demo recorded 92 transaction attempts. Of those, 90 reached validated ledgers. At ledger **364534**, the verifier found two eligible claims and reconciled all 360 tUSD as 280 paid and 80 returned.

The residence authority’s deletion at ledger **364447** removed the credential used by the first claim. The repeat Payment reached ledger **364453** with `tecBAD_CREDENTIALS`. [First claim](https://testnet.xrpl.org/transactions/B5A4FE636514D8ECC17AA788893E7EF38CF5140A8270645FB073533171A5E1ED) · [CredentialDelete](https://testnet.xrpl.org/transactions/C451370231873841A102DDEECBD522F4F7DBECE5BC0AC482E853F37945988628) · [Repeat claim](https://testnet.xrpl.org/transactions/8A9CB64F108F1EAA05DA82FD9F9C9F8B805019F894B8585C38822DD274B730B0).

## Earlier Mode B outage run

On December 10, 2026, `npm run demo -- --leave-expiring 120` completed in 9 minutes 14 seconds on Node v22.23.5. The verifier pinned ledger **363062** and saw two open blocks and **50 tUSD** still locked for the NGO. The run recorded **89** transactions and attempts, **87** of which reached validated ledgers.

| API name | Testnet result | Observation |
| --- | --- | --- |
| `single-source-approval` | `tefBAD_QUORUM` (submit only) | The rippled submit check found one SHAKE signature on E003N000, short of quorum. |
| `ineligible-claimant` | [`tecNO_PERMISSION`](https://testnet.xrpl.org/transactions/FB03F04B907CC72ACDAB725369945B15B94E32FCA9490136DB2884391B1E78BE) | The below-cutoff block had no credential preauthorization. |
| `duplicate-claim` | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/D803C1C3EEE97B459529E9C929FBEBC1DE84756DE28E193C427ED8E1E2716567) | The second claim payment validated. The donor agent used the first eligible claim. |
| `early-cancellation` | [`tecNO_PERMISSION`](https://testnet.xrpl.org/transactions/C85235FBAF63FE7C88E654A6A21DE2166D40D91CE40EC86BFC59789B71FD21D6) | The government escrow was still within its deadline. |
| `redirect-escrow` | `invalidTransaction` (submit only) | rippled rejected the signed blob during decoding because `EscrowFinish` has no `Destination` field. |
| `wrong-escrow-owner` | [`tecNO_TARGET`](https://testnet.xrpl.org/transactions/E828E0B7F027380749FDE3695864ABAD09F9C6C8579F710E293962D4E4D02297) | The wrong owner and sequence identified no escrow. |
| `operator-finish` | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/CF22EEDA4B63C28D995997E23895A40A48200F970FFF693D7985CA4DFF2B77A4) | The operator paid 12 XRP drops in fees. The resident received 100 tUSD. |
| `weather-missing-preimage` | [`tecCRYPTOCONDITION_ERROR`](https://testnet.xrpl.org/transactions/C415B05DF8926997C4299FE6B19011C61F19581A9E3A3E1F754B696B90A9FF93) | The operator submitted without the weather fulfillment. |

The resident's tUSD balance went from **0 to 100** and their XRP balance stayed at **9,999,950 drops**. The operator's tUSD stayed at **0** and their XRP went from **9,999,976 to 9,999,964 drops**, exactly the **12-drop** fee. The XRP balances come from validated ledgers **363002** and **363004**. The weather buyer bought four readings for **0.004 Testnet RLUSD**. All eight t54 verify and settle responses were HTTP 200. The rain pair released **20 tUSD** and the cold disagreement led to a **20 tUSD** return.

| Mode B result code | Count |
| --- | ---: |
| `tesSUCCESS` | 80 |
| `tefBAD_QUORUM` | 1 |
| `tecNO_PERMISSION` | 3 |
| `tecBAD_CREDENTIALS` | 1 |
| `tecEXPIRED` | 1 |
| `invalidTransaction` | 1 |
| `tecNO_TARGET` | 1 |
| `tecCRYPTOCONDITION_ERROR` | 1 |

The first WebSocket connection timed out on port 51234. The runner connected on port 51233. The result counts include the submit-only `tefBAD_QUORUM` and `invalidTransaction` receipts. The NGO grant’s deadline was **02:58:32 UTC**, 120 seconds after the validated allocation time. [NGO EscrowCreate](https://testnet.xrpl.org/transactions/E1C59769FE95660CC072B093628C995B30E36B1407423112DD819CF2AECE613E).

The API was stopped and its health endpoint stopped responding before the independent keeper ran. The keeper used a separate data directory containing just the published evidence file. It funded a fresh wallet, `rNH7vNiwhnc4nZnJPwmV6sX5VpPdhvzZTJ`, and submitted one validated cancellation at ledger **363104**. The NGO's spendable balance went from **450 to 500 tUSD**. A public verification at ledger **363111** found **50 tUSD returned** to the NGO and **0 still locked** across all donors. [Keeper funding](https://testnet.xrpl.org/transactions/47493DA6432F36CA581210ECB5E0AF0F064701B8FC2AC1118E8846796EACEC17) · [EscrowCancel](https://testnet.xrpl.org/transactions/51D4F55FECC1846787C7A10EA21EB773A514FF7C473AFA4B69A777792F0135DF).

| Post-run check | Result |
| --- | --- |
| `npm run keeper -- --new-wallet` | Faucet payment and `EscrowCancel` both returned `tesSUCCESS`. |
| `npm run roles` | All nine assertions passed. A copy of the evidence with the NGO address substituted as operator exited nonzero and explained the role collisions. |
| `npm run verify` and `npm run verify -- --block E003N000` | Verified the keeper settlement and the closed one-source receipt from Testnet. |
| Live API checks | Open and closed block receipts, unknown-block HTTP 404, role audit, and the three trust lists passed. The repeatable XRP operator-finish returned `tesSUCCESS`, moved 10,000 drops to its fixed recipient, and charged the operator 12 drops. `GET /trust` picked up the replay result. [Replay EscrowFinish](https://testnet.xrpl.org/transactions/8DF4DD73FE48D3778C8EBB0CA9A4F53AC0F2D0BDE7855714E4788D36845B6E00). |
| `npm test` and `npm run typecheck` | All seven tests and TypeScript checks passed after the keeper run. |

## Previous Testnet run

Mode B completed on December 10, 2026, in 9 minutes 20 seconds on Node v22.23.5. The audit pinned validated ledger **360768**. The report records **86 transactions and submission attempts**, of which **84** entered validated ledgers. [Demo report](reports/previous/demo_report.json).

The buyer obtained [0.1 Testnet RLUSD](https://testnet.xrpl.org/transactions/1111420FCE077FDE58B2AA99275B7C0B5DD6CB7B31C7AE684F7AE22D5368845E) and bought four separate readings through t54 for 0.004 RLUSD total. All four facilitator verifies and settles returned HTTP 200. The rain pair for `E000N000` was 12 and 11.5 mm/h and [released 20 tUSD](https://testnet.xrpl.org/transactions/74B179E9B145B2603F93E2E2D195A538F4553970693F8CA55F65778BCAE27B7C). The cold pair for `E001N000` was 1.4 and 2.8 °C. After expiry the bystander [returned 20 tUSD to the prefecture](https://testnet.xrpl.org/transactions/B6529F56332280643FACA6C80A233D84FBA1B7416F15A79DEFF98044033E5770) and [returned the unredeemed 60 tUSD grant to the government](https://testnet.xrpl.org/transactions/94CC97E7F6F883812F46AA13431C1F89207515CE19A877EA65E27E408CBCACB9).

| Donor | Locked (tUSD) | Paid | Returned | Still locked |
| --- | ---: | ---: | ---: | ---: |
| gov | 160 | 100 | 60 | 0 |
| prefecture | 150 | 130 | 20 | 0 |
| ngo | 50 | 50 | 0 | 0 |

### Result codes

| Code | Count |
| --- | ---: |
| `tesSUCCESS` | 77 |
| `tefBAD_QUORUM` | 1 |
| `tecNO_PERMISSION` | 3 |
| `tecBAD_CREDENTIALS` | 1 |
| `tecEXPIRED` | 1 |
| `invalidTransaction` | 1 |
| `tecNO_TARGET` | 1 |
| `tecCRYPTOCONDITION_ERROR` | 1 |

`tefBAD_QUORUM` and `invalidTransaction` are submit-only results. Their hashes identify signed attempts. Validated results include the rejected Payments and rejected escrow operations. [Earlier attack report](reports/previous/attacks_report.json).

### Live attacks and controls

| API name | Testnet result | Observed behavior |
| --- | --- | --- |
| `single-source-approval` | `tefBAD_QUORUM` (submit only) | The rippled submit check found one source signature, short of quorum. |
| `ineligible-claimant` | [`tecNO_PERMISSION`](https://testnet.xrpl.org/transactions/9C04CA6AB82961217DA58C288AF8A540FFA13BCDF09EE545ECF013525C43BCF2) | A credential for the withheld block failed ClaimGate authorization. |
| `duplicate-claim` | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/97B9FF54D73D7EE50EF7F813987BAA366ECBCD5B44F29AA5291697863079E832) | The second payment validated. The donor agent used the first claim and issued one set of grants. |
| `early-cancellation` | [`tecNO_PERMISSION`](https://testnet.xrpl.org/transactions/B5E82A60002A68446628325C3102EF042D17947678EFA56A9DB56DCF36EE8B6F) | XRPL required the expiry time to pass. |
| `redirect-escrow` | `invalidTransaction` (submit only) | rippled rejected the signed blob during decoding because `EscrowFinish` has no `Destination` field. |
| `wrong-escrow-owner` | [`tecNO_TARGET`](https://testnet.xrpl.org/transactions/4B2CE9D49AFF7F5563DCB7FCDD104F7F983E5DAFFCB90775C87C15EAB7CED1B5) | The wrong owner and sequence pair had no matching escrow. |
| `operator-finish` | [`tesSUCCESS`](https://testnet.xrpl.org/transactions/8EDC59CFBAB4C25DC1629C4B5CB0F819E323A1320CE543E00F2BCEC3DA19FE09) | The operator submitted the finish and the fixed resident received all 100 tUSD. |
| `weather-missing-preimage` | [`tecCRYPTOCONDITION_ERROR`](https://testnet.xrpl.org/transactions/BC8702BB0B9F944EE67F34FA69D974B60BBDB653AA079912DAE518B5130DFF26) | The weather escrow required the matching condition fulfillment. |

The first WebSocket probe timed out on port 51234. The runner connected on port 51233 and completed the scenario. The local Docker socket denied access. All five Compose service definitions passed configuration validation, and the live run used the Node entry points.

Node typechecking and all six tests passed. An independent verification reproduced the donor totals from the saved cards. Editing a paid reading failed verification. The API returned live results for single-source approval and ineligible claims, and both appeared in the transaction ribbon.
