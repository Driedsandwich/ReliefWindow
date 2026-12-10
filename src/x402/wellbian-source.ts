import { buyHours, mapWellbianHour, toUtcHour, wellbianOptionsFromEnv } from './wellbian.ts';
import {
  isWellbianSchedule, UNITS, type Slot, type WeatherVar, type WellbianReading, type WellbianSchedule,
} from './weather.ts';

type Config = Omit<Parameters<typeof buyHours>[0], 'city' | 'fetchImpl'> & { schedule: WellbianSchedule };

export function wellbianSourceConfig(): Config {
  const options = wellbianOptionsFromEnv();
  const from = process.env.WELLBIAN_FROM ?? '2026-12-01';
  const to = process.env.WELLBIAN_TO ?? '2026-12-02';
  const schedule: WellbianSchedule = {
    mode: options.mode,
    slots: {
      first: process.env.WELLBIAN_FIRST_HOUR ?? `${from}T03:00:00.000Z`,
      second: process.env.WELLBIAN_SECOND_HOUR ?? `${from}T04:00:00.000Z`,
    },
  };
  if (!isWellbianSchedule(schedule) || Object.values(schedule.slots).some((hour) => {
    const date = hour.slice(0, 10);
    return date < from || date > to;
  })) throw new Error('Select two increasing Wellbian UTC hours within the purchase dates');
  return {
    ...options, from, to,
    txHash: options.mode === 'live' ? process.env.WELLBIAN_TX_HASH : undefined,
    schedule: {
      mode: schedule.mode,
      slots: { first: toUtcHour(schedule.slots.first), second: toUtcHour(schedule.slots.second) },
    },
  };
}

export interface WellbianSource {
  schedule: WellbianSchedule;
  read(cellId: string, variable: WeatherVar, invoiceId: string, paymentTxHash: string, slot?: Slot): WellbianReading;
}

export async function prepareWellbianSource(config: Config, fetchImpl?: typeof fetch): Promise<WellbianSource> {
  const { schedule, ...options } = config;
  const { mode, purchaseId, hours } = await buyHours({ ...options, city: 'tokyo', fetchImpl });
  for (const observedAt of Object.values(schedule.slots)) mapWellbianHour(hours, 'rain', observedAt);
  return {
    schedule,
    read(cellId, variable, invoiceId, paymentTxHash, slot) {
      const observedAt = toUtcHour(schedule.slots[slot ?? 'first']);
      const { hour, value, metricVerified } = mapWellbianHour(hours, variable, observedAt);
      return {
        source: 'WEATHER50', cellId, var: variable, value, unit: UNITS[variable],
        observedAt, gridM: 50, invoiceId, paymentTxHash,
        upstream: { provider: 'wellbian-labs', mode, purchaseId, hourUtc: hour.hourUtc, verdict: hour.verdict, metricVerified },
      };
    },
  };
}
