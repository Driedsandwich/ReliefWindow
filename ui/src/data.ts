import type { TxRecord } from '../../src/ledger.ts';
import type { tokyoGrid } from '../../src/damage.ts';
import type { auditRoles } from '../../src/roles.ts';
import type { trustLists } from '../../src/trust.ts';
import type { verifyRun } from '../../src/verify.ts';

type Audit = Awaited<ReturnType<typeof verifyRun>>;
export type BlockReceipt = Audit['blockCards'][number];
export type Source = keyof BlockReceipt['weights'];
export type Roles = Awaited<ReturnType<typeof auditRoles>>;
export type Trust = Awaited<ReturnType<typeof trustLists>>;
export type LedgerCheck = Trust['ledgerEnforced'][number];
export type Attack = LedgerCheck['attack'];
export type Donor = Audit['perDonor'][number]['role'];
export type Block = Pick<BlockReceipt, 'cellId' | 'opened' | 'tier' | 'scoreBps' | 'approval'>;
export type PublicGrid = typeof tokyoGrid;
export type State = Pick<Audit, 'snapshot' | 'asset' | 'claims'> & {
  blocks: Block[];
  publicGrid?: PublicGrid;
  donors: Audit['perDonor'];
  evidenceCards: BlockReceipt[];
};
export type Ribbon = { snapshot: Audit['snapshot']; transactions: TxRecord[] };
export type Replay = { check: LedgerCheck };

export const sources = ['SHAKE', 'FRAGILITY', 'REPORTS'] as const;
export const donors = ['gov', 'prefecture', 'ngo'] as const;
export const totals = ['locked', 'paid', 'returned', 'stillLocked'] as const;
export const attackOrder: Attack[] = [
  'single-source-approval', 'ineligible-claimant', 'operator-finish', 'early-cancellation',
  'redirect-escrow', 'wrong-escrow-owner', 'weather-missing-preimage', 'duplicate-claim',
];

export class RequestError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function request<T>(path: string, options: RequestInit = {}) {
  const response = await fetch(path, options);
  const value = await response.json();
  if (!response.ok && !(path === '/roles' && response.status === 409 && value.passed === false)) {
    throw new RequestError(response.status, typeof value.error === 'string' ? value.error : '');
  }
  return value as T;
}

export function thirdPartyReturn(state: State | undefined) {
  return state?.donors.flatMap(({ escrows }) => escrows).find(({ state, owner, settlement }) =>
    state === 'returned' && settlement && settlement.submittedBy !== owner);
}

export function stageTransactions(state: State | undefined, ribbon: Ribbon | undefined) {
  const byHash = new Map(ribbon?.transactions.map((tx) => [tx.hash, tx]));
  const transaction = (hash?: string) => hash ? byHash.get(hash) : undefined;
  const card = state?.evidenceCards.find(({ opened }) => opened);
  const claim = state?.claims.find(({ cellId, duplicateOf }) => cellId === card?.cellId && !duplicateOf);
  const grants = state?.donors.flatMap(({ escrows }) => escrows) ?? [];
  const base = grants.find(({ claim: hash, condition }) => hash === claim?.hash && !condition);
  const topUp = grants.find(({ claim: hash, condition, state }) => hash === claim?.hash && condition && state === 'paid');
  const readingAnchors = new Set(card?.inputs.map(({ anchor }) => anchor));
  const lastReading = ribbon?.transactions.find(({ hash }) => readingAnchors.has(hash));
  const returned = thirdPartyReturn(state) ?? grants.find(({ state }) => state === 'returned');
  return [
    undefined, lastReading, transaction(card?.approval?.hash),
    transaction(claim?.hash), transaction(base?.hash), transaction(card?.weather?.anchor),
    transaction(topUp?.settlement?.hash), undefined, transaction(returned?.settlement?.hash),
  ];
}
