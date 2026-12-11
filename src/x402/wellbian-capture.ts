import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { parseLiveHour, toUtcHour, type WellbianHour, type WellbianLiveHour } from './wellbian.ts';

// A local record of hourly answers from Wellbian's subscriber live feed. Wellbian asks subscribers to cache
// answers, and its terms do not allow republishing the data as a dataset, so the record stays outside the
// repository (WELLBIAN_CAPTURE is an absolute path). The demo reads the two hours it needs from this record.
export function capturePath(path = process.env.WELLBIAN_CAPTURE): string {
  if (!path || !isAbsolute(path)) throw new Error('Set WELLBIAN_CAPTURE to an absolute path outside the repository');
  return path;
}

export function readCapture(path: string): WellbianLiveHour[] {
  if (!existsSync(path)) return [];
  const entries = readFileSync(path, 'utf8').split('\n').filter((line) => line.trim()).map((line) => {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Error('Malformed Wellbian capture line');
    }
    return parseCaptured(value);
  });
  if (new Set(entries.map(({ hour }) => hour.hourUtc)).size !== entries.length) {
    throw new Error('Wellbian capture has duplicate UTC hours');
  }
  return entries;
}

function parseCaptured(value: unknown): WellbianLiveHour {
  const entry = value as { runId?: unknown; nSources?: unknown; hour?: Partial<WellbianHour> } | null;
  if (!entry || typeof entry !== 'object' || !entry.hour || typeof entry.hour !== 'object') {
    throw new Error('Malformed Wellbian capture line');
  }
  const { hour } = entry;
  // Re-check the stored hour through the same parser as a live answer.
  const parsed = parseLiveHour({
    index: { runId: entry.runId, nSources: entry.nSources,
      values: { temp: hour.temp, humi: hour.humidity, wind: hour.wind, precip: hour.precip } },
    verdictOracle: { verdict: hour.verdict, settlementEligible: hour.settlementEligible,
      settlementByMetric: hour.settlementByMetric, ts: hour.hourUtc },
  });
  if (parsed.hour.hourUtc !== hour.hourUtc || parsed.hour.rain !== hour.rain) throw new Error('Malformed Wellbian capture line');
  return parsed;
}

export function appendCapture(path: string, entry: WellbianLiveHour): boolean {
  if (readCapture(path).some(({ hour }) => hour.hourUtc === entry.hour.hourUtc)) return false;
  appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  return true;
}

export function capturedHours(path: string, slots: readonly string[]) {
  const entries = readCapture(path);
  const wanted = new Set(slots.map(toUtcHour));
  const chosen = entries.filter(({ hour }) => wanted.has(hour.hourUtc));
  if (chosen.length !== wanted.size) throw new Error('The Wellbian capture lacks one of the requested UTC hours');
  return chosen;
}
