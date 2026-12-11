import { createHash, randomBytes } from 'node:crypto';
import { BigNumber } from 'bignumber.js';
import type { Wallet } from 'xrpl';
import rules from '../rules.json' with { type: 'json' };
import { amount, balance } from './currency.ts';
import type { Asset } from './currency.ts';
import { hex, Ledger, ledgerHead, ReliefError, waitPast } from './ledger.ts';

type Donor = keyof typeof rules;
type Tier = keyof (typeof rules)['gov']['baseGrant'];
export type GrantRequest = { donor: Donor; tier: Tier; repeatDisaster: boolean; priorAwarded: number };
export type Allocation = {
  owner: string; destination: string; asset: Asset; value: number; ruleId: string; tier: Tier;
  reportHash: string; claimHash?: string; weatherPlanHash?: string; finishAfter: number; cancelAfter: number; condition?: string;
  /** Extra memo pairs for the optional second-event phase. Absent in the default flow. */
  extraMemos?: [string, string][];
};
export type Creation = { hash: string; sequence: number; lastLedger: number };
export type EscrowRef = Allocation & Creation;

export function grantAmount({ donor, tier, repeatDisaster, priorAwarded }: GrantRequest) {
  if (!Number.isSafeInteger(priorAwarded) || priorAwarded < 0) throw new ReliefError('Invalid prior household grant total.');
  const rule = rules[donor];
  const base = rule?.baseGrant[tier];
  if (base === undefined) throw new ReliefError('Unknown donor or severity tier.');
  const topUp = repeatDisaster ? rule.repeatDisasterTopUp : 0;
  return { ruleId: rule.id, value: Math.max(0, Math.min(base + topUp, rule.householdCap - priorAwarded)) };
}

export function weatherGrantAmount(tier: Tier) {
  const base = grantAmount({ donor: 'prefecture', tier, priorAwarded: 0, repeatDisaster: false });
  return { ruleId: 'prefecture-weather-v1', value: Math.min(20, rules.prefecture.householdCap - base.value) };
}

export function oracleCondition(preimage = randomBytes(32)) {
  if (preimage.length !== 32) throw new ReliefError('The demo requires a 32-byte preimage.');
  const digest = createHash('sha256').update(preimage).digest('hex').toUpperCase();
  // DER of the PREIMAGE-SHA-256 condition and fulfillment for a 32-byte preimage.
  return { condition: `A0258020${digest}810120`, fulfillment: `A0228020${preimage.toString('hex').toUpperCase()}` };
}

export const hashReport = (report: string | Uint8Array) =>
  createHash('sha256').update(report).digest('hex').toUpperCase();

export async function planAllocation(
  ledger: Ledger, asset: Asset, owner: string, destination: string, request: GrantRequest,
  reportHash: string, options: { condition?: string; expiresIn?: number; claimHash?: string; weatherPlanHash?: string; extraMemos?: [string, string][] } = {},
): Promise<Allocation> {
  const { weatherPlanHash } = options;
  if (weatherPlanHash && (request.donor !== 'prefecture' || !options.condition || !options.claimHash)) {
    throw new ReliefError('Weather allocations require the prefecture, a condition, and a claim.');
  }
  const grant = weatherPlanHash ? weatherGrantAmount(request.tier) : grantAmount(request);
  if (grant.value === 0) throw new ReliefError('Household cap reached for this donor.');
  if (!/^[0-9A-F]{64}$/i.test(reportHash)) throw new ReliefError('Expected a 32-byte oracle report hash.');
  const expiresIn = options.expiresIn ?? 600;
  if (!Number.isSafeInteger(expiresIn) || expiresIn <= 10) throw new ReliefError('CancelAfter must follow FinishAfter.');
  const head = await ledgerHead(ledger.client);
  return {
    ...grant, owner, destination, asset, tier: request.tier, reportHash: reportHash.toUpperCase(),
    finishAfter: head.time + 10, cancelAfter: head.time + expiresIn,
    condition: options.condition, claimHash: options.claimHash, weatherPlanHash,
    ...(options.extraMemos ? { extraMemos: options.extraMemos } : {}),
  };
}

export async function createAllocation(
  ledger: Ledger, donor: Wallet, allocation: Allocation, saveSubmission?: (creation: Creation) => void,
) {
  const { owner, destination, asset, value, ruleId, tier, reportHash, claimHash, weatherPlanHash, finishAfter, cancelAfter, condition, extraMemos } = allocation;
  const result = await ledger.submit(`create ${ruleId} escrow to ${destination}`, donor, {
    TransactionType: 'EscrowCreate', Account: owner, Destination: destination, Amount: amount(asset, value),
    FinishAfter: finishAfter, CancelAfter: cancelAfter, ...(condition ? { Condition: condition } : {}),
    Memos: [
      ['donor_rule_id', ruleId], ['severity_tier', tier],
      [claimHash || extraMemos ? 'evidence_card_hash' : 'oracle_report_hash', reportHash],
      ...(claimHash ? [['claim_tx', claimHash]] : []),
      ...(weatherPlanHash ? [['weather_plan_hash', weatherPlanHash]] : []),
      ...(extraMemos ?? []),
    ].map(([key, data]) => ({ Memo: { MemoType: hex(key), MemoData: hex(data) } })),
  }, 'tesSUCCESS', saveSubmission);
  const created = result.meta.AffectedNodes.find((node) =>
    'CreatedNode' in node && node.CreatedNode.LedgerEntryType === 'Escrow',
  );
  if (!created || !('CreatedNode' in created)) throw new ReliefError('Expected an Escrow object in creation metadata.');
  return { ...result, escrowIndex: created.CreatedNode.LedgerIndex };
}

export async function finishEscrow(
  ledger: Ledger, escrow: EscrowRef, signer: Wallet,
  options: { credentialIDs?: string[]; fulfillment?: string; expected?: string; label?: string } = {},
) {
  const { credentialIDs, fulfillment, expected, label } = options;
  if (fulfillment && !escrow.condition) throw new ReliefError('This escrow has no crypto-condition.');
  return ledger.submit(label ?? `finish ${escrow.ruleId} escrow`, signer, {
    TransactionType: 'EscrowFinish', Account: signer.address, Owner: escrow.owner, OfferSequence: escrow.sequence,
    ...(credentialIDs ? { CredentialIDs: credentialIDs } : {}),
    ...(fulfillment ? { Condition: escrow.condition, Fulfillment: fulfillment } : {}),
  }, expected);
}

export async function revertExpired(ledger: Ledger, escrow: EscrowRef, keeper: Wallet) {
  const { client } = ledger;
  const beforeLedger = await waitPast(client, escrow.cancelAfter);
  const before = await balance(client, escrow.asset, escrow.owner, beforeLedger.index);
  const result = await ledger.submit(`cancel expired ${escrow.ruleId} escrow`, keeper, {
    TransactionType: 'EscrowCancel', Account: keeper.address, Owner: escrow.owner, OfferSequence: escrow.sequence,
  });
  const after = await balance(client, escrow.asset, escrow.owner, result.ledgerIndex);
  return {
    hash: result.hash, before, after, returned: new BigNumber(after).minus(before).toFixed(),
    beforeLedger: beforeLedger.index, afterLedger: result.ledgerIndex, expiryRippleTime: escrow.cancelAfter,
  };
}
