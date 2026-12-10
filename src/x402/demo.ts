import { writeFile } from 'node:fs/promises';
import { getCellIds } from '../damage.ts';
import { weatherOutcome, weatherPlans } from '../weather-policy.ts';
import { createBuyer, decisionFor } from './buyer.ts';
import { errorMessage, loadConfig, walletFromEnv } from './config.ts';
import {
  connectTestnet, FACILITATOR, NETWORK, PRICES, RLUSD_CURRENCY, RLUSD_ISSUER, TESTNET_WS, type Asset,
} from './ledger.ts';
import { hostedFacilitator, startVendor, type FacilitatorCall } from './server.ts';
import { FIELD_SEED, OBSERVED_AT, type Slot, type WeatherVar, type WellbianSchedule } from './weather.ts';
import { wellbianModeLabel } from './wellbian.ts';
import { wellbianFixtureFetch } from './wellbian-fixture.ts';
import { prepareWellbianSource, wellbianSourceConfig } from './wellbian-source.ts';

const THRESHOLD = 0.60;
const MARGIN = 0.05;
const CASES = [
  { scenario: 'clear', cellId: 'tokyo-0-1', var: 'temp', score: 0.38 },
  { scenario: 'near threshold', cellId: 'tokyo-2-3', var: 'rain', score: 0.62 },
  { scenario: 'far above threshold', cellId: 'tokyo-5-5', var: 'wind', score: 0.91 },
] as const;

type Purchase = Awaited<ReturnType<ReturnType<typeof createBuyer>['buyReading']>>;
type Scenario = { scenario: string; cellId: string; var: WeatherVar; score: number; slot?: Slot };
type Decision = Scenario & {
  decision: 'bought' | 'not bought' | 'purchase failed';
  reason: string;
  purchase?: Purchase;
  error?: string;
};
type Run = { asset: Asset; price: string; decisions: Decision[]; outcome?: ReturnType<typeof weatherOutcome> };

