import { BigNumber } from 'bignumber.js';
import { AccountSetAsfFlags, LedgerEntry } from 'xrpl';
import type { Client } from 'xrpl';
import { donors, sources } from './accounts.ts';
import { blockReceipts, verifySingleSourceAttempt } from './blocks.ts';
import { assetFor } from './currency.ts';
import type { Asset, Mode } from './currency.ts';
import { getCellIds } from './damage.ts';
import type { PublicEvidence } from './demo.ts';
import { buildCard, evidenceHash } from './evidence.ts';
import { claimCell, gateInfo, paymentClaim, residentType } from './eligibility.ts';
import type { Claim } from './eligibility.ts';
import { grantAmount, weatherGrantAmount } from './escrow.ts';
import { accountObjects, ledgerHead, ReliefError } from './ledger.ts';
import { checkRepeatCreation, credited, refsText, repeatEventId } from './repeat.ts';
import type { PriorItem } from './repeat.ts';
import { decodeMemos, escrowKey, readEvents } from './trail.ts';
import { auditWeather, weatherPlans } from './weather-policy.ts';
import { isWellbianSchedule } from './x402/weather.ts';

type Escrow = {
  index: string; hash: string; explorer: string; owner: string; destination: string;
  amount: string; claim: string; ruleId: string; tier: string; evidenceCardHash: string;
  finishAfter: number; cancelAfter: number; condition?: string; weatherPlanHash?: string;
  state: 'paid' | 'returned' | 'stillLocked';
  settlement?: { hash: string; explorer: string; ledgerIndex: number; submittedBy: string; credited?: { account: string; value: string } };
  /** Set only on second-event (REPEAT_EVENT) escrows. */
  event?: string; priorAwarded?: number; priorItems?: PriorItem[];
};

function requireState(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ReliefError(message);
}

function tokenValue(amount: unknown, asset: Asset) {
  const value = amount as { currency?: string; issuer?: string; value?: string } | undefined;
  requireState(value?.currency === asset.currency && value.issuer === asset.issuer && typeof value.value === 'string',
    `An escrow amount does not match the ${asset.name} issuer/currency pair.`);
  requireState(new BigNumber(value.value).isFinite() && new BigNumber(value.value).gt(0), 'Invalid escrow value.');
  return value.value;
}

function objectValue(fields: Record<string, unknown>, escrow: Escrow, asset: Asset) {
  requireState(fields.Account === escrow.owner && fields.Destination === escrow.destination &&
    fields.FinishAfter === escrow.finishAfter && fields.CancelAfter === escrow.cancelAfter &&
    fields.Condition === escrow.condition,
    `Escrow object ${escrow.index} differs from EscrowCreate.`);
  const value = tokenValue(fields.Amount, asset);
  requireState(new BigNumber(value).eq(escrow.amount), `Escrow amount mismatch for ${escrow.index}.`);
  return value;
}

export function verifyEvidenceCards(evidence: PublicEvidence) {
  const { addresses, cards, damageSource } = evidence;
  const tokyo = damageSource === 'tokyo-open-data';
  const cellIds = getCellIds(tokyo ? damageSource : 'synthetic');
  requireState(evidence.schemaVersion === 2 && evidence.networkID === 1 &&
    (tokyo || damageSource === undefined) &&
    cards.length === (!tokyo && !addresses.operator ? cellIds.length - 1 : cellIds.length) &&
    new Set(cards.map(({ cellId }) => cellId)).size === cards.length, 'Invalid public evidence file.');
  const rebuiltCards = new Map(cards.map(({ weather, ...card }) => {
    requireState(cellIds.includes(card.cellId), `Unknown cell ${card.cellId}.`);
    const rebuilt = buildCard(card.cellId, card.inputs, addresses);
    const hash = evidenceHash(rebuilt);
    requireState(hash === evidenceHash(card), `Evidence card mismatch for ${card.cellId}.`);
    return [card.cellId, { card: rebuilt, hash }] as const;
  }));
  const single = verifySingleSourceAttempt(evidence);
  requireState(!tokyo || single?.cellId === cellIds[3], 'The single-source receipt must identify the fourth Tokyo cell.');
  return { rebuiltCards, single };
}

