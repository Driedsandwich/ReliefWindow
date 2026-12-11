import { setTimeout as pause } from 'node:timers/promises';
import { rippleTimeToISOTime, Wallet, type Client } from 'xrpl';
import { donors, fundTestnetWallet, type Addresses } from './accounts.ts';
import { accountLink, accountObjects, Ledger, ledgerHead, ReliefError } from './ledger.ts';
import { readEvents } from './trail.ts';

export type Canceled = {
  hash: string; explorer: string; owner: string; escrowIndex: string; createHash: string; ledgerIndex: number;
  submittedBy: string;
};
export type WatchOptions = { intervalSec: number; timeoutSec: number };

// One snapshot of the donors' escrows. It cancels every expired one it can and reports what is still left.
async function pass(client: Client, ledger: Ledger, wallet: Wallet, addresses: Addresses, from: number, print: (text: string) => void,
  watching: boolean) {
  const owners = [...new Set(donors.map((role) => addresses[role]))];
  const head = await ledgerHead(client);
  const [history, objects] = await Promise.all([
    readEvents(client, owners, from, head.index),
    Promise.all(owners.map((owner) => accountObjects(client, owner, head.index))),
  ]);
  const creations = new Map(history.flatMap(({ transaction: tx, meta, explorer, hash }) =>
    tx.TransactionType === 'EscrowCreate' && meta.TransactionResult === 'tesSUCCESS'
      ? meta.AffectedNodes.flatMap((node) => 'CreatedNode' in node && node.CreatedNode.LedgerEntryType === 'Escrow'
        ? [[node.CreatedNode.LedgerIndex, { tx, explorer, hash }] as const] : [])
      : [],
  ));
  const owned = objects.flat().filter((object) => object.LedgerEntryType === 'Escrow' && owners.includes(object.Account));
  const canceled: Canceled[] = [];
  let failures = 0;
  let missing = 0;
  let remaining = 0;
  for (const escrow of owned) {
    if (escrow.LedgerEntryType !== 'Escrow' || !escrow.index || escrow.CancelAfter === undefined) continue;
    const { Account: owner, CancelAfter: expiry, index } = escrow;
    if (head.time <= expiry) {
      print(`Escrow ${index} from ${owner} expires at ${rippleTimeToISOTime(expiry)}.`);
      remaining++;
      continue;
    }
    const creation = creations.get(index);
    const sequence = creation?.tx.TicketSequence ?? creation?.tx.Sequence;
    if (!creation || sequence === undefined || creation.tx.Account !== owner) {
      print(`Escrow ${index} from ${owner} has no matching validated creation in scenario history.`);
      failures++;
      missing++;
      continue;
    }
    try {
      const result = await ledger.submit('keeper EscrowCancel', wallet, {
        TransactionType: 'EscrowCancel', Account: wallet.address, Owner: owner, OfferSequence: sequence,
      });
      const deleted = result.meta.AffectedNodes.some((node) =>
        'DeletedNode' in node && node.DeletedNode.LedgerEntryType === 'Escrow' &&
        node.DeletedNode.LedgerIndex === index && node.DeletedNode.FinalFields.Account === owner);
      if (!deleted) throw new ReliefError('Validated cancellation omitted the expected donor escrow deletion.');
      const amount = creation.tx.Amount;
      const value = typeof amount === 'string' ? `${amount} XRP drops` :
        'currency' in amount ? `${amount.value} ${/^[0-9A-F]{40}$/.test(amount.currency)
          ? Buffer.from(amount.currency, 'hex').toString().replace(/\0/g, '') : amount.currency}` :
          JSON.stringify(amount);
      print(`Submitted by ${wallet.address}; returned ${value} to donor ${owner} ${accountLink(owner)}`);
      print(`EscrowCreate ${creation.explorer} | EscrowCancel ${result.explorer}`);
      canceled.push({ hash: result.hash, explorer: result.explorer ?? result.hash, owner, escrowIndex: index, createHash: creation.hash,
        ledgerIndex: result.ledgerIndex, submittedBy: wallet.address });
    } catch (error) {
      print(error instanceof ReliefError ? error.message : `Could not cancel escrow ${index}.`);
      failures++;
      remaining++;
    }
  }
  if (!watching) print(`Canceled ${canceled.length} expired escrow(s) from the snapshot at ledger ${head.index}.`);
  return { head, canceled, failures, missing, remaining };
}

export async function runKeeper(
  client: Client, addresses: Addresses, from: number, print = console.log,
  options: { ledger?: Ledger; watch?: WatchOptions } = {},
) {
  const ledger = options.ledger ?? new Ledger(client, [], print);
  const wallet = Wallet.generate();
  await fundTestnetWallet(ledger, wallet, 'independent keeper');
  print(`Keeper submitter ${wallet.address} ${accountLink(wallet.address)}`);

  const { watch } = options;
  if (!watch) {
    const { canceled, failures } = await pass(client, ledger, wallet, addresses, from, print, false);
    if (failures) throw new ReliefError(`Keeper encountered ${failures} cancellation failure(s).`);
    return { wallet, canceled };
  }
  // Watch mode: poll until no donor escrow is left. A missing creation is fatal. A failed cancel gets three tries.
  const deadline = Date.now() + watch.timeoutSec * 1000;
  const canceled: Canceled[] = [];
  let strikes = 0;
  for (;;) {
    const result = await pass(client, ledger, wallet, addresses, from, print, true);
    canceled.push(...result.canceled);
    if (result.missing) throw new ReliefError(`Keeper found ${result.missing} escrow(s) without a matching creation.`);
    strikes = result.failures ? strikes + 1 : 0;
    if (strikes >= 3) throw new ReliefError('Keeper could not cancel an expired escrow after three polls.');
    if (!result.remaining) {
      print(`Watch finished at ledger ${result.head.index}. Canceled ${canceled.length} expired escrow(s). None remain.`);
      return { wallet, canceled };
    }
    if (Date.now() + watch.intervalSec * 1000 > deadline) {
      throw new ReliefError(`Keeper watch stopped after ${watch.timeoutSec} seconds with ${result.remaining} escrow(s) left.`);
    }
    print(`${result.remaining} escrow(s) remain. Polling again in ${watch.intervalSec} seconds.`);
    await pause(watch.intervalSec * 1000);
  }
}
