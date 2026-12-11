import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadOperator, loadWallets } from './accounts.ts';
import { operatorFinish } from './attacks.ts';
import { cellIds, getCellIds } from './damage.ts';
import type { PublicEvidence } from './demo.ts';
import { approveCell, submitClaim } from './eligibility.ts';
import { oracleCondition } from './escrow.ts';
import { Ledger, ledgerHead, ReliefError, waitPast } from './ledger.ts';
import type { EscrowFinish } from 'xrpl';

export const attackNames = [
  'single-source-approval', 'ineligible-claimant', 'duplicate-claim',
  'early-cancellation', 'redirect-escrow', 'wrong-escrow-owner', 'operator-finish', 'weather-missing-preimage',
] as const;
export type AttackName = (typeof attackNames)[number];

export class ReplayUnavailable extends ReliefError {}

function findWallets(privateRoot: string, gate: string) {
  const runs = join(privateRoot, 'runs');
  const dirs = process.env.RELIEF_STATE_DIR ? [process.env.RELIEF_STATE_DIR] : [];
  if (existsSync(runs)) dirs.push(...readdirSync(runs).map((run) => join(runs, run)));
  for (const dir of dirs) {
    const path = join(dir, '.env.wallets');
    if (!existsSync(path)) continue;
    const wallets = loadWallets(path);
    if (wallets.gate.address === gate) return { wallets, dir };
  }
  throw new ReplayUnavailable('Run npm run demo in this environment to provision the matching Testnet wallets.');
}

export async function replayAttack(ledger: Ledger, privateRoot: string, evidence: PublicEvidence, name: AttackName) {
  const { wallets, dir } = findWallets(privateRoot, evidence.addresses.gate);
  const { gate, authority, outside, keeper } = wallets;
  switch (name) {
    case 'single-source-approval': {
      const cellId = evidence.singleSourceAttempt?.cellId ??
        (evidence.damageSource ? getCellIds(evidence.damageSource)[3] : cellIds[2]);
      return approveCell(ledger, wallets, cellId, [wallets.SHAKE]);
    }
    case 'ineligible-claimant': {
      const id = evidence.attackCredentials?.outside;
      if (!id) throw new ReplayUnavailable('The demo has yet to issue the outside residence credential.');
      return submitClaim(ledger, gate.address, outside, name, id);
    }
    case 'duplicate-claim': {
      const id = evidence.attackCredentials?.first;
      if (!id) throw new ReplayUnavailable('The demo has yet to issue the resident credential.');
      return submitClaim(ledger, gate.address, wallets.resident1, name, id);
    }
  }

  const operatorPath = join(dir, '.env.operator');
  const operator = name === 'operator-finish' && existsSync(operatorPath) ? loadOperator(operatorPath) : undefined;
  if (name === 'operator-finish' && (!operator || operator.address !== evidence.addresses.operator)) {
    throw new ReplayUnavailable('Run the current demo to provision the matching operator wallet.');
  }

  // The repeatable escrow cases use a 0.01 Testnet XRP fixture outside the relief grants.
  const now = (await ledgerHead(ledger.client)).time;
  const finishAfter = now + 12;
  const secret = name === 'weather-missing-preimage' ? oracleCondition() : undefined;
  const creation = await ledger.submit('attack fixture EscrowCreate', authority, {
    TransactionType: 'EscrowCreate', Account: authority.address, Destination: outside.address,
    Amount: '10000', FinishAfter: finishAfter, CancelAfter: now + 90,
    ...(secret ? { Condition: secret.condition } : {}),
  });
  const ref = { Owner: authority.address, OfferSequence: creation.sequence };
  const finish: EscrowFinish = { TransactionType: 'EscrowFinish', Account: keeper.address, ...ref };
  if (name === 'early-cancellation') {
    const attempt = await ledger.attempt(name, keeper, {
      TransactionType: 'EscrowCancel', Account: keeper.address, ...ref,
    });
    if (attempt.result === 'tesSUCCESS') return attempt;
    await waitPast(ledger.client, finishAfter);
    await ledger.submit('settle attack fixture', keeper, finish);
    return attempt;
  }
  await waitPast(ledger.client, finishAfter);
  if (name === 'operator-finish') return operatorFinish(ledger, operator!, { ...finish, Account: operator!.address }, outside.address, '10000');
  let attempt;
  switch (name) {
    case 'redirect-escrow': {
      const tx: EscrowFinish & { Destination: string } = {
        ...finish, Account: authority.address, Destination: keeper.address,
      };
      attempt = await ledger.attempt(name, authority, tx);
      break;
    }
    case 'wrong-escrow-owner':
      attempt = await ledger.attempt(name, keeper, { ...finish, Owner: keeper.address });
      break;
    case 'weather-missing-preimage':
      attempt = await ledger.attempt(name, keeper, finish);
      break;
  }
  if (attempt.result !== 'tesSUCCESS' || name === 'wrong-escrow-owner') {
    const fulfillment = secret ? { Condition: secret.condition, Fulfillment: secret.fulfillment } : {};
    await ledger.submit('settle attack fixture', keeper, { ...finish, ...fulfillment });
  }
  return attempt;
}