export async function verifyRun(client: Client, evidence: PublicEvidence, mode: Mode = 'B') {
  const { addresses, startLedger, cards, weatherMarket } = evidence;
  const { rebuiltCards, single } = verifyEvidenceCards(evidence);
  const marketAccounts = weatherMarket ? [weatherMarket.buyer, weatherMarket.vendor] : [];
  requireState(!weatherMarket || (['RLUSD', 'XRP'].includes(weatherMarket.asset) &&
    weatherMarket.buyer !== weatherMarket.vendor &&
    (weatherMarket.wellbian === undefined || isWellbianSchedule(weatherMarket.wellbian))), 'Invalid weather market.');
  const snapshot = await ledgerHead(client);
  const { result: origin } = await client.request({ command: 'ledger', ledger_index: startLedger.index, api_version: 2 });
  requireState(origin.ledger_hash === startLedger.hash, 'Evidence points to a different Testnet ledger.');
  const asset = assetFor(mode, addresses.issuer);
  const [events, gate, gateObjects, issuer, ...donorObjects] = await Promise.all([
    readEvents(client, [...new Set([...Object.values(addresses), ...marketAccounts])], startLedger.index, snapshot.index),
    gateInfo(client, addresses.gate, snapshot.index),
    accountObjects(client, addresses.gate, snapshot.index),
    client.request({ command: 'account_info', account: asset.issuer, ledger_index: snapshot.index }),
    ...donors.map((role) => accountObjects(client, addresses[role], snapshot.index)),
  ]);
  requireState(issuer.result.account_data.Flags & LedgerEntry.AccountRootFlags.lsfAllowTrustLineLocking, `${asset.name} issuer locking flag is missing.`);
  requireState((issuer.result.account_data.TransferRate ?? 1_000_000_000) === 1_000_000_000, 'Unexpected issuer transfer fee.');
  const signerList = gateObjects.find((object) => object.LedgerEntryType === 'SignerList');
  const sourceAddresses = sources.map((source) => addresses[source]);
  requireState(signerList?.SignerQuorum === 2 && signerList.SignerEntries.length === 3 &&
    sourceAddresses.every((address) => signerList.SignerEntries.some(({ SignerEntry }) =>
      SignerEntry.Account === address && SignerEntry.SignerWeight === 1,
    )), 'ClaimGate signer configuration mismatch.');

  const order = new Map(events.map((event, i) => [event.hash, i]));
  const earliest = new Map<string, Claim & { cellId: string }>();
  const claims = [];
  const claimAttempts = [];
  const approvals = new Map<string, { hash: string; explorer: string; signers: string[] }>();
  const byHash = new Map(events.map((event) => [event.hash, event]));
  const usedWeatherPayments = new Set<string>();
  const liveApprovals = gateObjects.filter((object) => object.LedgerEntryType === 'DepositPreauth');
  const cardDetails = new Map(await Promise.all(cards.map(async ({ weather, cellId }) => {
    const { card, hash } = rebuiltCards.get(cellId)!;
    for (const { reading, publicKey, anchor } of card.inputs) {
      const event = byHash.get(anchor);
      requireState(event?.meta.TransactionResult === 'tesSUCCESS' && event.transaction.TransactionType === 'AccountSet' &&
        event.transaction.Account === addresses[reading.source] && event.transaction.SigningPubKey === publicKey &&
        decodeMemos(event.transaction).reading_sha256 === evidenceHash(reading),
        `Missing or invalid anchor for ${reading.source} ${card.cellId}.`);
    }
    const opened = card.decision === 'approved' && card.cellId !== single?.cellId;
    requireState(!weatherMarket || weather, `Missing weather evidence for ${cellId}.`);
    const weatherAudit = weather && weatherMarket
      ? await auditWeather(client, weatherMarket, weather, cellId, opened, byHash, order, usedWeatherPayments)
      : undefined;
    const expectsTopUp = weatherPlans(cellId, opened).some(({ forecastExposure }) => forecastExposure);
    return [cellId, { card, hash, weatherAudit, expectsTopUp }] as const;
  })));
  const escrows = new Map<string, Escrow>();
  const disbursements = new Set<string>();
  const activity = new Map(donors.map((role) => [addresses[role], {
    locked: new BigNumber(0), paid: new BigNumber(0), returned: new BigNumber(0), stillLocked: new BigNumber(0),
  }]));
  let gateReady = false;

  for (const event of events) {
    const { transaction: tx, hash, explorer, ledgerIndex, meta } = event;
    const success = meta.TransactionResult === 'tesSUCCESS';
    if (tx.TransactionType === 'Payment' && tx.Destination === addresses.gate && (tx.DeliverMax ?? tx.Amount) === '1') {
      claimAttempts.push({ hash, explorer, account: tx.Account, result: meta.TransactionResult, ledgerIndex });
    }
    if (!success) continue;
    if (tx.Account === addresses.gate && tx.TransactionType === 'AccountSet' && tx.SetFlag === AccountSetAsfFlags.asfDisableMaster) {
      gateReady = true;
    }
    if (tx.Account === addresses.gate && tx.TransactionType === 'DepositPreauth') {
      const credentials = tx.AuthorizeCredentials ?? tx.UnauthorizeCredentials;
      const credential = credentials?.[0]?.Credential;
      const cellId = [...cardDetails.keys()].find((id) => residentType(id) === credential?.CredentialType);
      const detail = cellId && cardDetails.get(cellId);
      const signers = (tx.Signers ?? []).map(({ Signer }) => Signer.Account);
      requireState(gateReady && credentials?.length === 1 && credential?.Issuer === addresses.authority && cellId && detail &&
        signers.length >= 2 && new Set(signers).size === signers.length && signers.every((address) => sourceAddresses.includes(address)),
        `Unexpected ClaimGate preauthorization ${hash}.`);
      if (tx.AuthorizeCredentials) {
        requireState(detail.card.decision === 'approved' &&
          detail.card.inputs.every(({ anchor }) => order.get(anchor)! < order.get(hash)!),
          `Approval ${hash} does not follow its signed evidence.`);
        approvals.set(cellId, { hash, explorer, signers });
      } else {
        approvals.delete(cellId);
      }
    }

    const claim = paymentClaim(tx, meta, addresses.gate, hash, ledgerIndex);
    if (claim) {
      const cellId = await claimCell(client, addresses, claim);
      requireState(gateReady && approvals.has(cellId), `Claim ${hash} preceded approval for ${cellId}.`);
      const entry = { ...claim, cellId, explorer, duplicateOf: earliest.get(claim.resident)?.hash ?? null };
      if (!entry.duplicateOf) earliest.set(claim.resident, entry);
      claims.push(entry);
    }

    const key = escrowKey(tx);
    const donor = donors.find((role) => addresses[role] === tx.Account);
    if (tx.TransactionType === 'EscrowCreate' && donor && key) {
      const linked = earliest.get(tx.Destination);
      const memos = decodeMemos(tx);
      const detail = linked && cardDetails.get(linked.cellId);
      const second = memos.event_id !== undefined;
      requireState(linked && detail && (second || memos.claim_tx === linked.hash) && memos.evidence_card_hash === detail.hash &&
        memos.severity_tier === detail.card.tier, `Escrow ${hash} lacks a preceding eligible claim and evidence card.`);
      const weatherPlanHash = memos.weather_plan_hash;
      const value = tokenValue(tx.Amount, asset);
      const repeat = second ? checkRepeatCreation({ events, hash, owner: tx.Account, destination: tx.Destination, donor,
        tier: detail.card.tier, amount: value, memos, asset }) : undefined;
      if (second) {
        requireState(!weatherPlanHash && tx.Condition === undefined, `Unexpected condition on second-event escrow ${hash}.`);
      } else if (weatherPlanHash) {
        requireState(donor === 'prefecture' && detail.expectsTopUp && detail.weatherAudit?.planHash === weatherPlanHash &&
          /^A0258020[0-9A-F]{64}810120$/.test(tx.Condition ?? '') && detail.weatherAudit.payments.every(
            (payment) => order.get(hash)! < order.get(payment)!,
          ), `Weather escrow ${hash} lacks a forecast or was created after a purchase.`);
      } else {
        requireState(tx.Condition === undefined, `Unexpected base grant condition for ${hash}.`);
      }
      const grant = repeat?.grant ?? (weatherPlanHash ? weatherGrantAmount(detail.card.tier) :
        grantAmount({ donor, tier: detail.card.tier, priorAwarded: 0, repeatDisaster: false }));
      requireState(memos.donor_rule_id === grant.ruleId && new BigNumber(value).eq(grant.value), `Grant rule mismatch in ${hash}.`);
      const allocation = `${tx.Account}:${linked.hash}:${grant.ruleId}${second ? `:event-${repeatEventId}` : ''}`;
      requireState(!disbursements.has(allocation) && !escrows.has(key), `Duplicate disbursement ${hash}.`);
      disbursements.add(allocation);
      const [created] = meta.AffectedNodes.flatMap((node) =>
        'CreatedNode' in node && node.CreatedNode.LedgerEntryType === 'Escrow' ? [node.CreatedNode] : [],
      );
      requireState(created && tx.FinishAfter !== undefined && tx.CancelAfter !== undefined && tx.FinishAfter < tx.CancelAfter,
        `Missing escrow metadata or timing for ${hash}.`);
      const escrow: Escrow = {
        index: created.LedgerIndex, hash, explorer, owner: tx.Account, destination: tx.Destination, amount: value,
        claim: linked.hash, ruleId: grant.ruleId, tier: detail.card.tier, evidenceCardHash: detail.hash,
        finishAfter: tx.FinishAfter, cancelAfter: tx.CancelAfter, condition: tx.Condition, weatherPlanHash, state: 'stillLocked',
        ...(repeat ? { event: repeatEventId, priorAwarded: repeat.prior.total, priorItems: repeat.prior.items } : {}),
      };
      const totals = activity.get(escrow.owner)!;
      totals.locked = totals.locked.plus(objectValue(created.NewFields, escrow, asset));
      escrows.set(key, escrow);
    }

    if ((tx.TransactionType === 'EscrowFinish' || tx.TransactionType === 'EscrowCancel') && key && activity.has(tx.Owner)) {
      const escrow = escrows.get(key);
      requireState(escrow && escrow.state === 'stillLocked', `Settlement ${hash} lacks an open creation.`);
      if (escrow.weatherPlanHash && tx.TransactionType === 'EscrowFinish') {
        const claim = earliest.get(escrow.destination);
        const weather = claim && cardDetails.get(claim.cellId)?.weatherAudit;
        requireState(weather?.confirmed && weather.anchor && order.get(weather.anchor)! < order.get(hash)! &&
          tx.Condition === escrow.condition && tx.Fulfillment, `Weather finish ${hash} lacks two confirmed payments before release.`);
      }
      const deleted = meta.AffectedNodes.flatMap((node) =>
        'DeletedNode' in node && node.DeletedNode.LedgerEntryType === 'Escrow' &&
          node.DeletedNode.LedgerIndex === escrow.index ? [node.DeletedNode] : [],
      );
      requireState(deleted.length === 1, `Settlement ${hash} lacks the matching deleted object.`);
      const value = objectValue(deleted[0].FinalFields, escrow, asset);
      escrow.state = tx.TransactionType === 'EscrowFinish' ? 'paid' : 'returned';
      escrow.settlement = { hash, explorer, ledgerIndex, submittedBy: tx.Account };
      if (escrow.event) {
        // A second-event settlement must credit the fixed Destination on a finish, or the donor on a cancel, whoever sent it.
        const finishing = tx.TransactionType === 'EscrowFinish';
        const account = finishing ? escrow.destination : escrow.owner;
        const received = credited(meta, account, asset);
        requireState(received.eq(value), `Settlement ${hash} did not credit ${account} with ${value} ${asset.name}.`);
        requireState(!finishing || tx.Account === escrow.destination || credited(meta, tx.Account, asset).isZero(),
          `Settlement ${hash} credited its sender.`);
        escrow.settlement.credited = { account, value: received.toFixed() };
      }
      const totals = activity.get(escrow.owner)!;
      totals[escrow.state] = totals[escrow.state].plus(value);
    }
  }

  requireState(liveApprovals.length === approvals.size && [...approvals.keys()].every((cellId) =>
    liveApprovals.some(({ AuthorizeCredentials: credentials }) => credentials?.length === 1 &&
      credentials[0].Credential.Issuer === addresses.authority && credentials[0].Credential.CredentialType === residentType(cellId),
    )), 'ClaimGate approval history differs from its live objects.');

  if (single) {
    requireState(!byHash.has(single.hash), `The single-source attempt ${single.hash} appeared in a validated ledger.`);
  }
  const perDonor = donors.map((role, i) => {
    const owner = addresses[role];
    const grants = [...escrows.values()].filter((escrow) => escrow.owner === owner);
    const live = donorObjects[i].filter((object) => object.LedgerEntryType === 'Escrow' && object.Account === owner);
    const open = grants.filter((escrow) => escrow.state === 'stillLocked');
    requireState(live.length === open.length, `Live escrow count mismatch for ${role}.`);
    const totals = activity.get(owner)!;
    for (const object of live) {
      const escrow = open.find(({ index }) => index === object.index);
      requireState(escrow, `Unexplained live escrow ${object.index} for ${role}.`);
      totals.stillLocked = totals.stillLocked.plus(objectValue({ ...object }, escrow, asset));
    }
    const sum = totals.paid.plus(totals.returned).plus(totals.stillLocked);
    requireState(totals.locked.eq(sum), `Conservation mismatch for ${role}: ${totals.locked.toFixed()} versus ${sum.toFixed()} ${asset.name}.`);
    const { locked, paid, returned, stillLocked } = totals;
    return {
      role, owner, locked: locked.toFixed(), paid: paid.toFixed(), returned: returned.toFixed(),
      stillLocked: stillLocked.toFixed(), escrows: grants,
    };
  });
  const approvedCells = Object.fromEntries(approvals);
  const repeatEvent = perDonor.flatMap(({ role, escrows: grants }) => grants.filter(({ event }) => event === repeatEventId).map((escrow) => ({
    donor: role, owner: escrow.owner, destination: escrow.destination, escrow: escrow.hash, amount: escrow.amount,
    priorAwarded: escrow.priorAwarded!, priorFrom: refsText(escrow.priorItems!), state: escrow.state, settlement: escrow.settlement,
  })));
  return { snapshot, asset, gate, approvedCells, claims, claimAttempts, perDonor,
    blockCards: blockReceipts(evidence, approvedCells, single), ...(repeatEvent.length ? { repeatEvent } : {}) };
}

