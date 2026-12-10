import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { Wallet } from 'xrpl';

export const envFile = process.env.X402_ENV_FILE ?? '.env';

export function loadConfig(): void {
  if (existsSync(envFile)) loadEnvFile(envFile);
}

export function walletFromEnv(role: 'BUYER' | 'VENDOR'): Wallet {
  const key = `XRPL_${role}_SEED`;
  const seed = process.env[key];
  if (!seed) throw new Error(`Set ${key} in the private .env file or run npm run setup`);
  try {
    return Wallet.fromSeed(seed);
  } catch {
    throw new Error(`${key} is not a valid XRPL wallet seed`);
  }
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause;
  return cause instanceof Error ? `${error.message}: ${errorMessage(cause)}` : error.message;
}
