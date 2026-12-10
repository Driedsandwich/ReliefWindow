import { writeFile } from 'node:fs/promises';
import { createBuyer, decisionFor } from './buyer.ts';
import { errorMessage, loadConfig, walletFromEnv } from './config.ts';
import {
  connectTestnet, FACILITATOR, NETWORK, PRICES, RLUSD_CURRENCY, RLUSD_ISSUER, TESTNET_WS, type Asset,
} from './ledger.ts';
import { hostedFacilitator, startVendor, type FacilitatorCall } from './server.ts';
import { FIELD_SEED, OBSERVED_AT } from './weather.ts';

const THRESHOLD = 0.60;
const MARGIN = 0.05;
const CASES = [
  { scenario: 'clear', cellId: 'tokyo-0-1', var: 'temp', score: 0.38 },
  { scenario: 'near threshold', cellId: 'tokyo-2-3', var: 'rain', score: 0.62 },
  { scenario: 'far above threshold', cellId: 'tokyo-5-5', var: 'wind', score: 0.91 },
] as const;

type Purchase = Awaited<ReturnType<ReturnType<typeof createBuyer>['buyReading']>>;
type Decision = (typeof CASES)[number] & {
  decision: 'bought' | 'not bought' | 'purchase failed';
  reason: string;
  purchase?: Purchase;
  error?: string;
};

async function main() {
  loadConfig();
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
    field: { source: string; synthetic: boolean; seed: string; observedAt: string; gridM: number };
    rule: { threshold: number; margin: number };
    rlusd?: { buyerBalance: string; vendorLimit: string; issuer: string; status: string };
    runs: Array<{ asset: Asset; price: string; decisions: Decision[] }>;
    facilitatorCalls: FacilitatorCall[];
    error?: string;
  } = {
    startedAt: new Date().toISOString(), network: NETWORK, ledgerRpc: TESTNET_WS,
    facilitator: FACILITATOR, fallbackEnabled: allowFallback,
    field: { source: 'WEATHER50', synthetic: true, seed: FIELD_SEED, observedAt: OBSERVED_AT, gridM: 50 },
    rule: { threshold: THRESHOLD, margin: MARGIN }, runs: [], facilitatorCalls: calls,
  };

  let sellerLedger: Awaited<ReturnType<typeof connectTestnet>> | undefined;
  let buyerLedger: typeof sellerLedger;
  let vendor: Awaited<ReturnType<typeof startVendor>> | undefined;
  try {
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
      const price = Number(PRICES.RLUSD);
      const ready = supportsExact && Number(buyerBalance) >= price &&
        Number(vendorLimit) - Number(vendorLine?.balance ?? '0') >= price;
      const status = ready ? 'ready'
        : supportsExact ? 'skipped: insufficient RLUSD balance or trust-line capacity'
        : 'skipped: facilitator did not advertise exact on Testnet';
      report.rlusd = { buyerBalance, vendorLimit, issuer: RLUSD_ISSUER, status };
      if (ready) assets.push('RLUSD');
      else console.warn(`RLUSD ${status} (buyer balance ${buyerBalance}, vendor limit ${vendorLimit})`);
    }

    vendor = await startVendor({ wallet: vendorWallet, ledger: sellerLedger, facilitator, assets, allowFallback });
    for (const asset of assets) {
      const agent = createBuyer({
        origin: vendor.origin, wallet: buyerWallet, vendorAddress: vendorWallet.address,
        ledger: buyerLedger, asset, allowFallback,
      });
      const run = { asset, price: PRICES[asset], decisions: [] as Decision[] };
      report.runs.push(run);
      for (const cell of CASES) {
        const { eligible, reason } = decisionFor(cell.score, THRESHOLD, MARGIN);
        if (!eligible) {
          run.decisions.push({ ...cell, decision: 'not bought', reason });
          console.log(`${asset} ${cell.cellId} not bought — ${reason}`);
          continue;
        }
        try {
          const purchase = await agent.buyReading(cell.cellId, cell.var);
          run.decisions.push({ ...cell, decision: 'bought', reason, purchase });
          console.log(`${asset} ${cell.cellId} bought — ${reason} (${purchase.proof.mode})`);
          console.log(`${purchase.reading.paymentTxHash} ${purchase.proof.payment.explorerUrl}`);
        } catch (error) {
          const message = errorMessage(error);
          run.decisions.push({ ...cell, decision: 'purchase failed', reason, error: message });
          console.error(`${asset} ${cell.cellId} purchase failed — ${message}`);
          process.exitCode = 1;
        }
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
