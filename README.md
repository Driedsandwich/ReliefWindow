# ReliefWindow

**We can press Pay. We can't change who gets paid.**

Earthquake relief on the XRP Ledger: public data on Kyojima, Tokyo and synthetic resident reports score each city block, and once a donor locks a grant, its recipient, amount and return date are fixed.

**The four required parts, each on the ledger** (RLUSD run on XRPL Testnet · [details](#the-four-required-parts)):

| Required part | What the ledger shows |
| --- | --- |
| Verified eligibility | Ledger 391632 holds five claims. The two residents' claims from approved blocks passed; three were refused, including one with a valid credential for a closed block. The link opens that refused claim: **[391632](https://testnet.xrpl.org/transactions/54B160F2DABA9EEF38FA3CC26CD26D3CE554573485D949FFF11C6F9E890C8E9E)** (`tecNO_PERMISSION`). |
| Programmable disbursement | Pay (`EscrowFinish`) sent 100 RLUSD to the recipient already fixed in the escrow on ledger **[391662](https://testnet.xrpl.org/transactions/0BB0B6F83F7173B516849A3161491AC04E2104A323C11F9304240506C65BCF85)**. A Pay naming the wrong escrow owner was refused on ledger **[391660](https://testnet.xrpl.org/transactions/81C75AA9EE1C8E32B8B7DE972B0CE137839D610367A3E7D63166F591C4BB3E91)** (`tecNO_TARGET`), and one that added another recipient was rejected before reaching a ledger (`invalidTransaction`). |
| Layered donor flows | One resident, three donors, three separate escrows, each paid out by its own `EscrowFinish`: 100, 70 and 50 RLUSD on ledgers **[391662](https://testnet.xrpl.org/transactions/0BB0B6F83F7173B516849A3161491AC04E2104A323C11F9304240506C65BCF85)**, **[391664](https://testnet.xrpl.org/transactions/4C0957451F162959A892367373DA780AC994525E4D005A06CB9920A78FBBB5F8)** and **[391666](https://testnet.xrpl.org/transactions/0493096BA0E4E46B9FEA10C9771B6C9410754AD6D550CF1F641BF658D1D2C54C)**. |
| Expiry and reversion | After expiry, a keeper's `EscrowCancel` returned 60 RLUSD to the Government donor on ledger **[391723](https://testnet.xrpl.org/transactions/3118CE71C905E960863C75D0CC813E386FA9B6B5B3010C8523E2986BF4D3C2C2)** (`tesSUCCESS`). |

[Demo video (4 min 56 s)](docs/demo.mp4) · [60-second cut](docs/demo_60s.mp4) ([Japanese subtitles](docs/demo_60s_ja.mp4)) · [Pitch slides (PDF)](docs/pitch/ReliefWindow_pitch_16x9.pdf) ([4:3](docs/pitch/ReliefWindow_pitch_4x3.pdf)) · [日本語の案内](README.ja.md)

[Live pitch deck (HTML, added after the event)](https://driedsandwich.github.io/ReliefWindow/live-pitch/): the 3-minute pitch with English captions, the 60-second demo playing inside the deck, and offline Q&A cards. The deck submitted to the judges is the PDF above, and the code as submitted is on branch `public-1`.

[![CI](https://github.com/Driedsandwich/ReliefWindow/actions/workflows/ci.yml/badge.svg)](https://github.com/Driedsandwich/ReliefWindow/actions/workflows/ci.yml)

[![Kyojima in 3D, built from public 50 m data and PLATEAU buildings. In the RLUSD run two blocks opened. Two stayed closed: one scored below 60, and one scored 77.4 but only one of three sources signed. Resident 1's four grants, 240 RLUSD in all, each link to a ledger entry.](docs/media/kyojima-3d.gif)](docs/media/kyojima-3d.png)

**Kyojima in 3D, from public data to a paid household.** Each block is a 50 m cell. Its public score comes from the Tokyo government's shaking estimate and PLATEAU building data; the four blocks of the run also carry synthetic resident reports, and blocks with fewer than five classified buildings are not scored. Color shows what the ledger did in the RLUSD run. In the highest-scoring block, Resident 1 received 240 RLUSD in all from the three donors: 100 RLUSD from the Government, 70 RLUSD and a 20 RLUSD weather top-up from the Prefecture, and 50 RLUSD from the NGO. In the score view each column stacks the formula's three layers: shaking and the share of footprint without a fire-resistance rating, from public data, with the synthetic resident reports hatched on top. For the two opened blocks, **Check on Testnet now** in the side panel reads the approval, the claim and every payout live from XRPL Testnet. [Open the 3D view](https://driedsandwich.github.io/ReliefWindow/kyojima-3d/) (one self-contained file, [docs/kyojima-3d/index.html](docs/kyojima-3d/index.html): drag to turn, click a block) · [Score layers](docs/media/kyojima-3d-score.png) · [Resident screen](https://driedsandwich.github.io/ReliefWindow/resident/) · [Paper claim (QR)](https://driedsandwich.github.io/ReliefWindow/paper-claim/) · [Dashboard](docs/screens/07-default-1280x800.png)

**In 90 seconds:** [the four required parts](#the-four-required-parts) · [why a block was flagged](#how-the-damage-oracle-decides) · [attacks the ledger refused](#testnet-evidence) · [a claim carried by a helper, on paper too](#claim-carried-by-a-helper) · [verify it yourself](#run-it)

**Check it in under a minute.** No install: open the [3D view](https://driedsandwich.github.io/ReliefWindow/kyojima-3d/?lang=en) and press **Check on Testnet now**. The page reads the approval, the claim and each payout of the highlighted block live from XRPL Testnet in a few seconds. With Docker, `docker compose run --build verify` rebuilds each donor's totals for the recorded RLUSD run from validated Testnet history. On our Mac, with the Node base image already downloaded, a fresh clone took about 3 seconds, the build about 5 seconds and the verify about 5 seconds. A new Testnet run with `docker compose run --build demo` took 8 minutes 53 seconds.

ReliefWindow is a relief payout demo for a Tokyo earthquake scenario on the XRP Ledger (XRPL), a public record of transactions. It runs on XRPL Testnet, the free practice network, with no real money, and settles grants in Testnet RLUSD, the Testnet version of Ripple's US dollar stablecoin. Each grant waits in an **escrow**, a ledger record that holds the money for one fixed recipient until it is paid or returned. Unlike a recipient field in a private payment database, an escrow's recipient, amount and return date sit fixed on the public ledger, where anyone can check them.

**What you can check on Testnet**

Ledger numbers below come from the **RLUSD run**, a full Testnet run on 11 December 2026 that settled every grant in Testnet RLUSD. Its results are in [docs/rlusd-full/run](docs/rlusd-full/run/). The demo video opens on the 3D view of this run, shows a separate run on the ledger, also settled in Testnet RLUSD, and ends on the resident screen, which replays the helper-carried claim run.

- **Fixed at lock.** Pay releases a grant only to the recipient already in its escrow, for the amount already in it. Pay uses XRPL's `EscrowFinish` instruction, which has no recipient field. When our test added one to a Pay request, the Testnet server rejected it at submission (`invalidTransaction`).
- **Attacks refused on the ledger.** The ledger refused a claim from a city block that had not been approved, a repeat claim using a deleted credential and an early cancellation, in validated (confirmed) ledgers [391632](https://testnet.xrpl.org/transactions/54B160F2DABA9EEF38FA3CC26CD26D3CE554573485D949FFF11C6F9E890C8E9E), [391640](https://testnet.xrpl.org/transactions/A05B70AA81F4253F37B68B06B687A026ED9F136D250F3CF814991F4F38D57426) and [391658](https://testnet.xrpl.org/transactions/E9754691B4654E533D3C8AFB41DEF4CB016AFA76FECDBCF553CC94563F4EB521).
- **Unpaid grants go back.** After the return date, a keeper's `EscrowCancel` returned 60 RLUSD to the Government donor on ledger [391723](https://testnet.xrpl.org/transactions/3118CE71C905E960863C75D0CC813E386FA9B6B5B3010C8523E2986BF4D3C2C2) with `tesSUCCESS`.
- **Every grant in Testnet RLUSD.** Each donor bought Testnet RLUSD from the XRP/RLUSD AMM, the ledger's built-in exchange pool, and locked grants in escrow from its own wallet, 360 RLUSD across the three donors. The operator's RLUSD balance stayed at zero. [How the demo gets RLUSD](#testnet-rlusd)
- **A second disaster, capped from the ledger.** In another run, a synthetic aftershock hit a household that had already been paid. Each donor read what it had already granted that household from validated Testnet history and locked only what its household cap still allowed: 80, 10 and 10 RLUSD instead of the rule's 125, 90 and 75. A shelter helper's wallet with no role in the demo pressed Pay for one of these grants, and only the resident's balance rose. [Second-event run](#second-event-run)
- **A claim carried by a helper.** In another run, a resident signed a claim in advance on a Ticket and without `LastLedgerSequence`, so it has no ledger deadline, and its wallet sent nothing after that. Our script, playing a shelter helper, sent the signed claim from outside the resident's wallet, and a helper wallet with no role in the demo pressed Pay. The grant still reached only that resident. [How it would reach residents](#how-it-would-reach-residents)
- **Real weather too.** A separate run, settled in tUSD (a test token the demo issues on Testnet), checked real hourly Tokyo weather from Wellbian Labs' live feed; our weather buyer paid for each reading with x402. Our buyer counted a reading only where Wellbian's own check of that metric passed: it passed for temperature but not for rain. The rain readings therefore did not count, and the temperatures stayed above the 2 °C line, so both top-ups returned to the donor after expiry. [Wellbian live run](docs/wellbian-live/)
- **A damage score anyone can recompute.** The hackathon brief asks for an AI-assisted damage oracle and says judges will ask why a zone was flagged. We answer with a published formula rather than a trained model, so anyone can recompute that answer. The score is 0.5 × ground shaking + 0.3 × share of building footprint without a fire-resistance rating + 0.2 × resident reports, out of 100. A block opens at 60 or more once two of three sources sign its approval. Each block's signed evidence card also shows the score with each source left out. [How the damage oracle decides](#how-the-damage-oracle-decides)
- **Public 50 m data.** Each block is a nominal 50 m cell of the city grid. Blocks in Kyojima, a district of Sumida City, use the Tokyo government's 2022 shaking estimate per 50 m mesh and building data from PLATEAU, Japan's national 3D city model.
- **A public verifier rebuilds from the ledger.** Our verifier script, `npm run verify`, rebuilds each donor's totals from validated Testnet history.

Block scores on the dashboard are our own calculation from this public data; neither the Tokyo government nor Japan's Ministry of Land, Infrastructure, Transport and Tourism (MLIT) scored these blocks.

## Why we never hold the money

In a disaster, whoever holds the money gets suspected, targeted, or knocked offline - us included. So we never hold it. Donors lock a fixed amount for a fixed resident with a fixed return date. Our operator can press Pay once a claim passes the eligibility checks below, but cannot redirect the money.

## Why an urban earthquake

Damage in a city earthquake varies from street to street. One street can be badly hit while the next is fine. No single source sees it all. For every block, three source roles each sign a score with their own key. They cover ground shaking (`SHAKE`), the share of building footprint without a fire-resistance rating, meaning neither fireproof nor quasi-fireproof (`FRAGILITY`), and residents' reports (`REPORTS`). Two of the three sources must also sign the block's approval on the ledger before it opens for claims. In the RLUSD and tUSD runs, shaking comes from the Tokyo government's published damage estimate and building fire resistance from Japan's PLATEAU city model, for a 300 m area in Kyojima, Sumida City. There the scenario shaking differs little (6.35 to 6.54 on the Japan Meteorological Agency (JMA) seismic intensity scale, which runs from 0 to 7), so the blocks differ mostly by their buildings. Resident reports are synthetic, and in this demo our scripts sign for all three roles. [Data](#data)

## How the damage oracle decides

Our damage oracle, the step that scores each block's damage, is a fixed, published formula, not a trained model. We chose this so that the same inputs always give the same score and anyone can recompute why a block was flagged. It fuses the three signed sources into one score per block, weights each source by a fixed weight, and the dashboard's left panel shows why each block opened or stayed closed.

- **Score.** 0.5 × `SHAKE` + 0.3 × `FRAGILITY` + 0.2 × `REPORTS`, out of 100. A block opens for claims once it scores at least 60 and two of the three sources sign its approval. In each donor's rules, blocks scoring at least 60 but under 80 get the medium grant and blocks at 80 or above get the high grant. [Weights](src/damage.ts) · [Scoring code](src/evidence.ts)
- **Why this block.** Each block has a signed evidence card, the signed record of its readings and score. The card also shows the score with each source left out, recomputed from the other two sources with their weights scaled to add up to 100, so you can see which source moved the decision.
- **Buy weather data only when it can change the top-up decision.** Weather never opens a block. For approved blocks, a weather check can add extra aid for heavy rain or cold. Our weather buyer, an automated agent that pays per request with x402 (a way to pay for each web request), buys readings only when a block's forecast is near a hazard threshold: within 1 mm/h of the 10 mm/h rain threshold, or within 1 °C of the 2 °C cold threshold. In the RLUSD run it made 8 weather checks, bought readings for 2 of them and skipped the other 6. Forecasts in this run are synthetic. [Weather policy](src/weather-policy.ts)

## The four required parts

The brief of the XRPL Hackathon at Blockchain Kaigi 2026 asks every entry to show four parts and to address four failure modes. The table uses the brief's names for both. Each failure mode is in brackets after the part that addresses it. Amounts are from the RLUSD run. With `CURRENCY_MODE=B`, the demo uses **tUSD** instead, a labelled test token issued by the demo for Testnet only.

| Required part | How it works | Where to check |
| --- | --- | --- |
| Verified eligibility (Targeting and leakage) | An **XRPL Credential** is a record on the ledger, created by an issuer account, that links a resident's wallet to a block. | A valid credential for a closed block was refused on ledger **[391632](https://testnet.xrpl.org/transactions/54B160F2DABA9EEF38FA3CC26CD26D3CE554573485D949FFF11C6F9E890C8E9E)** with `tecNO_PERMISSION`. [Attack report](docs/rlusd-full/run/attacks_report.json) |
| Programmable disbursement (Speed) | Donors use [published grant rules](rules.json) and lock funds in **escrow**, which holds the grant on the ledger for a fixed recipient. | Pay delivered **100 RLUSD** to the fixed recipient on ledger **[391662](https://testnet.xrpl.org/transactions/0BB0B6F83F7173B516849A3161491AC04E2104A323C11F9304240506C65BCF85)**. [Pay result and balances](docs/rlusd-full/run/attacks_report.json) |
| Layered donor flows: separate escrows per donor, with memos (Donor opacity) | Three demo donors, labelled Government, Prefecture and NGO (a non-governmental organisation), each lock grants from their own wallet under their own rule, so there is no shared pool. | In the RLUSD run one resident had grants locked by all three donors, each in its own escrow. [Donor breakdown](docs/rlusd-full/run/demo_report.json) · In the second-event run, each donor's household cap, counted from the ledger, cut its second-event grant to 80, 10 and 10 RLUSD. [Second-event run](#second-event-run) |
| Expiry and reversion (Idle capital) | A **keeper** is any funded wallet that submits `EscrowCancel` after expiry to return the grant to the donor. | After expiry, a keeper returned **60 RLUSD** to the Government donor on ledger **[391723](https://testnet.xrpl.org/transactions/3118CE71C905E960863C75D0CC813E386FA9B6B5B3010C8523E2986BF4D3C2C2)** with `tesSUCCESS`. [Government return](docs/rlusd-full/run/demo_report.json) |

- **Verified eligibility.** A **gate account** is the ledger account that receives claims and controls which blocks can claim. It takes two source signatures to approve a block. The credential stands in for the brief's mock government digital identity check: an issuer vouches that a wallet belongs to a resident of one block. In this demo our script is the issuer and the residents are synthetic, so the issuer checks no one's identity ([what production needs](#what-production-would-need)).
- **Programmable disbursement.** The operator's RLUSD balance stayed at zero. The whole RLUSD run, including buying RLUSD, every claim and Pay, took 8 minutes 51 seconds. [Transactions](docs/rlusd-full/run/demo_report.json)
- **Layered donor flows.** The rules differ: for a medium block the Government grants 60 RLUSD, the Prefecture 40 and the NGO 25; for a high block 100, 70 and 50; each donor also caps what one household can receive from it (180, 100 and 60 RLUSD) and adds a top-up when the same household is hit again (25, 20 and 25 RLUSD). With `REPEAT_EVENT=1`, the demo counts each donor's earlier grants to that resident's wallet from validated ledger history before it locks the top-up ([second-event run](#second-event-run)). Each creation has memos, which are transaction notes that link to the donor rule, claim and signed evidence. [Escrow creation](src/escrow.ts)
- **Expiry and reversion.** The donor sets the return date in `CancelAfter`, the time after which the grant can be returned.

For every check and link behind each row, see the [full table](docs/REQUIRED_PARTS.md).

**What runs off the ledger.** The ledger enforces the two-of-three block approval on the gate account (an escrow cannot see that approval), the credential check, the fixed recipient and amount, and the return date. Off the ledger, the app computes each block's score and checks the 60-point cutoff. It picks each resident's earliest valid claim. It holds a second claim from the same resident until the issuer's deletion of the used credential is validated; after that, the ledger refuses the repeat claim. It also runs the weather checks. Each donor applies the grant rules (amounts, caps and one grant per resident) before it locks a grant. In this demo our scripts also act as the credential issuer and sign for every role, in one test environment. The public verifier re-checks the scores, the grant amounts, the household caps and the weather releases against ledger history and the signed evidence.

## Run it

### npm

Use Node.js 22.18 or a later 22.x release, as specified in [package.json](package.json).

```sh
npm ci && npm run demo
npm run verify
```

The demo settles every grant in Testnet RLUSD. Each donor opens a trust line to RLUSD's Testnet issuer and buys the RLUSD it needs from the XRP/RLUSD AMM with faucet XRP. [How the demo gets RLUSD](#testnet-rlusd)

`npm test` runs 50 tests with no network; GitHub Actions runs them and the typecheck on every push. `npm run verify` rebuilds donor totals from validated Testnet history and checks the signed evidence. On a fresh clone it checks the committed RLUSD run, so you can run it without running a new demo. `npm run roles` checks the operator's role against the public ledger. Both commands use the public evidence and a Testnet connection.

- `CURRENCY_MODE=B npm run demo` runs the same flow with tUSD, our own labelled test token.
- `REPEAT_EVENT=1 npm run demo` adds the [second-event phase](#second-event-run).
- `OFFLINE_CLAIM=1 npm run demo` has the second resident sign a claim on a Ticket in advance; the script then sends the signed claim from outside the resident's wallet, and a helper wallet presses Pay. [Claim carried by a helper](#claim-carried-by-a-helper)
- `RELIEF_DATA_DIR=docs/tusd/run npm run verify` re-checks a committed run in another folder, here the tUSD run. The verifier takes the token from that run's report.

### Docker

From the repo root, run the command below with Docker Compose and an internet connection.

```sh
docker compose run --build demo
```

The demo funds fresh wallets on Testnet. It needs no existing wallet or `.env` file. After the build it takes about nine minutes and relies on the public Testnet faucet, AMM and servers. If it stops with `Run failed.`, run the same command again; on a fresh clone, `docker compose run --build verify` checks the committed RLUSD run without a new demo. On Linux, if the container cannot write to the repository folder (`EACCES`), run `LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build demo`. With Colima on macOS, keep the clone inside your home folder, which is the only folder Colima shares by default. A new run overwrites your local copies of the [demo report](demo_report.json), [attack report](attacks_report.json) and [public evidence](evidence/tokyo.json). Compose passes `CURRENCY_MODE`, `REPEAT_EVENT` and `OFFLINE_CLAIM` from your shell to every service.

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
4. **Return expired funds.** Once validated ledger time passes the return date, an independent keeper can send unused funds back to the original donor without the ReliefWindow API. The keeper command, `npm run keeper -- --new-wallet`, uses donor addresses from public evidence and Testnet history. With `--watch`, it keeps polling and returns each escrow once it expires, until no donor escrow is left; after 24 hours it stops with an error (`--timeout` sets the limit). [Keeper code](src/keeper.ts)

**Weather top-ups.** Weather never opens a block; it only adds extra aid. After the quake, extra aid can cover exposure to heavy rain or cold. The weather check takes place off-chain and applies only to the extra aid. **x402** is a way to pay for each web request. **t54** is the Testnet service that verifies and settles those payments. For each check it buys, our weather buyer pays our own weather vendor through x402 for two separate readings. In the RLUSD run both rain readings agreed and the resident received a **20 RLUSD** top-up, while the cold readings disagreed and that top-up went back to the Prefecture after expiry.

A **preimage** is the secret value that unlocks a conditional top-up escrow. The weather buyer releases it only when both paid readings confirm the forecast hazard. If the readings disagree, the buyer holds it back and a keeper can return the top-up after expiry. [Weather policy](src/weather-policy.ts) · [Weather results](docs/rlusd-full/run/demo_report.json)

**Wellbian Labs weather source (optional).** Wellbian Labs runs a weather data market. Set `WEATHER_SOURCE=wellbian` to have our x402 weather vendor read hourly Tokyo data from Wellbian. The default sandbox mode uses Wellbian's quote, claim and download flow with synthetic values. `WELLBIAN_MODE=subscription` uses real hours recorded from Wellbian's live feed. [Details](#wellbian-weather-source) · [Wellbian client](src/x402/wellbian.ts) · [Tests](test/wellbian.test.ts) · [Live feed tests](test/wellbian-live.test.ts)

## The dashboard

Run `docker compose up --build api` and open `http://127.0.0.1:3000`. With a local npm install, run `npm run ui:build && npm run api` and open the same address. Screenshots: [default](docs/screens/01-default-navy.png) · [closed block](docs/screens/02-closed-block.png) · [Try result](docs/screens/03-try-result.png) · [Japanese](docs/screens/04-japanese.png) · [dark](docs/screens/05-dark.png) · [ink](docs/screens/06-ink.png) · [1280×800](docs/screens/07-default-1280x800.png) · [Japanese 1280×800](docs/screens/08-japanese-1280x800.png)

- Select a square on the map to see the signed readings and why the block opened or stayed closed. The run on the dashboard shows both ways a block can stay closed. One block scored below the cutoff. Another scored 77.4 out of 100 against a cutoff of 60 but had only one approval signature. [Block records](demo_report.json)
- The centre shows the source signatures and the Pay button for the fixed recipient. The right panel shows the recorded Testnet checks and offers **Try** buttons. Live replays need the matching wallets from a demo run in your local environment. The Pay replay uses a separate 0.01 Testnet XRP escrow. [Replay code](src/replay.ts)
- Select a donor to see what it locked, paid, recovered and still has locked. The transaction strip shows example steps from validated history. The right panel labels attempts that never entered a ledger. [Dashboard code](ui/src/main.tsx)

## Testnet evidence

The repository holds eight separate Testnet runs, each with its own evidence.

| Run | Token | What it shows | Evidence |
| --- | --- | --- | --- |
| RLUSD run, 11 December 2026 | Testnet RLUSD | All tables and ledger numbers in this section, except the runs listed below it. The default command reproduces this flow, and the dashboard shows this run. | [Demo report](demo_report.json) · [pinned copy](docs/rlusd-full/run/demo_report.json) |
| Second-event run, 11 December 2026 | Testnet RLUSD | A synthetic aftershock hits a household that was already paid. Each donor's cap is counted from the ledger. | [Second-event run](#second-event-run) |
| Helper-carried claim run, 11 December 2026 | Testnet RLUSD | A resident signs a claim on a Ticket and then sends nothing. The signed claim is sent from outside its wallet, and a helper wallet presses Pay. | [Claim carried by a helper](#claim-carried-by-a-helper) |
| Video run, 11 December 2026 | Testnet RLUSD | The API is stopped and a fresh keeper returns the NGO's 50 RLUSD after expiry. | [Public evidence](docs/demo_evidence/) |
| tUSD run, 10 December 2026 | tUSD | The same flow with our own test token (`CURRENCY_MODE=B`). | [Demo report](docs/tusd/run/demo_report.json) |
| RLUSD escrow probe | Testnet RLUSD | One release and one return of 10 RLUSD each, run before the full RLUSD run. | [RLUSD probe](docs/rlusd/) |
| Forged escrow run | tUSD | A donor locks a grant for someone with no valid claim, and the verifier rejects the whole run. | [Forged escrow check](#forged-escrow-check) |
| Wellbian live run, 11 December 2026 | tUSD | Real Tokyo weather hours from Wellbian's live feed. Neither top-up counted, and both returned after expiry. | [Wellbian live run](docs/wellbian-live/) |

The RLUSD run started on 11 December 2026 and took 8 minutes 51 seconds. It recorded **90 attempts**, of which **88** appeared in validated ledgers. Of those, **80** were `tesSUCCESS` and **8** recorded a refusal with a `tec` result. The other two attempts were rejected at submission and never entered a ledger. [Transactions](docs/rlusd-full/run/demo_report.json) · [Result counts](docs/rlusd-full/run/demo_report.json)

| What the demo tried | Result | Where it happened |
| --- | --- | --- |
| `single-source-approval` — open a block with one source signature | `tefBAD_QUORUM` | Testnet server at submission |
| `ineligible-claimant` — claim with a valid credential for a closed block | `tecNO_PERMISSION` | Validated ledger 391632 |
| `duplicate-claim` — reuse the credential after the issuer deleted it on ledger 391634 | `tecBAD_CREDENTIALS` | Validated ledger 391640 |
| `early-cancellation` — cancel before the return date | `tecNO_PERMISSION` | Validated ledger 391658 |
| `redirect-escrow` — add a recipient to an escrow finish request | `invalidTransaction` | Testnet server at submission |
| `wrong-escrow-owner` — finish using the wrong owner address | `tecNO_TARGET` | Validated ledger 391660 |
| `operator-finish` — send Pay for the fixed recipient | `tesSUCCESS` | Validated ledger 391662 |
| `weather-missing-preimage` — release a top-up without its secret | `tecCRYPTOCONDITION_ERROR` | Validated ledger 391680 |

The [attack report](docs/rlusd-full/run/attacks_report.json) records whether each result was validated and links to each validated transaction. Under `claimTests`, the [demo report](docs/rlusd-full/run/demo_report.json) also shows refusals for a missing credential (`tecNO_PERMISSION`), an unaccepted credential (`tecBAD_CREDENTIALS`) and an expired credential (`tecEXPIRED`).

| Donor | Locked (RLUSD) | Paid (RLUSD) | Returned (RLUSD) | Still locked (RLUSD) |
| --- | ---: | ---: | ---: | ---: |
| Government | 160 | 100 | 60 | 0 |
| Prefecture | 150 | 130 | 20 | 0 |
| NGO | 50 | 50 | 0 | 0 |

In the RLUSD run, two residents received grants, and the demo asked the NGO to fund only the first. The NGO therefore locked one grant of 50 RLUSD. It was paid out, and nothing returned to the NGO. For each donor, the verifier checks that the amount locked equals the amount paid, returned and still locked added together. For the 2 weather checks it bought, the buyer settled four paid readings through t54, two per check, each paid with 0.001 RLUSD. Both rain readings confirmed exposure, so the resident received a **20 RLUSD** top-up. The cold readings disagreed, so a keeper returned the cold-weather **20 RLUSD** top-up to the Prefecture after expiry. [Donor totals](docs/rlusd-full/run/demo_report.json) · [Weather readings and returns](docs/rlusd-full/run/demo_report.json)

The video run is a separate run, also on the Tokyo open data and also settled in Testnet RLUSD. In it, the API was stopped and the health check got a refused connection. A fresh keeper wallet returned **50 RLUSD** to the NGO with a successful [`EscrowCancel`](https://testnet.xrpl.org/transactions/4AD0BBDE291CD4099396CD2FDAC240B20872ED9208B26758C2BD516F1B7B46FC) on ledger **392436**. The ledger part of the video shows this run. Check it with `CURRENCY_MODE=A RELIEF_DATA_DIR=docs/demo_evidence npm run verify`; that folder keeps only the public evidence, so name the currency. [Demo video](docs/demo.mp4) · [60-second cut](docs/demo_60s.mp4) · [Captions](docs/demo_captions.srt) · [Public evidence](docs/demo_evidence/)

### Testnet RLUSD

Testnet RLUSD is issued by Ripple's Testnet issuer account, `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`, not by us. The issuer allows its token to be held in escrow (`lsfAllowTrustLineLocking`), which XRPL's token escrow rules require. With `CURRENCY_MODE=A`, each donor opens a trust line to that issuer and buys only the RLUSD it still needs from the XRP/RLUSD AMM, using an `OfferCreate` that fills completely or not at all (`tfFillOrKill`) and pays at most 10% above the quoted price. In the RLUSD run the Government, Prefecture and NGO bought 192, 180 and 60 RLUSD, 20% more than they locked, for 467.9 Testnet XRP in total. Each resident and the two weather wallets also open a trust line. [Purchases](docs/rlusd-full/run/demo_report.json) · [Funding code](src/funding.ts) · [Verifier output](docs/rlusd-full/verification.txt)

An earlier, smaller probe bought **25 RLUSD** from the XRP/RLUSD AMM (the ledger's built-in exchange pool) and locked **10 RLUSD** in each of two escrows. An operator wallet released one to the resident with `EscrowFinish`, and the operator's RLUSD balance stayed at zero. After expiry, a keeper wallet returned the other to the donor with `EscrowCancel`. All 11 transactions, including four faucet payments (free Testnet funding) and two trust lines (the permission a wallet gives before it can hold a token), were `tesSUCCESS` in validated ledgers. [Scripts, evidence and check output](docs/rlusd/) · re-check with `node docs/rlusd/verify.mjs`

### Second-event run

`REPEAT_EVENT=1` adds one phase to the demo; it is off by default. In a separate Testnet run on 11 December 2026, settled in Testnet RLUSD, a synthetic second event, an aftershock scenario, hit the high-scoring block of a resident who had already been paid. Before locking a top-up, each donor added up its own earlier escrows to that resident that were paid or still locked, reading them from validated Testnet history rather than from the app's memory. It then took the rule amount for a high block plus its repeat-hit top-up, and locked only what its household cap still allowed.

| Donor | Household cap (RLUSD) | Already granted, from the ledger | Rule amount | Locked for the second event | What happened to it |
| --- | ---: | ---: | ---: | ---: | --- |
| Government | 180 | 100 | 125 | 80 | The resident pressed Pay from their own wallet, ledger **392145** |
| Prefecture | 100 | 90 | 90 | 10 | A shelter helper's wallet with no role in the demo pressed Pay. Only the resident's RLUSD balance rose, ledger **392147** |
| NGO | 60 | 50 | 75 | 10 | Left to expire. The keeper's watch mode returned it to the NGO, ledger **392184** |

The Prefecture's 90 includes a 20 RLUSD weather top-up it paid in the first event. Each second-event escrow carries memos for the event, the earlier total and the hashes of the escrows it counted. The verifier recomputes each earlier total from the ledger and checks that every second-event amount fits under the cap. A copy of the report with a second-event amount above the cap, or with a changed earlier total, makes `npm run verify` fail with exit code 1. The run recorded 97 attempts, 95 in validated ledgers, 87 of them `tesSUCCESS`. `npm run keeper -- --watch` polls every 15 seconds and returns each escrow once it expires, until none is left or 24 hours pass. [Demo report](docs/rlusd-repeat/run/demo_report.json) · [Second-event code](src/repeat.ts) · [Keeper code](src/keeper.ts) · re-check with `RELIEF_DATA_DIR=docs/rlusd-repeat/run npm run verify`

### Claim carried by a helper

![The resident screen for the helper-carried claim run: 40 RLUSD received, the 60 and 20 RLUSD grants returned to their donors after the return date, and the four steps from the Ticket to the ledger result, each linked to its ledger entry](docs/screens/resident-1280x800.png)

The [resident screen](https://driedsandwich.github.io/ReliefWindow/resident/) ([docs/resident/index.html](docs/resident/index.html), one self-contained file) replays this recorded run. It also recomputes the transaction ID of the carried claim in your browser and compares it with the ledger record. `node scripts/resident-page.check.mjs` checks every number on the screen against the run's report.

<a href="https://driedsandwich.github.io/ReliefWindow/paper-claim/"><img src="docs/screens/paper-claim.png" width="360" align="right" alt="Printable paper claim sheet: a QR code with the signed claim, marked as already used on ledger 394324"></a>

**Paper claim.** A printable [paper claim sheet](https://driedsandwich.github.io/ReliefWindow/paper-claim/) ([docs/paper-claim/index.html](docs/paper-claim/index.html)) carries the same signed claim as a QR code. Scanning it with a phone opens the resident screen, which recomputes the transaction ID and shows that it matches the claim on the ledger. This claim was already used on ledger 394324, so scanning replays the check and sends no transaction. A real paper claim would carry an unused signed claim and never a secret key. On the resident screen, **Check on Testnet now** reads the claim live from XRPL Testnet.

<br clear="right">

`OFFLINE_CLAIM=1` changes how the second resident's claim is sent and who presses its Pay; it is off by default. A claim is a 1-drop payment (a drop is a millionth of an XRP) from the resident's wallet to the gate account that carries the resident's credential, and normally the resident's wallet sends it. With this flag, the second resident's wallet first creates one Ticket, a reserved sequence number (ledger **394310** in this run). It then signs the claim on that Ticket without `LastLedgerSequence`, so the claim has no ledger deadline, and sends nothing after that. The demo script sends the signed bytes from outside the resident's wallet, in the role of a shelter helper. The gate accepted the claim on ledger **394324**. A fresh helper wallet with no demo role pressed Pay for the Prefecture's grant on ledger **394359**, and only the fee left the helper's balance.

The verifier checks the committed signed claim against the ledger. The bytes must hash to the validated claim, carry a valid signature made with the resident account's own key, use the resident's Ticket and have no ledger deadline. The resident's wallet must have sent nothing else after the Ticket, and the Pay must come from a wallet outside the demo roles, spend only its fee and close an escrow for that resident. A copy of the report with a changed claim hash, helper or resident, or with the claim record removed, makes `npm run verify` fail with exit code 1. The verifier also looks on the ledger for any claim sent on a Ticket that the gate account accepted (`tesSUCCESS`) and fails if the report has no matching record, or if the record names a claim that did not reach this run's gate account. `npm run verify -- --offline` checks the signed bytes without Testnet.

The ledger records the resident as the claim's sender; it does not record who relayed it. In this run the claim was sent 14 ledgers after the Ticket was created, after the gate account had approved both of the run's blocks; we did not test longer gaps. [Run report](docs/offline-claim/run/demo_report.json) · [Verifier output](docs/offline-claim/verification.txt) · [Claim code](src/offline.ts) · re-check with `RELIEF_DATA_DIR=docs/offline-claim/run npm run verify`

### Forged escrow check

The ledger cannot stop a donor wallet from locking funds for someone else, so we tested what the public verifier does when that happens. A separate Testnet run repeated the full demo, and the verifier accepted it. The Government wallet then locked **100 tUSD** for the resident whose block stayed closed and whose claim the gate had refused on ledger **381189**, copying the memos of its real grant to an eligible resident. The ledger accepted this [forged escrow](https://testnet.xrpl.org/transactions/A50BC403BD7802C92B08AECAFC9CCD3A8570DFA80ADFBC951C3AC0AB9E71D2A8) on ledger **381285** with `tesSUCCESS`. Run again on the same history, the verifier rejected the whole audit: the escrow "lacks a preceding eligible claim and evidence card". After expiry, a keeper returned the 100 tUSD to the Government on ledger **381304**. [Forge script](docs/forge/forge.ts) · [Forge report](docs/forge/run/forge_report.json) · [Verifier output](docs/forge/verification.txt) · re-check with `RELIEF_DATA_DIR=docs/forge/run npm run verify`, which should fail with the same message

## Data

`DAMAGE_SOURCE=tokyo-open-data` is the default for new demo runs. `SHAKE` uses the Tokyo Metropolitan Government's 2022 damage estimate for an M7.3 earthquake directly beneath eastern central Tokyo (都心東部直下地震), published per 50 m mesh. It is a scenario estimate, not a record of a real earthquake. `FRAGILITY` uses the fire-resistance classes of Sumida City buildings in PLATEAU, the national 3D city model published by Japan's Ministry of Land, Infrastructure, Transport and Tourism (MLIT). It measures only the share of building footprint that is neither fireproof nor quasi-fireproof, leaving out buildings of unknown class. Resident reports, residents and their credentials are synthetic. Weather is synthetic by default and uses Wellbian when `WEATHER_SOURCE=wellbian` is set.

- **SHAKE** subtracts 4.5 from the JMA scenario intensity, divides by 2, clamps the result to 0–1, then multiplies by 100 and rounds to the nearest integer.
- **FRAGILITY** is the rounded percentage of building footprint without a fire-resistance rating. PLATEAU sorts buildings by fire-resistance class: fireproof (1001), quasi-fireproof (1002) and other (1003). We divide the class 1003 area by the combined area of classes 1001–1003, leave out buildings of unknown class (1011), and score only blocks with at least five buildings in classes 1001–1003.

Within this 300 m area the scenario shaking differs little (JMA 6.35 to 6.54). The blocks differ mostly by building stock. The points and block scores are our own calculation from these public values; neither the Tokyo government nor MLIT scored these blocks.

The 12-digit mesh code starts with an 8-digit JIS X 0410 third-level mesh (Japan's standard grid of cells about 1 km across), then adds two digits each for row and column (00–19, a 1/20 split in each direction). Rows run south to north and columns west to east, an orientation inferred from intensity smoothness across mesh borders. Public runs use the mesh code as the block ID throughout, including inside each resident's credential: its type is `RES:` plus the 12-digit code, 16 bytes in all, within XRPL's 64-byte limit for credential types.

The data is bundled locally. Use `DAMAGE_SOURCE=synthetic` to generate the earlier fully synthetic demo data, or `npm run verify -- --offline` to check the committed run’s signed cards without Testnet. The full verifier also checks ledger anchors, claims and settlement. [Data and derivation](docs/DATA.md)

出典：東京都総務局『震度分布・液状化（令和4年度首都直下型地震等による東京の被害想定結果） 計測震度50mメッシュ別_都心東部直下地震』（<https://www.opendata.metro.tokyo.lg.jp/soumu/2_keisokusinndo50m_tosinntoubutyokka.csv>）を加工して作成。Licensed under CC BY 4.0 International (https://creativecommons.org/licenses/by/4.0/), Tokyo Metropolitan Government.

出典：国土交通省 PLATEAUウェブサイト (https://www.mlit.go.jp/plateau/) を加工して作成。PLATEAU data is offered under terms compatible with CC BY 4.0; copyright in the 3D city models belongs to the local governments concerned.

### Wellbian weather source

Our weather vendor signs Wellbian's city-level value together with its upstream metadata, so every block in the same city and hour gets the same value. A reading then counts toward a top-up only when Wellbian's check for that metric passed and the value meets the hazard threshold, and release still needs two separate paid readings. The XRPL x402 payments go to our own weather vendor, not to Wellbian. The RLUSD and tUSD runs use our synthetic per-block weather field.

- **Subscription mode: real hours.** With a subscription token, a recorder saves Wellbian's hourly value for Tokyo from its live feed once an hour, outside the repository. Wellbian gives hackathon teams free access, so nothing was paid to Wellbian. One separate Testnet run, settled in tUSD, used two recorded hours. Wellbian's check passed for temperature (9.6 °C and 9.7 °C, above the 2 °C line) but not for rain, where its two measurement feeds disagreed, so neither top-up was released. Each reading carries Wellbian's run ID, and Wellbian publishes each run's SHA-256. [Wellbian live run](docs/wellbian-live/)
- **Sandbox mode (default).** Wellbian's public sandbox returns synthetic values, and its claim step takes a placeholder transaction hash, so nothing is paid to Wellbian. The sandbox's `priceUsdt` field is a US dollar list price, not a USDT payment: Wellbian confirmed that live purchases are paid in XRP on the XRP Ledger mainnet, and that Testnet payments are not accepted. To inspect one sandbox hour, run `npm run weather:wellbian -- --from 2026-12-01 --to 2026-12-02 --hour 2026-12-01T03:00:00Z --var rain`; add `--fixture` to use the captured responses offline.

Weather values from Wellbian: [Powered by Weather Data Market](https://weathermarket.io). Wellbian derives them from upstream sources that include MET Norway (CC BY 4.0) and Deutscher Wetterdienst (GeoNutzV). [All sources and terms](docs/wellbian-live/README.md#sources-behind-wellbians-values)

## Assumptions and threat model

### What you still have to trust

The core promise needs no trust in us: once a donor locks a grant, its recipient, amount and return date cannot change. Each point below starts with what the ledger or the public verifier checks, then states what you still have to trust.

- The public verifier checks the signatures and recomputes the scores. It has no direct way to observe damage. You trust that the source teams report honestly and keep their keys separate. Two dishonest sources acting together could open a block in the gate account.
- The ledger refuses a claim from a block the gate has not approved, but an escrow cannot see that approval. The link from approval to claim to escrow is checked by the public verifier after the fact, not by the ledger when the escrow is created. The two-of-three approval controls the gate account, not the money.
- The ledger refused the repeat claim because the deletion had already validated. While deletion is pending, the app holds repeat claims off-chain. You trust that the issuer gives credentials to the right residents and deletes each used credential right after the first valid claim. A still-valid or newly issued credential can allow another claim.
- Once an escrow is locked, the operator cannot change the recipient. Each donor escrow must carry memos that link it to the resident's earliest validated claim from an approved block, the matching evidence card, the tier and the rule amount. If any escrow fails this check, the public verifier rejects the whole audit; a [forged escrow check](#forged-escrow-check) on Testnet showed one such case. Inside the app, our software picks who gets each grant. For each donor it takes a resident's earliest valid claim and applies the published tiers and caps, off-ledger. The recipient is fixed only when the donor's wallet creates the escrow, and the ledger cannot stop a donor wallet from locking funds for someone else. The verifier cannot judge which eligible residents should be paid first when money runs short.
- The ledger checks for the secret when the top-up is released, and the verifier checks that each release came after two confirmed paid readings were anchored. Base grants carry no secret, and the verifier rejects any base grant that has one. You trust that the weather vendor reports honestly. Our weather buyer process creates and holds the preimage, and keeps it secret until both readings confirm exposure. A dishonest buyer could release a top-up without two agreeing readings.
- A funded keeper must submit the return after expiry. The operator and the API can be offline when this happens.
- Whoever carries a signed claim cannot change it: the gate, the credential and the fee are inside the resident's signature. A carrier can still send it at the wrong time. If the block is not yet approved or the credential has expired, the ledger records the failure and the Ticket is used up, so the resident has to sign a new claim. The ledger records the resident as the sender, not who relayed the claim.
- Issued tokens also depend on their issuer. Under XRPL's token escrow rules, if the issuer deep-freezes the recipient's trust line, which blocks it from sending or receiving the token, Pay fails (`tecFROZEN`) but the grant can still return after expiry. Clawback, the issuer taking tokens back from a holder, cannot reach tokens while they sit in escrow. RLUSD's Testnet issuer has clawback enabled. Token escrow has no clawback of tokens inside an active escrow, so a locked grant can only be paid or returned, but RLUSD already paid to a resident stays under the issuer's rules like any other RLUSD. Our tUSD issuer is a separate demo account, not the operator, and it has not enabled clawback. [XLS-85 token escrow](https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0085-token-escrow/README.md)

Refunds go to whoever created the escrow. Each donor creates its escrows from its own wallet, so an expired grant returns to that donor, not to the operator; in the RLUSD run the Government's 60 RLUSD came back on ledger **391723**. The demo creates separate wallets for these roles, including the donor wallets, in one test environment, and our scripts sign for them. The public role audit checks how those accounts are configured and used. Real independence would depend on who controls their keys. [Role audit code](src/roles.ts)

## How it would reach residents

A grant only helps once a resident can claim it and spend it, often without a working phone. The table lines up each step with what the Testnet runs already show; the list below it shows what we would build next.

| Step | In a real disaster | Shown on Testnet |
| --- | --- | --- |
| Before | A city issues a residence credential to a wallet the resident already holds, and the resident accepts it. | A resident's wallet accepted a residence credential on ledger [391616](https://testnet.xrpl.org/transactions/54C262512073BBE7B4BF0C4FED3692140A3C8AF0AD79E7229F6A0E83D423F345) in the RLUSD run. |
| During | A resident signs a claim while still online. After the resident loses signal, shelter staff with a connection send it and press Pay. The grant still goes only to that resident. | A claim signed on a Ticket was sent from outside the resident's wallet (ledger [394324](https://testnet.xrpl.org/transactions/A7D736463DACE031676DEFBEEE1FF709CDE6214E56DE0416F76CF3C0B11BE7C3)), and a helper wallet pressed Pay (ledger [394359](https://testnet.xrpl.org/transactions/A4104BA2128462FE52F19BC3B7367307C5CC0B03121E2DA547B341B2E4452C03)). In the second-event run, a helper's Pay raised only the resident's balance (ledger [392147](https://testnet.xrpl.org/transactions/951D19F9FDDF0E6006D30653ED617463D22281AC16650273EB3EDEAD50E740F7)). |
| After | Unpaid grants return to each donor after the return date, even if our servers are down, and anyone can recheck the totals. | With the API stopped, a fresh keeper wallet returned 50 RLUSD to the NGO on ledger 392436. `npm run verify` rebuilds each donor's totals. |

What we would build next:

- A simple resident wallet that a city can hand out, which the resident can restore after losing a phone.
- Paper claims printed for shelters, each carrying an unused signed claim, and an app for shelter staff that sends them.
- A way to spend the grant or exchange it for yen through a licensed service.
- A pilot with one city, with real enrollment, appeals and privacy safeguards.

A claim sent too early fails and uses up its Ticket; see [What you still have to trust](#what-you-still-have-to-trust).

## What production would need

- An accountable credential issuer, a way for residents to correct mistakes or appeal, including residents of blocks that score below the cutoff, and privacy safeguards for residence data.
- The steps under [How it would reach residents](#how-it-would-reach-residents): resident wallets, carrying signed claims, spending the grant and a pilot. The demo has no resident app; its dashboard is for operators and reviewers.
- A shared record of grants for each household. The demo counts one donor's earlier grants to one resident wallet; a real household can hold several wallets, and donors may want caps that also count each other's grants.
- Independent source operators, secure key storage and recovery, and a review of damage scoring and grant rules.
- Multiple independent keepers, monitoring for overdue returns, and a budget for ledger fees and account reserves.
- A worker, such as a scheduled job, that watches the ledger for validated approvals and claims, asks the issuer and each donor to sign their next step, and sends `EscrowFinish` itself. Only an `EscrowFinish` pays out a grant, and [any account may send it](https://xrpl.org/docs/references/protocol/transactions/types/escrowfinish), so the worker never holds the money. An escrow cannot see a block's approval, so the ledger does not enforce this link: the escrow's memos record it and the public verifier checks it afterwards. In this demo our scripts send each step.
- A review of real asset and issuer support, security, operations and applicable compliance requirements before handling real funds.
- Live weather for the top-ups: a real forecast feed to decide which checks to buy, a Wellbian subscription on its commercial terms, and a recorder that runs every hour, because the past data we could read from Wellbian (daily records and an hourly series) carries no per-metric check. The subscription flow is integrated and was tested in one Testnet run. [Wellbian live run](docs/wellbian-live/)

## HTTP API

The local dashboard uses this same API server. The routes are in [src/api.ts](src/api.ts), and [docs/HTTP_API.md](docs/HTTP_API.md) lists each request and its response.

## Record the demo video

The recorder builds the dashboard and runs a fresh Testnet demo with an NGO grant left to expire after 120 seconds. The narration voice is Kokoro-82M (Apache-2.0), a synthetic voice. The 3D opening and the resident-screen ending were filmed from [docs/kyojima-3d](docs/kyojima-3d/index.html) and [docs/resident](docs/resident/index.html) and joined to that recording with the same voice. Setup, commands and what the recorder saves: [docs/RECORD_VIDEO.md](docs/RECORD_VIDEO.md)

## Limits

The earthquake is the Tokyo government's scenario estimate, not a real event. Resident data is synthetic, and so is the second event. Weather readings are simulated by default. The demo does no real identity checks and uses no real government IDs or real funds. Testnet RLUSD and the tUSD token exist only on Testnet. Live verification and replays depend on Testnet availability and retained ledger history. The committed JSON reports can be read offline. We have not made a paid Wellbian purchase. One separate run used real Tokyo hours from Wellbian's live feed under free hackathon access. Its forecasts were still synthetic, and no real hour crossed a hazard line. Its verifier runs from a clone alone; recording new hours needs your own Wellbian token.

## License

The code is released under the [MIT License](LICENSE). The data described in [Data](#data) keeps its own terms: the Tokyo government's shaking estimate (CC BY 4.0) and PLATEAU building data, including the values derived from them in `data/tokyo/` and the evidence files, need the attribution shown there. The captured Wellbian responses in `test/fixtures/wellbian/` and the Wellbian values, run IDs and derived figures in `docs/wellbian-live/` come from Wellbian Labs and are not covered by the MIT License.
