# ReliefWindow

**We can press Pay. We can't change who gets paid.**

Address, amount and return date are fixed when the donor seals it.

[Demo video (4 min)](docs/demo.mp4) · [60-second cut](docs/demo_60s.mp4) · [Pitch slides (PDF)](docs/pitch/ReliefWindow_pitch_16x9.pdf) ([4:3](docs/pitch/ReliefWindow_pitch_4x3.pdf))

ReliefWindow is a relief payout demo for a Tokyo earthquake scenario on the XRP Ledger (XRPL), a public record of transactions. Testnet is its free practice network and uses no real money. A payment database operator can change the recipient later, while XRPL holds the money with the recipient, amount and return date fixed for anyone to check.

## Why we never hold the money

In a disaster, whoever holds the money gets suspected, targeted, or knocked offline - us included. So we never hold it. Donors lock a fixed amount for a fixed resident with a fixed return date. Our operator can press Pay after the checks pass, but cannot redirect the money.

## Why an urban earthquake

Damage in a city earthquake varies from street to street. One street can be badly hit while the next is fine. No single source sees it all. Three independent sources each sign a score for every block, a nominal 50 m cell of the city. They cover ground shaking (`SHAKE`), the share of building footprint without a fire-resistance rating (`FRAGILITY`), and residents' reports (`REPORTS`). Two of the three sources must sign the approval before a block opens for claims. In the committed run, shaking comes from the Tokyo government's published damage estimate and building fire resistance from Japan's PLATEAU city model, for a 300 m area in Kyojima, Sumida City. Resident reports are synthetic. [Data](#data)

## The four required parts

The hackathon organisers require all four parts below.

