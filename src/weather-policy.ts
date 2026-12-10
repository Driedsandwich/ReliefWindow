import { jsonCanonicalStringify } from 'x402-xrpl';
import type { Client, Wallet } from 'xrpl';
import { finishEscrow, oracleCondition, type EscrowRef } from './escrow.ts';
import { evidenceHash, memo } from './evidence.ts';
import { syntheticCellId } from './damage.ts';
import { Ledger, ReliefError, txLink, type TxRecord } from './ledger.ts';
import type { Event } from './trail.ts';
import { decodeMemos } from './trail.ts';
import { createBuyer, decisionFor } from './x402/buyer.ts';
import { NETWORK, paymentTerms, verifyLedger } from './x402/ledger.ts';
import {
  canonicalReading, readingMatchesSource, SLOTS, UNITS, verifyReading,
  type ObservationSlots, type Reading, type Slot, type WeatherVar, type WellbianReading,
} from './x402/weather.ts';
import { wellbianModeLabel } from './x402/wellbian.ts';
import type { WeatherMarket } from './weather-market.ts';

const thresholds = {
  rain: { threshold: 10, margin: 1, direction: 'at least' },
  temp: { threshold: 2, margin: 1, direction: 'at most' },
} as const;
const forecasts = {
  E000N000: { rain: 10.5, temp: 8 },
  E001N000: { rain: 3, temp: 1.8 },
  E002N000: { rain: 2, temp: 6 },
  E003N000: { rain: 2, temp: 6 },
} as const;
const slots = Object.keys(SLOTS) as Slot[];
type Variable = keyof typeof thresholds;
type Plan = ReturnType<typeof weatherPlans>[number];
type Purchase = Awaited<ReturnType<ReturnType<typeof createBuyer>['buyReading']>>;
export type WeatherEvidence = {
  checks: { plan: Plan; readings: Purchase[]; outcome: ReturnType<typeof weatherOutcome> }[];
  anchor?: string;
};

const crosses = (variable: Variable, value: number) => variable === 'rain'
  ? value >= thresholds.rain.threshold : value <= thresholds.temp.threshold;

export function weatherPlans(cellId: string, opened: boolean, observationSlots: ObservationSlots = SLOTS) {
  const role = syntheticCellId(cellId);
  if (!role) throw new ReliefError(`Unknown weather plan cell ${cellId}.`);
  return (Object.keys(thresholds) as Variable[]).map((variable) => {
    const { threshold, margin, direction } = thresholds[variable];
    const forecast = forecasts[role][variable];
    const valueOfInformation = decisionFor(forecast, threshold, margin);
    return {
      cellId, variable, forecast, unit: UNITS[variable], threshold, margin, direction,
      forecastExposure: opened && crosses(variable, forecast),
      buy: opened && valueOfInformation.eligible,
      reason: opened ? valueOfInformation.reason.replace('score', 'forecast') : 'ClaimGate withheld this block',
      slots: observationSlots,
    };
  });
}

export function readingConfirmsHazard(reading: {
  var: WeatherVar; value: number; upstream?: { metricVerified: boolean };
}): boolean {
  const { var: variable, value, upstream } = reading;
  return (variable === 'rain' || variable === 'temp') && (!upstream || upstream.metricVerified === true) &&
    crosses(variable, value);
}

export function weatherOutcome(plan: Plan, readings: readonly (Reading | WellbianReading)[]) {
  if (!plan.buy) return 'not bought';
  if (readings.length !== slots.length ||
      new Set(readings.map(({ invoiceId }) => invoiceId)).size !== slots.length ||
      new Set(readings.map(({ paymentTxHash }) => paymentTxHash)).size !== slots.length ||
      readings.some((reading) => reading.var !== plan.variable ||
        ('upstream' in reading && reading.upstream?.metricVerified !== true))) return 'unconfirmed';
  const crossings = readings.filter(readingConfirmsHazard).length;
  return crossings === 2 ? 'confirmed' : crossings === 1 ? 'disagreement' : 'below exposure';
}

export function plannedWeather(cellId: string, opened: boolean, observationSlots?: ObservationSlots): WeatherEvidence {
  return { checks: weatherPlans(cellId, opened, observationSlots)
    .map((plan) => ({ plan, readings: [], outcome: weatherOutcome(plan, []) })) };
}

