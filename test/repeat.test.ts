import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assetFor } from '../src/currency.ts';
import { assertWithinCap, checkRepeatCreation, credited, priorAwardedFromEvents, refsText, repeatGrant, repeatMemos,
  verifyRepeatReport } from '../src/repeat.ts';
import type { Event } from '../src/trail.ts';

const asset = assetFor('A', '');
const gov = 'rGOV';
const other = 'rOTHER';
const resident = 'rRESIDENT';
const iou = (value: string, issuer = asset.issuer) => ({ currency: asset.currency, issuer, value });

let counter = 0;
const event = (transaction: Record<string, unknown>, result = 'tesSUCCESS'): Event => {
  counter += 1;
  return { hash: `H${counter}`, explorer: '', ledgerIndex: counter, transactionIndex: 0,
    transaction: transaction as never, meta: { TransactionResult: result, AffectedNodes: [], TransactionIndex: 0 } };
};
const create = (sequence: number, value: string, extra: Record<string, unknown> = {}) => event({
  TransactionType: 'EscrowCreate', Account: gov, Destination: resident, Amount: iou(value), Sequence: sequence, ...extra });
const finish = (sequence: number) => event({ TransactionType: 'EscrowFinish', Account: resident, Owner: gov, OfferSequence: sequence });
const cancel = (sequence: number) => event({ TransactionType: 'EscrowCancel', Account: other, Owner: gov, OfferSequence: sequence });

test('cap math: base plus top-up is cut to the household cap minus priorAwarded', () => {
  assert.deepEqual(['gov', 'prefecture', 'ngo'].map((donor) =>
    repeatGrant({ donor: donor as 'gov', tier: 'high', priorAwarded: 0 }).value), [125, 90, 60]);
  const govTopUp = repeatGrant({ donor: 'gov', tier: 'high', priorAwarded: 100 });
  assert.deepEqual([govTopUp.value, govTopUp.cap, govTopUp.remaining, govTopUp.capBound, govTopUp.capReached], [80, 180, 80, true, false]);
  assert.equal(repeatGrant({ donor: 'prefecture', tier: 'high', priorAwarded: 70 }).value, 30);
  assert.equal(repeatGrant({ donor: 'prefecture', tier: 'high', priorAwarded: 90 }).value, 10);
  assert.equal(repeatGrant({ donor: 'ngo', tier: 'high', priorAwarded: 50 }).value, 10);
  assert.equal(repeatGrant({ donor: 'gov', tier: 'low', priorAwarded: 30 }).capBound, false);
});

test('cap math: a donor at its cap locks nothing', () => {
  const reached = repeatGrant({ donor: 'ngo', tier: 'high', priorAwarded: 60 });
  assert.deepEqual([reached.value, reached.capReached], [0, true]);
  assert.equal(repeatGrant({ donor: 'gov', tier: 'medium', priorAwarded: 200 }).value, 0);
  assert.throws(() => repeatGrant({ donor: 'gov', tier: 'high', priorAwarded: -1 }), /Invalid prior household grant total/);
});

test('over-cap amounts are rejected with the cap, the prior total and the room left', () => {
  assert.doesNotThrow(() => assertWithinCap({ donor: 'gov', amount: 80, priorAwarded: 100, label: 'x' }));
  assert.throws(() => assertWithinCap({ donor: 'gov', amount: 81, priorAwarded: 100, label: 'Event-2 escrow ABC' }),
    /Event-2 escrow ABC: 81 exceeds the gov household cap\. Cap 180 minus priorAwarded 100 leaves 80\./);
  assert.throws(() => assertWithinCap({ donor: 'ngo', amount: '1', priorAwarded: 60, label: 'x' }), /leaves 0/);
});

test('priorAwarded counts paid and still-locked escrows from the ledger, not returned or failed ones', () => {
  const events = [
    create(1, '100'), finish(1),
    create(2, '60'), cancel(2),
    create(3, '15'),
    create(4, '99', { Amount: iou('99', 'rSomeoneElse') }),
    create(5, '40', { Destination: other }),
    event({ TransactionType: 'EscrowCreate', Account: gov, Destination: resident, Amount: iou('7'), Sequence: 6 }, 'tecNO_PERMISSION'),
  ];
  const prior = priorAwardedFromEvents(events, gov, resident, asset);
  assert.equal(prior.total, 115);
  assert.deepEqual(prior.items.map(({ state, amount }) => [state, amount]), [['paid', '100'], ['stillLocked', '15']]);
  assert.equal(prior.items[0].create, 'H1');
  assert.equal(prior.items[0].finish, 'H2');
  assert.equal(refsText(prior.items), 'H1>H2,H5');
  assert.equal(priorAwardedFromEvents(events, gov, resident, asset, 'H3').total, 100);
});

