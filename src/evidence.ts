import { deriveAddress, sign, verify } from 'ripple-keypairs';
import type { Wallet } from 'xrpl';
import { sources } from './accounts.ts';
import type { Addresses, Wallets } from './accounts.ts';
import { approvalCutoffBps, cells, getCellIds, highTierBps, tokyoRole, weights } from './damage.ts';
import type { DamageSource } from './damage.ts';
import { hashReport } from './escrow.ts';
import { hex, Ledger, ReliefError } from './ledger.ts';

export type Source = (typeof sources)[number];
type Reading = { source: Source; cellId: string; value: number; unit: string; observedAt: string; inputHash: string };
type SignedReading = { reading: Reading; publicKey: string; signature: string };
type AnchoredReading = SignedReading & { anchor: string };

export const incident = 'tokyo-earthquake-demo';
export const observedAt = '2026-12-09T12:00:00.000Z';
export const unit = 'normalized points';
export { approvalCutoffBps, cells, cellIds, weights } from './damage.ts';

// Sorted object keys, UTF-8, no whitespace. Numbers use JSON.stringify's representation.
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

function tokyoInputHash(
  details: NonNullable<ReturnType<typeof tokyoRole>>['details'],
  { cellId, source, value, observedAt }: Pick<Reading, 'cellId' | 'source' | 'value' | 'observedAt'>,
) {
  const { meshCode, ruleVersion } = details;
  return evidenceHash({ incident, cellId, source, meshCode, ruleVersion, ...details[source], value, observedAt });
}

export function signedReading(cellId: string, source: Source, wallet: Wallet): SignedReading {
  const role = tokyoRole(cellId);
  const points = role?.points ?? (Object.hasOwn(cells, cellId) ? cells[cellId as keyof typeof cells] : undefined);
  if (!points) throw new ReliefError(`Unknown cell ${cellId}.`);
  const value = points[source];
  const inputHash = role ? tokyoInputHash(role.details, { cellId, source, value, observedAt }) :
    evidenceHash({ incident, cellId, source, fixture: 'synthetic-v1', value, observedAt });
  const reading = { source, cellId, value, unit, observedAt, inputHash };
  return { reading, publicKey: wallet.publicKey, signature: sign(hex(canonical(reading)), wallet.privateKey) };
}

export function outcome(scoreBps: number) {
  return {
    scoreBps,
    decision: scoreBps >= approvalCutoffBps ? 'approved' as const : 'withheld' as const,
    tier: scoreBps >= highTierBps ? 'high' as const : scoreBps >= approvalCutoffBps ? 'medium' as const : 'low' as const,
  };
}

export function buildCard(cellId: string, inputs: AnchoredReading[], addresses: Addresses) {
  if (inputs.length !== sources.length) throw new ReliefError(`Missing readings for ${cellId}.`);
  const role = tokyoRole(cellId);
  const ordered = sources.map((source) => {
    const input = inputs.find(({ reading }) => reading.source === source);
    if (!input || input.reading.cellId !== cellId || input.reading.unit !== unit ||
      !Number.isInteger(input.reading.value) || input.reading.value < 0 || input.reading.value > 100 ||
      !/^[0-9A-F]{64}$/.test(input.reading.inputHash) || !Number.isFinite(Date.parse(input.reading.observedAt)) ||
      deriveAddress(input.publicKey) !== addresses[source] ||
      !verify(hex(canonical(input.reading)), input.signature, input.publicKey)) {
      throw new ReliefError(`Invalid ${source} reading for ${cellId}.`);
    }
    if (role && (input.reading.value !== role.points[source] ||
        input.reading.inputHash !== tokyoInputHash(role.details, input.reading))) {
      throw new ReliefError(`Tokyo ${source} input mismatch for ${cellId}.`);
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
    ...(role ? { tokyoData: structuredClone(role.details) } : {}),
  };
}

export type EvidenceCard = ReturnType<typeof buildCard>;

export async function anchorEvidence(ledger: Ledger, wallets: Wallets, addresses: Addresses, damage?: DamageSource) {
  const cards = [];
  for (const cellId of getCellIds(damage)) {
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
