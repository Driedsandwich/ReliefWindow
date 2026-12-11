import { BigNumber } from 'bignumber.js';
import { getBalanceChanges, Wallet } from 'xrpl';
import type { Client, TransactionMetadata } from 'xrpl';
import rules from '../rules.json' with { type: 'json' };
import { donors, fundTestnetWallet } from './accounts.ts';
import type { Addresses, Wallets } from './accounts.ts';
import { balance } from './currency.ts';
import type { Asset } from './currency.ts';
import type { PublicEvidence } from './demo.ts';
import { claimCell, firstClaim } from './eligibility.ts';
import { createAllocation, finishEscrow, grantAmount, planAllocation } from './escrow.ts';
import type { EscrowRef } from './escrow.ts';
import { evidenceHash } from './evidence.ts';
import { runKeeper } from './keeper.ts';
import { accountObjects, Ledger, ledgerHead, ReliefError, waitPast } from './ledger.ts';
import { escrowKey, readEvents } from './trail.ts';
import type { Event } from './trail.ts';

// Optional extra phase (REPEAT_EVENT=1). A synthetic second event, an aftershock scenario, hits the block of the
// first resident. Each donor tops up that resident. The household cap is counted from validated ledger data.

type Donor = (typeof donors)[number];
type Tier = keyof (typeof rules)['gov']['baseGrant'];

export const repeatEventId = '2';
export const repeatEventNote = 'synthetic second event (aftershock scenario)';

export type PriorItem = { create: string; finish?: string; amount: string; state: 'paid' | 'stillLocked' };

const iouValue = (amount: unknown, asset: Asset) => {
  const value = amount as { currency?: string; issuer?: string; value?: string } | undefined;
  return value?.currency === asset.currency && value.issuer === asset.issuer && typeof value.value === 'string'
    ? value.value : undefined;
};

/**
 * Sum of one donor's escrows to one destination that were finished (paid) or are still locked, read from validated
 * transactions in ledger order. Returned (canceled) escrows do not count. `before` stops at that transaction.
 */
export function priorAwardedFromEvents(
  events: readonly Event[], owner: string, destination: string, asset: Asset, before?: string,
) {
  const items = new Map<string, PriorItem>();
  for (const { hash, transaction: tx, meta } of events) {
    if (hash === before) break;
    if (meta.TransactionResult !== 'tesSUCCESS') continue;
    const key = escrowKey(tx);
    if (!key) continue;
    if (tx.TransactionType === 'EscrowCreate' && tx.Account === owner && tx.Destination === destination) {
      const value = iouValue(tx.Amount, asset);
      if (value !== undefined) items.set(key, { create: hash, amount: value, state: 'stillLocked' });
    } else if (tx.TransactionType === 'EscrowFinish' && tx.Owner === owner) {
      const item = items.get(key);
      if (item) items.set(key, { ...item, finish: hash, state: 'paid' });
    } else if (tx.TransactionType === 'EscrowCancel' && tx.Owner === owner) {
      items.delete(key);
    }
  }
  const list = [...items.values()];
  const total = list.reduce((sum, { amount }) => sum.plus(amount), new BigNumber(0));
  if (!total.isInteger() || !Number.isSafeInteger(total.toNumber())) throw new ReliefError('The prior household total is not a whole number.');
  return { total: total.toNumber(), items: list };
}

export const refsText = (items: readonly PriorItem[]) =>
  items.map(({ create, finish }) => finish ? `${create}>${finish}` : create).join(',');

/** Reads the donor's validated history and live escrows, and refuses to answer if the two disagree. */
export async function priorAwardedFromLedger(
  client: Client, owner: string, destination: string, asset: Asset, from: number,
) {
  const head = await ledgerHead(client);
  const [events, objects] = await Promise.all([readEvents(client, [owner], from, head.index), accountObjects(client, owner, head.index)]);
  const prior = priorAwardedFromEvents(events, owner, destination, asset);
  const live = objects.flatMap((object) => object.LedgerEntryType === 'Escrow' && object.Account === owner &&
    object.Destination === destination ? [iouValue(object.Amount, asset) ?? '0'] : []);
  const liveTotal = live.reduce((sum, value) => sum.plus(value), new BigNumber(0));
  const locked = prior.items.filter(({ state }) => state === 'stillLocked')
    .reduce((sum, { amount }) => sum.plus(amount), new BigNumber(0));
  if (!liveTotal.eq(locked)) {
    throw new ReliefError(`Ledger history shows ${locked.toFixed()} still locked for ${owner} but its live escrows hold ${liveTotal.toFixed()}.`);
  }
  return { ...prior, ledgerIndex: head.index };
}

