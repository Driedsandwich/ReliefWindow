import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sign } from 'ripple-keypairs';
import { decode, Wallet, type Client } from 'xrpl';
import { sources } from '../src/accounts.ts';
import type { Addresses, Wallets } from '../src/accounts.ts';
import { decodeMesh, getCellIds, selectTokyoCells, tokyoCells } from '../src/damage.ts';
import type { PublicEvidence } from '../src/demo.ts';
import { residentType } from '../src/eligibility.ts';
import { anchorEvidence, canonical, evidenceHash, incident } from '../src/evidence.ts';
import { hex, type Ledger } from '../src/ledger.ts';
import { verifyEvidenceCards, verifyRun } from '../src/verify.ts';
import { weatherPlans } from '../src/weather-policy.ts';
import { isCell, isReliefWeatherCell, makeReading } from '../src/x402/weather.ts';

const expected = [
  ['533946550905', 100, 58, 76, 8260, 'approved', 'high'],
  ['533946551003', 100, 56, 64, 7960, 'approved', 'medium'],
  ['533946550506', 94, 2, 45, 5660, 'withheld', 'low'],
  ['533946550907', 95, 61, 58, 7740, 'approved', 'medium'],
] as const;
const wallets = Object.fromEntries(sources.map((source, i) => [source, Wallet.fromEntropy(Buffer.alloc(16, i + 1))])) as Wallets;

test('decodes the 50 m mesh and matches every stored corner', () => {
  const { sw_lat, sw_lon, ne_lat, ne_lon } = decodeMesh('533946550905');
  assert.deepEqual([sw_lat, sw_lon, ne_lat, ne_lon].map((value) => +value.toFixed(6)),
    [35.712083, 139.815625, 35.7125, 139.81625]);
  for (const { cell } of tokyoCells) {
    const { Y, X, sw_lat, sw_lon, ne_lat, ne_lon } = cell;
    assert.deepEqual(decodeMesh(cell.mesh_code), { Y, X, sw_lat, sw_lon, ne_lat, ne_lon });
  }
  assert.throws(() => decodeMesh('533946552005'), /Invalid 50 m mesh/);
});

test('calculates both source points on three cells and uses only known classes for eligibility', () => {
  const examples = ['533946550905', '533946550506', '533946551004'].map((code) =>
    tokyoCells.find(({ cell }) => cell.mesh_code === code)!);
  assert.deepEqual(examples.map(({ SHAKE, FRAGILITY, eligible }) => [SHAKE, FRAGILITY, eligible]),
    [[100, 58, true], [94, 2, true], [100, 76, false]]);
  assert.equal(examples[2].knownCount, 3);
});

async function evidenceFixture(): Promise<PublicEvidence> {
  const addresses = Object.fromEntries(sources.map((source) => [source, wallets[source].address])) as Addresses;
  addresses.gate = Wallet.fromEntropy(Buffer.alloc(16, 4)).address;
  addresses.authority = Wallet.fromEntropy(Buffer.alloc(16, 5)).address;
  const ledger = { async submit(label: string) { return { hash: evidenceHash(label) }; } } as unknown as Ledger;
  const cards = await anchorEvidence(ledger, wallets, addresses, 'tokyo-open-data');
  const { cellId } = cards[3];
  const { tx_blob, hash } = wallets.SHAKE.sign({
    TransactionType: 'DepositPreauth', Account: addresses.gate,
    AuthorizeCredentials: [{ Credential: { Issuer: addresses.authority, CredentialType: residentType(cellId) } }],
    Fee: '20', Sequence: 1, LastLedgerSequence: 10,
  }, true);
  const result = 'tefBAD_QUORUM';
  return { schemaVersion: 2, networkID: 1, damageSource: 'tokyo-open-data',
    addresses, startLedger: { index: 1, hash: '0'.repeat(64) }, cards,
    singleSourceAttempt: { cellId, signedTransaction: tx_blob, transaction: {
      label: 'fixture single-source attempt', type: 'DepositPreauth', account: addresses.gate,
      hash, explorer: null, submittedAt: null, submitCode: result, result, validated: false, lastLedger: 10,
    } },
  };
}