| Required part | How it works | Where to check |
| --- | --- | --- |
| Damage evidence and identity | A **gate account** is the ledger account that receives claims and controls which blocks can claim. It takes two source signatures to approve a block. An **XRPL Credential** is a record on the ledger that links a resident's wallet to a block. | The Testnet server rejected a single signature on submission with `tefBAD_QUORUM`. That attempt never entered a ledger. A valid credential for a closed block was refused on ledger **368113** with `tecNO_PERMISSION`. [Attack report](attacks_report.json) |
| Rule-based payout | Donors use [published grant rules](rules.json) and lock funds in **escrow**, which holds the grant on the ledger for a fixed recipient. The demo uses **tUSD**, a labelled test token. A separate run also locked [Testnet RLUSD in escrow](#testnet-rlusd-in-escrow). Pay sends an `EscrowFinish` instruction to release the grant. | Pay delivered **100 tUSD** to the fixed recipient on ledger **368140**. The operator's tUSD balance stayed at zero. [Pay result and balances](attacks_report.json) |
| One escrow per donor, with memos | Government, Prefecture and NGO (a non-governmental organisation) each own their own escrows. The demo creates separate escrows for individual grants, so a donor can have several. Each creation has memos, which are transaction notes that link to the donor rule, claim and signed evidence. | See the donor and grant breakdown under `audit.perDonor` and the memo fields in the creation code. [Donor breakdown](demo_report.json) · [Escrow creation](src/escrow.ts) |
| Expiry and return | The donor sets the return date in `CancelAfter`. A **keeper** is any funded wallet that submits `EscrowCancel` after expiry to return the grant to the donor. It can be a wallet outside our team. The demo log calls one keeper “bystander”. | An early cancellation was refused on ledger **368136** with `tecNO_PERMISSION`. After expiry, a keeper returned **60 tUSD** to the Government donor on ledger **368200** with `tesSUCCESS`. [Early cancellation](attacks_report.json) · [Government return](demo_report.json) |

## Run it

### Docker

From the repo root, run the command below with Docker Compose and an internet connection.

```sh
docker compose run --build demo
```

The demo funds fresh wallets on Testnet. It needs no existing wallet or `.env` file. On Linux, if the container cannot write to the folder (`EACCES`), run `LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build demo`. With Colima on macOS, keep the clone inside your home folder, which is the only folder Colima shares by default. A new run replaces the local [demo report](demo_report.json), [attack report](attacks_report.json) and [public evidence](evidence/tokyo.json).

### npm

Use Node.js 22.18 or later in the 22 series, as specified in [package.json](package.json).

```sh
npm ci && npm run demo
```

Use `npm run verify` to rebuild donor totals from validated Testnet history and check the signed evidence. Use `npm run roles` to check the operator's role against the public ledger. Both commands use the public evidence and a Testnet connection.

### Record the demo video

Use Node 22.18+ in the 22 series, Playwright Chromium, Python 3.12 or newer, and `ffmpeg` with `libx264` and `ffprobe` on `PATH`. Set up the recorder from the repository root.

```sh
npm ci
npx playwright install chromium
mkdir -p scripts/video/.work/kokoro
python3 -m venv scripts/video/.work/venv
scripts/video/.work/venv/bin/pip install 'kokoro-onnx==0.6.1'
curl -fL -o scripts/video/.work/kokoro/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -fL -o scripts/video/.work/kokoro/voices-v1.0.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
KOKORO_PYTHON=scripts/video/.work/venv/bin/python npm run video
```

The recorder builds the dashboard and runs a fresh Testnet demo with an NGO grant left to expire after 120 seconds. It stops the API, shows that the health check is refused, and records the validated ledger time passing the return date. A newly funded keeper wallet then returns the grant using only the public evidence. Finally the recorder changes one signed score in a temporary copy of the evidence to show the verifier rejecting it. It saves the video, English captions and the run's public evidence under `docs/`; check that run with `RELIEF_DATA_DIR=docs/demo_evidence npm run verify`. The narration voice is Kokoro-82M (Apache-2.0), a synthetic voice. [Recorder](scripts/video/record.mjs) · [Narration cues](docs/demo_narration.txt) · [Poster](docs/demo_poster.png)

## How it works

1. **Open a block.** The app records each source's signed reading and puts its digital fingerprint on the ledger. It combines the readings and checks the score cutoff off-chain, meaning in the app. The gate account requires two source signatures to approve claims from that block. The operator wallet holds none of those signing roles. [Scoring code](src/evidence.ts) · [Gate setup](src/eligibility.ts)
2. **Check a claim.** The issuer gives the resident a block credential. The resident accepts it and attaches it to a small payment to the gate account as proof of the claim. The ledger checks that the credential is accepted, current and authorised for the gate. The app checks grant limits and holds repeat claims off-chain while the issuer deletes the used credential. [Claim and deletion code](src/demo.ts)
3. **Lock and pay the grant.** Each donor uses `rules.json` off-chain to choose the grant amount and creates an escrow from its own wallet. The operator can submit Pay without ever taking custody of the grant. The finish instruction names the existing escrow, whose recipient and amount are already fixed. [Grant rules](rules.json) · [Escrow code](src/escrow.ts)
4. **Return expired funds.** Once validated ledger time passes the return date, an independent keeper can send unused funds back to the original donor without the ReliefWindow API. The keeper command, `npm run keeper -- --new-wallet`, uses donor addresses from public evidence and Testnet history. [Keeper code](src/keeper.ts)

**Weather top-ups.** After the quake, extra aid can cover exposure to heavy rain or cold. The weather check takes place off-chain and applies only to the extra aid. **x402** is a way to pay for each web request. **t54** is the Testnet service that verifies and settles those payments.

A **preimage** is the secret value that unlocks a conditional top-up escrow. The weather buyer releases it only when both paid readings confirm the forecast hazard. If the readings disagree, the buyer holds it back and a keeper can return the top-up after expiry. [Weather policy](src/weather-policy.ts) · [Committed weather results](demo_report.json)

**Wellbian Labs weather source (optional).** Wellbian Labs runs a weather data market. Set `WEATHER_SOURCE=wellbian` to have our x402 weather vendor read hourly Tokyo data from Wellbian's weather market through its quote, claim and download flow. The vendor signs Wellbian's city-level value together with its upstream metadata, so every block in the same city and hour gets the same value. A reading then counts toward a top-up only when Wellbian's verification flag for that metric is true and the value meets the hazard threshold, and release still needs two paid readings. Today this runs against Wellbian's public sandbox: its values are synthetic, and its claim step takes a placeholder transaction hash, so nothing is paid to Wellbian. The XRPL x402 payments go to our own weather vendor, not to Wellbian. Live access needs an access credential from Wellbian. The sandbox prices its quotes in USDT, while Wellbian's site says purchases settle in XRP on the XRP Ledger. We have not made a live purchase. The recorded Testnet run uses our synthetic per-block weather field. To inspect one sandbox hour, run `npm run weather:wellbian -- --from 2026-12-01 --to 2026-12-02 --hour 2026-12-01T03:00:00Z --var rain`; add `--fixture` to use the captured responses offline. [Wellbian client](src/x402/wellbian.ts) · [Tests](test/wellbian.test.ts)

## The dashboard

Run `docker compose up --build api` and open `http://127.0.0.1:3000`. With a local npm install, run `npm run ui:build && npm run api` and open the same address. Screenshots: [default](docs/screens/01-default-navy.png) · [closed block](docs/screens/02-closed-block.png) · [Try result](docs/screens/03-try-result.png) · [Japanese](docs/screens/04-japanese.png) · [dark](docs/screens/05-dark.png) · [ink](docs/screens/06-ink.png) · [1280×800](docs/screens/07-default-1280x800.png) · [Japanese 1280×800](docs/screens/08-japanese-1280x800.png)

- Select a square on the map to see the signed readings and why the block opened or stayed closed. The committed run shows both reasons to stay closed. One block scored below the cutoff. Another scored 77.4 out of 100 against a cutoff of 60 but had only one approval signature. [Block records](demo_report.json)
- The centre shows the source signatures and the Pay button for the fixed recipient. The right panel shows the recorded Testnet checks and offers **Try** buttons. Live replays need the matching wallets from a demo run in your local environment. The Pay replay uses a separate 0.01 Testnet XRP escrow. [Replay code](src/replay.ts)
- Select a donor to see what it locked, paid, recovered and still has locked. The transaction strip shows example steps from validated history. The right panel labels attempts that never entered a ledger. [Dashboard code](ui/src/main.tsx)

## Testnet evidence

The committed run started on 10 December 2026 and took 8 minutes 36 seconds. It recorded **91 attempts**, of which **89** appeared in validated ledgers. Of those, **81** were `tesSUCCESS` and **8** recorded a refusal with a `tec` result. The other two attempts were rejected at submission and never entered a ledger. [Transactions](demo_report.json) · [Result counts](demo_report.json)

| What the demo tried | Result | Where it happened |
| --- | --- | --- |
| `single-source-approval` — open a block with one source signature | `tefBAD_QUORUM` | Testnet server at submission |
| `ineligible-claimant` — claim with a valid credential for a closed block | `tecNO_PERMISSION` | Validated ledger 368113 |
| `duplicate-claim` — reuse the credential after the issuer deleted it on ledger 368115 | `tecBAD_CREDENTIALS` | Validated ledger 368121 |
| `early-cancellation` — cancel before the return date | `tecNO_PERMISSION` | Validated ledger 368136 |
| `redirect-escrow` — add a recipient to an escrow finish request | `invalidTransaction` | Testnet server at submission |
| `wrong-escrow-owner` — finish using the wrong owner address | `tecNO_TARGET` | Validated ledger 368138 |
| `operator-finish` — send Pay for the fixed recipient | `tesSUCCESS` | Validated ledger 368140 |
| `weather-missing-preimage` — release a top-up without its secret | `tecCRYPTOCONDITION_ERROR` | Validated ledger 368158 |

The [attack report](attacks_report.json) records whether each result was validated and links to the transactions that were. Under `claimTests`, the [demo report](demo_report.json) also shows refusals for a missing credential (`tecNO_PERMISSION`), an unaccepted credential (`tecBAD_CREDENTIALS`) and an expired credential (`tecEXPIRED`).

| Donor | Locked (tUSD) | Paid (tUSD) | Returned (tUSD) | Still locked (tUSD) |
| --- | ---: | ---: | ---: | ---: |
| Government | 160 | 100 | 60 | 0 |
| Prefecture | 150 | 130 | 20 | 0 |
| NGO | 50 | 50 | 0 | 0 |

For each donor, the verifier checks that the amount locked equals the amount paid, returned and still locked added together. The buyer settled four weather readings through t54. Both rain readings confirmed exposure, so the resident received a **20 tUSD** top-up. The cold readings disagreed, so a keeper returned that **20 tUSD** top-up to the Prefecture after expiry. [Donor totals](demo_report.json) · [Weather readings and returns](demo_report.json)

In the separate Tokyo open data run recorded for the video, the API was stopped and the health check got a refused connection. A fresh keeper wallet returned **50 tUSD** to the NGO with a successful `EscrowCancel`. The video shows this run. [Demo video](docs/demo.mp4) · [60-second cut](docs/demo_60s.mp4) · [Captions](docs/demo_captions.srt) · [Public evidence](docs/demo_evidence/)

### Testnet RLUSD in escrow

A separate XRPL Testnet run bought **25 RLUSD** from the XRP/RLUSD AMM and locked **10 RLUSD** in each of two escrows. An operator wallet released one to the resident with `EscrowFinish`, and the operator's RLUSD balance stayed at zero. After expiry, a keeper wallet returned the other to the donor with `EscrowCancel`. All 11 transactions were `tesSUCCESS` in validated ledgers. The committed ReliefWindow run above still uses tUSD. [Scripts, evidence and check output](docs/rlusd/) · re-check with `node docs/rlusd/verify.mjs`

## Data

`DAMAGE_SOURCE=tokyo-open-data` is the default for new demo runs. `SHAKE` uses the Tokyo Metropolitan Government's 2022 damage estimate for an M7.3 earthquake directly beneath eastern central Tokyo (都心東部直下地震), published per 50 m mesh. It is a scenario estimate, not a record of a real earthquake. `FRAGILITY` uses the fire-resistance classes of Sumida City buildings in PLATEAU, the national 3D city model published by Japan's Ministry of Land, Infrastructure, Transport and Tourism (MLIT). We do not treat it as a measure of wooden or structurally weak buildings. Resident reports, residents and their credentials are synthetic. Weather is synthetic by default and uses Wellbian when `WEATHER_SOURCE=wellbian` is set.

- **SHAKE** subtracts 4.5 from the JMA scenario intensity, divides by 2, clamps the result to 0–1, then multiplies by 100 and rounds to the nearest integer.
- **FRAGILITY** is the rounded percentage of building footprint without a fire-resistance rating, using class 1003 area over the combined area of classes 1001–1003 and requiring at least five buildings in those classes for selection.

Within this 300 m area the scenario shaking differs little (JMA 6.35 to 6.54). The blocks differ mostly by building stock. The points and block scores are our own calculation from these public values; neither the Tokyo government nor MLIT scored these blocks.

The 12-digit mesh code starts with an 8-digit JIS X 0410 third-level mesh, then adds two digits each for row and column (00–19, a 1/20 split in each direction). Rows run south to north and columns west to east, an orientation inferred from intensity smoothness across mesh borders. Public runs use the mesh code as the block ID throughout. The resulting `RES:` credential type is 16 bytes and fits XRPL's 64-byte limit.

The data is bundled locally. Use `DAMAGE_SOURCE=synthetic` to generate the original demo, or `DAMAGE_SOURCE=synthetic npm run verify -- --offline` to check the committed run’s signed cards without Testnet. The full verifier also checks ledger anchors, claims and settlement. [Data and derivation](docs/DATA.md)

出典：東京都総務局『震度分布・液状化（令和4年度首都直下型地震等による東京の被害想定結果） 計測震度50mメッシュ別_都心東部直下地震』（https://www.opendata.metro.tokyo.lg.jp/soumu/2_keisokusinndo50m_tosinntoubutyokka.csv）を加工して作成。Licensed under CC BY 4.0 International (https://creativecommons.org/licenses/by/4.0/), Tokyo Metropolitan Government.

出典：国土交通省 PLATEAUウェブサイト (https://www.mlit.go.jp/plateau/) を加工して作成。PLATEAU data is offered under terms compatible with CC BY 4.0; copyright in the 3D city models belongs to the local governments concerned.

## Assumptions and threat model

### What you still have to trust

- The source teams report honestly and keep their keys separate. Two dishonest sources acting together could open a block in the gate account. The public verifier checks the signatures and recomputes the scores. It has no direct way to observe damage.
- The two-of-three approval binds the gate account, not the money. The ledger refuses a claim from a block the gate has not approved, but an escrow cannot see that approval. The link from approval to claim to escrow is checked by the public verifier after the fact, not by the ledger when the escrow is created.
- The issuer gives credentials to the right residents and deletes each used credential right after the first valid claim. The ledger refused the repeat claim because the deletion had already validated. A still-valid or newly issued credential can allow another claim. While deletion is pending, the app holds repeat claims off-chain.
- Our software picks who gets each grant. For each donor it takes a resident's earliest valid claim and applies the published tiers and caps, off-ledger. The recipient is fixed only when the donor's wallet creates the escrow, and the ledger cannot stop a donor wallet from locking funds for someone else. The public verifier rejects the whole audit if any donor escrow lacks memos that link it to that resident's earliest validated claim from an approved block, with the matching evidence card, tier and rule amount. We have not run a test that forges such an escrow. The verifier cannot judge which eligible residents should be paid first when money runs short. Once an escrow is locked, the operator cannot change the recipient.
- The weather vendor reports honestly. Our weather buyer process creates and holds the preimage, and keeps it secret until both readings confirm exposure. A dishonest buyer could release a top-up without two agreeing readings. The ledger checks for the secret when the top-up is released, and the verifier checks that each release came after two confirmed paid readings were anchored. Base grants carry no secret, and the verifier rejects any base grant that has one.
- A funded keeper must submit the return after expiry. The operator and the API can be offline when this happens.

Refunds go to whoever created the escrow. Each donor creates its escrows from its own wallet, so an expired grant returns to that donor, not to the operator; the Government's 60 tUSD came back on ledger **368200**. The demo creates separate wallets for these roles, including the donor wallets, in one test environment, and our scripts sign for them. The public role audit checks how those accounts are configured and used. Real independence would depend on who controls their keys. [Role audit code](src/roles.ts)

## What production would need

- An accountable credential issuer, a way for residents to correct mistakes or appeal, and privacy safeguards for residence data.
- Independent source operators, secure key storage and recovery, and a review of damage scoring and grant rules.
- Multiple independent keepers, monitoring for overdue returns, and a budget for ledger fees and account reserves.
- A review of real asset and issuer support, security, operations and applicable compliance requirements before handling real funds.
- Live weather data for the top-ups: a Wellbian Labs access credential, a paid purchase on Wellbian's terms, and a past or current date range whose readings Wellbian has verified. The sandbox flow above is already integrated and tested.

## HTTP API

The local dashboard uses the same server. The routes are in [src/api.ts](src/api.ts).

| Request | Response |
| --- | --- |
| `GET /health` | Whether the API is running. |
| `GET /state` | Blocks, evidence, claims and donor totals from a validated snapshot. |
| `GET /block/:id` | Signed readings, approval or reason a block stayed closed. Use the block ID shown on the map. |
| `GET /roles` | Checks of the operator's role and the other ledger accounts. |
| `GET /trust` | Testnet results, app checks and the assumptions shown on the dashboard. |
| `GET /tx` | Recent validated transactions and attempts rejected at submission. The default is 50 entries. Set `limit` from 1 to 100. |
| `POST /attack/:name` | Replays a named Testnet check using the matching local demo wallets. Use a name from the [Testnet evidence table](#testnet-evidence), for example `POST /attack/operator-finish`. |

## Limits

The earthquake is the Tokyo government's scenario estimate, not a real event. Resident data is synthetic. Weather readings are simulated by default. The demo does no real identity checks and uses no real government IDs or real funds. The tUSD token is for Testnet only. Live verification and replays depend on Testnet availability and retained ledger history. The committed JSON reports can be read offline.
