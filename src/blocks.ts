import { decode, encodeForMultiSigning, hashes, type DepositPreauth } from 'xrpl';
import { deriveAddress, verify } from 'ripple-keypairs';
import { sources } from './accounts.ts';
import type { PublicEvidence } from './demo.ts';
import { residentType } from './eligibility.ts';
import { approvalCutoffBps } from './evidence.ts';
import { ReliefError, txLink } from './ledger.ts';

export function verifySingleSourceAttempt(evidence: PublicEvidence) {
  const attempt = evidence.singleSourceAttempt;
  if (!attempt) {
    if (evidence.addresses.operator) throw new ReliefError('The single-source approval receipt is missing.');
    return;
  }

  try {
    const { cellId, signedTransaction, transaction } = attempt;
    const card = evidence.cards.find((card) => card.cellId === cellId);
    const tx = decode(signedTransaction) as DepositPreauth;
    const credential = tx.AuthorizeCredentials?.[0]?.Credential;
    const signer = tx.Signers?.[0]?.Signer;
    const source = sources.find((source) => evidence.addresses[source] === signer?.Account);
    if (card?.decision === 'approved' && tx.TransactionType === 'DepositPreauth' &&
      tx.Account === evidence.addresses.gate && tx.AuthorizeCredentials?.length === 1 &&
      credential?.Issuer === evidence.addresses.authority && credential.CredentialType === residentType(cellId) &&
      tx.SigningPubKey === '' && tx.Signers?.length === 1 && signer && source &&
      deriveAddress(signer.SigningPubKey) === signer.Account &&
      verify(encodeForMultiSigning(tx, signer.Account), signer.TxnSignature, signer.SigningPubKey) &&
      transaction.account === tx.Account && transaction.type === tx.TransactionType &&
      transaction.hash === hashes.hashSignedTx(signedTransaction) &&
      transaction.lastLedger === tx.LastLedgerSequence && transaction.result === 'tefBAD_QUORUM' &&
      transaction.submitCode === 'tefBAD_QUORUM' && transaction.validated === false) {
      return { cellId, source, account: signer.Account, signedTransaction, hash: transaction.hash,
        explorer: txLink(transaction.hash), result: transaction.result, validated: false };
    }
  } catch {
    // Malformed receipts get the same error as inconsistent receipts.
  }
  throw new ReliefError('The single-source approval receipt is invalid.');
}

type Approval = { hash: string; explorer: string; signers: string[] };
export function blockReceipts(
  evidence: PublicEvidence, approvals: Record<string, Approval>, attempt: ReturnType<typeof verifySingleSourceAttempt>,
) {
  const pairs = sources.flatMap((source, index) => sources.slice(index + 1).map((other) => [source, other]));
  return evidence.cards.map((card) => {
    const approval = approvals[card.cellId];
    const opened = Object.hasOwn(approvals, card.cellId);
    const single = attempt?.cellId === card.cellId ? attempt : undefined;
    const reason = opened ? 'quorum-approved' : card.decision === 'withheld' ? 'below-cutoff' :
      single ? 'single-source' : 'no-current-preauthorization';
    return {
      ...card, cutoffBps: approvalCutoffBps, opened, reason, approval, approvalAttempt: single,
      sourceQuorum: {
        required: 2,
        pairs,
        canOpenAtCurrentScore: card.scoreBps >= approvalCutoffBps,
        additionalSources: single ? sources.filter((source) => source !== single.source) : [],
      },
      verifierCommand: `npm run verify -- --block ${card.cellId}`,
    };
  });
}