export async function collectWeather(
  ledger: Ledger, buyer: ReturnType<typeof createBuyer>, market: WeatherMarket, weather: WeatherEvidence,
): Promise<WeatherEvidence['checks']> {
  const checks: WeatherEvidence['checks'] = [];
  for (const { plan } of weather.checks) {
    const { cellId, variable, buy, reason } = plan;
    ledger.note(`Weather ${cellId} ${variable}: ${buy ? 'buying two readings' : 'not bought'} — ${reason}.`);
    const readings: Purchase[] = [];
    if (buy) {
      for (const slot of slots) {
        const start = Date.now();
        const label = `weather x402 ${cellId} ${variable} ${slot}`;
        let tx: TxRecord | undefined;
        try {
          const purchase = await buyer.buyReading(cellId, variable, slot, (hash) => {
            tx = {
              label, type: 'Payment', account: market.buyer, hash, explorer: txLink(hash),
              submittedAt: new Date().toISOString(), result: null, validated: false,
            };
            ledger.transactions.push(tx);
          });
          if (!tx) throw new ReliefError('Weather buyer did not report a payment hash.');
          const { payment, mode } = purchase.proof;
          Object.assign(tx, {
            account: payment.payer, result: payment.result, validated: payment.validated,
            ledgerIndex: payment.ledgerIndex, ledgerCloseTime: payment.ledgerCloseTime,
          });
          readings.push(purchase);
          const upstream = 'upstream' in purchase.reading ? purchase.reading.upstream : undefined;
          const source = upstream ? ` to the ReliefWindow vendor; value from Wellbian Labs (${wellbianModeLabel(upstream.mode)})` : '';
          ledger.note(`${label}: bought ${purchase.reading.value} ${plan.unit} via ${mode}, ${payment.result} ${tx.explorer}${source}`);
        } catch (error) {
          if (tx) {
            const result = await ledger.lookup(tx.hash).catch(() => undefined);
            if (result?.validated && result.meta && typeof result.meta === 'object') {
              Object.assign(tx, { account: result.tx_json.Account, result: result.meta.TransactionResult,
                validated: true, ledgerIndex: result.ledger_index, ledgerCloseTime: result.close_time_iso });
            }
          }
          ledger.note(`${label}: purchase could not be verified (${error instanceof Error ? error.message : 'unknown error'}).`);
          break;
        } finally {
          if (tx) {
            tx.observedAt = new Date().toISOString();
            tx.elapsedMs = Date.now() - start;
          }
        }
      }
    }
    checks.push({ plan, readings, outcome: weatherOutcome(plan, readings.map(({ reading }) => reading)) });
  }
  return checks;
}

export const weatherAnchorMemos = (cellId: string, checks: WeatherEvidence['checks']) =>
  [memo('weather_cell', cellId), memo('weather_evidence_sha256', evidenceHash(checks))];

export async function auditWeather(
  client: Client, market: WeatherMarket, weather: WeatherEvidence, cellId: string, opened: boolean,
  byHash: Map<string, Event>, order: Map<string, number>, used: Set<string>,
) {
  const reject = () => new ReliefError(`Invalid weather evidence for ${cellId}.`);
  const plans = weatherPlans(cellId, opened, market.wellbian?.slots);
  if (!Array.isArray(weather?.checks) || weather.checks.length !== plans.length) throw reject();
  const anchor = weather.anchor ? byHash.get(weather.anchor) : undefined;
  if (weather.anchor && (!anchor || anchor.transaction.TransactionType !== 'AccountSet' ||
      anchor.transaction.Account !== market.buyer || anchor.meta.TransactionResult !== 'tesSUCCESS' ||
      decodeMemos(anchor.transaction).weather_cell !== cellId ||
      decodeMemos(anchor.transaction).weather_evidence_sha256 !== evidenceHash(weather.checks))) throw reject();
  const payments: string[] = [];
  let confirmed = false;
  for (const [i, { plan, readings, outcome: declared }] of weather.checks.entries()) {
    if (evidenceHash(plan) !== evidenceHash(plans[i]) || !Array.isArray(readings) ||
        readings.length > (plan.buy ? slots.length : 0) ||
        declared !== weatherOutcome(plan, readings.map(({ reading }) => reading))) throw reject();
    confirmed ||= plan.forecastExposure && declared === 'confirmed';
    for (const [slot, { proof, reading }] of readings.entries()) {
      const { invoiceId, paymentTxHash } = reading;
      const terms = paymentTerms(market.asset, market.vendor, invoiceId);
      const paymentEvent = byHash.get(paymentTxHash);
      const settlement = proof.settlement;
      if (!anchor || !paymentEvent || order.get(paymentTxHash)! >= order.get(anchor.hash)! ||
          used.has(paymentTxHash) || used.has(invoiceId) ||
          reading.source !== 'WEATHER50' || reading.cellId !== cellId || reading.gridM !== 50 ||
          reading.var !== plan.variable || reading.unit !== plan.unit ||
          !readingMatchesSource(reading, slots[slot], market.wellbian) || !Number.isFinite(reading.value) ||
          !/^[0-9a-f-]{36}$/.test(invoiceId) || proof.mode !== 't54-x402' ||
          !settlement.success || settlement.network !== NETWORK || settlement.transaction !== paymentTxHash ||
          (settlement.payer && settlement.payer !== market.buyer) ||
          jsonCanonicalStringify(terms) !== jsonCanonicalStringify(proof.paymentRequirements) ||
          canonicalReading(reading) !== proof.canonicalJson ||
          !verifyReading(proof.canonicalJson, proof.publicKey, proof.signature, market.vendor)) throw reject();
      const payment = await verifyLedger(client, paymentTxHash, terms, market.buyer);
      if (evidenceHash(payment) !== evidenceHash(proof.payment)) throw reject();
      used.add(paymentTxHash);
      used.add(invoiceId);
      payments.push(paymentTxHash);
    }
  }
  return { confirmed, anchor: anchor?.hash, payments, planHash: evidenceHash(plans) };
}


// Unreleased fulfillments stay in the weather buyer's in-memory custody.
export function weatherCustody(buyer: Wallet) {
  const secrets = new Map<string, string>();
  return {
    newCondition() {
      const { condition, fulfillment } = oracleCondition();
      secrets.set(condition, fulfillment);
      return condition;
    },
    async release(ledger: Ledger, escrow: EscrowRef, cellId: string) {
      const fulfillment = escrow.condition && secrets.get(escrow.condition);
      if (!fulfillment) throw new ReliefError('Weather custody has no fulfillment for this condition.');
      await finishEscrow(ledger, escrow, buyer, { fulfillment, label: `release weather top-up ${cellId}` });
      secrets.delete(escrow.condition!);
    },
  };
}
