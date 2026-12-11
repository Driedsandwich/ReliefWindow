# ReliefWindow

**We can press Pay. We can't change who gets paid.**

Once a donor locks a grant, its recipient, amount and return date are fixed.

[Demo video (4 min)](docs/demo.mp4) · [60-second cut](docs/demo_60s.mp4) · [Pitch slides (PDF)](docs/pitch/ReliefWindow_pitch_16x9.pdf) ([4:3](docs/pitch/ReliefWindow_pitch_4x3.pdf))

ReliefWindow is a relief payout demo for a Tokyo earthquake scenario on the XRP Ledger (XRPL), a public record of transactions. It runs on XRPL Testnet, the free practice network, with no real money. Each grant waits in an **escrow**, a ledger record that holds the money for one fixed recipient until it is paid or returned. Unlike a recipient field in a private payment database, an escrow's recipient, amount and return date sit fixed on the public ledger, where anyone can check them.

![ReliefWindow dashboard: a map of city blocks in Kyojima, the signed scores for one block, its approval signatures, the Pay button for the fixed recipient and the ledger's results](docs/screens/07-default-1280x800.png)

**What you can check on Testnet**

Ledger numbers below come from the **committed run**, the Testnet run whose results are in this repository. The demo video shows a separate run.

- **Fixed at lock.** Pay releases a grant only to the recipient already in its escrow, for the amount already in it. Pay uses XRPL's `EscrowFinish` instruction, which has no recipient field. When our test added one to a Pay request, the Testnet server rejected it at submission (`invalidTransaction`).
- **Attacks refused on the ledger.** The ledger refused a claim from a city block that had not been approved, a repeat claim using a deleted credential and an early cancellation, in validated (confirmed) ledgers 368113, 368121 and 368136.
- **Testnet RLUSD too.** A separate run locked 10 RLUSD, the Testnet version of Ripple's US dollar stablecoin, in each of two escrows. One was paid to the resident and the other returned to the donor after expiry. [RLUSD run](#testnet-rlusd-in-escrow)
- **Public 50 m data.** Each block is a nominal 50 m cell of the city grid. Blocks in Kyojima, a district of Sumida City, use the Tokyo government's 2022 shaking estimate per 50 m mesh and building data from PLATEAU, Japan's national 3D city model.
- **A public verifier rebuilds from the ledger.** Our verifier script, `npm run verify`, rebuilds each donor's totals from validated Testnet history.

Block scores on the dashboard are our own calculation from this public data; neither the Tokyo government nor Japan's Ministry of Land, Infrastructure, Transport and Tourism (MLIT) scored these blocks.

## Why we never hold the money

In a disaster, whoever holds the money gets suspected, targeted, or knocked offline - us included. So we never hold it. Donors lock a fixed amount for a fixed resident with a fixed return date. Our operator can press Pay once a claim passes the eligibility checks below, but cannot redirect the money.

## Why an urban earthquake

Damage in a city earthquake varies from street to street. One street can be badly hit while the next is fine. No single source sees it all. For every block, three source roles each sign a score with their own key. They cover ground shaking (`SHAKE`), the share of building footprint without a fire-resistance rating, meaning neither fireproof nor quasi-fireproof (`FRAGILITY`), and residents' reports (`REPORTS`). Two of the three sources must also sign the block's approval on the ledger before it opens for claims. In the committed run, shaking comes from the Tokyo government's published damage estimate and building fire resistance from Japan's PLATEAU city model, for a 300 m area in Kyojima, Sumida City. There the scenario shaking differs little (6.35 to 6.54 on the Japan Meteorological Agency (JMA) seismic intensity scale, which runs from 0 to 7), so the blocks differ mostly by their buildings. Resident reports are synthetic, and in this demo our scripts sign for all three roles. [Data](#data)

## How the damage oracle decides

Our damage oracle, the step that scores each block's damage, fuses the three signed sources into one score per block. It weights each source by a published, fixed weight, so anyone can recompute why a block was flagged, and the dashboard's left panel shows why each block opened or stayed closed. The weights are a fixed rule, not a trained model, so the same inputs always give the same score.

- **Score.** 0.5 × `SHAKE` + 0.3 × `FRAGILITY` + 0.2 × `REPORTS`, out of 100. A block opens for claims once it scores at least 60 and two of the three sources sign its approval. In each donor's rules, blocks scoring at least 60 but under 80 get the medium grant and blocks at 80 or above get the high grant. [Weights](src/damage.ts) · [Scoring code](src/evidence.ts)
- **Why this block.** Each block has a signed evidence card, the signed record of its readings and score. The card also shows the score with each source left out, recomputed from the other two sources with their weights scaled to add up to 100, so you can see which source moved the decision.
- **Buy weather data only when it can change the top-up decision.** Weather never opens a block. For approved blocks, a weather check can add extra aid for heavy rain or cold. Our weather buyer, an automated agent that pays per request with x402 (a way to pay for each web request), buys readings only when a block's forecast is near a hazard threshold: within 1 mm/h of the 10 mm/h rain threshold, or within 1 °C of the 2 °C cold threshold. In the committed run it made 8 weather checks, bought readings for 2 of them and skipped the other 6. Forecasts in this run are synthetic. [Weather policy](src/weather-policy.ts)

## The four required parts

The brief of the XRPL Hackathon at Blockchain Kaigi 2026 asks every entry to show four parts and to address four failure modes. The table uses the brief's names for both. Each failure mode is in brackets after the part that addresses it.

| Required part | How it works | Where to check |
| --- | --- | --- |
| Verified eligibility (Targeting and leakage) | A **gate account** is the ledger account that receives claims and controls which blocks can claim. It takes two source signatures to approve a block. An **XRPL Credential** is a record on the ledger, created by an issuer account, that links a resident's wallet to a block. Before a claim counts, the ledger checks that the resident accepted the credential, that it has not expired and that the gate accepts its issuer and type. The credential stands in for the brief's mock government digital identity check: an issuer vouches that a wallet belongs to a resident of one block. In this demo our script is the issuer and the residents are synthetic, so the issuer checks no one's identity ([what production needs](#what-production-would-need)). | The Testnet server rejected a single signature on submission with `tefBAD_QUORUM`. That attempt never entered a ledger. A valid credential for a closed block was refused on ledger **368113** with `tecNO_PERMISSION`. [Attack report](attacks_report.json) |
| Programmable disbursement (Speed) | Donors use [published grant rules](rules.json) and lock funds in **escrow**, which holds the grant on the ledger for a fixed recipient. The demo uses **tUSD**, a labelled test token issued by the demo for Testnet only. A separate run also locked [Testnet RLUSD](#testnet-rlusd-in-escrow), the Testnet version of Ripple's US dollar stablecoin, in escrow. Pay sends an `EscrowFinish` instruction to release the grant. | Pay delivered **100 tUSD** to the fixed recipient on ledger **368140**. The operator's tUSD balance stayed at zero. [Pay result and balances](attacks_report.json) · The RLUSD run released 10 RLUSD the same way. [RLUSD run](#testnet-rlusd-in-escrow) · The whole committed run, including every claim and Pay, took 8 minutes 36 seconds. [Transactions](demo_report.json) |
| Layered donor flows: separate escrows per donor, with memos (Donor opacity) | Three demo donors, labelled Government, Prefecture and NGO (a non-governmental organisation), each lock grants from their own wallet under their own rule, so there is no shared pool and an expired grant returns to the donor that locked it. The rules differ: for a medium block the Government grants 60 tUSD, the Prefecture 40 and the NGO 25; for a high block 100, 70 and 50; each donor also caps what one household can receive from it (180, 100 and 60 tUSD), but the demo does not yet count a household's earlier grants against the cap ([what production needs](#what-production-would-need)). The demo creates one escrow per grant, so a donor can have several. In the committed run one resident had grants locked by all three donors, each in its own escrow. Each creation has memos, which are transaction notes that link to the donor rule, claim and signed evidence. | See the donor and grant breakdown under `audit.perDonor` and the memo fields in the creation code. [Donor breakdown](demo_report.json) · [Escrow creation](src/escrow.ts) |
| Expiry and reversion (Idle capital) | The donor sets the return date in `CancelAfter`, the time after which the grant can be returned. A **keeper** is any funded wallet that submits `EscrowCancel` after expiry to return the grant to the donor. It can be a wallet outside our team. The demo log calls one keeper “bystander”. | An early cancellation was refused on ledger **368136** with `tecNO_PERMISSION`. After expiry, a keeper returned **60 tUSD** to the Government donor on ledger **368200** with `tesSUCCESS`. [Early cancellation](attacks_report.json) · [Government return](demo_report.json) |

**What runs off the ledger.** The ledger enforces the two-of-three block approval on the gate account (an escrow cannot see that approval), the credential check, the fixed recipient and amount, and the return date. The app does three things off the ledger: it computes each block's score, applies the grant rules (amounts, caps and one grant per resident), and runs the weather checks. The public verifier re-checks the scores, the grant amounts and the weather releases against ledger history and the signed evidence.

## Run it

### Docker

From the repo root, run the command below with Docker Compose and an internet connection.

```sh
docker compose run --build demo
```

The demo funds fresh wallets on Testnet. It needs no existing wallet or `.env` file. On Linux, if the container cannot write to the repository folder (`EACCES`), run `LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build demo`. With Colima on macOS, keep the clone inside your home folder, which is the only folder Colima shares by default. A new run overwrites your local copies of the [demo report](demo_report.json), [attack report](attacks_report.json) and [public evidence](evidence/tokyo.json).

### npm

Use Node.js 22.18 or a later 22.x release, as specified in [package.json](package.json).

```sh
npm ci && npm run demo
```

Use `npm run verify` to rebuild donor totals from validated Testnet history and check the signed evidence. Use `npm run roles` to check the operator's role against the public ledger. Both commands use the public evidence and a Testnet connection.

## How it works

The diagram follows a grant from a block's signed readings to Pay, or to its return if no one pays it before the return date. Notes that start with "Off the ledger" mark steps our app takes outside the ledger; the other notes show what the ledger enforces and what the verifier re-checks. Weather top-ups are left out here and described below.

```mermaid
sequenceDiagram
    participant S as Three sources
    participant A as ReliefWindow app
    participant I as Credential issuer
    participant R as Resident
    participant X as XRPL Testnet
    participant D as Donor wallet
    participant K as Keeper
    participant V as Public verifier

    S->>X: Anchor a hash of each signed block reading
    Note over A: Off the ledger: score the block<br/>(it needs at least 60)
    S->>X: Two of three sources sign the block's<br/>approval on the gate account
    I->>X: Credential links the resident's wallet to the block
    R->>X: Accept the credential, then claim at the gate account
    Note over X: Ledger checks the credential<br/>and the block's approval
    I->>X: Delete the used credential
    Note over A: Off the ledger: pick each resident's<br/>earliest valid claim and the grant<br/>from rules.json
    D->>X: EscrowCreate, with memos linking<br/>the claim and evidence card
    Note over X,D: Recipient, amount and return date are now fixed
    alt Paid before the return date
        A->>X: Pay sends EscrowFinish,<br/>which has no recipient field
        Note over R,X: Any account may send EscrowFinish,<br/>including the resident
        X-->>R: Grant delivered to the fixed recipient
    else Not paid by the return date
        K->>X: EscrowCancel after the return date
        X-->>D: Grant returns to the donor
    end
    V->>X: Read validated history
    Note over V: Re-check signatures, scores,<br/>claim links, amounts and donor totals
```

1. **Open a block.** The app records each source's signed reading and puts its digital fingerprint (a hash) on the ledger. The app combines the readings and checks the score cutoff off-chain, meaning in the app. The gate account requires two source signatures to approve claims from that block. The operator wallet holds none of those signing roles. [Scoring code](src/evidence.ts) · [Gate setup](src/eligibility.ts)
2. **Check a claim.** The issuer account gives the resident a credential for that block. The resident accepts it and attaches it to a small payment to the gate account as proof of the claim. The ledger checks that the credential is accepted, current and authorised for the gate. The app checks grant limits off-chain. It also holds a second claim from the same resident until the issuer's deletion of the used credential is validated. After that, the ledger itself refuses the reused credential. [Claim and deletion code](src/demo.ts)
3. **Lock and pay the grant.** Each donor uses `rules.json` off-chain to choose the grant amount and creates an escrow from its own wallet. The operator can submit Pay without ever taking custody of the grant. The finish instruction names the existing escrow, whose recipient and amount are already fixed. [Grant rules](rules.json) · [Escrow code](src/escrow.ts)
4. **Return expired funds.** Once validated ledger time passes the return date, an independent keeper can send unused funds back to the original donor without the ReliefWindow API. The keeper command, `npm run keeper -- --new-wallet`, uses donor addresses from public evidence and Testnet history. [Keeper code](src/keeper.ts)

**Weather top-ups.** Weather never opens a block; it only adds extra aid. After the quake, extra aid can cover exposure to heavy rain or cold. The weather check takes place off-chain and applies only to the extra aid. **x402** is a way to pay for each web request. **t54** is the Testnet service that verifies and settles those payments. For each check it buys, our weather buyer pays our own weather vendor through x402 for two separate readings. In the committed run both rain readings agreed and the resident received a **20 tUSD** top-up, while the cold readings disagreed and that top-up went back to the Prefecture after expiry.

A **preimage** is the secret value that unlocks a conditional top-up escrow. The weather buyer releases it only when both paid readings confirm the forecast hazard. If the readings disagree, the buyer holds it back and a keeper can return the top-up after expiry. [Weather policy](src/weather-policy.ts) · [Committed weather results](demo_report.json)

**Wellbian Labs weather source (optional).** Wellbian Labs runs a weather data market. Set `WEATHER_SOURCE=wellbian` to have our x402 weather vendor read hourly Tokyo data from Wellbian's weather market through its quote, claim and download flow. [Details](#wellbian-weather-source) · [Wellbian client](src/x402/wellbian.ts) · [Tests](test/wellbian.test.ts)

## The dashboard

Run `docker compose up --build api` and open `http://127.0.0.1:3000`. With a local npm install, run `npm run ui:build && npm run api` and open the same address. Screenshots: [default](docs/screens/01-default-navy.png) · [closed block](docs/screens/02-closed-block.png) · [Try result](docs/screens/03-try-result.png) · [Japanese](docs/screens/04-japanese.png) · [dark](docs/screens/05-dark.png) · [ink](docs/screens/06-ink.png) · [1280×800](docs/screens/07-default-1280x800.png) · [Japanese 1280×800](docs/screens/08-japanese-1280x800.png)

- Select a square on the map to see the signed readings and why the block opened or stayed closed. The committed run shows both ways a block can stay closed. One block scored below the cutoff. Another scored 77.4 out of 100 against a cutoff of 60 but had only one approval signature. [Block records](demo_report.json)
- The centre shows the source signatures and the Pay button for the fixed recipient. The right panel shows the recorded Testnet checks and offers **Try** buttons. Live replays need the matching wallets from a demo run in your local environment. The Pay replay uses a separate 0.01 Testnet XRP escrow. [Replay code](src/replay.ts)
- Select a donor to see what it locked, paid, recovered and still has locked. The transaction strip shows example steps from validated history. The right panel labels attempts that never entered a ledger. [Dashboard code](ui/src/main.tsx)

## Testnet evidence

The repository holds four separate Testnet runs, each with its own evidence.

| Run | Token | What it shows | Evidence |
| --- | --- | --- | --- |
| Committed run, 10 December 2026 | tUSD | All tables and ledger numbers in this section, except the RLUSD and forged escrow checks below. The NGO's 50 tUSD was paid out, so nothing returned to it. | [Demo report](demo_report.json) · [Attack report](attacks_report.json) |
| Video run | tUSD | The API is stopped and a fresh keeper returns the NGO's 50 tUSD after expiry. | [Public evidence](docs/demo_evidence/) |
| RLUSD run | Testnet RLUSD | One release and one return of 10 RLUSD each. | [RLUSD evidence](docs/rlusd/) |
| Forged escrow run | tUSD | A donor locks a grant for someone with no valid claim, and the verifier rejects the whole run. | [Forged escrow check](#forged-escrow-check) |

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

The [attack report](attacks_report.json) records whether each result was validated and links to each validated transaction. Under `claimTests`, the [demo report](demo_report.json) also shows refusals for a missing credential (`tecNO_PERMISSION`), an unaccepted credential (`tecBAD_CREDENTIALS`) and an expired credential (`tecEXPIRED`).

| Donor | Locked (tUSD) | Paid (tUSD) | Returned (tUSD) | Still locked (tUSD) |
| --- | ---: | ---: | ---: | ---: |
| Government | 160 | 100 | 60 | 0 |
| Prefecture | 150 | 130 | 20 | 0 |
| NGO | 50 | 50 | 0 | 0 |

For each donor, the verifier checks that the amount locked equals the amount paid, returned and still locked added together. For the 2 weather checks it bought, the buyer settled four paid readings through t54, two per check. Both rain readings confirmed exposure, so the resident received a **20 tUSD** top-up. The cold readings disagreed, so a keeper returned the cold-weather **20 tUSD** top-up to the Prefecture after expiry. [Donor totals](demo_report.json) · [Weather readings and returns](demo_report.json)

The video run is a separate run, also on the Tokyo open data. In it, the API was stopped and the health check got a refused connection. A fresh keeper wallet returned **50 tUSD** to the NGO with a successful `EscrowCancel`. The video shows this run. [Demo video](docs/demo.mp4) · [60-second cut](docs/demo_60s.mp4) · [Captions](docs/demo_captions.srt) · [Public evidence](docs/demo_evidence/)

### Testnet RLUSD in escrow

A separate XRPL Testnet run bought **25 RLUSD** from the XRP/RLUSD AMM (the ledger's built-in exchange pool) and locked **10 RLUSD** in each of two escrows. An operator wallet released one to the resident with `EscrowFinish`, and the operator's RLUSD balance stayed at zero. After expiry, a keeper wallet returned the other to the donor with `EscrowCancel`. All 11 transactions, including four faucet payments (free Testnet funding) and two trust lines (the permission a wallet gives before it can hold a token), were `tesSUCCESS` in validated ledgers. The committed ReliefWindow run above still uses tUSD. [Scripts, evidence and check output](docs/rlusd/) · re-check with `node docs/rlusd/verify.mjs`

### Forged escrow check

The ledger cannot stop a donor wallet from locking funds for someone else, so we tested what the public verifier does when that happens. A separate Testnet run repeated the full demo, and the verifier accepted it. The Government wallet then locked **100 tUSD** for the resident whose block stayed closed and whose claim the gate had refused on ledger **381189**, copying the memos of its real grant to an eligible resident. The ledger accepted this [forged escrow](https://testnet.xrpl.org/transactions/A50BC403BD7802C92B08AECAFC9CCD3A8570DFA80ADFBC951C3AC0AB9E71D2A8) on ledger **381285** with `tesSUCCESS`. Run again on the same history, the verifier rejected the whole audit: the escrow "lacks a preceding eligible claim and evidence card". After expiry, a keeper returned the 100 tUSD to the Government on ledger **381304**. [Forge script](docs/forge/forge.ts) · [Forge report](docs/forge/run/forge_report.json) · [Verifier output](docs/forge/verification.txt) · re-check with `RELIEF_DATA_DIR=docs/forge/run npm run verify`, which should fail with the same message

## Data

`DAMAGE_SOURCE=tokyo-open-data` is the default for new demo runs. `SHAKE` uses the Tokyo Metropolitan Government's 2022 damage estimate for an M7.3 earthquake directly beneath eastern central Tokyo (都心東部直下地震), published per 50 m mesh. It is a scenario estimate, not a record of a real earthquake. `FRAGILITY` uses the fire-resistance classes of Sumida City buildings in PLATEAU, the national 3D city model published by Japan's Ministry of Land, Infrastructure, Transport and Tourism (MLIT). It measures only the share of building footprint that is neither fireproof nor quasi-fireproof, leaving out buildings of unknown class. Resident reports, residents and their credentials are synthetic. Weather is synthetic by default and uses Wellbian when `WEATHER_SOURCE=wellbian` is set.

- **SHAKE** subtracts 4.5 from the JMA scenario intensity, divides by 2, clamps the result to 0–1, then multiplies by 100 and rounds to the nearest integer.
- **FRAGILITY** is the rounded percentage of building footprint without a fire-resistance rating. PLATEAU sorts buildings by fire-resistance class: fireproof (1001), quasi-fireproof (1002) and other (1003). We divide the class 1003 area by the combined area of classes 1001–1003, leave out buildings of unknown class (1011), and score only blocks with at least five buildings in classes 1001–1003.

Within this 300 m area the scenario shaking differs little (JMA 6.35 to 6.54). The blocks differ mostly by building stock. The points and block scores are our own calculation from these public values; neither the Tokyo government nor MLIT scored these blocks.

The 12-digit mesh code starts with an 8-digit JIS X 0410 third-level mesh (Japan's standard grid of cells about 1 km across), then adds two digits each for row and column (00–19, a 1/20 split in each direction). Rows run south to north and columns west to east, an orientation inferred from intensity smoothness across mesh borders. Public runs use the mesh code as the block ID throughout, including inside each resident's credential: its type is `RES:` plus the 12-digit code, 16 bytes in all, within XRPL's 64-byte limit for credential types.

The data is bundled locally. Use `DAMAGE_SOURCE=synthetic` to generate the earlier fully synthetic demo data, or `npm run verify -- --offline` to check the committed run’s signed cards without Testnet. The full verifier also checks ledger anchors, claims and settlement. [Data and derivation](docs/DATA.md)

出典：東京都総務局『震度分布・液状化（令和4年度首都直下型地震等による東京の被害想定結果） 計測震度50mメッシュ別_都心東部直下地震』（https://www.opendata.metro.tokyo.lg.jp/soumu/2_keisokusinndo50m_tosinntoubutyokka.csv）を加工して作成。Licensed under CC BY 4.0 International (https://creativecommons.org/licenses/by/4.0/), Tokyo Metropolitan Government.

出典：国土交通省 PLATEAUウェブサイト (https://www.mlit.go.jp/plateau/) を加工して作成。PLATEAU data is offered under terms compatible with CC BY 4.0; copyright in the 3D city models belongs to the local governments concerned.

### Wellbian weather source

Our weather vendor signs Wellbian's city-level value together with its upstream metadata, so every block in the same city and hour gets the same value. A reading then counts toward a top-up only when Wellbian's verification flag for that metric is true and the value meets the hazard threshold, and release still needs two separate paid readings. Today this runs against Wellbian's public sandbox: its values are synthetic, and its claim step takes a placeholder transaction hash, so nothing is paid to Wellbian. The XRPL x402 payments go to our own weather vendor, not to Wellbian. Live access needs an access credential from Wellbian. The sandbox's `priceUsdt` field is a US dollar list price, not a USDT payment: Wellbian confirmed that live purchases are paid in XRP on the XRP Ledger mainnet, and that Testnet payments are not accepted. The recorded Testnet run uses our synthetic per-block weather field. To inspect one sandbox hour, run `npm run weather:wellbian -- --from 2026-12-01 --to 2026-12-02 --hour 2026-12-01T03:00:00Z --var rain`; add `--fixture` to use the captured responses offline.

## Assumptions and threat model

### What you still have to trust

The core promise needs no trust in us: once a donor locks a grant, its recipient, amount and return date cannot change. Each point below starts with what the ledger or the public verifier checks, then states what you still have to trust.

- The public verifier checks the signatures and recomputes the scores. It has no direct way to observe damage. You trust that the source teams report honestly and keep their keys separate. Two dishonest sources acting together could open a block in the gate account.
- The ledger refuses a claim from a block the gate has not approved, but an escrow cannot see that approval. The link from approval to claim to escrow is checked by the public verifier after the fact, not by the ledger when the escrow is created. The two-of-three approval controls the gate account, not the money.
- The ledger refused the repeat claim because the deletion had already validated. While deletion is pending, the app holds repeat claims off-chain. You trust that the issuer gives credentials to the right residents and deletes each used credential right after the first valid claim. A still-valid or newly issued credential can allow another claim.
- Once an escrow is locked, the operator cannot change the recipient. Each donor escrow must carry memos that link it to the resident's earliest validated claim from an approved block, the matching evidence card, the tier and the rule amount. If any escrow fails this check, the public verifier rejects the whole audit; a [forged escrow check](#forged-escrow-check) on Testnet showed one such case. Inside the app, our software picks who gets each grant. For each donor it takes a resident's earliest valid claim and applies the published tiers and caps, off-ledger. The recipient is fixed only when the donor's wallet creates the escrow, and the ledger cannot stop a donor wallet from locking funds for someone else. The verifier cannot judge which eligible residents should be paid first when money runs short.
- The ledger checks for the secret when the top-up is released, and the verifier checks that each release came after two confirmed paid readings were anchored. Base grants carry no secret, and the verifier rejects any base grant that has one. You trust that the weather vendor reports honestly. Our weather buyer process creates and holds the preimage, and keeps it secret until both readings confirm exposure. A dishonest buyer could release a top-up without two agreeing readings.
- A funded keeper must submit the return after expiry. The operator and the API can be offline when this happens.
- Issued tokens also depend on their issuer. Under XRPL's token escrow rules, if the issuer deep-freezes the recipient's trust line, which blocks it from sending or receiving the token, Pay fails (`tecFROZEN`) but the grant can still return after expiry. Clawback, the issuer taking tokens back from a holder, cannot reach tokens while they sit in escrow. Our tUSD issuer is a separate demo account, not the operator, and it has not enabled clawback. The same issuer rules apply to RLUSD. [XLS-85 token escrow](https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0085-token-escrow/README.md)

Refunds go to whoever created the escrow. Each donor creates its escrows from its own wallet, so an expired grant returns to that donor, not to the operator; the Government's 60 tUSD came back on ledger **368200**. The demo creates separate wallets for these roles, including the donor wallets, in one test environment, and our scripts sign for them. The public role audit checks how those accounts are configured and used. Real independence would depend on who controls their keys. [Role audit code](src/roles.ts)

## What production would need

- An accountable credential issuer, a way for residents to correct mistakes or appeal, including residents of blocks that score below the cutoff, and privacy safeguards for residence data.
- A way for residents to claim during a disaster, such as wallets set up in advance, help from shelter staff, claims sent once networks return, recovery for lost phones and a way to spend the grant. The demo has no resident app; its dashboard is for operators and reviewers.
- A shared record of grants for each household, so caps count earlier grants and grants from other donors.
- Independent source operators, secure key storage and recovery, and a review of damage scoring and grant rules.
- Multiple independent keepers, monitoring for overdue returns, and a budget for ledger fees and account reserves.
- A worker, such as a scheduled job, that watches the ledger for validated approvals and claims, asks the issuer and each donor to sign their next step, and sends `EscrowFinish` itself. Only an `EscrowFinish` pays out a grant, and [any account may send it](https://xrpl.org/docs/references/protocol/transactions/types/escrowfinish), so the worker never holds the money. An escrow cannot see a block's approval, so the ledger does not enforce this link: the escrow's memos record it and the public verifier checks it afterwards. In this demo our scripts send each step.
- A review of real asset and issuer support, security, operations and applicable compliance requirements before handling real funds.
- Live weather data for the top-ups: a Wellbian Labs access credential, a paid purchase on Wellbian's terms, and a past or current date range whose readings Wellbian has verified. The sandbox flow above is already integrated and tested.

## HTTP API

The local dashboard uses this same API server. The routes are in [src/api.ts](src/api.ts).

| Request | Response |
| --- | --- |
| `GET /health` | Whether the API is running. |
| `GET /state` | Blocks, evidence, claims and donor totals from a validated snapshot. |
| `GET /block/:id` | Signed readings, approval or reason a block stayed closed. Use the block ID shown on the map. |
| `GET /roles` | Checks of the operator's role and the other ledger accounts. |
| `GET /trust` | Testnet results, app checks and the assumptions shown on the dashboard. |
| `GET /tx` | Recent validated transactions and attempts rejected at submission. The default is 50 entries. Set `limit` from 1 to 100. |
| `POST /attack/:name` | Replays a named Testnet check using the matching local demo wallets. Use a name from the [Testnet evidence table](#testnet-evidence), for example `POST /attack/operator-finish`. |

## Record the demo video

Use Node.js 22.18 or a later 22.x release, Playwright Chromium, Python 3.12 or newer, and `ffmpeg` with `libx264` and `ffprobe` on `PATH`. Set up the recorder from the repository root.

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

## Limits

The earthquake is the Tokyo government's scenario estimate, not a real event. Resident data is synthetic. Weather readings are simulated by default. The demo does no real identity checks and uses no real government IDs or real funds. The tUSD token is for Testnet only. Live verification and replays depend on Testnet availability and retained ledger history. The committed JSON reports can be read offline. We have not made a live Wellbian purchase.

## License

The code is released under the [MIT License](LICENSE). The data described in [Data](#data) keeps its own terms: the Tokyo government's shaking estimate (CC BY 4.0) and PLATEAU building data, including the values derived from them in `data/tokyo/` and the evidence files, need the attribution shown there. The captured Wellbian sandbox responses in `test/fixtures/wellbian/` come from Wellbian Labs and are not covered by the MIT License.
