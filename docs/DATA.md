# Kyojima block data

**Rule version `tokyo-open-v1`.** The [bundled data](../data/tokyo/kyojima-cells.json) covers a nominal 300 m × 300 m area in Kyojima, Sumida-ku. Shaking comes from the Tokyo Metropolitan Government's 2022 都心東部直下地震 scenario. Building footprint and fire-resistance class come from PLATEAU’s 2025 Sumida-ku CityGML. Resident reports are synthetic. [Source notes and attribution](../_tokyo/SOURCES.md)

## Scoring and selection

- **SHAKE** is `round(100 × clamp((intensity − 4.5) / 2, 0, 1))`. The endpoints are the lower edges of JMA intensity 5-lower and 7.
- **FRAGILITY** is `round(100 × area(1003) / (area(1001) + area(1002) + area(1003)))`, the share of building footprint without a fire-resistance rating (neither fireproof nor quasi-fireproof), expressed as points. The denominator uses fireproof (1001), quasi-fireproof (1002) and other (1003), and excludes unknown (1011). A cell needs five or more buildings across classes 1001–1003 to qualify. The area inputs are in m², rounded to one decimal in the bundled data.
- Rank eligible cells by `50 × SHAKE + 30 × FRAGILITY`. Use the highest, second highest, lowest and third highest for demo roles 1 through 4. Equal scores sort by ascending mesh code. The four selected ranks are unique.
- Add `20 × REPORTS` using the role values 76, 64, 45 and 58. A score of at least 6000 qualifies for approval, and 8000 or more is high tier. Roles 1 and 2 have quorum, role 3 is withheld below cutoff, and role 4 clears the cutoff but has only one approval signature.
- An `inputHash` is SHA-256 of the canonical JSON object with `incident`, `cellId`, `source`, `meshCode`, `ruleVersion`, `datasetId`, `rawInput`, `value` and `observedAt`. The card carries the dataset ID and raw input for each source, including the synthetic reports fixture. `observedAt` is the demo reading timestamp. The verifier rebuilds the points and commitment using the bundled mesh row and checks the signed reading. Canonical JSON sorts object keys and omits whitespace.

`npm run blocks:public -- --cell 533946550506` prints the points, report scenario and score. `decisionChangesAtReports` is the REPORTS value at which the score first reaches the cutoff. A null value means the score decision is constant across the supported REPORTS range or the public score is unavailable.

## All 36 cells

Rows run south to north. Columns run west to east. The table starts at the northern edge. Public scores exclude synthetic reports, including those displayed for ineligible cells.

