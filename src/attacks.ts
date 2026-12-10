import { BigNumber } from 'bignumber.js';
import type { Client, EscrowFinish } from 'xrpl';
import type { Wallet } from 'xrpl';
import { balance, type Asset } from './currency.ts';
import type { EscrowRef } from './escrow.ts';
import { Ledger, ledgerHead, ReliefError, waitPast } from './ledger.ts';
import type { TxRecord } from './ledger.ts';

export type Attack = { attack: string; transaction: TxRecord; outcome: string; details?: unknown };
export type OpenEscrow = EscrowRef & { escrowIndex: string };

export function expectCode(tx: TxRecord, ...codes: string[]) {
  if (!tx.result || !codes.includes(tx.result) || (/^te[cs]/.test(tx.result) && !tx.validated)) {
    throw new ReliefError(`${tx.label}: received ${tx.result}, expected ${codes.join(' or ')} (${tx.hash}).`);
  }
}

export function recordAttack(attacks: Attack[], attack: string, tx: TxRecord, outcome: string, details?: unknown) {
  // Use the public transaction record without signing material or SDK response objects.
  const { label, type, account, hash, explorer, result, submitCode, validated, ledgerIndex, lastLedger, ledgerCloseTime, submittedAt } = tx;
  attacks.push({
    attack, outcome, details,
    transaction: { label, type, account, hash, explorer, result, submitCode, validated, ledgerIndex, lastLedger, ledgerCloseTime, submittedAt },
  });
}

async function escrowDestination(ledger: Ledger, escrow: OpenEscrow) {
  const { result: { node } } = await ledger.client.request({
    command: 'ledger_entry', index: escrow.escrowIndex, ledger_index: 'validated',
  });
  if (node.LedgerEntryType !== 'Escrow' || node.Account !== escrow.owner || node.Destination !== escrow.destination) {
    throw new ReliefError('The live escrow owner or destination differs from EscrowCreate.');
  }
  return node.Destination;
}

export async function attackEscrow(
  ledger: Ledger, attacks: Attack[], escrow: OpenEscrow, returnedEscrow: OpenEscrow, operator: Wallet,
) {
  const early = await ledger.attempt('attack early EscrowCancel', operator, {
    TransactionType: 'EscrowCancel', Account: operator.address, Owner: returnedEscrow.owner, OfferSequence: returnedEscrow.sequence,
  });
  recordAttack(attacks, 'early cancellation', early, 'Ledger rejected cancellation before CancelAfter.');
  expectCode(early, 'tecNO_PERMISSION');
  await waitPast(ledger.client, escrow.finishAfter);
  const before = await escrowDestination(ledger, escrow);

  const redirect: EscrowFinish & { Destination: string } = {
    TransactionType: 'EscrowFinish', Account: operator.address, Owner: escrow.owner,
    OfferSequence: escrow.sequence, Destination: operator.address,
  };
  const malformed = await ledger.attempt('attack EscrowFinish with a replacement Destination', operator, redirect);
  recordAttack(attacks, 'redirect escrow by supplying Destination', malformed, 'The rippled submit RPC rejected the signed EscrowFinish because its format does not allow Destination.');
  expectCode(malformed, 'invalidTransaction', 'temMALFORMED', 'temINVALID');

  const wrong = await ledger.attempt('attack EscrowFinish with the wrong Owner', operator, {
    TransactionType: 'EscrowFinish', Account: operator.address, Owner: operator.address, OfferSequence: escrow.sequence,
  });
  const after = await escrowDestination(ledger, escrow);
  recordAttack(attacks, 'finish referencing the wrong party', wrong, 'Ledger rejected the wrong escrow identity. The original destination stayed fixed.', {
    escrowIndex: escrow.escrowIndex, before, after,
  });
  expectCode(wrong, 'tecNO_TARGET', 'tecNO_ENTRY');

  const control = await operatorFinish(ledger, operator, {
    TransactionType: 'EscrowFinish', Account: operator.address, Owner: escrow.owner, OfferSequence: escrow.sequence,
  }, escrow.destination, String(escrow.value), escrow.asset);
  recordAttack(attacks, 'operator submits valid finish', control, 'Ledger allowed the operator to submit. The fixed resident received the funds.', control.details);
}

async function xrpDrops(client: Client, account: string, index: number) {
  const { result } = await client.request({ command: 'account_info', account, ledger_index: index });
  return result.account_data.Balance;
}

export async function operatorFinish(
  ledger: Ledger, operator: Wallet, tx: EscrowFinish, resident: string, value: string, asset?: Asset,
) {
  const { client } = ledger;
  async function read(index: number) {
    const [operatorXrp, residentXrp, operatorToken, residentToken] = await Promise.all([
      xrpDrops(client, operator.address, index), xrpDrops(client, resident, index),
      asset && balance(client, asset, operator.address, index), asset && balance(client, asset, resident, index),
    ]);
    return { operator: { xrpDrops: operatorXrp, token: operatorToken },
      resident: { xrpDrops: residentXrp, token: residentToken } };
  }
  const beforeLedger = (await ledgerHead(client)).index;
  const before = await read(beforeLedger);
  const result = await ledger.submit('control operator finishes escrow for its fixed resident', operator, tx);
  const after = await read(result.ledgerIndex);
  const { feeDrops, explorer } = result;
  const operatorBefore = asset ? before.operator.token! : before.operator.xrpDrops;
  const operatorAfter = asset ? after.operator.token! : after.operator.xrpDrops;
  const residentBefore = asset ? before.resident.token! : before.resident.xrpDrops;
  const residentAfter = asset ? after.resident.token! : after.resident.xrpDrops;
  if (!feeDrops || BigInt(before.operator.xrpDrops) - BigInt(after.operator.xrpDrops) !== BigInt(feeDrops) ||
      (asset && (operatorBefore !== operatorAfter || before.resident.xrpDrops !== after.resident.xrpDrops)) ||
      !new BigNumber(residentAfter).minus(residentBefore).eq(value)) {
    throw new ReliefError('Escrow settlement did not match the resident amount and operator fee.');
  }
  return { ...result, details: {
    operator: operator.address, resident, unit: asset?.name ?? 'XRP drops', amount: value, feeDrops, explorer,
    operatorBefore, operatorAfter, residentBefore, residentAfter, before, after,
    beforeLedger, afterLedger: result.ledgerIndex,
  } };
}
