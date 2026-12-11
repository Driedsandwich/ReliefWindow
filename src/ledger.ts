import { setTimeout as pause } from 'node:timers/promises';
import { Client, decode, hashes, multisign, rippleTimeToISOTime } from 'xrpl';
import type { SubmittableTransaction, TransactionMetadata, Wallet } from 'xrpl';

export const requestedEndpoint = 'wss://s.altnet.rippletest.net:51234';
export const testnetEndpoint = 'wss://s.altnet.rippletest.net:51233';
const backupEndpoint = 'wss://testnet.honeycluster.io/';
export const txLink = (hash: string) => `https://testnet.xrpl.org/transactions/${hash}`;
export const accountLink = (address: string) => `https://testnet.xrpl.org/accounts/${address}`;
export const hex = (text: string) => Buffer.from(text).toString('hex').toUpperCase();

export class ReliefError extends Error {}

export function rpcError(error: unknown): string | undefined {
  const code = (error as { data?: { error?: unknown } })?.data?.error;
  return typeof code === 'string' && /^[a-zA-Z_]+$/.test(code) ? code : undefined;
}

export type TxRecord = {
  label: string;
  type: string;
  account: string;
  hash: string;
  explorer: string | null;
  submittedAt: string | null;
  observedAt?: string;
  elapsedMs?: number;
  submitCode?: string;
  result: string | null;
  validated: boolean;
  ledgerIndex?: number;
  lastLedger?: number;
  ledgerCloseTime?: string;
};

export async function connectTestnet(note: (text: string) => void = () => {}) {
  for (const endpoint of [requestedEndpoint, testnetEndpoint, backupEndpoint]) {
    const client = new Client(endpoint, { connectionTimeout: 4_000, timeout: 12_000 });
    try {
      await client.connect();
    } catch {
      await client.disconnect();
      if (endpoint === requestedEndpoint) {
        note('WebSocket on port 51234 did not connect. Using the documented Testnet WebSocket port 51233.');
      } else {
        note(`Could not connect to ${endpoint}.`);
      }
      continue;
    }
    try {
      const { result } = await client.request({ command: 'server_info' });
      if (result.info.network_id !== 1) throw new ReliefError('Expected XRPL Testnet network ID 1.');
      note(`Connected to ${endpoint} (network ID 1).`);
      return { client, endpoint, serverVersion: result.info.build_version };
    } catch (error) {
      await client.disconnect();
      throw error;
    }
  }
  throw new ReliefError('No Testnet endpoint connected.');
}

export async function ledgerHead(client: Client) {
  const { result } = await client.request({ command: 'ledger', ledger_index: 'validated', api_version: 2 });
  return { index: result.ledger_index, hash: result.ledger_hash, time: result.ledger.close_time, iso: rippleTimeToISOTime(result.ledger.close_time) };
}

export async function waitPast(client: Client, rippleTime: number) {
  const deadline = Date.now() + Math.max(60_000, (rippleTime - (await ledgerHead(client)).time + 60) * 1000);
  while (Date.now() < deadline) {
    const head = await ledgerHead(client);
    if (head.time > rippleTime) return head;
    await pause(2_500);
  }
  throw new ReliefError(`Validated ledger did not advance past Ripple time ${rippleTime}.`);
}

export async function accountHistory(client: Client, account: string, min = -1, max = -1) {
  const transactions = [];
  let marker: unknown;
  let minAvailable = min;
  let maxAvailable = max;
  do {
    const { result } = await client.request({
      command: 'account_tx', account, ledger_index_min: min, ledger_index_max: max,
      api_version: 2, forward: true, limit: 100, marker,
    });
    transactions.push(...result.transactions.filter((tx) => tx.validated));
    ({ marker, ledger_index_min: minAvailable, ledger_index_max: maxAvailable } = result);
  } while (marker !== undefined);
  return { transactions, minAvailable, maxAvailable };
}