export function repeatGrant({ donor, tier, priorAwarded }: { donor: Donor; tier: Tier; priorAwarded: number }) {
  const rule = rules[donor];
  const grant = grantAmount({ donor, tier, repeatDisaster: true, priorAwarded });
  const uncapped = rule.baseGrant[tier] + rule.repeatDisasterTopUp;
  return {
    ...grant, cap: rule.householdCap, uncapped, remaining: Math.max(0, rule.householdCap - priorAwarded),
    capBound: grant.value < uncapped, capReached: grant.value === 0,
  };
}

export function assertWithinCap({ donor, amount, priorAwarded, label }: {
  donor: Donor; amount: BigNumber.Value; priorAwarded: number; label: string;
}) {
  const cap = rules[donor].householdCap;
  const remaining = Math.max(0, cap - priorAwarded);
  if (new BigNumber(amount).gt(remaining)) {
    throw new ReliefError(`${label}: ${new BigNumber(amount).toFixed()} exceeds the ${donor} household cap. Cap ${cap} minus priorAwarded ${priorAwarded} leaves ${remaining}.`);
  }
}

/** Net change of one account's balance in the asset, from transaction metadata. */
export function credited(meta: TransactionMetadata, account: string, asset: Asset) {
  return getBalanceChanges(meta).filter((change) => change.account === account)
    .flatMap(({ balances }) => balances).filter(({ currency, issuer }) =>
      currency === asset.currency && issuer === asset.issuer)
    .reduce((sum, { value }) => sum.plus(value), new BigNumber(0));
}

export function repeatMemos(prior: { total: number; items: readonly PriorItem[] }): [string, string][] {
  return [
    ['event_id', repeatEventId], ['event_note', repeatEventNote],
    ['prior_awarded', String(prior.total)], ['prior_refs', refsText(prior.items)],
  ];
}

/** The checks verify runs on one event-2 EscrowCreate. The prior total is recomputed from `events`. */
export function checkRepeatCreation(p: {
  events: readonly Event[]; hash: string; owner: string; destination: string; donor: Donor; tier: Tier;
  amount: string; memos: Record<string, string>; asset: Asset;
}) {
  const { events, hash, owner, destination, donor, tier, amount, memos, asset } = p;
  const prior = priorAwardedFromEvents(events, owner, destination, asset, hash);
  assertWithinCap({ donor, amount, priorAwarded: prior.total, label: `Event-2 escrow ${hash}` });
  const grant = grantAmount({ donor, tier, repeatDisaster: true, priorAwarded: prior.total });
  if (!new BigNumber(amount).eq(grant.value) || memos.donor_rule_id !== grant.ruleId) {
    throw new ReliefError(`Event-2 grant rule mismatch in ${hash}.`);
  }
  if (memos.event_id !== repeatEventId || memos.prior_awarded !== String(prior.total) || memos.prior_refs !== refsText(prior.items)) {
    throw new ReliefError(`Event-2 escrow ${hash} cites a prior total or hashes that differ from the ledger.`);
  }
  return { prior, grant };
}

type Plan = 'resident' | 'helper' | 'expire';
const schedule: readonly (readonly [Donor, Plan])[] = [['gov', 'resident'], ['prefecture', 'helper'], ['ngo', 'expire']];

