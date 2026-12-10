// Forged escrow check for gap 1 ("who gets paid").
// After a full demo run that the public verifier accepts, the Government donor wallet locks a grant
// for the resident whose block stayed closed, copying the memos of a real grant. The ledger accepts
// the escrow, because an escrow cannot see claims or approvals. The public verifier must then reject
// the whole audit. After expiry, a keeper returns the forged grant to the donor.
//
// Usage, from the repository root, after `RELIEF_DATA_DIR=docs/forge/run npm run demo`:
//   RELIEF_DATA_DIR=docs/forge/run node docs/forge/forge.ts <wallet file written by that demo run>
// Re-check without wallets: RELIEF_DATA_DIR=docs/forge/run npm run verify  (expected to fail)
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Transaction, TransactionMetadata } from 'xrpl';
import { loadWallets } from '../../src/accounts.ts';
import type { Asset } from '../../src/currency.ts';
import type { PublicEvidence } from '../../src/demo.ts';
import { revertExpired, type EscrowRef } from '../../src/escrow.ts';
import { accountHistory, connectTestnet, Ledger, ledgerHead, ReliefError, txLink } from '../../src/ledger.ts';
import type { TxRecord } from '../../src/ledger.ts';
import { decodeMemos } from '../../src/trail.ts';
import { verifyRun } from '../../src/verify.ts';

const data = resolve(process.env.RELIEF_DATA_DIR ?? 'docs/forge/run');
const walletFile = process.argv[2];
if (!walletFile) throw new ReliefError('Pass the wallet file written by the demo run.');
const evidence = JSON.parse(readFileSync(join(data, 'evidence', 'tokyo.json'), 'utf8')) as PublicEvidence;
const demo = JSON.parse(readFileSync(join(data, 'demo_report.json'), 'utf8')) as { status: string; asset: Asset };
if (demo.status !== 'complete') throw new ReliefError('The demo run did not complete.');
const { addresses } = evidence;
const wallets = loadWallets(walletFile);
if (wallets.gov.address !== addresses.gov || wallets.keeper.address !== addresses.keeper) {
  throw new ReliefError('The wallet file does not belong to this demo run.');
}

const startedAt = new Date().toISOString();
const transactions: TxRecord[] = [];
const notes: string[] = [];
const note = (line: string) => {
  notes.push(line);
  console.log(line);
};
const { client } = await connectTestnet(note);
try {
  const ledger = new Ledger(client, transactions, note);
  note('1. Verify the demo run before the forgery');
  const before = await verifyRun(client, evidence);
  const escrowCount = before.perDonor.reduce((n, donor) => n + donor.escrows.length, 0);
  note(`Verifier accepted the run: ${before.blockCards.length} block cards, ${escrowCount} escrows.`);

  note("2. Copy the memos of the Government's real grant to the first resident");
  const head = await ledgerHead(client);
  const { transactions: history } = await accountHistory(client, addresses.gov, evidence.startLedger.index, head.index);
  const real = history.find(({ tx_json, meta }) => tx_json?.TransactionType === 'EscrowCreate' &&
    tx_json.Destination === addresses.resident1 && typeof meta === 'object' &&
    (meta as TransactionMetadata).TransactionResult === 'tesSUCCESS' && !decodeMemos(tx_json as Transaction).weather_plan_hash);
  if (!real?.tx_json || real.tx_json.TransactionType !== 'EscrowCreate' || !real.hash) {
    throw new ReliefError("The Government's grant to the first resident was not found.");
  }

  note('3. The Government wallet locks the same grant for the resident whose block stayed closed');
  const forged = await ledger.submit('forge escrow for the closed-block resident with copied memos', wallets.gov, {
    TransactionType: 'EscrowCreate', Account: addresses.gov, Destination: addresses.outside, Amount: real.tx_json.Amount,
    FinishAfter: head.time + 10, CancelAfter: head.time + 60, Memos: real.tx_json.Memos,
  });

  note('4. Verify the same run again');
  let rejection: string | undefined;
  try {
    await verifyRun(client, evidence);
  } catch (error) {
    if (!(error instanceof ReliefError)) throw error;
    rejection = error.message;
  }
  if (!rejection) throw new ReliefError('The verifier accepted the forged escrow.');
  if (!rejection.includes(forged.hash) || !rejection.includes('lacks a preceding eligible claim')) {
    throw new ReliefError(`The verifier failed for another reason: ${rejection}`);
  }
  note(`Verifier rejected the run: ${rejection}`);

  note('5. After expiry, a keeper returns the forged grant to the Government');
  const escrow = {
    owner: addresses.gov, sequence: forged.sequence, cancelAfter: head.time + 60, asset: demo.asset, ruleId: 'forged',
  } as unknown as EscrowRef;
  const returned = await revertExpired(ledger, escrow, wallets.keeper);
  note(`Keeper returned ${returned.returned} ${demo.asset.name} to the Government at ledger ${returned.afterLedger}.`);

  const memos = decodeMemos(real.tx_json as Transaction);
  writeFileSync(join(data, 'forge_report.json'), `${JSON.stringify({
    schemaVersion: 1, networkID: 1, startedAt, completedAt: new Date().toISOString(),
    before: { result: 'accepted', blockCards: before.blockCards.length, escrows: escrowCount },
    copiedFrom: { hash: real.hash, explorer: txLink(real.hash), destinationRole: 'resident1', memos },
    forged: {
      hash: forged.hash, explorer: forged.explorer, ledgerIndex: forged.ledgerIndex, result: forged.result,
      owner: addresses.gov, destination: addresses.outside, destinationRole: 'outside', amount: real.tx_json.Amount,
    },
    after: { result: 'rejected', message: rejection },
    returned: { ...returned, submittedBy: addresses.keeper },
    transactions, notes,
  }, null, 2)}\n`);
} finally {
  await client.disconnect();
}