export async function accountObjects(client: Client, account: string, index: number) {
  const objects = [];
  let marker: string | undefined;
  do {
    const { result } = await client.request({
      command: 'account_objects', account, ledger_index: index, api_version: 2, limit: 100, marker,
    });
    objects.push(...result.account_objects);
    ({ marker } = result);
  } while (marker !== undefined);
  return objects;
}

export class Ledger {
  readonly client: Client;
  readonly transactions: TxRecord[];
  readonly note: (text: string) => void;

  constructor(client: Client, transactions: TxRecord[] = [], note: (text: string) => void = () => {}) {
    this.client = client;
    this.transactions = transactions;
    this.note = note;
  }

  async recordFaucet(address: string, label: string, start?: number) {
    const head = await ledgerHead(this.client);
    const { transactions } = await accountHistory(this.client, address, Math.max(1, head.index - 180), head.index);
    const funding = transactions.find(({ tx_json, meta }) =>
      tx_json?.TransactionType === 'Payment' && tx_json.Destination === address &&
      typeof meta === 'object' && meta.TransactionResult === 'tesSUCCESS' &&
      meta.AffectedNodes.some((node) => 'CreatedNode' in node &&
        node.CreatedNode.LedgerEntryType === 'AccountRoot' && node.CreatedNode.NewFields.Account === address),
    );
    if (!funding?.hash || !funding.tx_json) throw new ReliefError(`Validated faucet payment missing for ${label}.`);
    const date = funding.tx_json.date;
    const record: TxRecord = {
      label: `faucet ${label}`, type: 'Payment', account: funding.tx_json.Account, hash: funding.hash,
      explorer: txLink(funding.hash), result: 'tesSUCCESS', validated: true, ledgerIndex: funding.ledger_index,
      submittedAt: start === undefined ? null : new Date(start).toISOString(),
      observedAt: new Date().toISOString(), elapsedMs: start === undefined ? undefined : Date.now() - start,
      ledgerCloseTime: date === undefined ? undefined : rippleTimeToISOTime(date),
    };
    this.transactions.push(record);
    this.note(`${record.label} ${record.result} ${record.hash}`);
    return record;
  }

  async submit<T extends SubmittableTransaction>(
    label: string, wallet: Wallet, tx: T, expected = 'tesSUCCESS',
    beforeSubmit?: (reference: { hash: string; sequence: number; lastLedger: number }) => void,
  ) {
    const result = await this.attempt(label, wallet, tx, beforeSubmit);
    if (result.result !== expected || !result.validated || !result.meta || result.ledgerIndex === undefined) {
      throw new ReliefError(`${label}: expected validated ${expected}, received ${result.result} (${result.hash}).`);
    }
    return { ...result, meta: result.meta, ledgerIndex: result.ledgerIndex };
  }

  async attempt<T extends SubmittableTransaction>(
    label: string, wallet: Wallet, tx: T,
    beforeSubmit?: (reference: { hash: string; sequence: number; lastLedger: number }) => void,
  ) {
    if (wallet.address !== tx.Account) throw new ReliefError('Transaction signer does not match Account.');
    const filled = await this.client.autofill(tx);
    return this.submitSigned(label, filled, wallet.sign(filled), beforeSubmit);
  }

  async submitMulti(label: string, tx: SubmittableTransaction, signers: readonly Wallet[]) {
    const filled = await this.client.autofill(tx, signers.length);
    const tx_blob = multisign(signers.map((signer) => signer.sign(filled, true).tx_blob));
    const result = await this.submitSigned(label, filled, { tx_blob, hash: hashes.hashSignedTx(tx_blob) });
    return { ...result, signedTransaction: tx_blob };
  }