export function printConservation(audit: Awaited<ReturnType<typeof verifyRun>>, print = console.log) {
  print(`Verified at ledger ${audit.snapshot.index}. Approved blocks ${Object.keys(audit.approvedCells).join(', ')}. ${audit.claims.length} validated claims including duplicates.`);
  print(`Donor          Locked    Paid    Returned    Still locked (${audit.asset.name})`);
  for (const { role, locked, paid, returned, stillLocked } of audit.perDonor) {
    print(`${role.padEnd(15)}${locked.padStart(6)}${paid.padStart(8)}${returned.padStart(12)}${stillLocked.padStart(16)}`);
  }
}

export function printRepeatEvent(audit: Awaited<ReturnType<typeof verifyRun>>, print = console.log) {
  if (!audit.repeatEvent) return;
  print(`Second event (${audit.asset.name}), a synthetic second event. Each amount is checked against the household cap minus priorAwarded from the ledger.`);
  for (const row of audit.repeatEvent) {
    const settled = row.settlement ? `${row.state} by ${row.settlement.submittedBy} (${row.settlement.hash}), credited ${row.settlement.credited?.value} to ${row.settlement.credited?.account}` : row.state;
    print(`${row.donor.padEnd(11)}${row.amount.padStart(4)} priorAwarded ${row.priorAwarded} escrow ${row.escrow} ${settled}`);
  }
}

