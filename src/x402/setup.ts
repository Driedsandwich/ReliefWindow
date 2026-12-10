import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { TrustSetFlags, Wallet, type Client } from 'xrpl';
import { envFile, errorMessage, loadConfig, walletFromEnv } from './config.ts';
import { connectTestnet, FAUCET, RLUSD_CURRENCY, RLUSD_ISSUER, txLink } from './ledger.ts';

async function activated(client: Client, account: string): Promise<boolean> {
  try {
    const { result } = await client.request({
      command: 'account_info', account, ledger_index: 'validated',
    });
    return result.validated === true;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'data' in error &&
        (error.data as { error?: string } | undefined)?.error === 'actNotFound') return false;
    throw error;
  }
}

async function main() {
  loadConfig();
  if (!process.env.XRPL_BUYER_SEED && !process.env.XRPL_VENDOR_SEED) {
    const buyer = Wallet.generate();
    const vendor = Wallet.generate();
    writeFileSync(envFile, `XRPL_BUYER_SEED=${buyer.seed}\nXRPL_VENDOR_SEED=${vendor.seed}\n`, {
      mode: 0o600, flag: 'wx',
    });
    loadConfig();
  }
  const wallets = { buyer: walletFromEnv('BUYER'), vendor: walletFromEnv('VENDOR') };
  if (wallets.buyer.address === wallets.vendor.address) throw new Error('Use distinct buyer and vendor wallets');
  const ledger = await connectTestnet();
  try {
    for (const [role, wallet] of Object.entries(wallets)) {
      if (!await activated(ledger, wallet.address)) {
        const response = await fetch(FAUCET, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ destination: wallet.address }), signal: AbortSignal.timeout(20_000),
        });
        // The faucet's response may contain account provisioning details.
        await response.body?.cancel();
        if (!response.ok) throw new Error(`Testnet faucet for ${role} returned HTTP ${response.status}`);
        let ready = false;
        for (let attempt = 0; attempt < 15 && !ready; attempt++) {
          await delay(1000);
          ready = await activated(ledger, wallet.address);
        }
        if (!ready) throw new Error(`Funded ${role} account is not visible on the validated ledger yet`);
      }
      console.log(`${role}: ${wallet.address}`);
      if (process.argv.includes('--rlusd')) {
        const lines = await ledger.requestAll({
          command: 'account_lines', account: wallet.address, peer: RLUSD_ISSUER, ledger_index: 'validated',
        });
        if (lines.some((page) => page.result.lines.some((line) => line.currency === RLUSD_CURRENCY && Number(line.limit) >= 1))) {
          continue;
        }
        const { result } = await ledger.submitAndWait({
          TransactionType: 'TrustSet', Account: wallet.address, Flags: TrustSetFlags.tfSetNoRipple,
          LimitAmount: { currency: RLUSD_CURRENCY, issuer: RLUSD_ISSUER, value: '100' },
        }, { wallet, autofill: true });
        if (!result.validated || typeof result.meta !== 'object' || result.meta.TransactionResult !== 'tesSUCCESS') {
          throw new Error(`RLUSD trust line failed for ${role}: ${result.hash}`);
        }
        console.log(`RLUSD ${role} trust line ${txLink(result.hash)}`);
      }
    }
  } finally {
    await ledger.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
