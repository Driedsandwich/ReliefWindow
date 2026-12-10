import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { OfferCreateFlags, TrustSetFlags, Wallet } from 'xrpl';
import { fundTestnetWallet, writePrivate } from './accounts.ts';
import { amount, assetFor, balance } from './currency.ts';
import { Ledger, ReliefError } from './ledger.ts';
import { PRICES, type Asset } from './x402/ledger.ts';
import type { WellbianSchedule } from './x402/weather.ts';

export type WeatherMarket = { buyer: string; vendor: string; asset: Asset; wellbian?: WellbianSchedule };

export function weatherWallet(file: string) {
  try {
    const seed = parseEnv(readFileSync(file, 'utf8')).SEED;
    if (!seed) throw new ReliefError('Weather wallet file is missing its seed.');
    try {
      return Wallet.fromSeed(seed);
    } catch {
      throw new ReliefError('Weather wallet file has an invalid seed.');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const wallet = Wallet.generate();
    writePrivate(file, `SEED=${wallet.seed}\n`);
    return wallet;
  }
}

export async function configureWeatherMarket(ledger: Ledger, buyer: Wallet, vendor: Wallet): Promise<WeatherMarket> {
  await fundTestnetWallet(ledger, buyer, 'weather buyer');
  await fundTestnetWallet(ledger, vendor, 'weather vendor');
  const rlusd = assetFor('A', '');
  const pool = await ledger.client.request({
    command: 'amm_info', asset: { currency: rlusd.currency, issuer: rlusd.issuer },
    asset2: { currency: 'XRP' }, ledger_index: 'validated',
  }).catch((error: unknown) => {
    if ((error as { data?: { error?: string } }).data?.error === 'actNotFound') return undefined;
    throw error;
  });
  // Already funded wallets can still pay if the pool disappears between runs.
  const minimum = Number(PRICES.RLUSD) * 4;
  let funds = Number(await balance(ledger.client, rlusd, buyer.address));
  if (pool && funds < minimum) {
    await ledger.submit('weather buyer RLUSD trust line', buyer, {
      TransactionType: 'TrustSet', Account: buyer.address, Flags: TrustSetFlags.tfSetNoRipple,
      LimitAmount: amount(rlusd, 100),
    });
    const fill = await ledger.attempt('buy 0.1 Testnet RLUSD (cap 0.2 XRP)', buyer, {
      TransactionType: 'OfferCreate', Account: buyer.address, Flags: OfferCreateFlags.tfFillOrKill,
      TakerGets: '200000', TakerPays: amount(rlusd, '0.1'),
    });
    if (!fill.validated || !['tesSUCCESS', 'tecKILLED'].includes(fill.result ?? '')) {
      throw new ReliefError(`Unexpected RLUSD funding result ${fill.result}.`);
    }
    funds = Number(await balance(ledger.client, rlusd, buyer.address));
  }
  const asset = funds >= minimum ? 'RLUSD' : 'XRP';
  if (asset === 'RLUSD') {
    await ledger.submit('weather vendor RLUSD trust line', vendor, {
      TransactionType: 'TrustSet', Account: vendor.address, Flags: TrustSetFlags.tfSetNoRipple,
      LimitAmount: amount(rlusd, 100),
    });
  }
  ledger.note(asset === 'RLUSD' ? `Weather buyer funded with ${funds} Testnet RLUSD.` :
    'Weather buyer has insufficient Testnet RLUSD after the liquidity check. Using Testnet XRP through t54.');
  return { buyer: buyer.address, vendor: vendor.address, asset };
}