type Held = { currency?: unknown; issuer?: unknown } | undefined;

// A written report must name the mode's issuer and currency on every escrow and on the run's asset.
export function verifyReportAssets(evidence: PublicEvidence, mode: Mode, report: unknown) {
  const asset = assetFor(mode, evidence.addresses.issuer);
  const record = report as { mode?: unknown; asset?: Held; escrows?: { asset?: Held }[]; leftExpiring?: { asset?: Held };
    audit?: { asset?: Held }; repeatEvent?: { donors?: { escrow?: { asset?: Held } }[] } } | undefined;
  if (!record) return;
  const matches = (held: Held) => held?.currency === asset.currency && held.issuer === asset.issuer;
  requireState(record.mode === undefined || record.mode === mode, `The report was written for mode ${String(record.mode)}, not ${mode}.`);
  requireState(record.asset === undefined || matches(record.asset), `The report asset does not match the ${asset.name} issuer/currency pair.`);
  const secondEvent = (record.repeatEvent?.donors ?? []).flatMap(({ escrow }) => escrow ? [escrow] : []);
  for (const escrow of [...(record.escrows ?? []), ...(record.leftExpiring ? [record.leftExpiring] : []), ...secondEvent]) {
    requireState(matches(escrow.asset), `A report escrow amount does not match the ${asset.name} issuer/currency pair.`);
  }
  requireState(record.audit?.asset === undefined || matches(record.audit.asset),
    `The report audit asset does not match the ${asset.name} issuer/currency pair.`);
}
