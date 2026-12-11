import { donors } from './accounts.ts';
import type { Addresses, Wallets } from './accounts.ts';
import { attackEscrow, expectCode, recordAttack } from './attacks.ts';
import type { Attack, OpenEscrow } from './attacks.ts';
import { configureCurrency } from './currency.ts';
import type { Asset, Mode } from './currency.ts';
import type { RlusdPlan } from './funding.ts';
import { damageSource, getCellIds } from './damage.ts';
import { anchorEvidence, evidenceHash } from './evidence.ts';
import type { EvidenceCard } from './evidence.ts';
import { approveCell, claimCell, configureGate, firstClaim, gateInfo, issueResidence, retireResidence, submitClaim } from './eligibility.ts';
import { createAllocation, finishEscrow, planAllocation, revertExpired } from './escrow.ts';
import { accountHistory, Ledger, ledgerHead, ReliefError, waitPast } from './ledger.ts';
import { fundTestnetWallet } from './accounts.ts';
import { presignClaim, type OfflineClaimReport } from './offline.ts';
import { Wallet as XrplWallet } from 'xrpl';
import type { TxRecord } from './ledger.ts';
import { decodeMemos } from './trail.ts';
import { collectWeather, plannedWeather, weatherAnchorMemos, weatherCustody, type WeatherEvidence } from './weather-policy.ts';
import type { WeatherMarket } from './weather-market.ts';
import { createBuyer } from './x402/buyer.ts';
import { FACILITATOR } from './x402/ledger.ts';
import type { WellbianSchedule } from './x402/weather.ts';
import { rippleTimeToISOTime, type Wallet } from 'xrpl';

export type PublicEvidence = {
  schemaVersion: 2; networkID: 1; addresses: Addresses;
  damageSource?: 'tokyo-open-data';
  startLedger: { index: number; hash: string }; cards: (EvidenceCard & { weather?: WeatherEvidence })[];
  weatherMarket?: WeatherMarket;
  submittedAttempts?: TxRecord[];
  attackCredentials?: Record<string, string>;
  singleSourceAttempt?: { cellId: string; signedTransaction: string; transaction: TxRecord };
};

class ClaimAlreadyUsed extends ReliefError {}

async function disburseClaim(
  ledger: Ledger, evidence: PublicEvidence, asset: Asset, wallets: Wallets,
  payment: Pick<TxRecord, 'hash' | 'account'>, donorRoles: readonly (typeof donors)[number][], expiresIn = 120,
): Promise<OpenEscrow[]> {
  const { addresses, startLedger, cards } = evidence;
  const first = await firstClaim(ledger.client, addresses.gate, payment.account, startLedger.index);
  if (!first) throw new ReliefError('No qualifying validated claim at ClaimGate.');
  if (first.hash !== payment.hash) throw new ClaimAlreadyUsed('Only the earliest successful claim per resident address is eligible.');
  const cellId = await claimCell(ledger.client, addresses, first);
  const approvedCard = cards.find((item) => item.cellId === cellId && item.decision === 'approved');
  if (!approvedCard) throw new ReliefError('The claim does not match an approved evidence card.');
  const head = await ledgerHead(ledger.client);
  return Promise.all(donorRoles.map(async (role) => {
    const { transactions, minAvailable } = await accountHistory(ledger.client, addresses[role], first.ledgerIndex, head.index);
    if (minAvailable > first.ledgerIndex) throw new ReliefError('Donor history is incomplete.');
    const alreadyCreated = transactions.some(({ tx_json, meta }) => tx_json?.TransactionType === 'EscrowCreate' &&
      tx_json.Account === addresses[role] && typeof meta === 'object' && meta.TransactionResult === 'tesSUCCESS' &&
      decodeMemos(tx_json).claim_tx === first.hash);
    if (alreadyCreated) throw new ClaimAlreadyUsed(`${role} already issued an escrow for the first claim.`);
    const { weather, ...structural } = approvedCard;
    const allocation = await planAllocation(ledger, asset, addresses[role], first.resident, {
      donor: role, tier: approvedCard.tier, repeatDisaster: false, priorAwarded: 0,
    }, evidenceHash(structural), { expiresIn, claimHash: first.hash });
    const result = await createAllocation(ledger, wallets[role], allocation);
    return {
      ...allocation, hash: result.hash, sequence: result.sequence, lastLedger: result.lastLedger,
      escrowIndex: result.escrowIndex,
    };
  }));
}

