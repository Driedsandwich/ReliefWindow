import { BigNumber } from 'bignumber.js';
import { AccountSetAsfFlags, LedgerEntry, TrustSetFlags } from 'xrpl';
import type { Client } from 'xrpl';
import { donors } from './accounts.ts';
import type { Wallets } from './accounts.ts';
import { hex, Ledger } from './ledger.ts';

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

export const modeASkip = 'Mode A skipped for this proof of concept. The full run uses the Mode B tUSD issuer.';

export async function configureCurrency(ledger: Ledger, wallets: Wallets, mode: Mode) {
  if (mode === 'A') return { status: 'skipped' as const, reason: modeASkip };
  const asset = assetFor(mode, wallets.issuer.address);
  const { client } = ledger;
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
  const lineLimit = 10_000;
  const topUps = [];
  for (const role of [...donors, 'resident1', 'resident2'] as const) {
    const wallet = wallets[role];
    const line = await trustLine(client, asset, wallet.address);
    if (!line || new BigNumber(line.limit).lt(lineLimit)) {
      await ledger.submit(`trust line ${role}`, wallet, {
        TransactionType: 'TrustSet', Account: wallet.address, LimitAmount: amount(asset, lineLimit),
        Flags: TrustSetFlags.tfSetNoRipple,
      });
    }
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
  return { status: 'ready' as const, asset };
}
