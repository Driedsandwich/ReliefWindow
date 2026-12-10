import { createHash, randomBytes } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { LedgerEntry, OfferCreateFlags, TrustSetFlags, Wallet } from 'xrpl';
import {
  asset, balance, createsAccount, crossesAmm, endpoint, evidenceFile, explorer,
  faucet, isRlusd, ledger, lookup, openTestnet, rlusd, roles, rpcCode,
} from './testnet.mjs';

const evidence = {
  run: 'x240_rlusd_1', network: 'XRPL Testnet', networkId: 1, endpoint, faucet, asset,
  startedAt: new Date().toISOString(), status: 'in progress', addresses: {},
  transactions: [], balances: {},
};
const temporary = new URL(`./.evidence-${process.pid}.tmp`, import.meta.url);
const asJson = () => `${JSON.stringify(evidence, null, 2)}\n`;

async function checkpoint() {
  await writeFile(temporary, asJson());
  await rename(temporary, evidenceFile);
}

async function preflight(client) {
  const head = await ledger(client);
  const request = options => client.request({ ...options, ledger_index: head.ledgerIndex, api_version: 2 });
  const xrp = { currency: 'XRP' };
  const [{ result: issuer }, { result: pool }, { result: book }] = await Promise.all([
    request({ command: 'account_info', account: asset.issuer }),
    request({ command: 'amm_info', asset: xrp, asset2: asset }),
    request({ command: 'book_offers', taker_gets: asset, taker_pays: xrp, limit: 1 }),
  ]);
  if ([issuer, pool, book].some(r => r.validated !== true || r.ledger_index !== head.ledgerIndex)) {
    throw new Error('Preflight did not use a single validated ledger');
  }
  const issuerFlags = issuer.account_data.Flags;
  const lockingFlag = LedgerEntry.AccountRootFlags.lsfAllowTrustLineLocking;
  evidence.preflight = {
    ...head, issuerFlags, allowTrustLineLocking: (issuerFlags & lockingFlag) !== 0,
    ammAccount: pool.amm.account, ammXrpDrops: pool.amm.amount, ammRlusd: pool.amm.amount2.value,
    tradingFee: pool.amm.trading_fee, xrpToRlusdBookEmpty: book.offers.length === 0,
  };
  await checkpoint();
  if (!evidence.preflight.allowTrustLineLocking) throw new Error('Issuer locking flag is disabled');
  if (!isRlusd(pool.amm.amount2, evidence.preflight.ammRlusd) || Number(evidence.preflight.ammRlusd) <= 25 ||
      typeof evidence.preflight.ammXrpDrops !== 'string') {
    throw new Error('Expected a liquid XRP/RLUSD AMM');
  }
  console.log(`Issuer and AMM checked at ledger ${head.ledgerIndex}`);
}

async function record(label, tx) {
  const { TransactionType: type, Account: account } = tx.tx_json;
  const row = {
    label, type, account, hash: tx.hash, ledgerIndex: tx.ledger_index,
    engineResult: tx.meta.TransactionResult, validated: true, explorer: explorer(tx.hash),
  };
  evidence.transactions.push(row);
  await checkpoint();
  console.log(`${label} ${row.engineResult} ledger ${row.ledgerIndex} ${row.hash}`);
  if (row.engineResult !== 'tesSUCCESS') throw new Error(`${label} validated with ${row.engineResult}`);
  return tx;
}