export async function runRepeatEvent(p: {
  ledger: Ledger; wallets: Wallets; addresses: Addresses; asset: Asset; cards: PublicEvidence['cards'];
  startLedger: { index: number }; claim: { account: string; hash: string }; report: Record<string, unknown>;
}) {
  const { ledger, wallets, addresses, asset, cards, startLedger, claim, report } = p;
  const { client } = ledger;
  const first = await firstClaim(client, addresses.gate, claim.account, startLedger.index);
  if (!first || first.hash !== claim.hash) throw new ReliefError('The second event needs the first eligible claim.');
  const cellId = await claimCell(client, addresses, first);
  const card = cards.find((item) => item.cellId === cellId && item.decision === 'approved');
  if (!card) throw new ReliefError('The second event needs an opened block.');
  const { weather, ...structural } = card;
  const reportHash = evidenceHash(structural);
  const destination = first.resident;
  ledger.note(`Extra phase (REPEAT_EVENT=1). A ${repeatEventNote} hits block ${cellId}, where resident ${destination} already received grants.`);
  const helper = Wallet.generate();
  await fundTestnetWallet(ledger, helper, 'shelter helper');

  type Row = {
    donor: Donor; owner: string; plan: Plan; priorAwarded: number; priorFrom: PriorItem[]; priorLedgerIndex: number;
    cap: number; uncapped: number; remaining: number; capBound: boolean; capReached: boolean;
    escrow?: { hash: string; escrowIndex: string; sequence: number; asset: Asset; value: number; finishAfter: number; cancelAfter: number };
    finish?: { hash: string; submittedBy: string; role: string; ledgerIndex: number; destinationCredited: string; submitterCredited: string };
    cancel?: { hash: string; submittedBy: string; ledgerIndex: number; ownerCredited: string };
  };
  const rows: Row[] = [];
  const refs = new Map<Donor, EscrowRef & { escrowIndex: string }>();
  for (const [donor, plan] of schedule) {
    const owner = addresses[donor];
    const prior = await priorAwardedFromLedger(client, owner, destination, asset, startLedger.index);
    const grant = repeatGrant({ donor, tier: card.tier, priorAwarded: prior.total });
    const row: Row = { donor, owner, plan, priorAwarded: prior.total, priorFrom: prior.items, priorLedgerIndex: prior.ledgerIndex,
      cap: grant.cap, uncapped: grant.uncapped, remaining: grant.remaining, capBound: grant.capBound, capReached: grant.capReached };
    rows.push(row);
    ledger.note(`${donor}: priorAwarded ${prior.total} ${asset.name} from ${prior.items.length} ledger escrow(s) at ledger ${prior.ledgerIndex}; ` +
      `base ${grant.uncapped - rules[donor].repeatDisasterTopUp} plus top-up ${rules[donor].repeatDisasterTopUp} against cap ${grant.cap} gives ${grant.value}${grant.capBound ? ' (cap bound)' : ''}.`);
    if (grant.capReached) {
      ledger.note(`${donor}: cap reached. No second-event escrow is locked.`);
      continue;
    }
    const held = await balance(client, asset, owner);
    if (new BigNumber(held).lt(grant.value)) {
      throw new ReliefError(`${donor} holds ${held} ${asset.name}, below the ${grant.value} needed for its second-event top-up.`);
    }
    const allocation = await planAllocation(ledger, asset, owner, destination,
      { donor, tier: card.tier, repeatDisaster: true, priorAwarded: prior.total }, reportHash,
      { expiresIn: plan === 'expire' ? 120 : 600, extraMemos: repeatMemos(prior) });
    const creation = await createAllocation(ledger, wallets[donor], allocation);
    const escrow = { ...allocation, hash: creation.hash, sequence: creation.sequence, lastLedger: creation.lastLedger,
      escrowIndex: creation.escrowIndex };
    refs.set(donor, escrow);
    row.escrow = { hash: escrow.hash, escrowIndex: escrow.escrowIndex, sequence: escrow.sequence, asset, value: escrow.value,
      finishAfter: escrow.finishAfter, cancelAfter: escrow.cancelAfter };
  }

  ledger.note('Pay out the second-event top-ups. The resident finishes one and a shelter helper wallet with no special rights finishes the other.');
  for (const row of rows) {
    const escrow = refs.get(row.donor);
    if (!escrow || row.plan === 'expire') continue;
    const signer = row.plan === 'resident' ? wallets.resident1 : helper;
    const role = row.plan === 'resident' ? 'resident' : 'shelter helper';
    await waitPast(client, escrow.finishAfter);
    const result = await finishEscrow(ledger, escrow, signer, { label: `finish second-event ${escrow.ruleId} top-up by ${role}` });
    const toDestination = credited(result.meta, destination, asset);
    if (!toDestination.eq(escrow.value)) throw new ReliefError(`Second-event finish ${result.hash} did not credit the resident.`);
    row.finish = { hash: result.hash, submittedBy: signer.address, role, ledgerIndex: result.ledgerIndex,
      destinationCredited: toDestination.toFixed(), submitterCredited: credited(result.meta, signer.address, asset).toFixed() };
    ledger.note(`${role} ${signer.address} finished the ${row.donor} top-up. The resident was credited ${toDestination.toFixed()} ${asset.name}.`);
  }

  const expiring = rows.find((row) => row.plan === 'expire' && row.escrow);
  if (expiring?.escrow) {
    ledger.note(`${expiring.donor}: leaving the second-event top-up to expire. The watch-mode keeper will return it.`);
    const { canceled } = await runKeeper(client, addresses, startLedger.index, ledger.note,
      { ledger, watch: { intervalSec: 10, timeoutSec: 900 } });
    const done = canceled.find(({ escrowIndex }) => escrowIndex === expiring.escrow!.escrowIndex);
    if (!done) throw new ReliefError('The watch-mode keeper did not cancel the expired second-event escrow.');
    const lookup = await ledger.lookup(done.hash);
    if (!lookup?.meta || typeof lookup.meta === 'string') throw new ReliefError('Missing keeper cancellation metadata.');
    const toOwner = credited(lookup.meta, expiring.owner, asset);
    if (!toOwner.eq(expiring.escrow.value)) throw new ReliefError('The keeper cancellation did not return the full amount to the donor.');
    expiring.cancel = { hash: done.hash, submittedBy: done.submittedBy, ledgerIndex: done.ledgerIndex, ownerCredited: toOwner.toFixed() };
  }
  report.repeatEvent = { eventId: repeatEventId, note: repeatEventNote, cellId, tier: card.tier, resident: destination,
    helper: helper.address, donors: rows };
  return rows;
}