export async function runDemo(
  ledger: Ledger, wallets: Wallets, addresses: Addresses, report: Record<string, unknown>,
  attacks: Attack[], publishEvidence: (evidence: PublicEvidence) => void,
  openMarket: () => Promise<{ market: WeatherMarket; buyer: Wallet; origin: string }>,
  operator: Wallet, leaveExpiring?: number, wellbian?: WellbianSchedule,
  currencyMode: { mode: Mode; plan?: RlusdPlan } = { mode: 'B' }, repeatEvent = false,
) {
  const { authority, gate } = wallets;
  const source = damageSource();
  const [high, medium, withheld, singleSource] = getCellIds(source);
  const startLedger = await ledgerHead(ledger.client);
  ledger.note('1. Sign and anchor the three earthquake sources for each block');
  const [currency, structuralCards] = await Promise.all([
    configureCurrency(ledger, wallets, currencyMode.mode, currencyMode.plan),
    anchorEvidence(ledger, wallets, addresses, source),
    configureGate(ledger, wallets),
  ]);
  if (currency.status !== 'ready') throw new ReliefError(`Mode ${currencyMode.mode} currency setup failed.`);
  const { asset } = currency;
  const cards = structuralCards.map((card) => ({
    ...card, weather: plannedWeather(card.cellId,
      card.decision === 'approved' && card.cellId !== singleSource, wellbian?.slots),
  }));
  const evidence: PublicEvidence = { schemaVersion: 2, networkID: 1, addresses, startLedger, cards };
  if (source === 'tokyo-open-data') evidence.damageSource = source;
  const publish = () => {
    evidence.submittedAttempts = ledger.transactions.filter((tx) => !tx.validated && tx.result !== null);
    publishEvidence(evidence);
  };
  publish();
  report.asset = asset;
  if (currency.purchases.length) report.rlusdPurchases = currency.purchases;
  ledger.note('2. Open two blocks, withhold one below the score cutoff, and test one signature on the fourth');
  report.approvals = [];
  for (const [i, card] of cards.filter(({ cellId, decision }) => decision === 'approved' && cellId !== singleSource).entries()) {
    const signers = i === 0 ? [wallets.SHAKE, wallets.FRAGILITY] : [wallets.FRAGILITY, wallets.REPORTS];
    const approval = await approveCell(ledger, wallets, card.cellId, signers);
    (report.approvals as unknown[]).push({ cellId: card.cellId, signers: signers.map(({ address }) => address), tx: approval.hash });
    expectCode(approval, 'tesSUCCESS');
  }
  const { signedTransaction, ...single } = await approveCell(ledger, wallets, singleSource, [wallets.SHAKE]);
  recordAttack(attacks, 'single source approval', single, 'The rippled submit RPC rejected the multisigned approval. The signature weight was 1 and the quorum was 2.');
  expectCode(single, 'tefBAD_QUORUM');
  evidence.singleSourceAttempt = { cellId: singleSource, signedTransaction, transaction: attacks.at(-1)!.transaction };
  report.gate = await gateInfo(ledger.client, addresses.gate, (await ledgerHead(ledger.client)).index);

  publish();
  ledger.note('3. Issue residence credentials and submit claims through ClaimGate');
  const firstID = await issueResidence(ledger, authority, wallets.resident1, high);
  const secondID = await issueResidence(ledger, authority, wallets.resident2, medium);
  const offlineClaim = process.env.OFFLINE_CLAIM === '1';
  const presigned = offlineClaim ? await presignClaim(ledger, gate.address, wallets.resident2, secondID) : undefined;
  const helper = offlineClaim ? XrplWallet.generate() : undefined;
  if (helper) await fundTestnetWallet(ledger, helper, 'shelter helper');
  const outsideID = await issueResidence(ledger, authority, wallets.outside, withheld);
  const unacceptedID = await issueResidence(ledger, authority, wallets.unaccepted, high, false);
  evidence.attackCredentials = { first: firstID, outside: outsideID, unaccepted: unacceptedID };
  const expiration = (await ledgerHead(ledger.client)).time + 28;
  const expiredID = await issueResidence(ledger, authority, wallets.expired, high, true, expiration);
  report.credentialExpiration = expiration;

  const [first, second, outside, noCred, unaccepted] = await Promise.all([
    submitClaim(ledger, gate.address, wallets.resident1, 'claim eligible resident in approved cell', firstID),
    presigned ? ledger.relay('claim second eligible resident in approved cell (pre-signed on a Ticket, sent by a shelter helper)', presigned.signedClaim)
      : submitClaim(ledger, gate.address, wallets.resident2, 'claim second eligible resident in approved cell', secondID),
    submitClaim(ledger, gate.address, wallets.outside, 'attack claim credential for non-approved cell', outsideID),
    submitClaim(ledger, gate.address, wallets.uncredentialed, 'claim without credential'),
    submitClaim(ledger, gate.address, wallets.unaccepted, 'claim with issued but unaccepted credential', unacceptedID),
  ]);
  recordAttack(attacks, 'ineligible claimant', outside, 'Ledger rejected a valid credential for a non-approved cell.');
  expectCode(first, 'tesSUCCESS');
  expectCode(second, 'tesSUCCESS');
  const retired = await retireResidence(ledger, authority, first.account, high, firstID);
  await retireResidence(ledger, authority, second.account, medium, secondID);
  expectCode(outside, 'tecNO_PERMISSION');
  expectCode(noCred, 'tecNO_PERMISSION');
  expectCode(unaccepted, 'tecBAD_CREDENTIALS');
  await waitPast(ledger.client, expiration);
  const expired = await submitClaim(ledger, gate.address, wallets.expired, 'claim with expired accepted credential', expiredID);
  expectCode(expired, 'tecEXPIRED');
  report.claimTests = Object.fromEntries([first, second, outside, noCred, unaccepted, expired].map((tx) => [
    tx.label, { result: tx.result, hash: tx.hash, explorer: tx.explorer, validated: tx.validated, ledgerIndex: tx.ledgerIndex },
  ]));

  const duplicate = await submitClaim(ledger, gate.address, wallets.resident1, 'attack second claim by same resident', firstID);
  expectCode(duplicate, 'tecBAD_CREDENTIALS');
  recordAttack(attacks, 'duplicate claim', duplicate, 'XRPL rejected the repeat claim after the issuer deleted its credential.', {
    credentialID: firstID,
    firstClaim: first.hash,
    credentialDelete: { hash: retired.hash, ledgerIndex: retired.ledgerIndex, explorer: retired.explorer },
  });

  publish();
  const { market: accounts, buyer: weatherBuyer, origin } = await openMarket();
  const market = wellbian ? { ...accounts, wellbian } : accounts;
  const buyer = createBuyer({ origin, wallet: weatherBuyer, vendorAddress: market.vendor, ledger: ledger.client,
    asset: market.asset, wellbian });
  evidence.weatherMarket = market;
  report.weatherMarket = market;
  publish();

  ledger.note('4. Donors lock and pay the base grants');
  const paid = await disburseClaim(ledger, evidence, asset, wallets, first, leaveExpiring ? ['gov', 'prefecture'] : donors);
  const [returnEscrow, secondPrefecture] = await disburseClaim(ledger, evidence, asset, wallets, second, ['gov', 'prefecture']);
  const escrows = [...paid, returnEscrow, secondPrefecture];
  report.escrows = escrows;
  await attackEscrow(ledger, attacks, paid[0], returnEscrow, operator);
  for (const escrow of paid.slice(1)) await finishEscrow(ledger, escrow, wallets.resident1);
  const secondPay = await finishEscrow(ledger, secondPrefecture, helper ?? wallets.resident2,
    helper ? { label: 'shelter helper finishes the prefecture grant for the offline resident' } : {});
  if (presigned && helper) {
    report.offlineClaim = {
      ...presigned, helper: helper.address,
      relay: { hash: second.hash, result: second.result, ledgerIndex: second.ledgerIndex,
        note: 'The demo script sent the signed bytes in the role of a shelter helper, without the resident wallet. The ledger records the resident as the sender; who relayed them is not on the ledger.' },
      pay: { hash: secondPay.hash, submittedBy: helper.address, ledgerIndex: secondPay.ledgerIndex, owner: secondPrefecture.owner },
    } satisfies OfflineClaimReport;
  }
  publish();

  ledger.note('5. Prefecture locks the conditional weather top-ups before the buyer requests readings');
  const topUps = new Map<string, OpenEscrow[]>();
  const custody = weatherCustody(weatherBuyer);
  for (const claim of [first, second]) {
    const firstPayment = await firstClaim(ledger.client, addresses.gate, claim.account, startLedger.index);
    if (!firstPayment || firstPayment.hash !== claim.hash) throw new ReliefError('Weather allocation requires the first eligible claim.');
    const cellId = await claimCell(ledger.client, addresses, firstPayment);
    const card = cards.find((item) => item.cellId === cellId && item.decision === 'approved');
    if (!card) throw new ReliefError('Weather allocation requires an opened block.');
    const { weather, ...structural } = card;
    if (!weather.checks.some(({ plan }) => plan.forecastExposure)) continue;
    const condition = custody.newCondition();
    const allocation = await planAllocation(ledger, asset, addresses.prefecture, claim.account, {
      donor: 'prefecture', tier: card.tier, repeatDisaster: false, priorAwarded: 0,
    }, evidenceHash(structural), {
      condition, expiresIn: 150, claimHash: claim.hash, weatherPlanHash: evidenceHash(weather.checks.map(({ plan }) => plan)),
    });
    const creation = await createAllocation(ledger, wallets.prefecture, allocation);
    const escrow = { ...allocation, hash: creation.hash, sequence: creation.sequence,
      lastLedger: creation.lastLedger, escrowIndex: creation.escrowIndex };
    escrows.push(escrow);
    topUps.set(cellId, [...(topUps.get(cellId) ?? []), escrow]);
  }

  ledger.note('6. Buy weather close to the threshold and anchor each paid reading pair');
  report.weatherFacilitator = FACILITATOR;
  const weatherResults = [];
  const expiring: OpenEscrow[] = [];
  let released = 0;
  for (const card of cards) {
    const checks = await collectWeather(ledger, buyer, market, card.weather);
    card.weather = { checks };
    if (checks.some(({ plan }) => plan.buy)) {
      const anchor = await ledger.submit(`anchor weather evidence ${card.cellId}`, weatherBuyer, {
        TransactionType: 'AccountSet', Account: market.buyer, Memos: weatherAnchorMemos(card.cellId, checks),
      });
      card.weather.anchor = anchor.hash;
    }
    publish();
    const confirmed = checks.some(({ plan, outcome }) => plan.forecastExposure && outcome === 'confirmed');
    weatherResults.push({ cellId: card.cellId, confirmed, ...card.weather });
    for (const escrow of topUps.get(card.cellId) ?? []) {
      if (!confirmed) {
        expiring.push(escrow);
        ledger.note(`${card.cellId} ${checks.filter(({ plan }) => plan.buy).map(({ outcome }) => outcome).join(', ')}. Top-up will expire.`);
        continue;
      }
      await waitPast(ledger.client, escrow.finishAfter);
      const missing = await ledger.attempt('attack finish weather top-up without preimage', operator, {
        TransactionType: 'EscrowFinish', Account: operator.address, Owner: escrow.owner, OfferSequence: escrow.sequence,
      });
      recordAttack(attacks, 'weather finish without preimage', missing, 'Ledger required the matching crypto-condition fulfillment.');
      expectCode(missing, 'tecCRYPTOCONDITION_ERROR');
      await custody.release(ledger, escrow, card.cellId);
      released++;
    }
  }
  report.weather = weatherResults;
  report.weatherReturns = [];
  ledger.note(wellbian ? '7. Wait for expiry and have the bystander return unconfirmed top-ups and the unclaimed base grant' :
    '7. Wait for expiry and have the bystander return the disputed top-up and unclaimed base grant');
  for (const escrow of expiring) {
    const returned = await revertExpired(ledger, escrow, wallets.keeper);
    if (returned.returned !== String(escrow.value)) throw new ReliefError('Weather cancellation returned an unexpected amount.');
    (report.weatherReturns as unknown[]).push({ ...returned, owner: escrow.owner, submittedBy: wallets.keeper.address });
    ledger.note(`Bystander returned ${returned.returned} ${asset.name} to the prefecture at ledger ${returned.afterLedger}.`);
  }
  const keeper = await revertExpired(ledger, returnEscrow, wallets.keeper);
  if (keeper.returned !== String(returnEscrow.value)) throw new ReliefError('Keeper cancellation returned an unexpected amount.');
  report.keeper = { ...keeper, donor: returnEscrow.owner, submittedBy: wallets.keeper.address };
  ledger.note(`Keeper returned ${keeper.returned} ${asset.name}. Donor spendable ${asset.name} ${keeper.before} → ${keeper.after}.`);
  if (leaveExpiring !== undefined) {
    const [grant] = await disburseClaim(ledger, evidence, asset, wallets, first, ['ngo'], leaveExpiring);
    escrows.push(grant);
    report.leftExpiring = grant;
    ledger.note(`Left ${grant.value} ${asset.name} locked by the NGO until ${rippleTimeToISOTime(grant.cancelAfter)}. Run npm run keeper -- --new-wallet after expiry.`);
  }
  publish();
  if (!wellbian && (released !== 1 || expiring.length !== 1 || !weatherResults.some(({ checks }) =>
    checks.some(({ outcome }) => outcome === 'disagreement')))) {
    throw new ReliefError('The scripted weather scenario needs one confirmed pair and one disagreement.');
  }
  if (repeatEvent) {
    const { runRepeatEvent } = await import('./repeat.ts');
    await runRepeatEvent({ ledger, wallets, addresses, asset, cards, startLedger, claim: first, report });
    publish();
  }
  return evidence;
}
