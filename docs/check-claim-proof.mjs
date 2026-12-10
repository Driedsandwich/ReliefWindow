import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connectTestnet, Ledger } from '../src/ledger.ts';

const report = JSON.parse(readFileSync(new URL('../attacks_report.json', import.meta.url), 'utf8'));
const evidence = JSON.parse(readFileSync(new URL('../evidence/tokyo.json', import.meta.url), 'utf8'));
assert.equal(report.gate, evidence.addresses.gate);
const proof = report.attacks.find(({ attack }) => attack === 'duplicate claim');
assert.ok(proof?.details?.credentialDelete, 'Run the current demo to produce a credential retirement receipt.');

const { client, endpoint } = await connectTestnet();
try {
  const ledger = new Ledger(client);
  const { firstClaim, credentialDelete, credentialID } = proof.details;
  const hashes = [firstClaim, credentialDelete.hash, proof.transaction.hash];
  const results = await Promise.all(hashes.map((hash) => ledger.lookup(hash)));
  for (const tx of results) assert.equal(tx?.validated, true);
  const [first, deletion, repeat] = results;
  assert.ok(first.ledger_index < deletion.ledger_index && deletion.ledger_index < repeat.ledger_index);
  assert.equal(deletion.ledger_index, credentialDelete.ledgerIndex);
  assert.equal(repeat.ledger_index, proof.transaction.ledgerIndex);
  assert.equal(first.meta.TransactionResult, 'tesSUCCESS');
  assert.equal(first.meta.delivered_amount, '1');
  assert.equal(deletion.meta.TransactionResult, 'tesSUCCESS');
  assert.equal(repeat.meta.TransactionResult, 'tecBAD_CREDENTIALS');

  for (const { tx_json: tx } of [first, repeat]) {
    assert.equal(tx.TransactionType, 'Payment');
    assert.equal(tx.Account, first.tx_json.Account);
    assert.equal(tx.Destination, report.gate);
    assert.equal(tx.DeliverMax ?? tx.Amount, '1');
    assert.deepEqual(tx.CredentialIDs, [credentialID]);
  }
  assert.equal(deletion.tx_json.TransactionType, 'CredentialDelete');
  assert.equal(deletion.tx_json.Account, evidence.addresses.authority);
  assert.equal(deletion.tx_json.Subject, first.tx_json.Account);
  assert.ok(deletion.meta.AffectedNodes.some(({ DeletedNode }) =>
    DeletedNode?.LedgerEntryType === 'Credential' && DeletedNode.LedgerIndex === credentialID));

  console.log(`Testnet (network ID 1), ${endpoint}`);
  for (const [i, { tx_json, ledger_index, meta }] of results.entries()) {
    console.log(`${tx_json.TransactionType} ${meta.TransactionResult} | validated ledger ${ledger_index} | ${hashes[i]}`);
  }
  console.log('Same resident, gate, one-drop amount, and credential. The intervening transaction deleted that credential.');
} finally {
  await client.disconnect();
}
