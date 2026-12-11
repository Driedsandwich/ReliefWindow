import { BigNumber } from 'bignumber.js';
import { donors } from './accounts.ts';
import { ammQuote, assetFor, buyCapRatio } from './currency.ts';
import type { Mode } from './currency.ts';
import { cells, getCellIds, tokyoRole, weights } from './damage.ts';
import type { DamageSource } from './damage.ts';
import { grantAmount, weatherGrantAmount } from './escrow.ts';
import { outcome } from './evidence.ts';
import { Ledger, ReliefError } from './ledger.ts';

type Donor = (typeof donors)[number];
type Tier = ReturnType<typeof outcome>['tier'];

export const faucetLimitXrp = 1000;
export const rlusdMargin = 1.2;
// Owner reserve, trust line and escrow objects, and fees for a donor, with room to spare.
export const donorXrpHeadroom = 20;

export type RlusdPlan = {
  margin: number;
  /** Largest RLUSD each donor can lock in the scripted flow, before the margin. */
  needs: Record<Donor, number>;
  /** RLUSD each donor holds before the demo starts: need times margin, rounded up. */
  targets: Record<Donor, number>;
  /** XRP (whole units) requested from the faucet for the donor's first funding payment. */
  fundXrp: Record<Donor, string>;
  priceDropsPerRlusd: string;
  quoteDrops: Record<Donor, string>;
};

// The two scripted claims are the first two Tokyo cells. Their tiers follow from the signed point values.
export function scriptedTiers(source: DamageSource): [Tier, Tier] {
  const [high, medium] = getCellIds(source);
  const tier = (cellId: string) => {
    const points = tokyoRole(cellId)?.points ?? cells[cellId as keyof typeof cells];
    if (!points) throw new ReliefError(`Unknown cell ${cellId}.`);
    return outcome(Object.entries(weights).reduce((sum, [name, weight]) =>
      sum + points[name as keyof typeof points] * weight, 0)).tier;
  };
  return [tier(high), tier(medium)];
}

// Largest amount a donor can lock. Claim one is paid by every donor, claim two by gov and prefecture, and the
// prefecture adds one weather top-up per claim. The attacks create no donor escrow, and a returned escrow frees
// its amount again, so the peak equals the sum of all grants.
export function donorNeeds(tiers: readonly Tier[]): Record<Donor, number> {
  const base = (donor: Donor, claims: readonly Tier[]) => claims.reduce((sum, tier) =>
    sum + grantAmount({ donor, tier, priorAwarded: 0, repeatDisaster: false }).value, 0);
  return {
    gov: base('gov', tiers.slice(0, 2)),
    prefecture: base('prefecture', tiers.slice(0, 2)) +
      tiers.slice(0, 2).reduce((sum, tier) => sum + weatherGrantAmount(tier).value, 0),
    ngo: base('ngo', tiers.slice(0, 1)),
  };
}

export async function planRlusd(ledger: Ledger, mode: Mode, source: DamageSource): Promise<RlusdPlan | undefined> {
  if (mode !== 'A') return undefined;
  const asset = assetFor('A', '');
  const needs = donorNeeds(scriptedTiers(source));
  const targets = {} as Record<Donor, number>;
  const fundXrp = {} as Record<Donor, string>;
  const quoteDrops = {} as Record<Donor, string>;
  for (const donor of donors) {
    targets[donor] = Math.ceil(needs[donor] * rlusdMargin);
    const quote = await ammQuote(ledger.client, asset, targets[donor]);
    quoteDrops[donor] = quote.quoteDrops;
    const cap = new BigNumber(quote.quoteDrops).times(buyCapRatio);
    // Cap, plus headroom, plus 10% for price movement between the plan and the buy.
    const xrp = cap.div(1_000_000).times(1.1).plus(donorXrpHeadroom).integerValue(BigNumber.ROUND_CEIL);
    if (xrp.gt(faucetLimitXrp)) throw new ReliefError(`${donor} would need ${xrp.toFixed()} XRP, above the ${faucetLimitXrp} XRP faucet limit.`);
    fundXrp[donor] = xrp.toFixed();
  }
  const probe = await ammQuote(ledger.client, asset, 1);
  return { margin: rlusdMargin, needs, targets, fundXrp, priceDropsPerRlusd: probe.spotDropsPerRlusd, quoteDrops };
}
