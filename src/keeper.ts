import { rippleTimeToISOTime, Wallet, type Client } from 'xrpl';
import { donors, fundTestnetWallet, type Addresses } from './accounts.ts';
import { accountLink, accountObjects, Ledger, ledgerHead, ReliefError } from './ledger.ts';
import { readEvents } from './trail.ts';

export async function runKeeper(client: Client, addresses: Addresses, from: number, print = console.log) {
  const ledger = new Ledger(client, [], print);
  const wallet = Wallet.generate();
  await fundTestnetWallet(ledger, wallet, 'independent keeper');
  print(`Keeper submitter ${wallet.address} ${accountLink(wallet.address)}`);

  const owners = [...new Set(donors.map((role) => addresses[role]))];
  const head = await ledgerHead(client);
  const [history, objects] = await Promise.all([
    readEvents(client, owners, from, head.index),
    Promise.all(owners.map((owner) => accountObjects(client, owner, head.index))),
  ]);
  const creations = new Map(history.flatMap(({ transaction: tx, meta, explorer }) =>
    tx.TransactionType === 'EscrowCreate' && meta.TransactionResult === 'tesSUCCESS'
      ? meta.AffectedNodes.flatMap((node) => 'CreatedNode' in node && node.CreatedNode.LedgerEntryType === 'Escrow'
        ? [[node.CreatedNode.LedgerIndex, { tx, explorer }] as const] : [])
      : [],
  ));
  const owned = objects.flat().filter((object) => object.LedgerEntryType === 'Escrow' && owners.includes(object.Account));
  let canceled = 0;
  let failures = 0;
  for (const escrow of owned) {
    if (escrow.LedgerEntryType !== 'Escrow' || !escrow.index || escrow.CancelAfter === undefined) continue;
    const { Account: owner, CancelAfter: expiry, index } = escrow;
    if (head.time <= expiry) {
      print(`Escrow ${index} from ${owner} expires at ${rippleTimeToISOTime(expiry)}.`);
      continue;
    }
    const creation = creations.get(index);
    const sequence = creation?.tx.TicketSequence ?? creation?.tx.Sequence;
    if (!creation || sequence === undefined || creation.tx.Account !== owner) {
      print(`Escrow ${index} from ${owner} has no matching validated creation in scenario history.`);
      failures++;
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
      canceled++;
    } catch (error) {
      print(error instanceof ReliefError ? error.message : `Could not cancel escrow ${index}.`);
      failures++;
    }
  }
  print(`Canceled ${canceled} expired escrow(s) from the snapshot at ledger ${head.index}.`);
  if (failures) throw new ReliefError(`Keeper encountered ${failures} cancellation failure(s).`);
}
