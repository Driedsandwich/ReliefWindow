import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { WeatherVar } from './weather.ts';

export type WellbianMode = 'sandbox' | 'live';
const verdicts = ['verified', 'mismatch', 'mixed', 'single_source', 'unverified'] as const;
type Verdict = (typeof verdicts)[number];

export interface WellbianHour {
  hourUtc: string;
  temp: number;
  humidity: number;
  wind: number;
  precip: number;
  rain: 'Y' | 'N';
  verdict: Verdict;
  settlementEligible: boolean;
  settlementByMetric: Record<WeatherVar | 'humidity', boolean>;
}

interface ClientOptions {
  mode: WellbianMode;
  baseUrl?: string;
  quotePath?: string;
  claimPath?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = 'https://weathermarket.io';
const MAX_DELIVERY_RETRIES = 5;
const HASH = /^0x[0-9a-f]{64}$/i;
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function isWellbianVerdict(value: unknown): value is Verdict {
  return verdicts.some((verdict) => verdict === value);
}

export function wellbianModeLabel(mode: WellbianMode): string {
  return mode === 'sandbox' ? 'mode: sandbox, no payment, synthetic values' : 'mode: live, Wellbian paid separately in USDT';
}

export function wellbianOptionsFromEnv() {
  const mode = process.env.WELLBIAN_MODE ?? 'sandbox';
  if (mode !== 'sandbox' && mode !== 'live') throw new Error('WELLBIAN_MODE must be sandbox or live');
  return {
    mode: mode as WellbianMode,
    baseUrl: process.env.WELLBIAN_BASE_URL,
    quotePath: process.env.WELLBIAN_QUOTE_PATH,
    claimPath: process.env.WELLBIAN_CLAIM_PATH,
    token: mode === 'live' ? process.env.WELLBIAN_TOKEN : undefined,
  };
}

export function toUtcHour(observedAt: string): string {
  const timestamp = Date.parse(observedAt);
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(observedAt) || !Number.isFinite(timestamp)) {
    throw new Error('Invalid weather observation timestamp');
  }
  return new Date(Math.floor(timestamp / 3_600_000) * 3_600_000).toISOString();
}

export function isUtcHour(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:00:00(?:\.000)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && toUtcHour(value) === value.replace(/(?:\.000)?Z$/, '.000Z');
}

function isDate(value: string): boolean {
  return /^\d{4}-\d\d-\d\d$/.test(value) &&
    isUtcHour(`${value}T00:00:00Z`);
}

function parseHour(value: unknown): WellbianHour {
  if (!isObject(value)) throw new Error('Malformed Wellbian download hour');
  const { hourUtc, temp, humidity, wind, precip, rain, verdict, settlementEligible, settlementByMetric } = value;
  if (!isUtcHour(hourUtc) ||
      typeof temp !== 'number' || !Number.isFinite(temp) ||
      typeof humidity !== 'number' || !Number.isFinite(humidity) ||
      typeof wind !== 'number' || !Number.isFinite(wind) ||
      typeof precip !== 'number' || !Number.isFinite(precip) ||
      (rain !== 'Y' && rain !== 'N') || !isWellbianVerdict(verdict) ||
      typeof settlementEligible !== 'boolean' || !isObject(settlementByMetric)) {
    throw new Error('Malformed Wellbian download hour');
  }
  const { temp: tempFlag, humidity: humidityFlag, wind: windFlag, rain: rainFlag } = settlementByMetric;
  if (typeof tempFlag !== 'boolean' || typeof humidityFlag !== 'boolean' ||
      typeof windFlag !== 'boolean' || typeof rainFlag !== 'boolean') {
    throw new Error('Malformed Wellbian download metric flags');
  }
  return {
    hourUtc, temp, humidity, wind, precip, rain, verdict, settlementEligible,
    settlementByMetric: { temp: tempFlag, humidity: humidityFlag, wind: windFlag, rain: rainFlag },
  };
}

function retryAfter(response: Response) {
  const header = response.headers.get('Retry-After');
  if (header === null) return { label: 'absent' };
  if (/^\d+$/.test(header)) return { label: header, waitMs: Number(header) * 1000 };
  if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(header)) {
    const date = Date.parse(header);
    if (Number.isFinite(date)) return { label: header, waitMs: Math.max(0, date - Date.now()) };
  }
  return { label: 'invalid' };
}