type LedgerEscrow = {
  hash: string; owner: string; destination: string; amount: string; state: string; event?: string; priorAwarded?: number;
  settlement?: { hash: string; submittedBy: string; credited?: { account: string; value: string } };
};
type ReportRow = {
  donor: Donor; owner: string; plan: Plan; priorAwarded: number;
  escrow?: { hash: string; value: number | string }; finish?: { hash: string; submittedBy: string };
  cancel?: { hash: string; submittedBy: string };
};

/** Re-checks a written report's event-2 section against the escrows the verifier rebuilt from the ledger. */
export function verifyRepeatReport(
  audit: { perDonor: { escrows: LedgerEscrow[] }[] }, report: unknown, addresses: Record<string, string | undefined>,
) {
  const section = (report as { repeatEvent?: { donors?: ReportRow[] } } | undefined)?.repeatEvent;
  if (!section) return false;
  const ledgerEscrows = audit.perDonor.flatMap(({ escrows }) => escrows).filter(({ event }) => event === repeatEventId);
  const known = new Set(Object.values(addresses));
  for (const row of section.donors ?? []) {
    if (!row.escrow) continue;
    const label = `Event-2 escrow ${row.escrow.hash}`;
    const found = ledgerEscrows.find(({ hash }) => hash === row.escrow!.hash);
    if (!found || found.owner !== row.owner) throw new ReliefError(`${label} is not in the validated ledger.`);
    assertWithinCap({ donor: row.donor, amount: row.escrow.value, priorAwarded: found.priorAwarded ?? 0, label });
    if (!new BigNumber(row.escrow.value).eq(found.amount) || row.priorAwarded !== found.priorAwarded) {
      throw new ReliefError(`${label} differs between the report and the ledger.`);
    }
    const settlement = found.settlement;
    if (row.plan === 'expire') {
      if (found.state !== 'returned' || !settlement || settlement.hash !== row.cancel?.hash ||
          settlement.submittedBy !== row.cancel.submittedBy || settlement.submittedBy === found.owner ||
          settlement.credited?.account !== found.owner || !new BigNumber(settlement.credited.value).eq(found.amount)) {
        throw new ReliefError(`${label} was not returned to its donor by the watch-mode keeper.`);
      }
      continue;
    }
    const sender = settlement?.submittedBy;
    if (found.state !== 'paid' || !settlement || settlement.hash !== row.finish?.hash || sender !== row.finish.submittedBy ||
        settlement.credited?.account !== found.destination || !new BigNumber(settlement.credited.value).eq(found.amount)) {
      throw new ReliefError(`${label} was not paid to its fixed Destination.`);
    }
    const resident = sender === found.destination;
    if (row.plan === 'resident' ? !resident : resident || known.has(sender)) {
      throw new ReliefError(`${label} was finished by the wrong kind of wallet for plan ${row.plan}.`);
    }
  }
  return true;
}
