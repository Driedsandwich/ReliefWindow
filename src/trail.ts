import type { Client, Transaction, TransactionMetadata } from 'xrpl';
import { accountHistory, ReliefError, txLink } from './ledger.ts';

export function decodeMemos(tx: Transaction) {
  return Object.fromEntries((tx.Memos ?? []).flatMap(({ Memo }) =>
    Memo.MemoType && Memo.MemoData ? [[
      Buffer.from(Memo.MemoType, 'hex').toString(), Buffer.from(Memo.MemoData, 'hex').toString(),
    ]] : [],
  ));
}

export function escrowKey(tx: Transaction) {
  if (tx.TransactionType === 'EscrowCreate') return `${tx.Account}:${tx.TicketSequence ?? tx.Sequence}`;
  if (tx.TransactionType === 'EscrowFinish' || tx.TransactionType === 'EscrowCancel') {
    return `${tx.Owner}:${tx.OfferSequence}`;
  }
}

export type Event = {
  hash: string; explorer: string; ledgerIndex: number; transactionIndex: number;
  transaction: Transaction; meta: TransactionMetadata;
};

export async function readEvents(client: Client, accounts: string[], from: number, through: number) {
  const { result: { info } } = await client.request({ command: 'server_info' });
  const complete = info.complete_ledgers.split(',').some((range) => {
    const [start, end = start] = range.split('-').map(Number);
    return start <= from && end >= through;
  });
  if (!complete) throw new ReliefError(`Testnet server lacks complete history for ledgers ${from} through ${through}.`);
  const byHash = new Map<string, Event>();
  const histories = await Promise.all(accounts.map((address) => accountHistory(client, address, from, through)));
  for (const history of histories) {
    if (history.minAvailable > from || history.maxAvailable < through) throw new ReliefError('Incomplete account_tx range.');
    for (const { hash, tx_json, meta, ledger_index: ledgerIndex } of history.transactions) {
      if (!hash || !tx_json || typeof meta !== 'object') throw new ReliefError('Incomplete account_tx item.');
      byHash.set(hash, { hash, explorer: txLink(hash), ledgerIndex, transactionIndex: meta.TransactionIndex, transaction: tx_json, meta });
    }
  }
  return [...byHash.values()].sort((a, b) => a.ledgerIndex - b.ledgerIndex || a.transactionIndex - b.transactionIndex);
}
