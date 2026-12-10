import { AccountSetAsfFlags, LedgerEntry } from 'xrpl';
import type { Client, DepositPreauth, Transaction, TransactionMetadata, Wallet } from 'xrpl';
import { sources } from './accounts.ts';
import type { Addresses, Wallets } from './accounts.ts';
import { accountHistory, hex, Ledger, ledgerHead, ReliefError } from './ledger.ts';

export const residentType = (cellId: string) => hex(`RES:${cellId}`);
export const acceptedFlag = 0x00010000;

export async function issueResidence(
  ledger: Ledger, authority: Wallet, resident: Wallet, cellId: string, accept = true, expiration?: number,
) {
  const type = residentType(cellId);
  const { meta } = await ledger.submit(`issue RES:${cellId} to ${resident.address}`, authority, {
    TransactionType: 'CredentialCreate', Account: authority.address, Subject: resident.address,
    CredentialType: type, ...(expiration === undefined ? {} : { Expiration: expiration }),
  });
  const created = meta.AffectedNodes.flatMap((node) =>
    'CreatedNode' in node && node.CreatedNode.LedgerEntryType === 'Credential' ? [node.CreatedNode] : [],
  );
  if (created.length !== 1) throw new ReliefError('Credential creation metadata is missing.');
  if (accept) {
    await ledger.submit(`accept RES:${cellId} by ${resident.address}`, resident, {
      TransactionType: 'CredentialAccept', Account: resident.address, Issuer: authority.address, CredentialType: type,
    });
  }
  return created[0].LedgerIndex;
}

export async function retireResidence(ledger: Ledger, authority: Wallet, resident: string, cellId: string, credentialID: string) {
  const deletion = await ledger.submit(`retire RES:${cellId} after the first claim`, authority, {
    TransactionType: 'CredentialDelete', Account: authority.address, Subject: resident, CredentialType: residentType(cellId),
  });
  if (!deletion.meta.AffectedNodes.some((node) => 'DeletedNode' in node &&
    node.DeletedNode.LedgerEntryType === 'Credential' && node.DeletedNode.LedgerIndex === credentialID)) {
    throw new ReliefError('CredentialDelete did not remove the claim credential.');
  }
  return deletion;
}

export async function configureGate(ledger: Ledger, wallets: Wallets) {
  const gate = wallets.gate;
  await ledger.submit('ClaimGate enable DepositAuth', gate, {
    TransactionType: 'AccountSet', Account: gate.address, SetFlag: AccountSetAsfFlags.asfDepositAuth,
  });
  await ledger.submit('ClaimGate install 2-of-3 source SignerList', gate, {
    TransactionType: 'SignerListSet', Account: gate.address, SignerQuorum: 2,
    SignerEntries: sources.map((source) => ({ SignerEntry: { Account: wallets[source].address, SignerWeight: 1 } })),
  });
  await ledger.submit('ClaimGate disable master key', gate, {
    TransactionType: 'AccountSet', Account: gate.address, SetFlag: AccountSetAsfFlags.asfDisableMaster,
  });
}

export function approveCell(ledger: Ledger, wallets: Wallets, cellId: string, signers: Wallet[]) {
  const tx: DepositPreauth = {
    TransactionType: 'DepositPreauth', Account: wallets.gate.address,
    AuthorizeCredentials: [{ Credential: { Issuer: wallets.authority.address, CredentialType: residentType(cellId) } }],
  };
  return ledger.submitMulti(`approve ${cellId} with ${signers.length} source signature(s)`, tx, signers);
}

export async function gateInfo(client: Client, gate: string, ledgerIndex: number) {
  const [{ result: { account_data: root } }, { result: { info } }] = await Promise.all([
    client.request({ command: 'account_info', account: gate, ledger_index: ledgerIndex }),
    client.request({ command: 'server_info' }),
  ]);
  const reserve = info.validated_ledger;
  if (!reserve) throw new ReliefError('Testnet reserve information is missing.');
  const baseReserveDrops = Math.round(reserve.reserve_base_xrp * 1_000_000);
  const ownerReserveDrops = Math.round(reserve.reserve_inc_xrp * 1_000_000);
  const depositAuth = (root.Flags & LedgerEntry.AccountRootFlags.lsfDepositAuth) !== 0;
  const masterDisabled = (root.Flags & LedgerEntry.AccountRootFlags.lsfDisableMaster) !== 0;
  if (!depositAuth || !masterDisabled || root.RegularKey ||
    BigInt(root.Balance) <= BigInt(baseReserveDrops + ownerReserveDrops * root.OwnerCount)) {
    throw new ReliefError('ClaimGate flags, signing keys, or XRP reserve are unsafe.');
  }
  return { depositAuth, masterDisabled, xrpDrops: root.Balance, baseReserveDrops, ownerReserveDrops, ownerCount: root.OwnerCount };
}

export function submitClaim(ledger: Ledger, gate: string, resident: Wallet, label: string, credentialID?: string) {
  return ledger.attempt(label, resident, {
    TransactionType: 'Payment', Account: resident.address, Destination: gate, Amount: '1',
    ...(credentialID ? { CredentialIDs: [credentialID] } : {}),
  });
}

export type Claim = { hash: string; resident: string; credentialID: string; ledgerIndex: number; transactionIndex: number };

export function paymentClaim(tx: Transaction, meta: TransactionMetadata, gate: string, hash: string, ledgerIndex: number) {
  if (tx.TransactionType !== 'Payment' || tx.Destination !== gate || tx.Account === gate ||
    (tx.DeliverMax ?? tx.Amount) !== '1' || meta.delivered_amount !== '1' ||
    meta.TransactionResult !== 'tesSUCCESS' || tx.CredentialIDs?.length !== 1) return;
  return { hash, resident: tx.Account, credentialID: tx.CredentialIDs[0], ledgerIndex, transactionIndex: meta.TransactionIndex };
}

export async function firstClaim(client: Client, gate: string, resident: string, fromLedger: number) {
  const head = await ledgerHead(client);
  const { transactions, minAvailable } = await accountHistory(client, gate, fromLedger, head.index);
  if (minAvailable > fromLedger) throw new ReliefError('ClaimGate history is incomplete.');
  transactions.sort((a, b) => a.ledger_index - b.ledger_index ||
    (typeof a.meta === 'object' ? a.meta.TransactionIndex : 0) - (typeof b.meta === 'object' ? b.meta.TransactionIndex : 0));
  for (const event of transactions) {
    if (!event.hash || !event.tx_json || typeof event.meta !== 'object') continue;
    const claim = paymentClaim(event.tx_json, event.meta, gate, event.hash, event.ledger_index);
    if (claim?.resident === resident) return claim;
  }
}

export async function claimCell(client: Client, addresses: Addresses, claim: Claim) {
  const { result: { node } } = await client.request({
    command: 'ledger_entry', index: claim.credentialID, ledger_index: claim.ledgerIndex,
  });
  if (node.LedgerEntryType !== 'Credential' || node.Subject !== claim.resident ||
    node.Issuer !== addresses.authority || !(Number(node.Flags) & acceptedFlag)) {
    throw new ReliefError(`Claim ${claim.hash} does not reference an accepted residence credential.`);
  }
  const type = Buffer.from(node.CredentialType, 'hex').toString();
  if (!type.startsWith('RES:')) throw new ReliefError(`Claim ${claim.hash} references the wrong credential type.`);
  return type.slice(4);
}