export function createWellbianClient({
  mode, baseUrl = DEFAULT_BASE_URL, quotePath, claimPath, token, fetchImpl = fetch,
}: ClientOptions) {
  const sandbox = mode === 'sandbox';
  const parsedBase = URL.parse(baseUrl);
  if (!parsedBase || !['https:', 'http:'].includes(parsedBase.protocol) || parsedBase.username || parsedBase.password ||
      (!sandbox && parsedBase.protocol !== 'https:')) throw new Error('Invalid Wellbian base URL');
  const base = parsedBase;

  function endpoint(path: string) {
    const url = URL.parse(path, base);
    if (!url || url.protocol !== base.protocol || url.origin !== base.origin || url.username || url.password) {
      throw new Error('Invalid Wellbian endpoint URL');
    }
    return url;
  }

  async function request(stage: 'quote' | 'claim' | 'download', url: URL, init?: RequestInit) {
    for (let retries = 0; ; retries++) {
      let response: Response;
      try {
        response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) });
      } catch {
        throw new Error(`Wellbian ${stage} request failed`);
      }
      if (response.ok) {
        try {
          return await response.json() as unknown;
        } catch {
          throw new Error(`Malformed Wellbian ${stage} JSON`);
        }
      }
      const retry = retryAfter(response);
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 429) {
        const label = token && retry.label.includes(token) ? 'redacted' : retry.label;
        throw new Error(`Wellbian ${stage} rate limited (HTTP 429, Retry-After: ${label})`);
      }
      if (stage !== 'download' || response.status !== 425) {
        throw new Error(`Wellbian ${stage} failed (HTTP ${response.status})`);
      }
      if (retries === MAX_DELIVERY_RETRIES) throw new Error('Wellbian download still pending (HTTP 425 after 5 retries)');
      const wait = retry.waitMs ?? 50 * 2 ** retries;
      if (wait > 2 ** 31 - 1) throw new Error('Wellbian download Retry-After exceeds the supported wait (HTTP 425)');
      await delay(wait);
    }
  }

  return {
    async quote({ city, from, to }: { city: string; from: string; to: string }) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(city) || !isDate(from) || !isDate(to) || from > to) {
        throw new Error('Wellbian needs a city slug and an ordered UTC date range (YYYY-MM-DD)');
      }
      const url = endpoint(quotePath ?? (sandbox ? '/api/v1/sandbox/quote' : '/api/v1/quote'));
      for (const [key, value] of Object.entries({ cities: city, from, to })) url.searchParams.set(key, value);
      const body = await request('quote', url);
      if (!isObject(body) || !isText(body.quoteId) || !isText(body.priceUsdt) || !/^\d+(?:\.\d+)?$/.test(body.priceUsdt) ||
          !isText(body.howToClaim)) throw new Error('Malformed Wellbian quote response');
      return { quoteId: body.quoteId, priceUsdt: body.priceUsdt, howToClaim: body.howToClaim };
    },

    async claim(quoteId: string, paymentHash?: string) {
      const txHash = sandbox
        // A deterministic placeholder accepted by the sandbox without payment.
        ? `0x${createHash('sha256').update(`wellbian-sandbox:${quoteId}`).digest('hex')}`
        : requireLivePaymentHash(paymentHash);
      const body = await request('claim', endpoint(claimPath ?? (sandbox ? '/api/sandbox/claim' : '/api/claim')), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quoteId, txHash }),
      });
      if (!isObject(body) || !isText(body.purchaseId) || !isText(body.downloadUrl) ||
          (token && body.purchaseId.includes(token))) throw new Error('Malformed Wellbian claim response');
      return { purchaseId: body.purchaseId, downloadUrl: body.downloadUrl };
    },

    async download({ purchaseId, downloadUrl }: { purchaseId: string; downloadUrl: string }, city: string) {
      if (!sandbox && !isText(token)) throw new Error('Set WELLBIAN_TOKEN for live download');
      const body = await request('download', endpoint(downloadUrl),
        sandbox ? undefined : { headers: { Authorization: `Bearer ${token}` } });
      if (!isObject(body) || body.purchaseId !== purchaseId || !isObject(body.cities) ||
          !Object.hasOwn(body.cities, city)) throw new Error('Malformed Wellbian download response');
      const records = body.cities[city];
      if (!Array.isArray(records) || records.length === 0) throw new Error('Malformed Wellbian download city records');
      const hours = records.map(parseHour);
      if (new Set(hours.map(({ hourUtc }) => toUtcHour(hourUtc))).size !== hours.length) {
        throw new Error('Malformed Wellbian download has duplicate UTC hours');
      }
      return hours;
    },
  };
}

function requireLivePaymentHash(txHash?: string) {
  if (!txHash || !HASH.test(txHash)) throw new Error('Live Wellbian requires an explicit USDT payment hash on its network');
  return txHash;
}

export async function buyHours({
  city, from, to, txHash, ...options
}: ClientOptions & { city: string; from: string; to: string; txHash?: string }) {
  if (options.mode === 'live') {
    requireLivePaymentHash(txHash);
    if (!isText(options.token)) throw new Error('Set WELLBIAN_TOKEN for live download');
  }
  const client = createWellbianClient(options);
  const quote = await client.quote({ city, from, to });
  const claim = await client.claim(quote.quoteId, txHash);
  const hours = await client.download(claim, city);
  if (hours.some(({ hourUtc }) => {
    const date = hourUtc.slice(0, 10);
    return date < from || date > to;
  })) throw new Error('Malformed Wellbian download has hours outside the quoted UTC dates');
  return { mode: options.mode, purchaseId: claim.purchaseId, hours };
}

export function mapWellbianHour(hours: readonly WellbianHour[], variable: WeatherVar, observedAt: string) {
  const expectedHour = toUtcHour(observedAt);
  const hour = hours.find(({ hourUtc }) => toUtcHour(hourUtc) === expectedHour);
  if (!hour) throw new Error('No Wellbian record for the requested UTC hour');
  return { hour, value: variable === 'rain' ? hour.precip : hour[variable], metricVerified: hour.settlementByMetric[variable] };
}
