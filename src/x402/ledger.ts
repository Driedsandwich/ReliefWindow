import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveCurrencyCode, type PaymentRequirements } from 'x402-xrpl';
import { Client, PaymentFlags, type Payment } from 'xrpl';

export const NETWORK = 'xrpl:1';
export const TESTNET_WS = 'wss://s.altnet.rippletest.net:51233';
export const FACILITATOR = 'https://xrpl-facilitator-testnet.t54.ai';
export const FAUCET = 'https://faucet.altnet.rippletest.net/accounts';
export const RLUSD_ISSUER = 'rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG';
export const RLUSD_CURRENCY = resolveCurrencyCode('RLUSD', { allowUtf8Symbol: true });
export const SOURCE_TAG = 804681468;
export const MAX_FEE_DROPS = '1000';
export const QUOTE_SECONDS = 90;
export const PRICES = { XRP: '100', RLUSD: '0.001' } as const;
export type Asset = keyof typeof PRICES;

export function paymentTerms(asset: Asset, payTo: string, invoiceId: string): PaymentRequirements {
  return {
    scheme: 'exact', network: NETWORK, amount: PRICES[asset], payTo,
    asset: asset === 'XRP' ? 'XRP' : RLUSD_CURRENCY,
    maxTimeoutSeconds: QUOTE_SECONDS,
    extra: {
      invoiceId, sourceTag: SOURCE_TAG,
      ...(asset === 'RLUSD' ? { issuer: RLUSD_ISSUER } : {}),
    },
  };
}

export async function connectTestnet(): Promise<Client> {
  const client = new Client(TESTNET_WS, { connectionTimeout: 12_000, timeout: 10_000 });
  await client.connect();
  try {
    const { result } = await client.request({ command: 'server_info' });
    if (result.info.network_id !== 1) throw new Error('XRPL RPC did not identify itself as Testnet');
    return client;
  } catch (error) {
    await client.disconnect();
    throw error;
  }
}

export function txLink(hash: string): string {
  return `https://testnet.xrpl.org/transactions/${hash}`;
}

export function isHash(hash: unknown): hash is string {
  return typeof hash === 'string' && /^[A-F0-9]{64}$/.test(hash);
}

function matchesAmount(amount: Payment['Amount'] | undefined, terms: PaymentRequirements): boolean {
  if (terms.asset === 'XRP') return amount === terms.amount;
  return typeof amount === 'object' && amount !== null && 'currency' in amount &&
    amount.currency === terms.asset && amount.issuer === terms.extra?.issuer &&
    amount.value === terms.amount;
}

export function assertPaymentTerms(tx: Payment, terms: PaymentRequirements): void {
  const invoiceId = String(terms.extra?.invoiceId);
  const memoHex = Buffer.from(invoiceId, 'utf8').toString('hex').toUpperCase();
  const invoiceHash = createHash('sha256').update(invoiceId, 'utf8').digest('hex').toUpperCase();
  const invoiceMemos = tx.Memos?.map(({ Memo }) => Memo.MemoData) ?? [];
  const bindsInvoice = tx.InvoiceID !== undefined ? tx.InvoiceID === invoiceHash
    : invoiceMemos.length === 1 && invoiceMemos[0] === memoHex;

  if (tx.TransactionType !== 'Payment' || tx.Destination !== terms.payTo ||
      !matchesAmount(tx.DeliverMax ?? tx.Amount, terms) ||
      tx.SourceTag !== terms.extra?.sourceTag || tx.DestinationTag !== undefined ||
      !bindsInvoice ||
      !Number.isInteger(tx.LastLedgerSequence) ||
      (tx.NetworkID !== undefined && tx.NetworkID !== 1) ||
      typeof tx.Flags === 'object' || ((tx.Flags ?? 0) & PaymentFlags.tfPartialPayment) !== 0 ||
      tx.Paths !== undefined || tx.DeliverMin !== undefined ||
      (tx.SendMax !== undefined && (terms.asset === 'XRP' || !matchesAmount(tx.SendMax, terms))) ||
      typeof tx.Fee !== 'string' || !/^\d+$/.test(tx.Fee) ||
      BigInt(tx.Fee) < 1n || BigInt(tx.Fee) > BigInt(MAX_FEE_DROPS)) {
    throw new Error('Signed payment does not match the invoice or payment policy');
  }
}

export async function verifyLedger(
  client: Client, hash: string, terms: PaymentRequirements, payer: string,
) {
  if (!isHash(hash)) throw new Error('Invalid transaction hash');
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await client.request({
      command: 'tx', transaction: hash, binary: false, api_version: 2,
    }).catch((error: unknown) => {
      if (typeof error === 'object' && error !== null && 'data' in error &&
          (error.data as { error?: string } | undefined)?.error === 'txnNotFound') return undefined;
      throw error;
    });
    const result = response?.result;
    if (!result?.validated) {
      if (attempt < 7) await delay(1000);
      continue;
    }

    const tx = result.tx_json as Payment;
    const meta = result.meta;
    assertPaymentTerms(tx, terms);
    if (result.hash !== hash || tx.Account !== payer || typeof result.ledger_index !== 'number' ||
        !meta || typeof meta === 'string' || meta.TransactionResult !== 'tesSUCCESS' ||
        !matchesAmount(meta.delivered_amount, terms)) {
      throw new Error(`Validated transaction did not deliver the expected payment: ${hash}`);
    }
    return {
      network: NETWORK, hash, validated: true, result: meta.TransactionResult,
      ledgerIndex: result.ledger_index, ledgerCloseTime: result.close_time_iso, payer: tx.Account, destination: tx.Destination,
      deliveredAmount: meta.delivered_amount, feeDrops: tx.Fee, sourceTag: tx.SourceTag,
      invoiceID: tx.InvoiceID, invoiceMemos: tx.Memos, explorerUrl: txLink(hash),
    };
  }
  throw new Error(`Transaction was not visible in a validated Testnet ledger: ${hash}`);
}
