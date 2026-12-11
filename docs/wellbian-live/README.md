# Wellbian live run, 11 December 2026

Weather values: [Powered by Weather Data Market](https://weathermarket.io), Wellbian Labs.

This separate Testnet run repeated the full demo with real weather. Its four weather readings are Wellbian Labs' hourly values for Tokyo at 02:00 and 03:00 UTC on 11 December 2026 (11:00 and 12:00 in Tokyo), read from Wellbian's subscriber live feed. The rules and lines are the same as in the committed run: a top-up needs rain of at least 10 mm in an hour, or a temperature of 2 °C or lower. Wellbian gives hackathon teams free access to the feed, so nothing was paid to Wellbian. As in the committed run, the x402 payments on Testnet went to our own weather vendor.

## Result

| Block | Check | Readings at 02:00 and 03:00 UTC | Wellbian's check of that metric | Outcome |
| --- | --- | --- | --- | --- |
| 533946550905 | Rain | 0 mm/h, 0 mm/h | Not passed in either hour (`mixed`) | `unconfirmed`: without a passed check, the readings could not count. The 20 tUSD top-up returned to the Prefecture after expiry, on ledger **390464**. |
| 533946551003 | Cold | 9.6 °C, 9.7 °C | Passed in both hours | `below exposure`: checked, but above 2 °C. The 20 tUSD top-up returned on ledger **390466**. |

Both checks paid for two readings through t54 on Testnet. Neither top-up was released, and a bystander wallet returned each one with `EscrowCancel` after expiry. [Weather readings and returns](run/demo_report.json)

The rest of the demo ran as in the committed run. The run recorded 91 attempts. Of the 89 in validated ledgers, 82 were `tesSUCCESS` and 7 recorded a `tec` refusal. The committed run's attack on releasing a top-up without its secret did not run here, because it needs a confirmed top-up. [Attack report](run/attacks_report.json)

| Donor | Locked (tUSD) | Paid (tUSD) | Returned (tUSD) | Still locked (tUSD) |
| --- | ---: | ---: | ---: | ---: |
| Government | 160 | 100 | 60 | 0 |
| Prefecture | 150 | 110 | 40 | 0 |
| NGO | 50 | 50 | 0 | 0 |

Re-check it from the ledger with a clone of this repository: `RELIEF_DATA_DIR=docs/wellbian-live/run npm run verify`

## Why the rain readings did not count

A reading counts toward a top-up only when Wellbian's check for that metric passed and the value crosses the line. Our buyer reads the per-metric check (`settlementByMetric`), not the overall verdict for the hour: both hours were `mixed` overall, yet the temperature check passed.

For rain, Wellbian's snapshots show its two measurement feeds disagreeing in both hours: the airport report had no rain, while Wellbian set the other feed's precipitation aside as an outlier. Wellbian's answer for the 02:00 hour marked the rain check `mixed`, and its reason for that hour as a whole read: "This is an unresolved check, not a pass." Our buyer therefore treated the rain readings as unconfirmed.

## What this run does not show

- **A real value crossing a line.** Tokyo had no such hour in the period we looked at (see below). The rain readings were 0 mm, so here the check did not stop a value above the line. A test covers that case: a 12 mm reading whose rain check did not pass does not count. [Test](../../test/wellbian-live.test.ts)
- **Real forecasts.** The forecasts that decided which checks to buy (10.5 mm/h of rain for one block and 1.8 °C for the other) are the committed run's synthetic forecasts. Only the four readings are real.

## How the values got here

1. Once an hour, `npm run weather:wellbian-record` reads `GET /api/v1/sub/live?city=tokyo` with a subscription token. Each answer holds Wellbian's latest hourly run: the consensus value for each metric, an overall verdict for the hour and Wellbian's check of each metric. [Recorder](../../src/x402/wellbian-record.ts) · [Parser](../../src/x402/wellbian.ts)
2. The answers stay outside the repository, in a local file named by `WELLBIAN_CAPTURE`. Wellbian's terms do not allow redistributing its data as a dataset, so this folder keeps only the values the run used and figures derived from Wellbian's series.
3. The demo ran with `WEATHER_SOURCE=wellbian WELLBIAN_MODE=subscription` and the two recorded hours as the first and second reading. Our weather vendor signed each value together with Wellbian's run ID for that hour, and the buyer paid for each reading with x402 on Testnet. [Source](../../src/x402/wellbian-source.ts)

## Check an hour yourself

Wellbian keeps each hourly run as a snapshot, one record of that run's values for all 172 cities, and publishes the snapshot's SHA-256.

| Hour (UTC) | Wellbian run ID | SHA-256 of Wellbian's snapshot |
| --- | --- | --- |
| 11 December 2026, 02:00 | `run_wFFXPFFt1q` | `a53ebb0ca649352b668bee141c045783835060ea4d6af0eb48a1e4d22c861305` |
| 11 December 2026, 03:00 | `run_Z2pdPeWH2Z` | `0a750893ff01e847aeee8c255f7ac5c0c33a3790bfeffd3e9ba6b0e7325d461f` |

- **Without an account**, Wellbian's snapshot lookup returns a run's SHA-256 and names a Flare transaction for it. We did not check the Flare transaction ourselves.

  ```sh
  curl "https://weathermarket.io/api/v1/index/snapshots?runId=run_wFFXPFFt1q"
  ```

- **With our Wellbian subscription token**, `GET /api/v1/index/snapshot/<run ID>` returned the run's full snapshot for all 172 cities; without a token it answered "Payment required". We fetched both snapshots this way: the SHA-256 of each matched the value above, and the Tokyo values in them match the readings in the table.
- The per-metric checks come from the live feed and are not in the snapshot. This run's copy of them is in the signed readings in the [demo report](run/demo_report.json).

## Three weeks of Tokyo hours

Wellbian's hourly consensus runs for Tokyo from 20 November 07:01 UTC to 11 December 02:01 UTC (500 runs) never reached either line: the wettest run had 1.2 mm in an hour and the coldest 4.2 °C. These runs come without Wellbian's per-metric check, so they show only that no value crossed a line. [Summary](tokyo-index-history.json) · [Script](summarize-index-history.mjs)

## Record new hours

You need your own Wellbian subscription token. Run the recorder once an hour, then run the demo with two recorded hours:

```sh
WELLBIAN_TOKEN=<your token> WELLBIAN_CAPTURE=/absolute/path/tokyo_live.jsonl npm run weather:wellbian-record
WEATHER_SOURCE=wellbian WELLBIAN_MODE=subscription \
  WELLBIAN_FIRST_HOUR=2026-12-11T02:00:00Z WELLBIAN_SECOND_HOUR=2026-12-11T03:00:00Z \
  WELLBIAN_CAPTURE=/absolute/path/tokyo_live.jsonl RELIEF_DATA_DIR=<new folder> npm run demo
```

## Sources behind Wellbian's values

Wellbian's attribution notice says its published values are derived, not raw: for each metric it combines readings from every source using the median with outlier rejection, so no single source's value is passed on as-is. Of the eleven feeds, two are measurements and nine are models. Where a source carries its own licence, Wellbian asks users to keep that attribution. For Tokyo, Wellbian lists these sources and terms:

- METAR airport observations, NOAA Aviation Weather Center (public domain, US Government work)
- KWeather Inc.: GTS SYNOP surface observations from WMO synoptic stations outside Korea, re-provided by KWeather (supplied by KWeather Inc.)
- MET Norway global model (CC BY 4.0)
- DWD MOSMIX, Deutscher Wetterdienst (open data under GeoNutzV, free use with attribution)
- Open-Meteo Realtime, and the NOAA GFS, JMA, Météo-France, ECMWF, UK Met Office and ECCC GEM models delivered through Open-Meteo (Wellbian's commercial licence)

The Wellbian values, run IDs and derived figures in this folder come from Wellbian Labs and are not covered by the MIT License.