test('selects the expected four roles and rebuilds the signed scores', async () => {
  const evidence = await evidenceFixture();
  assert.deepEqual(selectTokyoCells().map(({ cell }) => cell.mesh_code), expected.map(([id]) => id));
  const { rebuiltCards, single } = verifyEvidenceCards(evidence);
  assert.deepEqual([...rebuiltCards.values()].map(({ card }) => [
    card.cellId, ...card.inputs.map(({ reading }) => reading.value), card.scoreBps, card.decision, card.tier,
  ]), expected);
  assert.equal(single?.cellId, expected[3][0]);
  for (const { tokyoData, inputs } of evidence.cards) {
    assert.ok(tokyoData);
    const { meshCode, ruleVersion } = tokyoData;
    for (const { reading: { cellId, source, value, observedAt, inputHash } } of inputs) {
      assert.equal(meshCode, cellId);
      assert.equal(ruleVersion, 'tokyo-open-v1');
      assert.equal(inputHash, evidenceHash({
        incident, cellId, source, meshCode, ruleVersion, ...tokyoData[source], value, observedAt,
      }));
    }
  }
});

const offlineClient = { request() { assert.fail('Invalid evidence reached the ledger audit'); } } as unknown as Client;

for (const source of ['SHAKE', 'FRAGILITY'] as const) {
  test(`aborts the audit when a signed ${source} commitment uses a tampered raw input`, async () => {
    const evidence = await evidenceFixture();
    const card = evidence.cards[0];
    const { tokyoData } = card;
    assert.ok(tokyoData);
    if (source === 'SHAKE') tokyoData.SHAKE.rawInput.intensity += 0.001;
    else tokyoData.FRAGILITY.rawInput.areasByClass['1003'] += 0.1;
    // Re-sign the changed commitment. Both changes are small enough to keep the same points.
    const input = card.inputs.find(({ reading }) => reading.source === source)!;
    const { cellId, value, observedAt } = input.reading;
    const { meshCode, ruleVersion } = tokyoData;
    input.reading.inputHash = evidenceHash({
      incident, cellId, source, meshCode, ruleVersion, ...tokyoData[source], value, observedAt,
    });
    input.signature = sign(hex(canonical(input.reading)), wallets[source].privateKey);
    await assert.rejects(verifyRun(offlineClient, evidence), new RegExp(`Tokyo ${source} input mismatch`));
  });
}

test('aborts the audit on a wrong mesh code in the card or in its public inputs', async () => {
  const evidence = await evidenceFixture();
  evidence.cards[0].tokyoData!.meshCode = '533946550906';
  await assert.rejects(verifyRun(offlineClient, evidence), /Evidence card mismatch/);
  evidence.cards[0].cellId = '533946550906';
  await assert.rejects(verifyRun(offlineClient, evidence), /Unknown cell 533946550906/);
});

test('uses public mesh IDs in encodable credentials and in scheduled weather readings', () => {
  const [first, second, , fourth] = getCellIds('tokyo-open-data');
  const wallet = wallets.SHAKE;
  const credential = residentType(first);
  const { tx_blob } = wallet.sign({
    TransactionType: 'CredentialCreate', Account: wallet.address, Subject: wallets.REPORTS.address,
    CredentialType: credential, Fee: '12', Sequence: 1, LastLedgerSequence: 5,
  });
  assert.equal(credential.length / 2, 16);
  assert.equal(decode(tx_blob).CredentialType, credential);
  assert.equal(weatherPlans(first, true)[0].cellId, first);
  assert.equal(weatherPlans(second, true)[1].buy, true);
  assert.ok(weatherPlans(fourth, false).every(({ buy }) => !buy));
  assert.ok(isCell(first) && isReliefWeatherCell(first));
  const reading = makeReading(first, 'rain', 'invoice', 'payment', 'first');
  assert.equal(reading.cellId, first);
  assert.equal(reading.value, 12);
});
