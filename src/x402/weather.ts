import { createHash } from 'node:crypto';
import { jsonCanonicalStringify } from 'x402-xrpl';
import { deriveAddress, sign, verify } from 'ripple-keypairs';
import type { Wallet } from 'xrpl';
import { syntheticCellId } from '../damage.ts';
import { isUtcHour, isWellbianVerdict, toUtcHour, type WellbianHour, type WellbianMode } from './wellbian.ts';

export const FIELD_SEED = 'WEATHER50-TOKYO-v1';
export const OBSERVED_AT = '2026-06-01T03:00:00.000Z';
export const SLOTS = {
  first: '2026-12-09T12:30:00.000Z',
  second: '2026-12-09T13:00:00.000Z',
} as const;
export type Slot = keyof typeof SLOTS;
export type ObservationSlots = Readonly<Record<Slot, string>>;
const reliefField = {
  E000N000: { rain: [12, 11.5], temp: [8, 8.5], wind: [2, 2] },
  E001N000: { rain: [3, 3.5], temp: [1.4, 2.8], wind: [2, 3] },
  E002N000: { rain: [2, 2.2], temp: [6, 7], wind: [1, 2] },
} as const;

export function isSlot(slot: unknown): slot is Slot {
  return typeof slot === 'string' && Object.hasOwn(SLOTS, slot);
}

export const UNITS = { rain: 'mm/h', temp: '°C', wind: 'm/s' } as const;
export type WeatherVar = keyof typeof UNITS;

export interface Reading {
  source: 'WEATHER50';
  cellId: string;
  var: WeatherVar;
  value: number;
  unit: (typeof UNITS)[WeatherVar];
  observedAt: string;
  gridM: 50;
  invoiceId: string;
  paymentTxHash: string;
}

export interface WellbianSchedule {
  mode: WellbianMode;
  slots: ObservationSlots;
}

export interface WellbianReading extends Reading {
  upstream: {
    provider: 'wellbian-labs';
    mode: WellbianMode;
    purchaseId: string;
    hourUtc: string;
    verdict: WellbianHour['verdict'];
    metricVerified: boolean;
  };
}

export function isWellbianSchedule(value: unknown): value is WellbianSchedule {
  const schedule = value as Partial<WellbianSchedule> | null | undefined;
  return !!schedule && (schedule.mode === 'sandbox' || schedule.mode === 'live' || schedule.mode === 'subscription') &&
    isUtcHour(schedule.slots?.first) && isUtcHour(schedule.slots?.second) &&
    toUtcHour(schedule.slots.first) < toUtcHour(schedule.slots.second);
}

export function readingMatchesSource(
  reading: Reading | WellbianReading, slot?: Slot, wellbian?: WellbianSchedule,
): boolean {
  if (!wellbian) {
    return !Object.hasOwn(reading, 'upstream') && (!slot || reading.observedAt === SLOTS[slot]);
  }
  const upstream = (reading as WellbianReading).upstream;
  return !!upstream && Object.keys(upstream).length === 6 &&
    upstream.provider === 'wellbian-labs' && upstream.mode === wellbian.mode &&
    typeof upstream.purchaseId === 'string' && upstream.purchaseId.trim().length > 0 &&
    isUtcHour(upstream.hourUtc) && toUtcHour(upstream.hourUtc) === reading.observedAt &&
    reading.observedAt === toUtcHour(wellbian.slots[slot ?? 'first']) &&
    isWellbianVerdict(upstream.verdict) && typeof upstream.metricVerified === 'boolean';
}

export function isCell(cell: unknown): cell is string {
  return typeof cell === 'string' && (/^tokyo-[0-5]-[0-5]$/.test(cell) || isReliefWeatherCell(cell));
}

function reliefWeatherRole(cellId: string) {
  const role = syntheticCellId(cellId);
  return role && Object.hasOwn(reliefField, role) ? role as keyof typeof reliefField : undefined;
}

export function isReliefWeatherCell(cell: unknown): boolean {
  return typeof cell === 'string' && reliefWeatherRole(cell) !== undefined;
}

export function isWeatherVar(variable: unknown): variable is WeatherVar {
  return typeof variable === 'string' && Object.hasOwn(UNITS, variable);
}

export function makeReading(
  cellId: string, variable: WeatherVar, invoiceId: string, paymentTxHash: string, slot?: Slot,
): Reading {
  const role = reliefWeatherRole(cellId);
  if (role) {
    if (!slot) throw new Error('Select a forecast observation time');
    const field = reliefField[role];
    return {
      source: 'WEATHER50', cellId, var: variable, value: field[variable][slot === 'first' ? 0 : 1],
      unit: UNITS[variable], observedAt: SLOTS[slot], gridM: 50, invoiceId, paymentTxHash,
    };
  }
  const [, east, north] = cellId.split('-');
  const x = Number(east) / 5;
  const y = Number(north) / 5;
  const seed = createHash('sha256').update(`${FIELD_SEED}/${cellId}/${variable}`).digest();
  const noise = seed.readUInt32BE() / 2 ** 32;
  const value = {
    rain: Math.max(0, 3.2 * x + 2 * y + noise - 1.5),
    temp: 23 + 2 * x - y + noise,
    wind: 1 + x + 3 * y + noise,
  }[variable];

  return {
    source: 'WEATHER50', cellId, var: variable, value: Math.round(value * 100) / 100,
    unit: UNITS[variable], observedAt: OBSERVED_AT, gridM: 50, invoiceId, paymentTxHash,
  };
}

export function canonicalReading(reading: Reading | WellbianReading): string {
  return jsonCanonicalStringify(reading);
}

function signatureInput(canonical: string): string {
  return Buffer.from(canonical, 'utf8').toString('hex');
}

export function signReading(canonical: string, wallet: Wallet): string {
  return sign(signatureInput(canonical), wallet.privateKey);
}

export function verifyReading(
  canonical: string, publicKey: string, signature: string, payTo: string,
): boolean {
  try {
    return deriveAddress(publicKey) === payTo && verify(signatureInput(canonical), signature, publicKey);
  } catch {
    return false;
  }
}
