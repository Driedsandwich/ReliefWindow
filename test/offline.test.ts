import assert from 'node:assert/strict';
import test from 'node:test';
import { encode, decode, hashes, Wallet, type Payment } from 'xrpl';
import { checkPresignedClaim, presignedFee, requiresOfflineClaim } from '../src/offline.ts';

const resident = Wallet.generate();
const gate = Wallet.generate().address;
const credentialID = 'A'.repeat(64);
const claim: Payment = {
  TransactionType: 'Payment', Account: resident.address, Destination: gate, Amount: '1',
  CredentialIDs: [credentialID], Sequence: 0, TicketSequence: 7, Fee: presignedFee,
};
const signed = resident.sign(claim);
const item = { resident: resident.address, gate, credentialID, ticketSequence: 7, signedClaim: signed.tx_blob, claimHash: signed.hash };

test('a claim signed in advance on a Ticket passes the offline check', () => {
  const tx = checkPresignedClaim(item);
  assert.equal(tx.TicketSequence, 7);
  assert.equal('LastLedgerSequence' in tx, false);
});

test('changing the signed bytes breaks the claim', () => {
  const tx = decode(signed.tx_blob) as Record<string, unknown>;
  const redirected = encode({ ...tx, Destination: Wallet.generate().address } as never);
  assert.throws(() => checkPresignedClaim({ ...item, signedClaim: redirected }), /do not hash|signature does not verify|not sent to the gate/);
  const redirectedHash = hashes.hashSignedTx(redirected);
  assert.throws(() => checkPresignedClaim({ ...item, signedClaim: redirected, claimHash: redirectedHash }), /signature does not verify/);
});

test('a claim with a ledger deadline or without the Ticket is rejected', () => {
  const late = resident.sign({ ...claim, LastLedgerSequence: 100 });
  assert.throws(() => checkPresignedClaim({ ...item, signedClaim: late.tx_blob, claimHash: late.hash }), /ledger deadline/);
  const plain = resident.sign({ ...claim, Sequence: 5, TicketSequence: undefined } as Payment);
  assert.throws(() => checkPresignedClaim({ ...item, signedClaim: plain.tx_blob, claimHash: plain.hash }), /does not use the Ticket/);
});

test('a claim re-signed with another key for the same account is rejected', () => {
  const other = Wallet.generate();
  const forged = other.sign(claim);
  assert.equal((decode(forged.tx_blob) as Record<string, unknown>).Account, resident.address);
  assert.throws(() => checkPresignedClaim({ ...item, signedClaim: forged.tx_blob, claimHash: forged.hash }), /not the resident account's key/);
});

test('a report that relayed a pre-signed claim must keep its record', () => {
  assert.equal(requiresOfflineClaim({ transactions: [{ label: 'claim second eligible resident in approved cell (pre-signed on a Ticket, sent by a shelter helper)' }] }), true);
  assert.equal(requiresOfflineClaim({ transactions: [{ label: 'claim eligible resident in approved cell' }] }), false);
  assert.equal(requiresOfflineClaim(undefined), false);
});
