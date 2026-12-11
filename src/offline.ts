import { decode, deriveAddress, hashes, verifySignature, type Client, type Payment, type TransactionMetadata, type Wallet } from 'xrpl';
import { Ledger, ReliefError } from './ledger.ts';

// OFFLINE_CLAIM=1 (off by default). Before the resident loses network, their wallet creates one Ticket and
// signs a claim that uses it. A Ticket stands in for the next sequence number, and the claim has no
// LastLedgerSequence, so the signed claim has no ledger deadline. It can still fail when sent, for example before
// the block is approved, and a failed claim that reaches the ledger uses up the Ticket. Anyone holding the signed
// bytes, such as a shelter helper, can send them; changing them breaks the resident's signature. In the demo our
// script plays the helper.

export const presignedFee = '20';

export type Presigned = {
  resident: string; gate: string; credentialID: string; ticketSequence: number;
  ticketCreate: { hash: string; ledgerIndex: number };
  signedClaim: string; claimHash: string;
};

export async function presignClaim(ledger: Ledger, gate: string, resident: Wallet, credentialID: string): Promise<Presigned> {
  const ticket = await ledger.submit('resident creates one Ticket before losing network', resident, {
    TransactionType: 'TicketCreate', Account: resident.address, TicketCount: 1,
  });
  const created = ticket.meta.AffectedNodes.flatMap((node) =>
    'CreatedNode' in node && node.CreatedNode.LedgerEntryType === 'Ticket' ? [node.CreatedNode.NewFields] : [],
  );
  const ticketSequence = Number(created[0]?.TicketSequence);
  if (created.length !== 1 || !Number.isInteger(ticketSequence)) throw new ReliefError('Ticket creation metadata is missing.');
  const claim: Payment = {
    TransactionType: 'Payment', Account: resident.address, Destination: gate, Amount: '1',
    CredentialIDs: [credentialID], Sequence: 0, TicketSequence: ticketSequence, Fee: presignedFee,
  };
  const signed = resident.sign(claim);
  ledger.note(`Resident ${resident.address} signed a claim on Ticket ${ticketSequence} with no ledger deadline (${signed.hash}). From here on the resident's wallet sends nothing.`);
  return {
    resident: resident.address, gate, credentialID, ticketSequence,
    ticketCreate: { hash: ticket.hash, ledgerIndex: ticket.ledgerIndex },
    signedClaim: signed.tx_blob, claimHash: signed.hash,
  };
}

export function checkPresignedClaim(item: Pick<Presigned, 'resident' | 'gate' | 'credentialID' | 'ticketSequence' | 'signedClaim' | 'claimHash'>) {
  const tx = decode(item.signedClaim) as Record<string, unknown>;
  const problems: string[] = [];
  if (hashes.hashSignedTx(item.signedClaim) !== item.claimHash) problems.push('the signed bytes do not hash to the claim');
  if (tx.TransactionType !== 'Payment') problems.push('not a Payment');
  if (tx.Account !== item.resident) problems.push('not signed for the resident');
  if (tx.Destination !== item.gate) problems.push('not sent to the gate account');
  if (tx.Amount !== '1') problems.push('amount is not 1 drop');
  if (!Array.isArray(tx.CredentialIDs) || tx.CredentialIDs.length !== 1 || tx.CredentialIDs[0] !== item.credentialID) {
    problems.push('credential does not match');
  }
  if (tx.Sequence !== 0 || tx.TicketSequence !== item.ticketSequence) problems.push('does not use the Ticket');
  if ('LastLedgerSequence' in tx) problems.push('has a ledger deadline');
  if (typeof tx.TxnSignature !== 'string' || !tx.TxnSignature || !verifySignature(item.signedClaim)) problems.push('the resident signature does not verify');
  // The demo residents have no regular key, so the signing key must be the resident account's own key.
  if (typeof tx.SigningPubKey !== 'string' || !tx.SigningPubKey || deriveAddress(tx.SigningPubKey) !== item.resident) {
    problems.push("the signing key is not the resident account's key");
  }
  if (problems.length) throw new ReliefError(`Pre-signed claim check failed: ${problems.join('; ')}.`);
  return tx;
}

export type OfflineClaimReport = Presigned & {
  relay: { hash: string; result: string | null; ledgerIndex?: number; note: string };
  helper: string;
  pay?: { hash: string; submittedBy: string; ledgerIndex: number; owner: string };
};

// A report from an OFFLINE_CLAIM run carries the relayed claim in its transaction list; such a report must keep its
// offlineClaim section, so removing that section cannot skip these checks.
export function requiresOfflineClaim(report: unknown) {
  const rows = (report as { transactions?: { label?: unknown }[] } | undefined)?.transactions ?? [];
  return rows.some((row) => typeof row?.label === 'string' && row.label.includes('pre-signed on a Ticket'));
};

type Tx = { tx_json?: Record<string, unknown>; meta?: TransactionMetadata | string; validated?: boolean; ledger_index?: number; hash?: string };

async function validatedTx(client: Client, hash: string) {
  const { result } = await client.request({ command: 'tx', transaction: hash }) as unknown as { result: Tx };
  const meta = typeof result.meta === 'object' ? result.meta : undefined;
  if (!result.validated || !meta || meta.TransactionResult !== 'tesSUCCESS' || result.ledger_index === undefined) {
    throw new ReliefError(`Transaction ${hash} is not a validated tesSUCCESS.`);
  }
  return { tx: result.tx_json ?? {}, meta, ledgerIndex: result.ledger_index };
}

