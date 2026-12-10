import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isValidClassicAddress, OfferCreateFlags } from 'xrpl';
import {
  asset, balance, createsAccount, crossesAmm, evidenceFile, explorer, isRlusd, ledger, lookup,
  openTestnet, roles,
} from './testnet.mjs';

async function verifyTransactions(client, rows) {
  assert.equal(new Set(rows.map(row => row.hash)).size, rows.length, 'Repeated hash');
  const entries = await Promise.all(rows.map(async row => {
    const tx = await lookup(client, row.hash);
    assert.ok(tx, `Missing validated transaction ${row.hash}`);
    assert.deepEqual({
      type: tx.tx_json.TransactionType, account: tx.tx_json.Account, hash: tx.hash,
      ledgerIndex: tx.ledger_index, engineResult: tx.meta.TransactionResult,
      validated: tx.validated, explorer: explorer(tx.hash),
    }, {
      type: row.type, account: row.account, hash: row.hash, ledgerIndex: row.ledgerIndex,
      engineResult: row.engineResult, validated: row.validated, explorer: row.explorer,
    }, `Transaction record differs for ${row.label}`);
    assert.equal(tx.meta.TransactionResult, 'tesSUCCESS', row.label);
    return [row.label, tx];
  }));
  const expected = [
    ...roles.map(role => `faucet ${role}`), 'trust donor', 'trust resident', 'buy RLUSD',
    'A create', 'A finish', 'B create', 'B cancel',
  ];
  assert.deepEqual(entries.map(([label]) => label), expected);
  return Object.fromEntries(entries);
}

function verifyEscrow(create, settle, donor, resident, settleType, actor) {
  const tx = create.tx_json;
  assert.equal(tx.TransactionType, 'EscrowCreate');
  assert.equal(tx.Account, donor);
  assert.equal(tx.Destination, resident);
  assert.ok(isRlusd(tx.Amount, '10'), 'Expected 10 RLUSD in EscrowCreate');

  const created = create.meta.AffectedNodes.map(node => node.CreatedNode)
    .find(node => node?.LedgerEntryType === 'Escrow');
  assert.ok(created, 'Expected an Escrow ledger entry');
  assert.ok(isRlusd(created.NewFields.Amount, '10'), 'Wrong amount in the Escrow ledger entry');
  assert.equal(settle.tx_json.TransactionType, settleType);
  assert.equal(settle.tx_json.Account, actor);
  assert.equal(settle.tx_json.Owner, donor);
  assert.equal(settle.tx_json.OfferSequence, tx.Sequence);
  const removed = settle.meta.AffectedNodes.map(node => node.DeletedNode)
    .find(node => node?.LedgerEntryType === 'Escrow' && node.LedgerIndex === created.LedgerIndex);
  assert.ok(removed && isRlusd(removed.FinalFields.Amount, '10'), 'Settlement did not remove the same 10 RLUSD escrow');
}

