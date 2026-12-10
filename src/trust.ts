import type { Client } from 'xrpl';
import type { Attack } from './attacks.ts';
import { attackCheck } from './attack-results.ts';
import { Ledger, ReliefError, txLink, type TxRecord } from './ledger.ts';
import type { AttackName } from './replay.ts';

const ledgerAttacks = {
  'single-source-approval': 'single source approval',
  'ineligible-claimant': 'ineligible claimant',
  'duplicate-claim': 'duplicate claim',
  'early-cancellation': 'early cancellation',
  'redirect-escrow': 'redirect escrow by supplying Destination',
  'wrong-escrow-owner': 'finish referencing the wrong party',
  'operator-finish': 'operator submits valid finish',
  'weather-missing-preimage': 'weather finish without preimage',
} as const satisfies Partial<Record<AttackName, string>>;

export async function trustLists(client: Client, integrated: Attack[], replays: Partial<Record<AttackName, TxRecord>>) {
  const ledger = new Ledger(client);
  const ledgerEnforced = await Promise.all(Object.entries(ledgerAttacks).map(async ([key, label]) => {
    const attack = key as keyof typeof ledgerAttacks;
    const demo = integrated.find((entry) => entry.attack === label)?.transaction;
    const replay = replays[attack];
    const fromReplay = replay !== undefined && (replay.submittedAt ?? '') >= (demo?.submittedAt ?? '');
    const last = fromReplay ? replay : demo;
    if (last?.validated) {
      const tx = await ledger.lookup(last.hash);
      if (!tx?.validated || typeof tx.meta !== 'object' || tx.meta.TransactionResult !== last.result ||
          tx.tx_json.Account !== last.account || tx.tx_json.TransactionType !== last.type ||
          (last.ledgerIndex !== undefined && tx.ledger_index !== last.ledgerIndex)) {
        throw new ReliefError(`Testnet could not confirm the recorded result for ${attack}.`);
      }
      return attackCheck(attack, { ...last, ledgerIndex: tx.ledger_index, explorer: txLink(last.hash) }, fromReplay);
    }
    return attackCheck(attack, last, fromReplay);
  }));
  const retirementRecorded = integrated.some(({ attack, transaction }) =>
    attack === ledgerAttacks['duplicate-claim'] && transaction.validated && transaction.result === 'tecBAD_CREDENTIALS');
  return {
    ledgerEnforced: ledgerEnforced.filter(({ attack }) => attack !== 'duplicate-claim' || retirementRecorded),
    appEnforced: [
      'The donor agent checks the signed earthquake score against the cutoff before requesting block approval.',
      retirementRecorded ? 'The donor agent applies the published grant tiers and caps.' :
        'The donor agent accepts the earliest eligible one-drop claim and applies its grant tiers and caps.',
      'The weather buyer checks both payments and signed readings and anchors the evidence before authorizing a weather top-up.',
    ],
    stillTrusted: [
      retirementRecorded ?
        'The authority must issue credentials to the right residents, retire each used credential promptly, and avoid reissuing it. Donors use the earliest claim until retirement validates.' :
        'The residence authority must assign credentials to the right residents.',
      'The source operators must report honest inputs and keep their signing keys separate.',
      'Donors choose which escrows to create and must follow the published allocation rules.',
      'The weather vendor must report honest readings and the weather buyer must keep unreleased preimages private.',
    ],
  };
}