// Finds, from validated ledger history, every successful claim that reached the gate account on a Ticket.
// The online verifier uses this instead of the report's labels to decide whether a pre-signed claim record is required.
export async function ticketClaimsAtGate(client: Client, gate: string) {
  const found: string[] = [];
  let marker: unknown;
  do {
    const { result: page } = await client.request({
      command: 'account_tx', account: gate, ledger_index_min: -1, ledger_index_max: -1, forward: true, limit: 200,
      ...(marker === undefined ? {} : { marker }),
    });
    for (const row of page.transactions as unknown as Tx[]) {
      const tx = row.tx_json; const meta = typeof row.meta === 'object' ? row.meta : undefined;
      // Claims carry a credential; the Testnet faucet also funds accounts from Tickets, without one.
      if (row.validated && tx?.TransactionType === 'Payment' && tx.Destination === gate && typeof tx.TicketSequence === 'number' &&
        Array.isArray(tx.CredentialIDs) && tx.CredentialIDs.length > 0 &&
        meta?.TransactionResult === 'tesSUCCESS' && row.hash) found.push(row.hash);
    }
    marker = page.marker;
  } while (marker !== undefined);
  return found;
}

// Checks one run's pre-signed claim against validated Testnet history. Returns lines for the console.
export async function verifyOfflineClaim(client: Client, item: OfflineClaimReport, roleAddresses: readonly string[]) {
  checkPresignedClaim(item);
  if (!item.pay || !item.relay) throw new ReliefError('The pre-signed claim record lacks its relay or Pay.');
  const ticket = await validatedTx(client, item.ticketCreate.hash);
  if (ticket.ledgerIndex !== item.ticketCreate.ledgerIndex) throw new ReliefError('The recorded Ticket ledger does not match Testnet.');
  if (ticket.tx.TransactionType !== 'TicketCreate' || ticket.tx.Account !== item.resident) {
    throw new ReliefError('The Ticket was not created by the resident.');
  }
  const made = ticket.meta.AffectedNodes.some((node) => 'CreatedNode' in node && node.CreatedNode.LedgerEntryType === 'Ticket' &&
    Number(node.CreatedNode.NewFields.TicketSequence) === item.ticketSequence);
  if (!made) throw new ReliefError('The Ticket in the signed claim was not created by that TicketCreate.');
  const claim = await validatedTx(client, item.claimHash);
  if (claim.ledgerIndex <= ticket.ledgerIndex) throw new ReliefError('The claim validated before its Ticket.');
  if (item.relay.hash !== item.claimHash || item.relay.result !== 'tesSUCCESS' || item.relay.ledgerIndex !== claim.ledgerIndex) {
    throw new ReliefError('The recorded relay does not match the validated claim.');
  }
  const rows: unknown[] = [];
  let marker: unknown;
  do {
    const { result: page } = await client.request({
      command: 'account_tx', account: item.resident, ledger_index_min: ticket.ledgerIndex, ledger_index_max: -1, forward: true, limit: 200,
      ...(marker === undefined ? {} : { marker }),
    });
    rows.push(...page.transactions);
    marker = page.marker;
  } while (marker !== undefined);
  const sentAfter = rows.filter((row) => {
    const tx = (row as unknown as { tx_json?: Record<string, unknown> }).tx_json;
    const hash = (row as unknown as { hash?: string }).hash;
    return tx?.Account === item.resident && hash !== item.ticketCreate.hash && hash !== item.claimHash;
  });
  if (sentAfter.length) throw new ReliefError(`The resident's wallet sent ${sentAfter.length} other transaction(s) after the Ticket.`);
  const lines = [
    `Pre-signed claim: the resident created Ticket ${item.ticketSequence} on ledger ${ticket.ledgerIndex}, signed a claim on it with no ledger deadline, and after that its wallet sent nothing else.`,
    `The committed signed bytes hash to ${item.claimHash}, which validated as tesSUCCESS on ledger ${claim.ledgerIndex}.`,
  ];
  {
    const pay = await validatedTx(client, item.pay.hash);
    if (pay.tx.TransactionType !== 'EscrowFinish' || pay.tx.Account !== item.helper || item.pay.submittedBy !== item.helper ||
      item.helper === item.resident || roleAddresses.includes(item.helper)) {
      throw new ReliefError('The helper Pay was not sent by a wallet outside the demo roles.');
    }
    if (pay.ledgerIndex !== item.pay.ledgerIndex || pay.tx.Owner !== item.pay.owner) throw new ReliefError('The recorded Pay does not match Testnet.');
    const closed = pay.meta.AffectedNodes.some((node) => 'DeletedNode' in node && node.DeletedNode.LedgerEntryType === 'Escrow' &&
      node.DeletedNode.FinalFields?.Account === item.pay?.owner && node.DeletedNode.FinalFields?.Destination === item.resident);
    if (!closed) throw new ReliefError("The helper Pay did not close an escrow for the resident.");
    const helperRoot = pay.meta.AffectedNodes.flatMap((node) => 'ModifiedNode' in node && node.ModifiedNode.LedgerEntryType === 'AccountRoot' &&
      node.ModifiedNode.FinalFields?.Account === item.helper ? [node.ModifiedNode] : []);
    const spent = helperRoot.length === 1 ? BigInt(String(helperRoot[0].PreviousFields?.Balance)) - BigInt(String(helperRoot[0].FinalFields?.Balance)) : -1n;
    if (spent !== BigInt(String(pay.tx.Fee))) throw new ReliefError('The helper gained or lost more than the Pay fee.');
    lines.push(`A shelter helper's wallet with no demo role (${item.helper}) sent Pay on ledger ${pay.ledgerIndex}.`);
  }
  return lines;
}
