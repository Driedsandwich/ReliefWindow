import { deriveAddress, sign, verify } from 'ripple-keypairs';
import type { Wallet } from 'xrpl';
import { sources } from './accounts.ts';
import type { Addresses, Wallets } from './accounts.ts';
import { hashReport } from './escrow.ts';
import { hex, Ledger, ReliefError } from './ledger.ts';

export type Source = (typeof sources)[number];
type Reading = { source: Source; cellId: string; value: number; unit: string; observedAt: string; inputHash: string };
type SignedReading = { reading: Reading; publicKey: string; signature: string };
type AnchoredReading = SignedReading & { anchor: string };

export const incident = 'tokyo-earthquake-demo';
export const observedAt = '2026-12-09T12:00:00.000Z';
export const unit = 'normalized points';
export const weights = { SHAKE: 50, FRAGILITY: 30, REPORTS: 20 } as const;
// East/north cell indexes on a 50 m local grid from the Tokyo Station origin.
export const cells = {
  'E000N000': { SHAKE: 96, FRAGILITY: 80, REPORTS: 76 },
  'E001N000': { SHAKE: 75, FRAGILITY: 67, REPORTS: 64 },
  'E002N000': { SHAKE: 40, FRAGILITY: 65, REPORTS: 45 },
  'E003N000': { SHAKE: 71, FRAGILITY: 63, REPORTS: 58 },
} as const;
export type CellId = keyof typeof cells;
export const cellIds = Object.keys(cells) as CellId[];

// Sorted object keys, UTF-8, no whitespace. Inputs use only JSON values and integer numbers.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const evidenceHash = (value: unknown) => hashReport(canonical(value));
export const memo = (type: string, data: string) => ({ Memo: { MemoType: hex(type), MemoData: hex(data) } });

export function signedReading(cellId: CellId, source: Source, wallet: Wallet): SignedReading {
  const value = cells[cellId][source];
  const inputHash = evidenceHash({ incident, cellId, source, fixture: 'synthetic-v1', value, observedAt });
  const reading = { source, cellId, value, unit, observedAt, inputHash };
  return { reading, publicKey: wallet.publicKey, signature: sign(hex(canonical(reading)), wallet.privateKey) };
}

export const approvalCutoffBps = 6000;

function outcome(scoreBps: number) {
  return {
    scoreBps,
    decision: scoreBps >= approvalCutoffBps ? 'approved' as const : 'withheld' as const,
    tier: scoreBps >= 8000 ? 'high' as const : scoreBps >= approvalCutoffBps ? 'medium' as const : 'low' as const,
  };
}

export function buildCard(cellId: string, inputs: AnchoredReading[], addresses: Addresses) {
  if (inputs.length !== sources.length) throw new ReliefError(`Missing readings for ${cellId}.`);
  const ordered = sources.map((source) => {
    const input = inputs.find(({ reading }) => reading.source === source);
    if (!input || input.reading.cellId !== cellId || input.reading.unit !== unit ||
      !Number.isInteger(input.reading.value) || input.reading.value < 0 || input.reading.value > 100 ||
      !/^[0-9A-F]{64}$/.test(input.reading.inputHash) || !Number.isFinite(Date.parse(input.reading.observedAt)) ||
      deriveAddress(input.publicKey) !== addresses[source] ||
      !verify(hex(canonical(input.reading)), input.signature, input.publicKey)) {
      throw new ReliefError(`Invalid ${source} reading for ${cellId}.`);
    }
    return input;
  });
  const contributions = ordered.map(({ reading }) => reading.value * weights[reading.source]);
  const scoreBps = contributions.reduce((sum, value) => sum + value, 0);
  return {
    incident, cellId, cellSizeM: 50, inputs: ordered, weights, ...outcome(scoreBps),
    withoutSource: Object.fromEntries(sources.map((source, i) => [
      source, outcome(Math.floor((scoreBps - contributions[i]) * 100 / (100 - weights[source]))),
    ])),
  };
}

export type EvidenceCard = ReturnType<typeof buildCard>;

export async function anchorEvidence(ledger: Ledger, wallets: Wallets, addresses: Addresses) {
  const cards = [];
  for (const cellId of cellIds) {
    const inputs = await Promise.all(sources.map(async (source) => {
      const wallet = wallets[source];
      const input = signedReading(cellId, source, wallet);
      // A Memo-only AccountSet anchors public data and pays the normal XRP fee.
      const { hash } = await ledger.submit(`anchor ${source} ${cellId}`, wallet, {
        TransactionType: 'AccountSet', Account: wallet.address,
        Memos: [memo('reading_sha256', evidenceHash(input.reading))],
      });
      return { ...input, anchor: hash };
    }));
    cards.push(buildCard(cellId, inputs, addresses));
  }
  return cards;
}