| Mesh code | Row | Col | JMA scenario intensity | SHAKE | FRAGILITY | Buildings in classes 1001–1003 | Public score | Demo role (total bps) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 533946551002 | 5 | 0 | 6.508 | 100 | 26 | 7 | 5780 | — |
| 533946551003 | 5 | 1 | 6.529 | 100 | 56 | 15 | 6680 | 2 · medium (7960) |
| 533946551004 | 5 | 2 | 6.541 | 100 | 76 | 3 | 7280 | Ineligible |
| 533946551005 | 5 | 3 | 6.529 | 100 | 25 | 13 | 5750 | — |
| 533946551006 | 5 | 4 | 6.483 | 99 | 23 | 9 | 5640 | — |
| 533946551007 | 5 | 5 | 6.422 | 96 | 0 | 12 | 4800 | — |
| 533946550902 | 4 | 0 | 6.493 | 100 | — | 0 | — | Ineligible |
| 533946550903 | 4 | 1 | 6.506 | 100 | 100 | 1 | 8000 | Ineligible |
| 533946550904 | 4 | 2 | 6.507 | 100 | 26 | 9 | 5780 | — |
| 533946550905 | 4 | 3 | 6.491 | 100 | 58 | 12 | 6740 | 1 · high (8260) |
| 533946550906 | 4 | 4 | 6.450 | 98 | 37 | 9 | 6010 | — |
| 533946550907 | 4 | 5 | 6.395 | 95 | 61 | 12 | 6580 | 4 · medium, single signer (7740) |
| 533946550802 | 3 | 0 | 6.478 | 99 | — | 0 | — | Ineligible |
| 533946550803 | 3 | 1 | 6.483 | 99 | 13 | 4 | 5340 | Ineligible |
| 533946550804 | 3 | 2 | 6.478 | 99 | 32 | 13 | 5910 | — |
| 533946550805 | 3 | 3 | 6.459 | 98 | 10 | 4 | 5200 | Ineligible |
| 533946550806 | 3 | 4 | 6.422 | 96 | 17 | 15 | 5310 | — |
| 533946550807 | 3 | 5 | 6.373 | 94 | 53 | 23 | 6290 | — |
| 533946550702 | 2 | 0 | 6.463 | 98 | 0 | 1 | 4900 | Ineligible |
| 533946550703 | 2 | 1 | 6.463 | 98 | 17 | 14 | 5410 | — |
| 533946550704 | 2 | 2 | 6.454 | 98 | 33 | 11 | 5890 | — |
| 533946550705 | 2 | 3 | 6.433 | 97 | 27 | 16 | 5660 | — |
| 533946550706 | 2 | 4 | 6.402 | 95 | 22 | 12 | 5410 | — |
| 533946550707 | 2 | 5 | 6.360 | 93 | 38 | 16 | 5790 | — |
| 533946550602 | 1 | 0 | 6.450 | 98 | 3 | 3 | 4990 | Ineligible |
| 533946550603 | 1 | 1 | 6.445 | 97 | 16 | 15 | 5330 | — |
| 533946550604 | 1 | 2 | 6.433 | 97 | 34 | 9 | 5870 | — |
| 533946550605 | 1 | 3 | 6.413 | 96 | 31 | 16 | 5730 | — |
| 533946550606 | 1 | 4 | 6.385 | 94 | 23 | 14 | 5390 | — |
| 533946550607 | 1 | 5 | 6.350 | 92 | 22 | 14 | 5260 | — |
| 533946550502 | 0 | 0 | 6.438 | 97 | 0 | 3 | 4850 | Ineligible |
| 533946550503 | 0 | 1 | 6.430 | 96 | 28 | 6 | 5640 | — |
| 533946550504 | 0 | 2 | 6.416 | 96 | 8 | 15 | 5040 | — |
| 533946550505 | 0 | 3 | 6.397 | 95 | 35 | 18 | 5800 | — |
| 533946550506 | 0 | 4 | 6.373 | 94 | 2 | 15 | 4760 | 3 · withheld (5660) |
| 533946550507 | 0 | 5 | 6.345 | 92 | 52 | 18 | 6160 | — |

## Rebuilding and open questions

Run with local copies of the two source files and Python 3.

```sh
python3 scripts/derive-tokyo-cells.py \
  2_keisokusinndo50m_tosinntoubutyokka.csv 53394655_bldg_6697_op.gml \
  --check data/tokyo/kyojima-cells.json
```

The script reads the Shift_JIS CSV and EPSG:6697 GML. It assigns each building to a mesh by the centroid of its projected lod0 footprint or roof-edge polygon, using the lowest ring as a fallback. It omits interior rings to match the supplied extraction.

The Tokyo open data portal's terms of use license its data under CC BY 4.0 International. PLATEAU’s site policy specifies PDL 1.0 (CC BY 4.0 compatible) where no separate rights notice applies. The G-Spatial Information Center entry for the Sumida-ku 2025 model (`plateau-13107-sumida-ku-2025`) refers to section 3 (copyright) of that site policy and lists MLIT's Urban Bureau as the publisher. The row and column orientation of the 1/20 split of the JIS X 0410 third-level mesh is inferred from cross-border intensity smoothness. The official orientation remains unconfirmed.