async function main() {
  loadConfig();
  const sourceFlag = process.argv.indexOf('--source');
  if (sourceFlag >= 0 && process.argv[sourceFlag + 1] !== 'wellbian') throw new Error('Use --source wellbian');
  const useWellbian = sourceFlag >= 0 || process.env.WEATHER_SOURCE === 'wellbian';
  const useFixture = process.argv.includes('--fixture');
  if (useFixture && !useWellbian) throw new Error('--fixture requires --source wellbian');
  const sourceConfig = useWellbian ? wellbianSourceConfig() : undefined;
  if (useFixture && sourceConfig?.mode !== 'sandbox') throw new Error('--fixture requires Wellbian sandbox mode');
  const plan = sourceConfig && weatherPlans(getCellIds()[0], true, sourceConfig.schedule.slots)[0];
  const scenarios: readonly Scenario[] = plan
    ? (['first', 'second'] as const).map((slot) => ({
      scenario: 'near threshold', cellId: plan.cellId, var: plan.variable, score: plan.forecast, slot,
    }))
    : CASES;
  const requestedRlusd = process.argv.includes('--with-rlusd');
  const allowFallback = !process.argv.includes('--no-fallback');
  const calls: FacilitatorCall[] = [];
  const facilitator = hostedFacilitator(calls);
  const report: {
    startedAt: string;
    finishedAt?: string;
    network: string;
    ledgerRpc: string;
    facilitator: string;
    fallbackEnabled: boolean;
    vendor?: string;
    buyer?: string;
    field: { source: 'WEATHER50'; synthetic: boolean; seed: string; observedAt: string; gridM: number } |
      { source: 'wellbian-labs'; synthetic: boolean; city: 'tokyo'; upstream: WellbianSchedule };
    rule: { threshold: number; margin: number };
    rlusd?: { buyerBalance: string; vendorLimit: string; issuer: string; status: string };
    runs: Run[];
    facilitatorCalls: FacilitatorCall[];
    error?: string;
  } = {
    startedAt: new Date().toISOString(), network: NETWORK, ledgerRpc: TESTNET_WS,
    facilitator: FACILITATOR, fallbackEnabled: allowFallback,
    field: sourceConfig
      ? { source: 'wellbian-labs', synthetic: sourceConfig.mode === 'sandbox', city: 'tokyo', upstream: sourceConfig.schedule }
      : { source: 'WEATHER50', synthetic: true, seed: FIELD_SEED, observedAt: OBSERVED_AT, gridM: 50 },
    rule: plan ? { threshold: plan.threshold, margin: plan.margin } : { threshold: THRESHOLD, margin: MARGIN },
    runs: [], facilitatorCalls: calls,
  };

  let sellerLedger: Awaited<ReturnType<typeof connectTestnet>> | undefined;
  let buyerLedger: typeof sellerLedger;
  let vendor: Awaited<ReturnType<typeof startVendor>> | undefined;
  try {
    const wellbian = sourceConfig && await prepareWellbianSource(sourceConfig, useFixture ? await wellbianFixtureFetch() : undefined);
    if (wellbian) console.log(`Wellbian Labs (${wellbianModeLabel(wellbian.schedule.mode)})`);
    const vendorWallet = walletFromEnv('VENDOR');
    const buyerWallet = walletFromEnv('BUYER');
    report.vendor = vendorWallet.address;
    report.buyer = buyerWallet.address;
    if (report.vendor === report.buyer) throw new Error('Use distinct buyer and vendor wallets');
    sellerLedger = await connectTestnet();
    buyerLedger = await connectTestnet();
    let supportsExact = false;
    try {
      const supported = await facilitator.supported();
      supportsExact = supported.kinds.some((kind) =>
        kind.x402Version === 2 && kind.scheme === 'exact' && kind.network === NETWORK);
    } catch (error) {
      console.warn(`Facilitator /supported: ${errorMessage(error)}`);
    }

    const assets: Asset[] = ['XRP'];
    if (requestedRlusd) {
      const line = async (account: string, client: NonNullable<typeof buyerLedger>) => {
        const pages = await client.requestAll({
          command: 'account_lines', account, peer: RLUSD_ISSUER, ledger_index: 'validated',
        });
        return pages.flatMap((page) => page.result.lines).find((item) => item.currency === RLUSD_CURRENCY);
      };
      const [buyerLine, vendorLine] = await Promise.all([
        line(buyerWallet.address, buyerLedger), line(vendorWallet.address, sellerLedger),
      ]);
      const buyerBalance = buyerLine?.balance ?? '0';
      const vendorLimit = vendorLine?.limit ?? '0';
      const price = Number(PRICES.RLUSD) * (wellbian ? scenarios.length : 1);
      const ready = supportsExact && Number(buyerBalance) >= price &&
        Number(vendorLimit) - Number(vendorLine?.balance ?? '0') >= price;
      const status = ready ? 'ready'
        : supportsExact ? 'skipped: insufficient RLUSD balance or trust-line capacity'
        : 'skipped: facilitator did not advertise exact on Testnet';
      report.rlusd = { buyerBalance, vendorLimit, issuer: RLUSD_ISSUER, status };
      if (ready) assets.push('RLUSD');
      else console.warn(`RLUSD ${status} (buyer balance ${buyerBalance}, vendor limit ${vendorLimit})`);
    }

    vendor = await startVendor({ wallet: vendorWallet, ledger: sellerLedger, facilitator, assets, allowFallback, wellbian });
    for (const asset of assets) {
      const agent = createBuyer({
        origin: vendor.origin, wallet: buyerWallet, vendorAddress: vendorWallet.address,
        ledger: buyerLedger, asset, allowFallback, wellbian: vendor.wellbian,
      });
      const run: Run = { asset, price: PRICES[asset], decisions: [] };
      report.runs.push(run);
      for (const cell of scenarios) {
        const { eligible, reason } = decisionFor(cell.score, report.rule.threshold, report.rule.margin);
        if (!eligible) {
          run.decisions.push({ ...cell, decision: 'not bought', reason });
          console.log(`${asset} ${cell.cellId} not bought — ${reason}`);
          continue;
        }
        try {
          const purchase = await agent.buyReading(cell.cellId, cell.var, cell.slot);
          run.decisions.push({ ...cell, decision: 'bought', reason, purchase });
          const resource = cell.slot ? `${cell.cellId} ${cell.slot}` : cell.cellId;
          console.log(`${asset} ${resource} bought — ${reason} (${purchase.proof.mode})`);
          if (wellbian) console.log('XRPL Testnet x402 payment to the ReliefWindow vendor');
          console.log(`${purchase.reading.paymentTxHash} ${purchase.proof.payment.explorerUrl}`);
        } catch (error) {
          const message = errorMessage(error);
          run.decisions.push({ ...cell, decision: 'purchase failed', reason, error: message });
          console.error(`${asset} ${cell.cellId} purchase failed — ${message}`);
          process.exitCode = 1;
        }
      }
      if (plan) {
        const readings = run.decisions.flatMap(({ purchase }) => purchase ? [purchase.reading] : []);
        run.outcome = weatherOutcome(plan, readings);
        console.log(`${asset} Wellbian pair outcome ${run.outcome}`);
      }
    }
  } catch (error) {
    report.error = errorMessage(error);
    console.error(report.error);
    process.exitCode = 1;
  } finally {
    report.finishedAt = new Date().toISOString();
    const reportPath = process.env.X402_REPORT_PATH ?? 'x402_report.json';
    try {
      await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      console.log(`Report written to ${reportPath}`);
    } finally {
      await Promise.all([vendor?.close(), buyerLedger?.disconnect(), sellerLedger?.disconnect()]);
    }
  }
}

main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
