import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Wallet } from 'xrpl';
import { blockReceipts, verifySingleSourceAttempt } from '../src/blocks.ts';
import { residentType } from '../src/eligibility.ts';
import { assetFor, grantAmount, oracleCondition, rlusdIssuer } from '../src/index.ts';
import { buildCard, evidenceHash } from '../src/evidence.ts';
import evidence from '../evidence/fixtures/core.json' with { type: 'json' };
import type { PublicEvidence } from '../src/demo.ts';

test('uses the published RLUSD pair and a distinct, case-sensitive tUSD code', () => {
  assert.deepEqual(assetFor('A', 'fallback'), {
    name: 'RLUSD', currency: '524C555344000000000000000000000000000000', issuer: rlusdIssuer,
  });
  assert.deepEqual(assetFor('B', 'fallback'), {
    name: 'tUSD', currency: '7455534400000000000000000000000000000000', issuer: 'fallback',
  });
});

test('applies donor tier, repeat top-up, prior grants, and cap', () => {
  assert.deepEqual(grantAmount({ donor: 'gov', tier: 'high', repeatDisaster: false, priorAwarded: 0 }), {
    ruleId: 'gov-v1', value: 100,
  });
  assert.equal(grantAmount({ donor: 'prefecture', tier: 'medium', repeatDisaster: true, priorAwarded: 20 }).value, 60);
  assert.equal(grantAmount({ donor: 'ngo', tier: 'high', repeatDisaster: true, priorAwarded: 10 }).value, 50);
  assert.equal(grantAmount({ donor: 'ngo', tier: 'low', repeatDisaster: false, priorAwarded: 61 }).value, 0);
  assert.throws(() => grantAmount({ donor: 'gov', tier: 'low', repeatDisaster: false, priorAwarded: -1 }));
});

test('encodes a 32-byte PREIMAGE-SHA-256 condition and fulfillment', () => {
  const secret = Buffer.alloc(32, 3);
  const { condition, fulfillment } = oracleCondition(secret);
  assert.equal(condition, `A0258020${createHash('sha256').update(secret).digest('hex').toUpperCase()}810120`);
  assert.equal(fulfillment, `A0228020${'03'.repeat(32)}`);
  assert.throws(() => oracleCondition(Buffer.alloc(31)));
});

test('rebuilds a deterministic card and rejects a modified signed reading', () => {
  const { cards, addresses } = evidence as PublicEvidence;
  const [card] = cards;
  assert.equal(evidenceHash(buildCard(card.cellId, [...card.inputs].reverse(), addresses)), evidenceHash(card));
  assert.equal(card.scoreBps, 8720);
  assert.equal(card.withoutSource.SHAKE.scoreBps, 7840);
  const changed = structuredClone(card.inputs);
  changed[0].reading.value -= 1;
  assert.throws(() => buildCard(card.cellId, changed, addresses), /Invalid SHAKE reading/);
});

test('verifies a one-source approval attempt and distinguishes it from a below-cutoff block', () => {
  const published = structuredClone(evidence) as PublicEvidence;
  const source = Wallet.generate();
  published.addresses.SHAKE = source.address;
  const cellId = published.cards[0].cellId;
  const { tx_blob, hash } = source.sign({
    TransactionType: 'DepositPreauth', Account: published.addresses.gate,
    AuthorizeCredentials: [{ Credential: { Issuer: published.addresses.authority, CredentialType: residentType(cellId) } }],
    Fee: '20', Sequence: 1, LastLedgerSequence: 10,
  }, true);
  const result = 'tefBAD_QUORUM';
  published.singleSourceAttempt = { cellId, signedTransaction: tx_blob, transaction: {
    label: 'one source for test', type: 'DepositPreauth', account: published.addresses.gate,
    hash, explorer: '', submittedAt: null, submitCode: result, result, validated: false, lastLedger: 10,
  } };
  const receipts = blockReceipts(published, {}, verifySingleSourceAttempt(published));
  const attempted = receipts.find((card) => card.cellId === cellId)!;
  assert.equal(attempted.reason, 'single-source');
  assert.deepEqual(attempted.sourceQuorum.additionalSources, ['FRAGILITY', 'REPORTS']);
  const below = receipts.find((card) => card.cellId === 'E002N000')!;
  assert.equal(below.reason, 'below-cutoff');
  assert.equal(below.sourceQuorum.canOpenAtCurrentScore, false);
  published.singleSourceAttempt.transaction.hash = '0'.repeat(64);
  assert.throws(() => verifySingleSourceAttempt(published), /receipt is invalid/);
});