test('verify recomputes priorAwarded and rejects an over-cap or mis-cited top-up', () => {
  const history = [create(1, '100'), finish(1)];
  const prior = priorAwardedFromEvents(history, gov, resident, asset);
  const memos = (over: Record<string, string> = {}) => ({ donor_rule_id: 'gov-v1', ...Object.fromEntries(repeatMemos(prior)), ...over });
  const check = (amount: string, m = memos()) => checkRepeatCreation({ events: history, hash: 'TOPUP', owner: gov, destination: resident,
    donor: 'gov', tier: 'high', amount, memos: m, asset });
  assert.equal(check('80').grant.value, 80);
  assert.throws(() => check('81'), /Event-2 escrow TOPUP: 81 exceeds the gov household cap\. Cap 180 minus priorAwarded 100 leaves 80\./);
  assert.throws(() => check('70'), /grant rule mismatch/);
  assert.throws(() => check('80', memos({ prior_awarded: '50' })), /differ from the ledger/);
  assert.throws(() => check('80', memos({ prior_refs: 'H9' })), /differ from the ledger/);
});

test('credited reads the net balance change of one account from metadata', () => {
  const node = (low: string, high: string, previous: string, final: string) => ({ ModifiedNode: {
    LedgerEntryType: 'RippleState', LedgerIndex: 'X', FinalFields: { Balance: { currency: asset.currency, issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji', value: final },
      LowLimit: { currency: asset.currency, issuer: low, value: '0' }, HighLimit: { currency: asset.currency, issuer: high, value: '10000' } },
    PreviousFields: { Balance: { currency: asset.currency, issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji', value: previous } } } });
  // The resident is the high account, so a rise in what it holds is a fall in the line balance.
  const meta = { TransactionResult: 'tesSUCCESS', TransactionIndex: 0,
    AffectedNodes: [node(asset.issuer, 'rrrrrrrrrrrrrrrrrrrrBZbvji', '-20', '-100')] } as never;
  assert.equal(credited(meta, 'rrrrrrrrrrrrrrrrrrrrBZbvji', asset).toFixed(), '80');
  assert.equal(credited(meta, 'rNobody', asset).toFixed(), '0');
});

test('the report check re-tests every event-2 escrow against the ledger and the cap', () => {
  const settled = { hash: 'F1', submittedBy: resident, credited: { account: resident, value: '80' } };
  const ledgerEscrow = (over: object = {}) => ({ hash: 'E1', owner: gov, destination: resident, amount: '80', state: 'paid', event: '2',
    priorAwarded: 100, settlement: settled, ...over });
  const audit = (over?: object) => ({ perDonor: [{ escrows: [ledgerEscrow(over)] }] }) as never;
  const row = (over: object = {}) => ({ donor: 'gov', owner: gov, plan: 'resident', priorAwarded: 100,
    escrow: { hash: 'E1', value: 80 }, finish: { hash: 'F1', submittedBy: resident }, ...over });
  const report = (over?: object) => ({ repeatEvent: { donors: [row(over)] } });
  const known = { gov, resident1: resident };
  assert.equal(verifyRepeatReport(audit(), report(), known), true);
  assert.equal(verifyRepeatReport(audit(), {}, known), false);
  assert.throws(() => verifyRepeatReport(audit(), report({ escrow: { hash: 'E1', value: 100 } }), known),
    /Event-2 escrow E1: 100 exceeds the gov household cap\. Cap 180 minus priorAwarded 100 leaves 80\./);
  assert.throws(() => verifyRepeatReport(audit(), report({ escrow: { hash: 'E1', value: 70 } }), known), /differs between the report and the ledger/);
  assert.throws(() => verifyRepeatReport(audit(), report({ escrow: { hash: 'NOPE', value: 80 } }), known), /not in the validated ledger/);
  assert.throws(() => verifyRepeatReport(audit({ settlement: { ...settled, credited: { account: other, value: '80' } } }), report(), known),
    /not paid to its fixed Destination/);
  // A helper must be a wallet with no role in the scenario.
  const helperSettled = { hash: 'F1', submittedBy: 'rHELPER', credited: { account: resident, value: '80' } };
  const helperRow = { plan: 'helper', finish: { hash: 'F1', submittedBy: 'rHELPER' } };
  assert.equal(verifyRepeatReport(audit({ settlement: helperSettled }), report(helperRow), known), true);
  assert.throws(() => verifyRepeatReport(audit({ settlement: { ...helperSettled, submittedBy: gov } }), report({ plan: 'helper', finish: { hash: 'F1', submittedBy: gov } }), known),
    /wrong kind of wallet/);
  assert.throws(() => verifyRepeatReport(audit({ settlement: helperSettled }), report({ ...helperRow, plan: 'resident' }), known), /wrong kind of wallet/);
});

test('the report check requires the keeper cancellation to return the donor its money', () => {
  const returned = { hash: 'C1', submittedBy: 'rKEEPER', credited: { account: gov, value: '10' } };
  const audit = (settlement: object = returned) => ({ perDonor: [{ escrows: [{ hash: 'E3', owner: gov, destination: resident, amount: '10',
    state: 'returned', event: '2', priorAwarded: 50, settlement }] }] }) as never;
  const report = { repeatEvent: { donors: [{ donor: 'gov', owner: gov, plan: 'expire', priorAwarded: 50, escrow: { hash: 'E3', value: 10 },
    cancel: { hash: 'C1', submittedBy: 'rKEEPER' } }] } };
  assert.equal(verifyRepeatReport(audit(), report, {}), true);
  assert.throws(() => verifyRepeatReport(audit({ ...returned, credited: { account: resident, value: '10' } }), report, {}), /not returned to its donor/);
  assert.throws(() => verifyRepeatReport(audit({ ...returned, hash: 'C9' }), report, {}), /not returned to its donor/);
});
