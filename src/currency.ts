import { BigNumber } from 'bignumber.js';
import { AccountSetAsfFlags, LedgerEntry, OfferCreateFlags, TrustSetFlags } from 'xrpl';
import type { Wallet } from 'xrpl';
import type { Client } from 'xrpl';
import { donors } from './accounts.ts';
import type { Wallets } from './accounts.ts';
import { hex, Ledger, ReliefError } from './ledger.ts';
import type { RlusdPlan } from './funding.ts';

export const rlusdIssuer = 'rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG';
const currencyCode = (name: string) => hex(name).padEnd(40, '0');
export type Mode = 'A' | 'B';
export type Asset = { name: 'RLUSD' | 'tUSD'; currency: string; issuer: string };

export function assetFor(mode: Mode, fallbackIssuer: string): Asset {
  return mode === 'A'
    ? { name: 'RLUSD', currency: currencyCode('RLUSD'), issuer: rlusdIssuer }
    : { name: 'tUSD', currency: currencyCode('tUSD'), issuer: fallbackIssuer };
}

export function amount(asset: Asset, value: number | string) {
  return { currency: asset.currency, issuer: asset.issuer, value: String(value) };
}

async function trustLine(client: Client, asset: Asset, account: string, index: number | 'validated' = 'validated') {
  let marker: unknown;
  do {
    const { result } = await client.request({
      command: 'account_lines', account, peer: asset.issuer, ledger_index: index, marker,
    });
    const line = result.lines.find((entry) => entry.currency === asset.currency && entry.account === asset.issuer);
    if (line) return line;
    ({ marker } = result);
  } while (marker !== undefined);
}

export async function balance(client: Client, asset: Asset, account: string, index?: number) {
  return (await trustLine(client, asset, account, index))?.balance ?? '0';
}

export const buyCapRatio = 1.1;

// Live XRP price of `want` RLUSD from the Testnet XRP/RLUSD AMM, in drops. Fee-adjusted constant product.
export async function ammQuote(client: Client, asset: Asset, want: BigNumber.Value) {
  const { result } = await client.request({
    command: 'amm_info', asset: { currency: asset.currency, issuer: asset.issuer },
    asset2: { currency: 'XRP' }, ledger_index: 'validated',
  }).catch((error: unknown) => {
    if ((error as { data?: { error?: string } }).data?.error === 'actNotFound') {
      throw new ReliefError('The Testnet XRP/RLUSD AMM pool does not exist.');
    }
    throw error;
  });
  const { amount: poolRlusd, amount2: poolDrops, trading_fee: tradingFee } = result.amm;
  if (typeof poolRlusd === 'string' || typeof poolDrops !== 'string') throw new ReliefError('Unexpected AMM pool assets.');
  const y = new BigNumber(poolRlusd.value);
  const x = new BigNumber(poolDrops);
  const dy = new BigNumber(want);
  if (!dy.gt(0) || dy.gte(y.div(10))) throw new ReliefError(`Requested ${dy.toFixed()} RLUSD is too large for the AMM pool.`);
  const keep = new BigNumber(1).minus(new BigNumber(tradingFee ?? 0).div(100_000));
  const spotDrops = x.div(y).div(keep);
  const quoteDrops = BigNumber.max(x.times(dy).div(y.minus(dy)).div(keep), spotDrops.times(dy));
  return {
    poolRlusd: y.toFixed(), poolDrops: x.toFixed(), tradingFee: tradingFee ?? 0,
    spotDropsPerRlusd: spotDrops.toFixed(6), quoteDrops: quoteDrops.integerValue(BigNumber.ROUND_CEIL).toFixed(),
  };
}

async function xrpDrops(client: Client, account: string) {
  const { result } = await client.request({ command: 'account_info', account, ledger_index: 'validated' });
  return BigInt(result.account_data.Balance);
}

export type Purchase = {
  role: string; address: string; targetRlusd: string; heldBefore: string; bought: string;
  quoteDrops: string; capDrops: string; spentDrops: string; xrpBeforeDrops: string; xrpAfterDrops: string;
  poolRlusd: string; poolDrops: string; spotDropsPerRlusd: string; hash?: string; heldAfter: string;
};

// Buys the shortfall with a fill-or-kill OfferCreate. The XRP cap is 110% of the live AMM price.
export async function buyRlusd(ledger: Ledger, asset: Asset, role: string, wallet: Wallet, target: number): Promise<Purchase> {
  const { client } = ledger;
  const held = new BigNumber(await balance(client, asset, wallet.address));
  const want = new BigNumber(target).minus(held);
  const xrpBefore = await xrpDrops(client, wallet.address);
  const base = { role, address: wallet.address, targetRlusd: String(target), heldBefore: held.toFixed() };
  if (!want.gt(0)) {
    return { ...base, bought: '0', quoteDrops: '0', capDrops: '0', spentDrops: '0', xrpBeforeDrops: String(xrpBefore),
      xrpAfterDrops: String(xrpBefore), poolRlusd: '', poolDrops: '', spotDropsPerRlusd: '', heldAfter: held.toFixed() };
  }
  const quote = await ammQuote(client, asset, want);
  const cap = new BigNumber(quote.quoteDrops).times(buyCapRatio).integerValue(BigNumber.ROUND_CEIL);
  const reserve = 15_000_000n;
  if (xrpBefore < BigInt(cap.toFixed()) + reserve) {
    throw new ReliefError(`${role} holds ${xrpBefore} drops, below the ${cap.toFixed()} drop buy cap plus reserve.`);
  }
  const fill = await ledger.attempt(`buy ${want.toFixed()} Testnet RLUSD for ${role} (cap ${cap.toFixed()} drops)`, wallet, {
    TransactionType: 'OfferCreate', Account: wallet.address, Flags: OfferCreateFlags.tfFillOrKill,
    TakerGets: cap.toFixed(), TakerPays: amount(asset, want.toFixed()),
  });
  if (!fill.validated || fill.result !== 'tesSUCCESS') {
    throw new ReliefError(`RLUSD buy for ${role} was not filled (${fill.result ?? 'no result'}, ${want.toFixed()} RLUSD, cap ${cap.toFixed()} drops, ${fill.hash}).`);
  }
  const after = new BigNumber(await balance(client, asset, wallet.address, fill.ledgerIndex));
  if (after.lt(target)) {
    throw new ReliefError(`RLUSD buy for ${role} delivered ${after.toFixed()} of the ${target} RLUSD needed (${fill.hash}).`);
  }
  const xrpAfter = await xrpDrops(client, wallet.address);
  const spent = xrpBefore - xrpAfter - BigInt(fill.feeDrops ?? '0');
  return { ...base, bought: after.minus(held).toFixed(), quoteDrops: quote.quoteDrops, capDrops: cap.toFixed(),
    spentDrops: String(spent), xrpBeforeDrops: String(xrpBefore), xrpAfterDrops: String(xrpAfter),
    poolRlusd: quote.poolRlusd, poolDrops: quote.poolDrops, spotDropsPerRlusd: quote.spotDropsPerRlusd,
    hash: fill.hash, heldAfter: after.toFixed() };
}