  // Sends a transaction that someone else signed earlier (for example a Ticket claim with no LastLedgerSequence).
  async relay(label: string, signedTransaction: string, maxPolls = 40) {
    const tx = decode(signedTransaction) as unknown as SubmittableTransaction;
    const hash = hashes.hashSignedTx(signedTransaction);
    const start = Date.now();
    const record: TxRecord = {
      label, type: tx.TransactionType, account: tx.Account, hash, explorer: null,
      submittedAt: new Date(start).toISOString(), validated: false, result: null,
    };
    this.transactions.push(record);
    let meta: TransactionMetadata | undefined;
    try {
      const { result } = await this.client.request({ command: 'submit', tx_blob: signedTransaction });
      record.submitCode = result.engine_result;
      if (/^(?:tem|tel|tef(?!ALREADY$))/.test(record.submitCode)) record.result = record.submitCode;
      else {
        for (let attempt = 0; attempt < maxPolls; attempt++) {
          const lookup = await this.lookup(hash);
          if (lookup?.validated && lookup.meta && typeof lookup.meta !== 'string') {
            meta = lookup.meta;
            record.result = meta.TransactionResult;
            record.validated = true;
            record.explorer = txLink(hash);
            record.ledgerIndex = lookup.ledger_index;
            record.ledgerCloseTime = lookup.close_time_iso;
            break;
          }
          await pause(1_800);
        }
      }
      if (!record.result) throw new ReliefError(`${label}: unresolved relayed submission ${hash}.`);
    } finally {
      record.observedAt = new Date().toISOString();
      record.elapsedMs = Date.now() - start;
      this.note(`${label} ${record.result ?? 'validation unknown'} ${record.explorer ?? hash}`);
    }
    return { ...record, meta };
  }

  private async submitSigned(
    label: string, tx: SubmittableTransaction, signed: { hash: string; tx_blob: string },
    beforeSubmit?: (reference: { hash: string; sequence: number; lastLedger: number }) => void,
  ) {
    const { Sequence: sequence, LastLedgerSequence: lastLedger } = tx;
    if (sequence === undefined || lastLedger === undefined) throw new ReliefError('Autofill omitted sequence or deadline.');
    beforeSubmit?.({ hash: signed.hash, sequence, lastLedger });
    const start = Date.now();
    const record: TxRecord = {
      label, type: tx.TransactionType, account: tx.Account, hash: signed.hash, explorer: null,
      submittedAt: new Date(start).toISOString(), validated: false, result: null, lastLedger,
    };
    this.transactions.push(record);
    let meta: TransactionMetadata | undefined;
    try {
      try {
        const { result } = await this.client.request({ command: 'submit', tx_blob: signed.tx_blob });
        record.submitCode = result.engine_result;
      } catch (error) {
        const code = rpcError(error);
        if (code !== 'invalidTransaction') throw error;
        record.submitCode = code;
      }
      if (/^(?:tem|tel|tef(?!ALREADY$)|invalidTransaction)/.test(record.submitCode)) {
        record.result = record.submitCode;
      } else {
        for (let attempt = 0; attempt < 35; attempt++) {
          const lookup = await this.lookup(signed.hash);
          if (lookup?.validated && lookup.meta && typeof lookup.meta !== 'string') {
            meta = lookup.meta;
            record.result = meta.TransactionResult;
            record.validated = true;
            record.explorer = txLink(record.hash);
            record.ledgerIndex = lookup.ledger_index;
            record.ledgerCloseTime = lookup.close_time_iso;
            break;
          }
          if ((await ledgerHead(this.client)).index > lastLedger) break;
          await pause(1_800);
        }
      }
      if (!record.result) throw new ReliefError(`${label}: unresolved submission ${record.hash}.`);
    } finally {
      record.observedAt = new Date().toISOString();
      record.elapsedMs = Date.now() - start;
      this.note(`${label} ${record.result ?? 'validation unknown'} ${record.explorer ?? record.hash}`);
    }
    return { ...record, sequence, lastLedger, meta, feeDrops: tx.Fee };
  }

  async lookup(hash: string) {
    try {
      return (await this.client.request({ command: 'tx', transaction: hash, api_version: 2 })).result;
    } catch (error) {
      if (rpcError(error) !== 'txnNotFound') throw error;
    }
  }
}