async function fund(client, role, wallet) {
  const { ledgerIndex } = await ledger(client);
  const response = await fetch(faucet, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ destination: wallet.address, xrpAmount: role === 'donor' ? '40' : '10',
      usageContext: 'ReliefWindow RLUSD escrow probe', userAgent: 'xrpl.js' }),
    signal: AbortSignal.timeout(20_000), redirect: 'error',
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Official faucet returned HTTP ${response.status} for ${role}`);
  for (let attempt = 0; attempt < 7; attempt++) {
    try {
      const { result } = await client.request({
        command: 'account_tx', account: wallet.address, ledger_index_min: ledgerIndex,
        ledger_index_max: -1, api_version: 2,
      });
      const tx = result.transactions.find(candidate => candidate.validated === true &&
        candidate.tx_json?.TransactionType === 'Payment' && candidate.tx_json.Destination === wallet.address &&
        candidate.meta?.TransactionResult === 'tesSUCCESS' && createsAccount(candidate, wallet.address));
      if (tx) return record(`faucet ${role}`, tx);
    } catch (error) {
      if (rpcCode(error) !== 'actNotFound') throw error;
    }
    await pause(10_000);
  }
  throw new Error(`Validated faucet payment was not found for ${role}`);
}

async function submit(client, label, wallet, fields) {
  const tx = await client.autofill({ ...fields, Account: wallet.address });
  const { hash, tx_blob } = wallet.sign(tx);
  const { result } = await client.request({ command: 'submit', tx_blob });
  // A preflight rejection cannot have a validated ledger index or transaction metadata.
  if (/^(tem|tel|tef(?!ALREADY$))/.test(result.engine_result)) {
    evidence.rejectedSubmission = {
      label, type: tx.TransactionType, hash, engineResult: result.engine_result, validated: false,
    };
    await checkpoint();
    throw new Error(`${label} rejected with ${result.engine_result}`);
  }
  for (let attempt = 0; attempt < 30; attempt++) {
    const validated = await lookup(client, hash);
    if (validated) return record(label, validated);
    if ((await ledger(client)).ledgerIndex > tx.LastLedgerSequence) break;
    await pause(2_500);
  }
  throw new Error(`${label} validation unresolved for ${hash}`);
}

async function snapshot(client, label, role, ledgerIndex) {
  const account = evidence.addresses[role];
  const value = await balance(client, account, ledgerIndex);
  evidence.balances[label] = { role, account, ledgerIndex, value };
  await checkpoint();
  console.log(`${label} ${value} RLUSD at ledger ${ledgerIndex}`);
  return value;
}

async function waitPast(client, time) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const head = await ledger(client);
    if (head.closeTime > time) return head;
    await pause(4_000);
  }
  throw new Error(`Validated ledger did not advance past Ripple time ${time}`);
}

async function run(client) {
  await preflight(client);
  const wallets = Object.fromEntries(roles.map(role => [role, Wallet.generate()]));
  for (const role of roles) evidence.addresses[role] = wallets[role].address;
  await checkpoint();
  for (const role of roles) {
    if (role !== 'donor') await pause(10_000);
    await fund(client, role, wallets[role]);
  }
  const { donor, resident, operator, keeper } = wallets;
  for (const role of ['donor', 'resident']) {
    await submit(client, `trust ${role}`, wallets[role], {
      TransactionType: 'TrustSet', LimitAmount: rlusd('100'), Flags: TrustSetFlags.tfSetNoRipple,
    });
  }
  const buy = await submit(client, 'buy RLUSD', donor, {
    TransactionType: 'OfferCreate', TakerGets: '30000000', TakerPays: rlusd('25'),
    Flags: OfferCreateFlags.tfFillOrKill,
  });
  if (!crossesAmm(buy, evidence.preflight.ammAccount) ||
      await snapshot(client, 'donorAfterSwap', 'donor', buy.ledger_index) !== '25') {
    throw new Error('Expected validated AMM acquisition of 25 RLUSD');
  }

  const create = { TransactionType: 'EscrowCreate', Destination: resident.address, Amount: rlusd('10') };
  const headA = await ledger(client);
  const finishAfter = headA.closeTime + 10;
  const escrowA = await submit(client, 'A create', donor, {
    ...create, FinishAfter: finishAfter, CancelAfter: headA.closeTime + 180,
  });
  const ready = await waitPast(client, finishAfter);
  const residentBefore = await snapshot(client, 'residentBeforeFinish', 'resident', ready.ledgerIndex);
  const operatorBefore = await snapshot(client, 'operatorBeforeFinish', 'operator', ready.ledgerIndex);
  const finish = await submit(client, 'A finish', operator, {
    TransactionType: 'EscrowFinish', Owner: donor.address, OfferSequence: escrowA.tx_json.Sequence,
  });
  const residentAfter = await snapshot(client, 'residentAfterFinish', 'resident', finish.ledger_index);
  const operatorAfter = await snapshot(client, 'operatorAfterFinish', 'operator', finish.ledger_index);
  if (residentBefore !== '0' || residentAfter !== '10' || operatorBefore !== '0' || operatorAfter !== '0') {
    throw new Error('Unexpected RLUSD balance change after the operator finished escrow A');
  }

  const headB = await ledger(client);
  const donorBefore = await snapshot(client, 'donorBeforeLock', 'donor', headB.ledgerIndex);
  const cancelAfter = headB.closeTime + 90;
  // An escrow without FinishAfter needs a condition. The preimage is unused and discarded.
  const digest = createHash('sha256').update(randomBytes(32)).digest('hex').toUpperCase();
  const escrowB = await submit(client, 'B create', donor, {
    ...create, CancelAfter: cancelAfter, Condition: `A0258020${digest}810120`,
  });
  const donorLocked = await snapshot(client, 'donorAfterLock', 'donor', escrowB.ledger_index);
  console.log(`Waiting for validated ledger time to pass escrow B's CancelAfter (${cancelAfter})`);
  await waitPast(client, cancelAfter);
  const cancel = await submit(client, 'B cancel', keeper, {
    TransactionType: 'EscrowCancel', Owner: donor.address, OfferSequence: escrowB.tx_json.Sequence,
  });
  const donorReturned = await snapshot(client, 'donorAfterReturn', 'donor', cancel.ledger_index);
  if (donorBefore !== '15' || donorLocked !== '5' || donorReturned !== '15') {
    throw new Error('Unexpected RLUSD balance change after the keeper canceled escrow B');
  }
}

async function main() {
  // A run spends faucet funds. Preserve the existing evidence and require a deliberate new run.
  try {
    await writeFile(evidenceFile, asJson(), { flag: 'wx' });
  } catch {
    console.error('Could not create new evidence.json. The probe did not request any funds.');
    process.exitCode = 1;
    return;
  }
  let client;
  try {
    client = await openTestnet();
    await run(client);
    evidence.status = 'done';
  } catch (error) {
    evidence.status = 'partial';
    evidence.failure = error.constructor === Error ? error.message : (rpcCode(error) ?? error.name);
    console.error(evidence.failure);
    process.exitCode = 1;
  } finally {
    evidence.endedAt = new Date().toISOString();
    await checkpoint();
    await client?.disconnect();
  }
}

await main();
