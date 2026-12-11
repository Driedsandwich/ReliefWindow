import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { Wallet } from 'xrpl';
import { Ledger, ledgerHead, ReliefError, rpcError } from './ledger.ts';

export const donors = ['gov', 'prefecture', 'ngo'] as const;
export const residents = ['resident1', 'resident2', 'outside'] as const;
export const sources = ['SHAKE', 'FRAGILITY', 'REPORTS'] as const;
export const roles = [
  'issuer', 'authority', 'gate', ...donors, ...sources, ...residents,
  'uncredentialed', 'unaccepted', 'expired', 'keeper',
] as const;
type CoreRole = (typeof roles)[number];
export type Addresses = Record<CoreRole, string> & { operator?: string };
export type Wallets = Record<CoreRole, Wallet>;

export function writePrivate(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text, { mode: 0o600, flag: 'wx' });
  renameSync(temporary, path);
}

export function loadWallets(path: string): Wallets {
  const values = parseEnv(readFileSync(path, 'utf8'));
  return Object.fromEntries(roles.map((role) => {
    const key = role.toUpperCase();
    try {
      const seed = values[`${key}_SEED`];
      if (!seed) throw new Error();
      const wallet = Wallet.fromSeed(seed);
      if (wallet.address !== values[`${key}_ADDRESS`]) throw new Error();
      return [role, wallet];
    } catch {
      throw new ReliefError(`Missing or invalid local wallet for ${role}.`);
    }
  })) as Wallets;
}

export function addresses(wallets: Wallets) {
  return Object.fromEntries(roles.map((role) => [role, wallets[role].address])) as Addresses;
}

export function loadOperator(path: string) {
  const values = parseEnv(readFileSync(path, 'utf8'));
  try {
    if (!values.OPERATOR_SEED) throw new Error();
    const operator = Wallet.fromSeed(values.OPERATOR_SEED);
    if (operator.address === values.OPERATOR_ADDRESS) return operator;
  } catch {
    // Keep the seed out of SDK errors.
  }
  throw new ReliefError('Invalid local operator wallet.');
}

export async function setup(
  ledger: Ledger, walletFile: string, operatorFile = join(dirname(walletFile), '.env.operator'),
  faucetXrp: Partial<Record<CoreRole, string>> = {},
) {
  let wallets: Wallets;
  try {
    wallets = loadWallets(walletFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    wallets = Object.fromEntries(roles.map((role) => [role, Wallet.generate()])) as Wallets;
    writePrivate(walletFile, roles.map((role) => {
      const key = role.toUpperCase();
      const { address, seed } = wallets[role];
      return `${key}_ADDRESS=${address}\n${key}_SEED=${seed}\n`;
    }).join(''));
  }
  let operator: Wallet;
  try {
    operator = loadOperator(operatorFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    operator = Wallet.generate();
    writePrivate(operatorFile, `OPERATOR_ADDRESS=${operator.address}\nOPERATOR_SEED=${operator.seed}\n`);
  }
  for (const role of roles) await fundTestnetWallet(ledger, wallets[role], role, faucetXrp[role]);
  await fundTestnetWallet(ledger, operator, 'operator');
  return { wallets, operator, addresses: { ...addresses(wallets), operator: operator.address },
    observedLedger: await ledgerHead(ledger.client) };
}


export async function fundTestnetWallet(ledger: Ledger, wallet: Wallet, role: string, amount = '10') {
  try {
    await ledger.client.request({ command: 'account_info', account: wallet.address, ledger_index: 'validated' });
    ledger.note(`Using funded Testnet ${role} ${wallet.address}.`);
    return;
  } catch (error) {
    if (rpcError(error) !== 'actNotFound') throw error;
  }
  const start = Date.now();
  try {
    const funded = await ledger.client.fundWallet(wallet, { amount, usageContext: 'xrpl-relief hackathon' });
    if (amount !== '10') ledger.note(`Testnet faucet accepted ${amount} XRP for ${role} and reported a balance of ${funded.balance} XRP.`);
  } catch (error) {
    const status = (error as { data?: { statusCode?: unknown } }).data?.statusCode;
    throw new ReliefError(`Testnet faucet did not confirm ${role}${typeof status === 'number' ? ` (HTTP ${status})` : ''}.`);
  }
  await ledger.recordFaucet(wallet.address, role, start);
}