async function verify(client, evidence) {
  assert.equal(evidence.networkId, 1);
  assert.deepEqual(evidence.asset, asset);
  const tx = await verifyTransactions(client, evidence.transactions);
  assert.equal(evidence.status, 'done');
  const { donor, resident, operator, keeper } = evidence.addresses;
  const addresses = roles.map(role => evidence.addresses[role]);
  assert.ok(addresses.every(isValidClassicAddress) && new Set(addresses).size === 4, 'Expected four distinct role addresses');

  for (const role of roles) {
    const funding = tx[`faucet ${role}`];
    const address = evidence.addresses[role];
    assert.equal(funding.tx_json.TransactionType, 'Payment');
    assert.equal(funding.tx_json.Destination, address);
    assert.ok(createsAccount(funding, address), `Faucet payment did not create ${role}`);
  }
  for (const role of ['donor', 'resident']) {
    const trust = tx[`trust ${role}`].tx_json;
    assert.equal(trust.TransactionType, 'TrustSet');
    assert.equal(trust.Account, evidence.addresses[role]);
    assert.ok(isRlusd(trust.LimitAmount, '100'), `Wrong trust line for ${role}`);
  }
  console.log(`PASS ${evidence.transactions.length} validated transactions, all tesSUCCESS (including 4 faucet payments and 2 trust lines)`);

  const { 'buy RLUSD': buy, 'A create': createA, 'A finish': finish, 'B create': createB, 'B cancel': cancel } = tx;
  assert.equal(buy.tx_json.TransactionType, 'OfferCreate');
  assert.equal(buy.tx_json.Account, donor);
  assert.ok(isRlusd(buy.tx_json.TakerPays, '25') && buy.tx_json.TakerGets === '30000000');
  assert.ok((buy.tx_json.Flags & OfferCreateFlags.tfFillOrKill) !== 0);
  const { result: pool } = await client.request({
    command: 'amm_info', asset: { currency: 'XRP' }, asset2: asset, ledger_index: evidence.preflight.ledgerIndex,
  });
  assert.equal(pool.validated, true);
  assert.equal(pool.ledger_index, evidence.preflight.ledgerIndex);
  assert.equal(pool.amm.account, evidence.preflight.ammAccount);
  assert.ok(crossesAmm(buy, pool.amm.account), 'Offer did not change the AMM RLUSD trust line');

  verifyEscrow(createA, finish, donor, resident, 'EscrowFinish', operator);
  verifyEscrow(createB, cancel, donor, resident, 'EscrowCancel', keeper);
  const [finishLedger, lockLedger, cancelLedger] = await Promise.all([
    ledger(client, finish.ledger_index), ledger(client, createB.ledger_index), ledger(client, cancel.ledger_index),
  ]);
  assert.ok(finishLedger.parentCloseTime > createA.tx_json.FinishAfter &&
    finishLedger.parentCloseTime < createA.tx_json.CancelAfter, 'Escrow A settled outside its finish window');
  assert.ok(cancelLedger.parentCloseTime > createB.tx_json.CancelAfter, 'Escrow B canceled before expiry');
  const lockSeconds = createB.tx_json.CancelAfter - lockLedger.closeTime;
  assert.ok(lockSeconds > 0 && lockSeconds <= 90, 'Escrow B was not locked before its deadline');

  const aBefore = [createA.ledger_index, finish.ledger_index - 1];
  const bBefore = [finish.ledger_index, createB.ledger_index - 1];
  const checks = [
    ['donorAfterSwap', 'donor', '25', buy.ledger_index],
    ['residentBeforeFinish', 'resident', '0', ...aBefore],
    ['residentAfterFinish', 'resident', '10', finish.ledger_index],
    ['operatorBeforeFinish', 'operator', '0', ...aBefore],
    ['operatorAfterFinish', 'operator', '0', finish.ledger_index],
    ['donorBeforeLock', 'donor', '15', ...bBefore],
    ['donorAfterLock', 'donor', '5', createB.ledger_index],
    ['donorAfterReturn', 'donor', '15', cancel.ledger_index],
  ];
  assert.equal(Object.keys(evidence.balances).length, checks.length);
  await Promise.all(checks.map(async ([name, role, expected, earliest, latest = earliest]) => {
    const snapshot = evidence.balances[name];
    assert.ok(snapshot && snapshot.role === role && snapshot.account === evidence.addresses[role], name);
    assert.ok(Number.isInteger(snapshot.ledgerIndex) && snapshot.ledgerIndex >= earliest &&
      snapshot.ledgerIndex <= latest, `Wrong snapshot ledger for ${name}`);
    const actual = await balance(client, snapshot.account, snapshot.ledgerIndex);
    assert.equal(actual, snapshot.value, `Balance snapshot differs for ${name}`);
    assert.equal(actual, expected, `Unexpected RLUSD balance for ${name}`);
  }));

  console.log('PASS Donor acquired 25 RLUSD from the XRP/RLUSD AMM');
  console.log('PASS Escrow A: operator finished 10 RLUSD; resident 0 -> 10, operator 0 -> 0');
  console.log(`PASS Escrow B: keeper canceled 10 RLUSD after expiry; donor 15 -> 5 -> 15 (${lockSeconds}s from creation ledger close to expiry)`);
  console.log(`PASS ${checks.length} historical RLUSD balance snapshots matched`);
}

let client;
try {
  const evidence = JSON.parse(await readFile(evidenceFile, 'utf8'));
  client = await openTestnet();
  await verify(client, evidence);
} catch (error) {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
} finally {
  await client?.disconnect();
}