// An unset or empty CURRENCY_MODE means the default, Testnet RLUSD. Compose passes an empty string when it is unset.
export function parseMode(value: string | undefined = process.env.CURRENCY_MODE): Mode {
  if (value === undefined || value === '' || value === 'A') return 'A';
  if (value === 'B') return 'B';
  throw new ReliefError('CURRENCY_MODE must be A or B.');
}

// Commands that read a written run take the mode from its report. An explicit CURRENCY_MODE wins. A missing or
// unreadable report, or one without a mode field, is mode B.
export function modeFromReport(report: unknown, explicit: string | undefined = process.env.CURRENCY_MODE): Mode {
  if (explicit !== undefined && explicit !== '') return parseMode(explicit);
  const written = (report as { mode?: unknown } | undefined)?.mode;
  if (written === undefined) return 'B';
  if (written === 'A' || written === 'B') return written;
  throw new ReliefError('The run report names a mode other than A or B.');
}

export function modeLabel(mode: Mode) {
  return mode === 'A'
    ? 'Currency: Testnet RLUSD (CURRENCY_MODE=A)'
    : 'Currency: tUSD, a locally issued Testnet substitute for RLUSD (CURRENCY_MODE=B)';
}

const lineLimit = 10_000;

async function openTrustLine(ledger: Ledger, asset: Asset, wallets: Wallets, role: (typeof lineRoles)[number]) {
  const wallet = wallets[role];
  const line = await trustLine(ledger.client, asset, wallet.address);
  if (!line || new BigNumber(line.limit).lt(lineLimit)) {
    await ledger.submit(`trust line ${role}`, wallet, {
      TransactionType: 'TrustSet', Account: wallet.address, LimitAmount: amount(asset, lineLimit),
      Flags: TrustSetFlags.tfSetNoRipple,
    });
  }
  return line;
}

const lineRoles = [...donors, 'resident1', 'resident2'] as const;

export async function configureCurrency(ledger: Ledger, wallets: Wallets, mode: Mode, plan?: RlusdPlan) {
  const asset = assetFor(mode, mode === 'A' ? rlusdIssuer : wallets.issuer.address);
  const { client } = ledger;
  if (mode === 'A') {
    if (!plan) throw new ReliefError('Mode A needs the RLUSD funding plan.');
    ledger.note(`Using Testnet RLUSD from issuer ${asset.issuer}.`);
    for (const role of lineRoles) await openTrustLine(ledger, asset, wallets, role);
    const purchases = [];
    for (const role of donors) purchases.push(await buyRlusd(ledger, asset, role, wallets[role], plan.targets[role]));
    return { status: 'ready' as const, asset, purchases };
  }
  const source = wallets.issuer;
  const { result } = await client.request({
    command: 'account_info', account: asset.issuer, ledger_index: 'validated',
  });
  const flags = result.account_data.Flags;
  const locking = (flags & LedgerEntry.AccountRootFlags.lsfAllowTrustLineLocking) !== 0;
  ledger.note('Using tUSD, a locally issued Testnet substitute for RLUSD.');
  if ((flags & LedgerEntry.AccountRootFlags.lsfDefaultRipple) === 0) {
    await ledger.submit('issuer default ripple', source, {
      TransactionType: 'AccountSet', Account: source.address, SetFlag: AccountSetAsfFlags.asfDefaultRipple,
    });
  }
  if (!locking) {
    await ledger.submit('issuer allow trust line locking', source, {
      TransactionType: 'AccountSet', Account: source.address, SetFlag: AccountSetAsfFlags.asfAllowTrustLineLocking,
    });
  }

  const target = 500;
  const topUps = [];
  for (const role of lineRoles) {
    const wallet = wallets[role];
    const line = await openTrustLine(ledger, asset, wallets, role);
    if (role === 'gov' || role === 'prefecture' || role === 'ngo') {
      const difference = new BigNumber(target).minus(line?.balance ?? '0');
      if (difference.gt(0)) topUps.push({ role, wallet, difference });
    }
  }
  for (const { role, wallet, difference } of topUps) {
    await ledger.submit(`fund ${role} with ${asset.name}`, source, {
      TransactionType: 'Payment', Account: source.address, Destination: wallet.address,
      Amount: amount(asset, difference.toFixed()),
    });
  }
  return { status: 'ready' as const, asset, purchases: [] };
}
